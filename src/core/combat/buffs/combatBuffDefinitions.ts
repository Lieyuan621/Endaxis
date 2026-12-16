import type { ResolvedSkillBuffDefinition } from '../../compiler/combatProgram';
import { compileBuffProgram } from '../../compiler/compileProgramDefinitions';
import { createActionGraphCompilation } from '../../compiler/compileActionGraph';
import type { CombatOperationExecutor } from '../skills/skillRuntime';
import type { CombatSkillCastInfo } from '../state/foundationState';
import {
  attachBuffLifecycleSequences,
  type BuffLifecycleBindings,
  type ResolveBuffOperations,
  bindBuffOperations,
} from './buffLifecycleSequenceRuntime';
import type { BuffLifecycleOperationSource } from './buffOperationExecutor';

import {
  COMBAT_BUFF_DEFINITIONS_SCHEMA_VERSION,
  type CombatBuffDefinitionAction,
  type CombatBuffDefinitionEntry,
  type CombatBuffDefinitionLifecycleActions,
  type CombatBuffDefinitionsDocument,
  type CombatBuffSemanticRole,
  type CombatBuffSpellBurstDefinition,
} from '../../../../packages/game-data-contract/src/buffs.ts';
import {
  type DamageTag,
  type DamageType,
  type InflictionElement,
} from '../../game-data/operatorDefinition';
import {
  attributeModifierValues,
  type SourceAttributeRequest,
} from '../attributes/combatAttributes';
import type {
  ElementalInflictionBuffIndex,
  ElementalInflictionStartedPayload,
} from '../infliction/elementalInflictionBuffAdapter';
import { createElementalAttachmentLifecycleActions } from '../infliction/elementalInflictionBuffAdapter';
import { ATTRIBUTE_MODIFIER_SOURCES } from '../state/foundationState';
import type { BuffLifecycleActions, CombatBuff, CombatBuffDefinition } from './combatBuffs';

/** 执行器向战斗装配层提出的读取请求，不属于生成数据契约。 */
export interface CombatBuffDefinitionAttributeReadRequest extends SourceAttributeRequest {
  readonly target: 'source';
}

/** 把定义语义角色和动作编译为核心定义时使用的受控端口。 */
export interface CombatBuffDefinitionCompilerPorts<Key extends string> {
  /** 生命周期和条件图共用宿主所在战斗的完整操作链。 */
  readonly resolveLifecycleOperations?: (
    source: BuffLifecycleOperationSource,
  ) => CombatOperationExecutor;
  readonly emitElementalInflictionStarted: (
    payload: ElementalInflictionStartedPayload,
    buff: CombatBuff<Key>,
  ) => void;
  /**
   * 读取动作来源实体的属性阶段值。实体定位、主副属性映射和排除 Converted 修正均由装配层负责；
   * index 编译器只负责 StoreAttributeValue 已确认的算式和当前 Buff 黑板生命周期。
   */
  readonly readAttribute?: (
    request: CombatBuffDefinitionAttributeReadRequest,
    buff: CombatBuff<Key>,
  ) => number;
  /** 法术爆发触发端口；爆发 Buff 存在该动作时必须提供。 */
  readonly onSpellBurstTriggered?: (payload: {
    readonly targetId: string;
    readonly burstType: string;
    readonly sourceId: string;
    readonly skillCastInfo?: CombatSkillCastInfo;
  }) => void;
  /** 伤害动作携带执行实例身份，供实际伤害回执关联生命周期；不是按元素推测的来源。 */
  readonly onAttackScaledDamageTriggered?: (payload: {
    readonly damageType: DamageType;
    readonly attackScale: number;
    readonly tags: readonly DamageTag[];
    readonly canCritical: boolean;
    readonly sourceId: string;
    readonly skillCastInfo?: CombatSkillCastInfo;
    readonly buffId: string;
    readonly buffInstanceId: number;
    readonly buffOwnerId: string;
    readonly sourceActionId: string;
  }) => void;
}

// 目录重复装配时复用只读程序。宿主、条件执行器、动作进度只属于当前战斗。
const programs = new WeakMap<
  CombatBuffDefinitionEntry,
  { revision: string; program: ResolvedSkillBuffDefinition }
>();

function resolveCatalogProgram(entry: CombatBuffDefinitionEntry, revision: string) {
  const previous = programs.get(entry);
  if (previous?.revision === revision) return previous.program;
  const { id, actionGraph, actions: _actions, ...properties } = entry;
  const requireGraph = () => {
    if (!actionGraph)
      throw new Error(
        `buff '${id}' lifecycle or modifier sequences require their own action graph`,
      );
    return createActionGraphCompilation(actionGraph, 1, `${revision}:${id}`);
  };
  let graph = entry.lifecycleSequences === undefined ? undefined : requireGraph();
  const program = compileBuffProgram(
    properties,
    id,
    (reference, path) => (graph ??= requireGraph()).compileEntry(reference, path),
    id,
  );
  programs.set(entry, { revision, program });
  return program;
}

/** 只绑定属于当前战斗的动作和属性。技能 Buff 从编译结果直接绑定，不创建临时目录。 */
export function bindBuffDefinition<Key extends string>(
  id: string,
  program: ResolvedSkillBuffDefinition,
  operations: ResolveBuffOperations<Key> | undefined,
  bindings?: BuffLifecycleBindings,
): CombatBuffDefinition<Key> {
  if (!id.length) throw new Error('buff definition entry id must not be empty');
  const {
    role: _role,
    spellBurst: _burst,
    attributeModifiers,
    scheduledSequences,
    lifecycleSequences,
    abilityEventResponses,
    igniteEventResponses,
    skillSlotReplacements,
    ...fields
  } = program;
  const definition: CombatBuffDefinition<Key> = {
    ...fields,
    id,
    attributeModifiers: attributeModifiers?.map(modifier => ({
      attribute: modifier.attribute as Key,
      target: modifier.target,
      values:
        typeof modifier.value === 'number'
          ? attributeModifierValues(modifier.slot, modifier.value)
          : { slot: modifier.slot, blackboardKey: modifier.value.blackboardKey },
      timing: 'runtime',
      source:
        modifier.source === 'converted'
          ? ATTRIBUTE_MODIFIER_SOURCES.converted
          : ATTRIBUTE_MODIFIER_SOURCES.buff,
    })),
  };
  const hasLifecycle =
    scheduledSequences !== undefined ||
    lifecycleSequences !== undefined ||
    abilityEventResponses !== undefined ||
    igniteEventResponses !== undefined ||
    skillSlotReplacements !== undefined;
  if (
    !hasLifecycle &&
    ![fields.damageModifiers, fields.healModifiers, fields.poiseModifiers].some(list =>
      list?.some(modifier => modifier.condition !== undefined),
    )
  )
    return definition;
  if (!operations)
    throw new Error(
      `combat buff '${id}' has runtime sequences, but no Buff sequence runtime is configured`,
    );
  return attachBuffLifecycleSequences(definition, program, operations, bindings);
}

/** 元素附着运行时适配器使用的已编译索引。 */
export class CompiledCombatBuffDefinitions<
  Key extends string,
> implements ElementalInflictionBuffIndex<Key> {
  readonly #definitions = new Map<string, CombatBuffDefinition<Key>>();
  readonly #attachmentElements = new Map<CombatBuffDefinition<Key>, InflictionElement>();
  readonly #attachments = new Map<InflictionElement, CombatBuffDefinition<Key>>();
  readonly #bursts = new Map<InflictionElement, CombatBuffDefinition<Key>>();
  readonly #compoundStatuses = new Map<string, CombatBuffDefinition<Key>>();
  readonly #spellBursts = new Map<
    string,
    { buffId: string; definition: CombatBuffSpellBurstDefinition }
  >();

  constructor(
    readonly revision: string,
    entries: readonly CombatBuffDefinitionEntry[],
    ports: CombatBuffDefinitionCompilerPorts<Key>,
  ) {
    for (const entry of entries) this.register(entry, ports);
  }

  get(id: string): CombatBuffDefinition<Key> | undefined {
    return this.#definitions.get(id);
  }

  getAttachmentElement(definition: CombatBuffDefinition<Key>): InflictionElement | null {
    return this.#attachmentElements.get(definition) ?? null;
  }

  getAttachment(element: InflictionElement): CombatBuffDefinition<Key> {
    return requireRole(this.#attachments, element, `elemental attachment '${element}'`);
  }

  getBurst(element: InflictionElement): CombatBuffDefinition<Key> {
    return requireRole(this.#bursts, element, `elemental burst '${element}'`);
  }

  getCompoundStatus(
    consumedElement: InflictionElement,
    incomingElement: InflictionElement,
  ): CombatBuffDefinition<Key> {
    const key = compoundStatusKey(consumedElement, incomingElement);
    return requireRole(
      this.#compoundStatuses,
      key,
      `compound status '${consumedElement}->${incomingElement}'`,
    );
  }

  private register(
    entry: CombatBuffDefinitionEntry,
    ports: CombatBuffDefinitionCompilerPorts<Key>,
  ): void {
    if (entry.id.length === 0) throw new Error('buff definition entry id must not be empty');
    if (this.#definitions.has(entry.id)) {
      throw new Error(`duplicate buff definition entry '${entry.id}'`);
    }
    const actions = compileLifecycleActions(entry, ports);
    if (actions && entry.lifecycleSequences !== undefined)
      throw new Error(
        `buff '${entry.id}' cannot mix legacy lifecycle actions with ordered lifecycle sequences`,
      );
    const bound = bindBuffDefinition<Key>(
      entry.id,
      resolveCatalogProgram(entry, this.revision),
      bindBuffOperations(ports.resolveLifecycleOperations),
    );
    // 内置异常的生命周期可以由语义动作处理，条件图只用于求值。
    const definition = entry.lifecycleSequences === undefined ? { ...bound, actions } : bound;
    this.#definitions.set(entry.id, definition);
    this.registerRole(entry.role, definition);
    this.registerSpellBurst(entry.spellBurst, entry.id);
  }

  /** 按原生爆发类型查找爆发伤害参数；定义没有该爆发时返回 null。 */
  getSpellBurst(burstType: string): CombatBuffSpellBurstDefinition | null {
    return this.#spellBursts.get(burstType)?.definition ?? null;
  }

  private registerSpellBurst(
    definition: CombatBuffSpellBurstDefinition | undefined,
    buffId: string,
  ): void {
    if (definition === undefined) return;
    const existingBuff = this.#spellBursts.get(definition.burstType)?.buffId;
    if (existingBuff !== undefined) {
      throw new Error(
        `spell burst '${definition.burstType}' is declared by both buffs '${existingBuff}' and '${buffId}'`,
      );
    }
    this.#spellBursts.set(definition.burstType, { buffId, definition });
  }

  private registerRole(
    role: CombatBuffSemanticRole | undefined,
    definition: CombatBuffDefinition<Key>,
  ): void {
    if (role === undefined) return;
    switch (role.kind) {
      case 'elementalAttachment':
        registerUniqueRole(this.#attachments, role.element, definition, role.kind);
        this.#attachmentElements.set(definition, role.element);
        return;
      case 'elementalBurst':
        registerUniqueRole(this.#bursts, role.element, definition, role.kind);
        return;
      case 'compoundStatus': {
        const key = compoundStatusKey(role.consumedElement, role.incomingElement);
        registerUniqueRole(this.#compoundStatuses, key, definition, role.kind);
        return;
      }
    }
  }
}

export function compileCombatBuffDefinitions<Key extends string>(
  document: CombatBuffDefinitionsDocument,
  ports: CombatBuffDefinitionCompilerPorts<Key>,
): CompiledCombatBuffDefinitions<Key> {
  if (document.schemaVersion !== COMBAT_BUFF_DEFINITIONS_SCHEMA_VERSION) {
    throw new Error(
      `unsupported combat buff definition schema version '${document.schemaVersion}'`,
    );
  }
  if (document.revision.length === 0) throw new Error('buff definition revision must not be empty');
  return new CompiledCombatBuffDefinitions(document.revision, document.buffs, ports);
}

function compileLifecycleActions<Key extends string>(
  entry: CombatBuffDefinitionEntry,
  ports: CombatBuffDefinitionCompilerPorts<Key>,
): BuffLifecycleActions<Key> | undefined {
  const actions = entry.actions;
  if (actions === undefined) return undefined;
  const result: Partial<
    Record<keyof CombatBuffDefinitionLifecycleActions, BuffActionHandler<Key>>
  > = {};
  for (const event of ['start', 'trigger', 'enhanceChanged', 'afterEnhance', 'finish'] as const) {
    const handlers = compileDefinitionActionList(entry, event, actions[event], ports);
    if (handlers.length)
      result[event] = buff => {
        for (const handle of handlers) handle(buff);
      };
  }
  return Object.keys(result).length ? result : undefined;
}

type BuffActionHandler<Key extends string> = (buff: CombatBuff<Key>) => void;

function compileDefinitionActionList<Key extends string>(
  entry: CombatBuffDefinitionEntry,
  lifecycle: keyof CombatBuffDefinitionLifecycleActions,
  actions: readonly CombatBuffDefinitionAction[] | undefined,
  ports: CombatBuffDefinitionCompilerPorts<Key>,
): readonly BuffActionHandler<Key>[] {
  return (actions ?? []).map(action => {
    switch (action.kind) {
      case 'modifyBlackboard':
        return buff => modifyBuffBlackboard(buff, action);
      case 'clampBlackboard':
        return buff => clampBuffBlackboard(buff, action);
      case 'refreshAttributeModifierValues':
        return buff => buff.refreshAttributeModifierValues();
      case 'storeAttributeValue': {
        const readAttribute = ports.readAttribute;
        if (readAttribute === undefined) {
          throw new Error(
            `buff '${entry.id}' stores an attribute value without a readAttribute port`,
          );
        }
        return buff => storeBuffAttributeValue(buff, action, readAttribute);
      }
      case 'emitElementalInflictionStarted': {
        if (lifecycle !== 'afterEnhance') {
          throw new Error(
            `buff '${entry.id}' emits elemental-infliction events from unsupported lifecycle '${lifecycle}'`,
          );
        }
        const role = entry.role;
        if (role?.kind !== 'elementalAttachment') {
          throw new Error(
            `buff '${entry.id}' emits elemental-infliction events without an elemental-attachment role`,
          );
        }
        const handler = createElementalAttachmentLifecycleActions(
          role.element,
          ports.emitElementalInflictionStarted,
        ).afterEnhance!;
        return buff => handler(buff, buff.sourceId);
      }
      case 'triggerSpellBurst': {
        const onSpellBurstTriggered = ports.onSpellBurstTriggered;
        if (onSpellBurstTriggered === undefined) {
          throw new Error(
            `buff '${entry.id}' triggers spell burst '${action.burstType}' without an onSpellBurstTriggered port`,
          );
        }
        return buff => {
          onSpellBurstTriggered({
            targetId: buff.owner.ownerId,
            burstType: action.burstType,
            sourceId: buff.sourceId,
            ...(buff.skillCastInfo === null ? {} : { skillCastInfo: buff.skillCastInfo }),
          });
        };
      }
      case 'dealAttackScaledDamage': {
        const onTriggered = ports.onAttackScaledDamageTriggered;
        if (onTriggered === undefined) {
          throw new Error(
            `buff '${entry.id}' deals attack-scaled damage without an onAttackScaledDamageTriggered port`,
          );
        }
        return buff =>
          onTriggered({
            damageType: action.damageType,
            attackScale: resolveBuffBlackboardOperand(buff, action.attackScale),
            tags: action.tags ?? [],
            canCritical: action.canCritical,
            sourceId: buff.sourceId,
            buffId: buff.definition.id,
            skillCastInfo: buff.skillCastInfo ?? undefined,
            buffInstanceId: buff.instanceId,
            buffOwnerId: buff.owner.ownerId,
            sourceActionId: buff.sourceActionId,
          });
      }
      case 'visualOnly':
        // 已确认的纯表现动作（动画/特效/声音/镜头/顿帧等），后端无数值作用。
        return () => undefined;
      case 'simulationNoEffect':
        // 动作身份和固定模型边界保留在定义中；标准木桩没有对应的敌方主动行为状态。
        return () => undefined;
    }
  });
}

function storeBuffAttributeValue<Key extends string>(
  buff: CombatBuff<Key>,
  action: Extract<CombatBuffDefinitionAction, { kind: 'storeAttributeValue' }>,
  readAttribute: NonNullable<CombatBuffDefinitionCompilerPorts<Key>['readAttribute']>,
): void {
  const attributeValue = readAttribute(
    { target: action.target, attribute: action.attribute, stage: action.stage },
    buff,
  );
  // 原生仅在 useFloor 分支读取除数；关闭取整时缺失的 divisor 黑板键不应影响执行。
  const scaledAttribute = action.useFloor
    ? Math.floor(attributeValue / resolveBuffBlackboardOperand(buff, action.divisor))
    : attributeValue;
  const result =
    resolveBuffBlackboardOperand(buff, action.base) +
    scaledAttribute * resolveBuffBlackboardOperand(buff, action.multiplier);
  buff.blackboard.assignDynamic(action.targetKey, result);
  // StoreAttributeValue 写入后会通知当前 Buff，使依赖该黑板键的属性修正立即重建。
  buff.refreshAttributeModifierValues();
}

function modifyBuffBlackboard<Key extends string>(
  buff: CombatBuff<Key>,
  action: Extract<CombatBuffDefinitionAction, { kind: 'modifyBlackboard' }>,
): void {
  const operand = resolveBuffBlackboardOperand(buff, action.value);
  if (action.operation === 'assign') {
    buff.blackboard.assignDynamic(action.targetKey, operand);
    return;
  }
  const snapshot = buff.blackboard.snapshot();
  const current = buff.blackboard.getNumber(action.targetKey);
  if (action.targetKey in snapshot && current === undefined) {
    throw new Error(
      `buff '${buff.definition.id}' blackboard target '${action.targetKey}' is not numeric`,
    );
  }
  buff.blackboard.assignDynamic(action.targetKey, (current ?? 0) + operand);
}

function clampBuffBlackboard<Key extends string>(
  buff: CombatBuff<Key>,
  action: Extract<CombatBuffDefinitionAction, { kind: 'clampBlackboard' }>,
): void {
  const current = buff.blackboard.getNumber(action.targetKey);
  if (current === undefined) {
    throw new Error(
      `buff '${buff.definition.id}' blackboard target '${action.targetKey}' is missing or not numeric`,
    );
  }
  const minimum =
    action.minimum === undefined
      ? Number.NEGATIVE_INFINITY
      : resolveBuffBlackboardOperand(buff, action.minimum);
  const maximum =
    action.maximum === undefined
      ? Number.POSITIVE_INFINITY
      : resolveBuffBlackboardOperand(buff, action.maximum);
  if (minimum > maximum) {
    throw new Error(
      `buff '${buff.definition.id}' blackboard clamp '${action.targetKey}' has minimum ${minimum} above maximum ${maximum}`,
    );
  }
  buff.blackboard.assignDynamic(action.targetKey, Math.min(maximum, Math.max(minimum, current)));
}

function resolveBuffBlackboardOperand<Key extends string>(
  buff: CombatBuff<Key>,
  value: number | { readonly blackboardKey: string },
): number {
  if (typeof value === 'number') return value;
  const operand = buff.blackboard.getNumber(value.blackboardKey);
  if (operand !== undefined) return operand;
  throw new Error(
    `buff '${buff.definition.id}' blackboard value '${value.blackboardKey}' is missing or not numeric`,
  );
}

function compoundStatusKey(
  consumedElement: InflictionElement,
  incomingElement: InflictionElement,
): string {
  return `${consumedElement}->${incomingElement}`;
}

function registerUniqueRole<Key, Attribute extends string>(
  entries: Map<Key, CombatBuffDefinition<Attribute>>,
  key: Key,
  definition: CombatBuffDefinition<Attribute>,
  role: CombatBuffSemanticRole['kind'],
): void {
  const existing = entries.get(key);
  if (existing !== undefined) {
    throw new Error(
      `buff definition role '${role}' is assigned to both '${existing.id}' and '${definition.id}'`,
    );
  }
  entries.set(key, definition);
}

function requireRole<Key, Attribute extends string>(
  entries: ReadonlyMap<Key, CombatBuffDefinition<Attribute>>,
  key: Key,
  label: string,
): CombatBuffDefinition<Attribute> {
  const definition = entries.get(key);
  if (definition === undefined) throw new Error(`buff definition is missing ${label}`);
  return definition;
}
