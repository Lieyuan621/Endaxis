import type {
  BuffBaseProperties,
  BuffMaxStackCount,
  CombatBuffPresentation,
} from '../../../../packages/game-data-contract/src/buffs';
import type { DamageProcessorDefinition } from '../../../../packages/game-data-contract/src/modifiers';
import { runtimeTargetFromEntityId } from '../../game-data/logicalAbilityEntity';
import {
  ATTRIBUTE_MODIFIER_IDENTITY,
  ATTRIBUTE_MODIFIER_SLOTS,
  type AttributeModifierSlot,
  type AttributeModifierValues,
} from '../attributes/combatAttributes';
import type { BuffFinishReason, BuffReference } from './combatFacts';
import type {
  BuffAttributeEffect,
  BuffConditionSummary,
  BuffDamageEffect,
  CombatObjectRef,
  CombatReceiptEntry,
  CombatReceiptValue,
} from './combatReceipt';

interface BuffIdentity {
  readonly reference: BuffReference;
  readonly sourceId: string;
  readonly sourceActionId: string;
  readonly definition: Pick<
    BuffBaseProperties,
    'presentation' | 'childPresentations' | 'stackingType'
  > & {
    readonly id: string;
    readonly maxStackCount?: BuffMaxStackCount;
  };
}

interface BuffApplication {
  readonly sourceId: string;
  readonly castId: string | undefined;
  readonly producedBy: CombatObjectRef | undefined;
  readonly physicalInflictionType: string | undefined;
  readonly iconDurationSourceTargetId: string | undefined;
  readonly layers: number;
  readonly enabled: boolean;
  readonly hasFiniteLifetime: boolean;
  readonly displayCount: number | undefined;
}

interface DamageCondition {
  readonly damageTypes?: readonly string[];
  readonly summary?: BuffConditionSummary;
}

/** 仅展开引擎已解析的数值和展示条件，不执行条件图或读取黑板。 */
export function projectBuffDamageEffect(
  condition: DamageCondition | undefined,
  enabledSide: BuffDamageEffect['side'],
  processor: DamageProcessorDefinition,
  value: number,
): BuffDamageEffect[] {
  const damageTypes = condition?.damageTypes;
  if (damageTypes?.length === 0) return [];
  const applicability = {
    ...(damageTypes === undefined ? {} : { damageTypes: [...damageTypes] }),
    conditional: damageTypes === undefined && condition !== undefined,
    ...(condition?.summary ? { conditionSummary: condition.summary } : {}),
  };
  if (processor.kind === 'multiplyValue')
    return [
      {
        ...applicability,
        conditional: true,
        side: enabledSide,
        zone: 'product',
        addition: 0,
        multiplier: processor.scale,
      },
    ];
  if (processor.kind === 'instantAttribute') {
    const effects =
      'slot' in processor.values
        ? [{ attribute: processor.attribute, slot: processor.values.slot, value }]
        : collectAttributeEffects(processor.attribute, processor.values, 0);
    return effects.map(attributeEffect => ({
      ...applicability,
      side: processor.targetSide,
      zone: 'normal',
      addition: 0,
      attributeEffect,
    }));
  }
  if (!Number.isFinite(value) || value === 0) return [];
  return [{ side: processor.side, zone: processor.zone, addition: value, ...applicability }];
}

type AttributeChange =
  | { readonly attribute: string; readonly values: AttributeModifierValues }
  | { readonly attribute: string; readonly slot: AttributeModifierSlot; readonly value: number };

function collectAttributeEffects(
  attribute: string,
  values: AttributeModifierValues,
  tolerance: number,
) {
  const effects: BuffAttributeEffect[] = [];
  for (const slot of ATTRIBUTE_MODIFIER_SLOTS) {
    const value = values[slot];
    if (Math.abs(value - ATTRIBUTE_MODIFIER_IDENTITY[slot]) > tolerance)
      effects.push({ attribute, slot, value });
  }
  return effects;
}

/** 同时保留原始项数和非单位槽位数，只有二者均为一时才允许自动摘要。 */
export function projectBuffAttributes(changes: readonly AttributeChange[], layers = 1) {
  const effects: BuffAttributeEffect[] = [];
  for (const change of changes) {
    const { attribute } = change;
    if ('slot' in change) {
      const { slot, value } = change;
      if (Math.abs(value - ATTRIBUTE_MODIFIER_IDENTITY[slot]) > 1e-7)
        for (let i = 0; i < layers; i++) effects.push({ attribute, slot, value });
    } else {
      const slots = collectAttributeEffects(attribute, change.values, 1e-7);
      for (let i = 0; i < layers; i++) effects.push(...slots);
    }
  }
  const first = effects[0];
  const simple =
    changes.length * layers === 1 && effects.length === 1 && first
      ? {
          simpleModifierAttribute: first.attribute,
          simpleModifierSlot: first.slot,
          simpleModifierValue: first.value,
        }
      : undefined;
  return { effects, simple };
}

type AttributeFacts = ReturnType<typeof projectBuffAttributes>;

export function buffDamageSignature(effects: readonly BuffDamageEffect[]): string | undefined {
  return effects.length ? JSON.stringify(effects) : undefined;
}

function visible(p?: CombatBuffPresentation) {
  return (
    p &&
    p.visible !== false &&
    (p.visible === true ||
      p.icon !== undefined ||
      p.showInSquadIcon === true ||
      p.showInHeadBarCommon === true ||
      p.showInHeadBarAttached === true)
  );
}

function castFact(castId?: string) {
  return castId === undefined ? undefined : { castId };
}

const presentationKeys = [
  'icon',
  'visible',
  'showInHeadBarCommon',
  'showInHeadBarAttached',
  'showInSquadIcon',
  'iconStyleInSquad',
  'abnormalColorType',
] as const;

/** 只追加回执，不发布能力事件。父实例负责生命周期，子展示项只跟随父实例开始和结束。 */
export function createBuffReceiptProjection(
  record: (entry: Omit<CombatReceiptEntry, 'sequence' | 'frame' | 'time'>) => void,
) {
  const lifecycle = {
    // Start / Enable 前只登记新实例，恢复和刷新均不重放。
    created(buff: BuffIdentity, castId?: string, producedBy?: CombatObjectRef) {
      record({
        event: 'BuffCreated',
        subject: { kind: 'buff', ...buff.reference },
        producedBy,
        ...(buff.sourceId === 'battle'
          ? {}
          : { runtimeSource: runtimeTargetFromEntityId(buff.sourceId) }),
        sourceId: buff.sourceId,
        targetId: buff.reference.ownerId,
        data: {
          buffId: buff.definition.id,
          sourceActionId: buff.sourceActionId,
          ...castFact(castId),
        },
      });
    },
    stackChanged(
      buff: BuffIdentity,
      layers: number,
      previousLayers: number,
      sourceId?: string,
      castId?: string,
      producedBy?: CombatObjectRef,
    ) {
      record({
        event: 'BuffStackChanged',
        ...(producedBy === undefined ? {} : { producedBy }),
        targetId: buff.reference.ownerId,
        ...(sourceId === undefined ? {} : { sourceId }),
        data: {
          buffId: buff.definition.id,
          instanceId: buff.reference.instanceId,
          previousLayers,
          layers,
          delta: layers - previousLayers,
          ...castFact(castId),
        },
      });
    },
    enabledChanged(buff: BuffIdentity, enabled: boolean) {
      const { id, presentation, childPresentations } = buff.definition;
      if (!visible(presentation) && !childPresentations?.some(child => visible(child.presentation)))
        return;
      record({
        event: 'BuffEnabledChanged',
        sourceId: buff.sourceId,
        targetId: buff.reference.ownerId,
        data: { buffId: id, instanceId: buff.reference.instanceId, enabled },
      });
    },
    // 刷新属性修正不延长状态，仅记录实际发生的数值变化。
    modifiersRefreshed(
      buff: BuffIdentity,
      previous: AttributeFacts,
      current: AttributeFacts,
      damage: BuffDamageEffect[],
      damageChanged: boolean,
    ) {
      const { effects, simple: after } = current;
      if (!damageChanged) {
        const prior = previous.effects;
        if (
          Boolean(previous.simple) === Boolean(after) &&
          prior.length === effects.length &&
          prior.every(({ attribute, slot, value }, i) => {
            const next = effects[i]!;
            return attribute === next.attribute && slot === next.slot && value === next.value;
          })
        )
          return;
      }
      record({
        event: 'BuffModifierChanged',
        buffAttributeEffects: effects,
        buffDamageEffects: damage,
        sourceId: buff.sourceId,
        targetId: buff.reference.ownerId,
        data: { buffId: buff.definition.id, instanceId: buff.reference.instanceId, ...after },
      });
    },
  };

  function applied(
    buff: BuffIdentity,
    event: BuffApplication,
    { effects: attributes, simple: simpleModifier }: AttributeFacts,
    damage: BuffDamageEffect[],
  ) {
    const {
      definition,
      reference: { instanceId },
    } = buff;
    function start(buffId: string, presentation?: CombatBuffPresentation, parentBuffId?: string) {
      // SpellAbnormal 的显示等级在 count，其他 Buff 即使有同名黑板值也只显示叠层。
      const level =
        presentation?.iconStyleInSquad === 'SpellAbnormal' ? event.displayCount : undefined;
      const data: Record<string, CombatReceiptValue> = {
        buffId,
        instanceId,
        ...(event.physicalInflictionType === undefined
          ? {}
          : { physicalInflictionType: event.physicalInflictionType }),
        layers: event.layers,
        enabled: event.enabled,
        ...(level !== undefined && Number.isSafeInteger(level) && level > 0
          ? { displayCount: level }
          : {}),
        stackingType: definition.stackingType,
        ...(typeof definition.maxStackCount === 'number'
          ? { maxStackCount: definition.maxStackCount }
          : {}),
        hasFiniteLifetime: event.hasFiniteLifetime,
        sourceActionId: buff.sourceActionId,
        ...castFact(event.castId),
        ...(event.iconDurationSourceTargetId === undefined
          ? {}
          : { iconDurationSourceTargetId: event.iconDurationSourceTargetId }),
        ...simpleModifier,
      };
      if (parentBuffId !== undefined) data.parentBuffId = parentBuffId;
      if (presentation)
        for (const key of presentationKeys) {
          const value = presentation[key];
          if (value !== undefined) data[key] = value;
        }
      record({
        event: parentBuffId === undefined ? 'BuffApplied' : 'BuffPresentationStarted',
        buffAttributeEffects: attributes,
        buffDamageEffects: damage,
        ...(parentBuffId === undefined && event.producedBy !== undefined
          ? { producedBy: event.producedBy }
          : {}),
        sourceId: event.sourceId,
        targetId: buff.reference.ownerId,
        data,
      });
    }
    start(definition.id, definition.presentation);
    for (const child of definition.childPresentations ?? [])
      start(child.buffId, child.presentation, definition.id);
  }

  function removed(
    buff: BuffIdentity,
    layers: number,
    reason: BuffFinishReason,
    event: 'BuffFinished' | 'BuffReleased' = 'BuffFinished',
  ) {
    const { id: buffId, childPresentations } = buff.definition;
    const targetId = buff.reference.ownerId;
    const { instanceId } = buff.reference;
    record({ event, targetId, data: { buffId, instanceId, reason, layers } });
    for (const child of childPresentations ?? []) {
      record({
        event: 'BuffPresentationFinished',
        targetId,
        data: { buffId: child.buffId, parentBuffId: buffId, instanceId, reason, layers },
      });
    }
  }

  function enhanceAttempted(
    buff: BuffIdentity,
    layers: number,
    attemptedLayers: number,
    castId?: string,
  ) {
    record({
      event: 'BuffEnhanceAttempted',
      targetId: buff.reference.ownerId,
      data: {
        buffId: buff.definition.id,
        instanceId: buff.reference.instanceId,
        layers,
        attemptedLayers,
        ...castFact(castId),
      },
    });
  }

  return { ...lifecycle, applied, removed, enhanceAttempted };
}
