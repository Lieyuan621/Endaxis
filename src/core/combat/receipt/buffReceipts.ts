import type { CombatBuffPresentation } from '../../../../packages/game-data-contract/src/buffs';
import { runtimeTargetFromEntityId } from '../../game-data/logicalAbilityEntity';
import {
  ATTRIBUTE_MODIFIER_IDENTITY,
  ATTRIBUTE_MODIFIER_SLOTS,
  type AttributeModifierValues,
} from '../attributes/combatAttributes';
import { resolveBuffModifierNumber } from '../buffs/buffModifierNumberSource';
import type { BuffAppliedEvent } from '../buffs/buffOperationExecutor';
import type { CombatBuff, CombatBuffContainerOptions } from '../buffs/combatBuffs';
import type { BuffFinishReason, CombatSkillCastInfo } from '../state/foundationState';
import type {
  BuffAttributeEffect,
  BuffDamageEffect,
  CombatReceiptEntry,
  CombatReceiptValue,
} from './combatReceipt';

type Buff = CombatBuff<string>;

function damageEffects(buff: Buff): BuffDamageEffect[] {
  return buff.damageModifiers.flatMap(({ runtimeState: modifier, condition }) => {
    const damageTypes = condition?.damageTypes;
    if (damageTypes?.length === 0) return [];
    const applicability = {
      ...(damageTypes === undefined ? {} : { damageTypes: [...damageTypes] }),
      conditional: damageTypes === undefined && condition !== undefined,
      ...(condition?.summary ? { conditionSummary: condition.summary } : {}),
    };
    return modifier.definition.processors.flatMap((processor): BuffDamageEffect[] => {
      if (processor.kind === 'multiplyValue')
        return [
          {
            ...applicability,
            conditional: true,
            side: modifier.definition.enabledSide,
            zone: 'product',
            addition: 0,
            multiplier: processor.scale,
          },
        ];
      if (processor.kind === 'instantAttribute') {
        const effects =
          'slot' in processor.values
            ? [
                {
                  attribute: processor.attribute,
                  slot: processor.values.slot,
                  value: resolveBuffModifierNumber(
                    modifier.numberSource,
                    processor.values.value,
                    'damage',
                  ),
                },
              ]
            : collectAttributeEffects(processor.attribute, processor.values);
        return effects.map(attributeEffect => ({
          ...applicability,
          side: processor.targetSide,
          zone: 'normal',
          addition: 0,
          attributeEffect,
        }));
      }
      const addition = resolveBuffModifierNumber(
        modifier.numberSource,
        processor.addition,
        'damage',
        0,
      );
      if (!Number.isFinite(addition) || addition === 0) return [];
      return [
        {
          side: processor.side,
          zone: processor.zone,
          addition,
          ...applicability,
        },
      ];
    });
  });
}

function collectAttributeEffects(
  attribute: string,
  values: AttributeModifierValues,
  effects: BuffAttributeEffect[] = [],
  tolerance = 0,
) {
  for (const slot of ATTRIBUTE_MODIFIER_SLOTS) {
    const value = values[slot];
    if (Math.abs(value - ATTRIBUTE_MODIFIER_IDENTITY[slot]) > tolerance)
      effects.push({ attribute, slot, value });
  }
  return effects;
}

function attributeEffects(modifiers: Buff['attributeModifiers']) {
  const effects: BuffAttributeEffect[] = [];
  for (const modifier of modifiers)
    collectAttributeEffects(modifier.attribute, modifier.values, effects, 1e-7);
  return effects;
}

/**
 * 只有“一项属性修正、一个非单位槽位”才可自动摘要。
 * 这里记录原始事实，不在战斗回执中写本地化名称或猜测复杂 Buff 的总效果。
 */
function simpleAttributeModifierFact(
  modifiers: Buff['attributeModifiers'],
  effects: ReturnType<typeof attributeEffects>,
) {
  if (modifiers.length !== 1 || effects.length !== 1) return undefined;
  const { attribute, slot, value } = effects[0]!;
  return {
    simpleModifierAttribute: attribute,
    simpleModifierSlot: slot,
    simpleModifierValue: value,
  };
}

/** 空修正不写入切面。返回值供刷新时判断上次发布的展示值是否仍然有效。 */
function updateDamageEffectSignature(buff: Buff, effects: BuffDamageEffect[]): boolean {
  const signature = effects.length ? JSON.stringify(effects) : undefined;
  const state = buff.runtimeState;
  if (state.lastDamageEffectSignature === signature) return false;
  if (signature === undefined) delete state.lastDamageEffectSignature;
  else state.lastDamageEffectSignature = signature;
  return true;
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

function castFact(info?: CombatSkillCastInfo | null) {
  return info?.originCastId === undefined ? undefined : { castId: info.originCastId };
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
export function createBuffReceipts(
  record: (entry: Omit<CombatReceiptEntry, 'sequence' | 'frame' | 'time'>) => void,
) {
  const hooks: CombatBuffContainerOptions<string> = {
    // Start / Enable 前只登记新实例，恢复和刷新均不重放。
    onBuffCreated(buff, producedBy) {
      record({
        event: 'BuffCreated',
        subject: { kind: 'buff', ...buff.reference },
        producedBy,
        ...(buff.sourceId === 'battle'
          ? {}
          : { runtimeSource: runtimeTargetFromEntityId(buff.sourceId) }),
        sourceId: buff.sourceId,
        targetId: buff.owner.ownerId,
        data: {
          buffId: buff.definition.id,
          sourceActionId: buff.sourceActionId,
          ...castFact(buff.skillCastInfo),
        },
      });
    },
    onBuffStackChanged(buff, previousLayers, sourceId, skillCastInfo, producedBy) {
      const layers = buff.enhanceCount;
      record({
        event: 'BuffStackChanged',
        ...(producedBy === undefined ? {} : { producedBy }),
        targetId: buff.owner.ownerId,
        ...(sourceId === undefined ? {} : { sourceId }),
        data: {
          buffId: buff.definition.id,
          instanceId: buff.instanceId,
          previousLayers,
          layers,
          delta: layers - previousLayers,
          ...castFact(skillCastInfo),
        },
      });
    },
    onBuffEnabledChanged(buff) {
      const { id, presentation, childPresentations } = buff.definition;
      if (!visible(presentation) && !childPresentations?.some(child => visible(child.presentation)))
        return;
      record({
        event: 'BuffEnabledChanged',
        sourceId: buff.sourceId,
        targetId: buff.owner.ownerId,
        data: { buffId: id, instanceId: buff.instanceId, enabled: buff.isEnabled },
      });
    },
    // 刷新属性修正不延长状态，仅记录实际发生的数值变化。
    onBuffAttributeModifiersRefreshed(buff, previous) {
      const effects = attributeEffects(buff.attributeModifiers);
      const after = simpleAttributeModifierFact(buff.attributeModifiers, effects);
      const damage = damageEffects(buff);
      if (!updateDamageEffectSignature(buff, damage)) {
        const prior = attributeEffects(previous);
        if (
          Boolean(simpleAttributeModifierFact(previous, prior)) === Boolean(after) &&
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
        targetId: buff.owner.ownerId,
        data: { buffId: buff.definition.id, instanceId: buff.instanceId, ...after },
      });
    },
  };

  function applied(event: BuffAppliedEvent, buff: Buff) {
    const { definition, instanceId } = buff;
    const attributes = attributeEffects(buff.attributeModifiers);
    const simpleModifier = simpleAttributeModifierFact(buff.attributeModifiers, attributes);
    const damage = damageEffects(buff);
    updateDamageEffectSignature(buff, damage);

    function start(buffId: string, presentation?: CombatBuffPresentation, parentBuffId?: string) {
      // SpellAbnormal 的显示等级在 count，其他 Buff 即使有同名黑板值也只显示叠层。
      const level =
        presentation?.iconStyleInSquad === 'SpellAbnormal'
          ? buff.blackboard.getNumber('count')
          : undefined;
      const data: Record<string, CombatReceiptValue> = {
        buffId,
        instanceId,
        ...(event.physicalInflictionType === undefined
          ? {}
          : { physicalInflictionType: event.physicalInflictionType }),
        layers: buff.enhanceCount,
        enabled: buff.isEnabled,
        ...(level !== undefined && Number.isSafeInteger(level) && level > 0
          ? { displayCount: level }
          : {}),
        stackingType: definition.stackingType,
        ...(typeof definition.maxStackCount === 'number'
          ? { maxStackCount: definition.maxStackCount }
          : {}),
        hasFiniteLifetime: buff.remainingDuration !== null,
        sourceActionId: buff.sourceActionId,
        ...castFact(event.skillCastInfo),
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
        targetId: buff.owner.ownerId,
        data,
      });
    }
    start(definition.id, definition.presentation);
    for (const child of definition.childPresentations ?? [])
      start(child.buffId, child.presentation, definition.id);
  }

  function removed(
    buff: Buff,
    reason: BuffFinishReason,
    event: 'BuffFinished' | 'BuffReleased' = 'BuffFinished',
  ) {
    const { id: buffId, childPresentations } = buff.definition;
    const targetId = buff.owner.ownerId;
    const { instanceId, enhanceCount: layers } = buff;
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
    buff: Buff,
    attemptedLayers: number,
    info?: CombatSkillCastInfo | null,
  ) {
    record({
      event: 'BuffEnhanceAttempted',
      targetId: buff.owner.ownerId,
      data: {
        buffId: buff.definition.id,
        instanceId: buff.instanceId,
        layers: buff.enhanceCount,
        attemptedLayers,
        ...castFact(info),
      },
    });
  }

  return { hooks, applied, removed, enhanceAttempted };
}
