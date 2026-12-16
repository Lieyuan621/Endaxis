import type { OperationStepData } from '../state/actionState';
import { releaseActionRegistration, requireOperationState } from '../actions/operationStepData';
import type {
  CombatEffectHandlers,
  ConditionFor,
  ConditionHandler,
} from '../actions/combatOperationDispatch';
import type {
  OperationFor,
  ResolvedCombatStepForKind,
  ResolvedCombatStepParameters,
  ResolvedSkillBuffDefinition,
} from '../../compiler/combatProgram';
import type { CompiledTargetQuery } from '../../compiler/compiledGraphData';
import type { GameplayTagPredefine } from '../tags/gameplayTagPredefine';
import {
  PHYSICAL_INFLICTION_TAGS,
  PHYSICAL_INFLICTION_BUFFS,
  PHYSICAL_NO_GUARD_BUFF,
} from '../status/physicalInfliction';
import type { BuffLookupQuery } from '../../../../packages/game-data-contract/src/conditions';
import {
  copyEnemyPartTransferInfo,
  resolveOperationPartTransferInfo,
  RuntimeTargetContext,
} from '../abilities/runtimeTargetContext';
import type {
  BuffSingleTarget,
  ActionBlackboardValue,
} from '../../../../packages/game-data-contract/src/primitives';
import { stringInputExpression, valueInputBlackboardKey } from '../../compiler/compiledGraphData';
import {
  singleTargetList,
  firstRuntimeEntityTarget,
  logicalAbilityEntityRuntimeId,
  runtimeTargetEntityId,
  runtimeTargetFromEntityId,
} from '../../game-data/logicalAbilityEntity';
import type { PhysicalInflictionType, CombatTarget } from '../../game-data/operatorDefinition';
import {
  ELEMENTAL_ATTACHMENT_TAGS,
  NATIVE_ELEMENT_VALUES,
} from '../infliction/elementalInfliction';
import { FORCED_SPELL_STATUS_BUFFS } from '../infliction/forcedSpellStatus';
import type { EventBuffInstance } from '../events/combatAbilityEvent';
import {
  abilityEventSourceId,
  abilityEventTargetId,
  physicalAbilityEvent,
  shieldAbilityEvent,
  skillAbilityEvent,
  type AbilityPhysicalInflictionPayload,
} from '../events/combatAbilityEvent';
import { CHARACTER_INFLICTION_BUFFS } from '../infliction/characterInfliction';
import type { CombatObjectRef } from '../receipt/combatReceipt';
import type {
  ActionValueCalculation,
  ArtsIntensityFactor,
  EnemyPartTransferInfo,
  BuffReference,
  CombatSkillCastInfo,
} from '../state/foundationState';
import type { BuffContainerState, BuffInstanceState } from '../state/instanceState';
import type { BindRestoredSkillAffixObjectReference } from './buffLifecycleSequenceRuntime';
import type {
  CombatBuffAddOptions,
  CombatBuff,
  BuffApplicationHandle,
  CombatBuffContainer,
} from './combatBuffs';
/**
 * 执行技能序列中面向施法者或敌方 Buff 容器的查询与结束操作。
 * 这里只暴露动作需要的最小端口；目标身份到具体容器的映射由战斗装配层决定。
 */
import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import { compareCombatNumbers } from '../../math/combatNumbers.ts';
import {
  resolveActionValueOperand,
  resolveSkillSettingFactor,
  type ActionBlackboard,
} from '../actions/actionBlackboard';
import { operationProducer } from '../receipt/combatObjectIdentity';
import type {
  QueryCombatTargets,
  CombatOperationContext,
  CombatOperationExecutor,
} from '../skills/skillRuntime';
import type { GameplayTag } from '../tags/gameplayTags';
import { buffReferenceKey } from './buffReference';

/** Buff 生命周期解析操作链时的宿主、动作来源与施法身份。 */
export interface BuffLifecycleOperationSource {
  /** Buff 当前实际宿主；队伍 Buff 的生命周期必须相对此实体执行。 */
  readonly ownerId: string;
  /** 动作来源通常为 Buff 创建者；叠层只更换输入目标，点燃使用其动作来源。 */
  readonly sourceId: string;
  /** 创建当前 Buff 定义的 AbilitySystem；不能从宿主、来源或触发施法反推。 */
  readonly definitionOwnerId: string;
  readonly sourceActionId: string;
  /** 普通/叠层回调沿用 Buff 来源施法，点燃使用本次 IgniteAction 的施法身份。 */
  readonly skillCastInfo: CombatSkillCastInfo | null;
}

/** 操作直接作用于既有实例。部分查询目标只提供只读结果，不暴露完整 Buff 实例。 */
export type BuffOperationContainer = Pick<
  CombatBuffContainer<string>,
  | 'countMatching'
  | 'finishMatching'
  | 'matchesEntityTags'
  | 'addEntityTags'
  | 'removeEntityTags'
  | 'resolveHandle'
  | 'bindRestoredRelations'
> &
  Partial<
    Pick<
      CombatBuffContainer<string>,
      | 'ignite'
      | 'releaseHeld'
      | 'dispel'
      | 'currentFiniteShieldValue'
      | 'observeEntityTags'
      | 'configureEntityTagAdded'
    >
  > & {
    findFirstMatching(
      query: BuffLookupQuery,
    ): (BuffApplicationHandle & Pick<CombatBuff<string>, 'blackboard'>) | undefined;
    findMatching(
      query: BuffLookupQuery,
    ): Iterable<Pick<CombatBuff<string>, 'remainingDuration' | 'rawSetRemainingDuration'>>;
    holdByIds(ids: readonly string[]): {
      readonly references?: readonly BuffReference[];
      release(): void;
    };
  };

/** 宿主负责解析定义、绑定事件和创建实例，查询与扣层直接使用它的容器。 */
export interface BuffOperationTarget {
  readonly container: BuffOperationContainer;
  definitionTags?(id: string): readonly GameplayTag[] | undefined;
  /** 有状态容器必须暴露实际数据；仅供查询的外部端口可能尚未接入，不可用于完整恢复。 */
  readonly runtimeState?: BuffContainerState;
  /** 此端口所属的稳定战斗实体身份，用于原生动作显式指定 Buff 来源时传递来源。 */
  readonly ownerId: string;
  /** 从候选容器数据重建实例对象；只绑定当前容器，跨容器关系留给下一阶段。 */
  bindRestoredDefinitionInstances?(
    resolveDefinition: (
      id: string,
      definitionOwnerId: string,
    ) => ResolvedSkillBuffDefinition | undefined,
    resolveOptions?: (state: BuffInstanceState<string>) => CombatBuffAddOptions | undefined,
  ): void;
  /** 只读原生属性值；技能费用等非 Buff 操作不得反向持有具体容器。 */
  getAttributeValue?(attribute: string): number;
  pushRawAttributeOverride?(attribute: string, value: number): number;
  popRawAttributeOverride?(attribute: string, token: number): void;
  /** 只绑定当前分支的属性变化，不重放恢复前的变化。 */
  bindAttributeChangeObserver?(
    attribute: string,
    observer: (value: number, previous: number) => void,
  ): void;
  /** 根据已解析定义的 applyTags 选择实际接收者；查询和结束操作不随之转发。 */
  configureBuffApplicationRecipient?(
    resolve: (applyTags: readonly GameplayTag[]) => BuffOperationTarget | undefined,
  ): void;
  configureSourceEntityBlackboard?(
    resolve: (sourceId: string) => ActionBlackboard | undefined,
  ): void;
  /** 支持内联生命周期行为的目标由场景装配根配置；普通查询目标可以不实现。 */
  configureLifecycleOperations?(
    resolveOperations: (source: BuffLifecycleOperationSource) => CombatOperationExecutor,
  ): void;
  /** 场景装配根把成功施加事实接入全场语义事件中心。 */
  configureBuffConsumedObserver?(observer: (event: BuffConsumedEvent) => void): void;
  configureBuffAbsorbedObserver?(observer: (event: BuffConsumedEvent) => void): void;
  /** 完整对象目录建立后，为保存的 SkillAffix 实体与 Buff 引用提供当前分支绑定。 */
  configureRestoredSkillAffixObjectReferenceBinder?(
    bind: BindRestoredSkillAffixObjectReference,
  ): void;
  /** 按保存编号接回本目标中一个 Buff 的回收处理函数。 */
  bindRestoredBuffRecycleCallback?(
    reference: BuffReference,
    registrationId: number,
    callback: () => void,
  ): { dispose(): void };
  apply?(request: BuffApplicationRequest): boolean;
  applyScoped?(request: BuffApplicationRequest): BuffApplicationHandle | null;
}

export interface BuffAppliedEvent {
  readonly partTransferInfo?: EnemyPartTransferInfo;
  /** 本次物理异常输入；即便实际只施加破防，也保留动作类型供展示。 */
  readonly physicalInflictionType?: PhysicalInflictionType;
  readonly producedBy?: CombatObjectRef;
  readonly targetId: string;
  readonly buffId: string;
  readonly sourceId: string;
  readonly buffTags: readonly GameplayTag[];
  /** AddBuffContext 使用本次施加请求的来源，不能从接收者/监听器反推。 */
  readonly skillCastInfo?: CombatSkillCastInfo | null;
  /** 原生 AddBuffContext.isExtra；供 Buff 添加事件条件读取。 */
  readonly isExtra?: boolean;
  /** 仅供展示投影读取；不会改变 Buff 容器的实际寿命。 */
  readonly iconDurationSourceTargetId?: string;
}

export interface BuffConsumedEvent {
  readonly buff: EventBuffInstance | null;
  readonly skillCastInfo?: CombatSkillCastInfo | null;
  readonly sourceOperatorId: string;
  readonly targetId: string;
  readonly buffId: string;
  readonly layers: number;
  readonly buffTags: readonly GameplayTag[];
  readonly blackboardValues: Readonly<Record<string, string | number | null>>;
}

/** 由有状态动作精确持有的 Buff 实例，不按 ID 误删其他来源实例。 */
export type { BuffApplicationHandle } from './combatBuffs';

/** 定义身份与本次施加覆盖值已经分离求值后的运行时请求。 */
export interface BuffApplicationRequest extends CombatBuffAddOptions {
  readonly physicalInflictionType?: BuffAppliedEvent['physicalInflictionType'];
  readonly buffId: string;
  /** 缺少表示旧式外部定义引用；内联技能步骤必须携带。 */
  readonly definition?: ResolvedSkillBuffDefinition;
  readonly sourceId: string;
  readonly blackboardValues: Readonly<Record<string, ActionBlackboardValue>>;
  readonly isExtra?: boolean;
  /** 已在执行点解析为稳定实例身份的原生图标倒计时来源。 */
  readonly iconDurationSourceTargetId?: string;
}

export interface BuffOperationDependencies {
  readonly physicalTagPredefine?: GameplayTagPredefine;
  readonly areaInteraction?: {
    parameters: ResolvedCombatStepParameters['aura'];
    activeChanged(context: CombatOperationContext, active: boolean): void;
    targets(context: CombatOperationContext, opening: boolean): readonly RuntimeTargetRef[];
  };
  readonly queryTargets?: QueryCombatTargets;
  readonly publishBuffConsumeEvent?: (event: BuffConsumedEvent) => void;
  readonly triggerCharacterInflictionEvent?: (
    ownerId: string,
    sourceId: string,
    event:
      | ResolvedCombatStepParameters['triggerCharacterInflictionEvent']['event']
      | 'beforeTakeSpellInfliction',
    element: ResolvedCombatStepParameters['triggerCharacterInflictionEvent']['element'],
  ) => void;
  readonly isCharacterTarget?: (id: string) => boolean;
  readonly sourceId: string;
  /** 当前操作链解析 Buff/能力实体定义所使用的干员。 */
  readonly definitionOwnerId?: string;
  readonly sourceActionId?: string;
  readonly resolveTarget: (target: CombatTarget | 'controlledOperator') => BuffOperationTarget;
  /** 向部位施加需要归属本体的 Buff 或物理异常时，按部位配置选择宿主。 */
  readonly resolvePartBuffSource?: (target: RuntimeTargetRef) => RuntimeTargetRef;
  readonly resolveCurrentAbilityEntityTarget?: (target: RuntimeTargetRef) => BuffOperationTarget;
  /** 把动作所属能力实体的同名 TimedMarker 解析为本次实例的稳定展示时钟身份。 */
  readonly resolveAbilityEntityTimedMarkerSource?: (
    target: RuntimeTargetRef,
    markerId: string,
  ) => string | undefined;
  /** Ability 事件响应中把原生 Target 解析为事件载荷的真实 targetId。 */
  readonly resolveEventTarget?: (targetId: string) => BuffOperationTarget;
  /** CreateBuff 锁定实体句柄时检查是否已回收；死亡标记不代表句柄失效。 */
  readonly isEntityAvailable?: (target: RuntimeTargetRef) => boolean;
  /** 解析既有实例引用；已回收返回空，不要求其宿主仍可作为新动作目标。 */
  readonly resolveBuffReference?: (reference: BuffReference) => BuffApplicationHandle | undefined;
  /** 从当前动作所属干员、原始技能等级对应的附属对象表解析定义。 */
  readonly resolveBuffDefinition?: (buffId: string) => ResolvedSkillBuffDefinition | undefined;
  readonly onPhysicalInflictionApplied?: (event: AbilityPhysicalInflictionPayload) => void;
  readonly onBeforeOutputPhysicalInfliction?: (event: AbilityPhysicalInflictionPayload) => void;
  readonly targetTypes?: ConditionHandler<'targets'>;
  readonly knockDown?: CombatEffectHandlers['knockDown'];
  readonly readProcessingSkillCastId?: (ownerId: string) => number | undefined;
}

export interface AuraInfluenceOperations {
  activeChanged?: (
    parameters: ResolvedCombatStepParameters['aura'],
    context: CombatOperationContext,
    active: boolean,
  ) => void;
  targets(
    parameters: ResolvedCombatStepParameters['aura'],
    context: CombatOperationContext,
    opening: boolean,
  ): readonly RuntimeTargetRef[];
  apply(
    parameters: ResolvedCombatStepParameters['aura'],
    target: RuntimeTargetRef,
    context: CombatOperationContext,
  ): BuffReference[];
  finish(references: readonly BuffReference[]): void;
}

function readBuffCount(
  target: BuffOperationTarget | undefined,
  query: BuffLookupQuery,
  mode: ResolvedCombatStepParameters['readBuffStackCount']['countType'],
  skillCastId: number | undefined,
): number {
  if (!target) return 0;
  if (mode === 'instance' && skillCastId !== undefined)
    throw new Error('readBuffStackCount instance mode does not support sameSourceSkillCast');
  const { container } = target;
  if (query.kind === 'tag' || query.buffIds.length === 1)
    return container.countMatching(query, mode, skillCastId);
  // Save 按 ID 逐项相加。重复 ID 也重复计入，与条件判断按命中实例统计的规则不同。
  return query.buffIds.reduce(
    (sum, id) => sum + container.countMatching({ kind: 'id', buffIds: [id] }, mode, skillCastId),
    0,
  );
}

function adjustedDuration(
  current: number,
  operation: 'assign' | 'add' | 'multiply',
  value: number,
) {
  return Math.max(
    0,
    operation === 'assign' ? value : operation === 'add' ? current + value : current * value,
  );
}

const CAUGHT_TAG: GameplayTag = 'Status/Immobilized/BeCaught';

export class BuffOperationExecutor {
  constructor(readonly dependencies: BuffOperationDependencies) {}
  #normalSkillRestriction(normalOnly: boolean, context?: CombatOperationContext) {
    const owner = context?.actionOwnerId;
    if (!owner || !this.dependencies.resolveEventTarget)
      throw new Error('normal-skill restriction requires owner and action state');
    const tag: GameplayTag = normalOnly
      ? 'Status/DisableNormalSkillExceptForAdditional/WithUI'
      : 'Status/DisableNormalSkill/WithUI';
    return { container: this.dependencies.resolveEventTarget(owner).container, tag };
  }

  readonly ownerTagQuery: NonNullable<CombatOperationExecutor['ownerTagQuery']> = context => {
    const owner = context.actionOwnerId;
    const target =
      owner === undefined ? undefined : this.dependencies.resolveEventTarget?.(owner)?.container;
    if (!target?.observeEntityTags)
      throw new Error('tag listener requires an observable action owner');
    return {
      observe: changed => target.observeEntityTags!(changed),
      matches: parameters => target.matchesEntityTags(parameters.tags, parameters.tagQueryType),
    };
  };

  readonly aura: AuraInfluenceOperations = {
    activeChanged: (parameters, context, active) => {
      const interaction = this.dependencies.areaInteraction;
      if (interaction?.parameters === parameters) interaction.activeChanged(context, active);
    },
    targets: (parameters, context, opening) => {
      const interaction = this.dependencies.areaInteraction;
      if (interaction?.parameters === parameters) return interaction.targets(context, opening);
      if (this.dependencies.queryTargets === undefined)
        throw new Error('Aura requires an action target query context');
      const targets = this.dependencies.queryTargets(parameters.targets, context);
      // 位置标记不接收 Buff。常规目标组只读，直接沿用查询结果。
      return targets.some(target => target.kind === 'spatialPoint')
        ? targets.filter(target => target.kind !== 'spatialPoint')
        : targets;
    },
    apply: (parameters, target, context) => {
      const receiver = this.#resolveContextTarget(target);
      if (!receiver.applyScoped) throw new Error('Aura requires a scoped Buff receiver');
      const references: BuffReference[] = [];
      for (const entry of parameters.buffs) {
        const source = this.#resolveCreationSource(parameters, context);
        if (source === undefined) continue;
        const handle = receiver.applyScoped(
          this.#createBuffRequest(parameters, entry, context, source),
        );
        if (handle !== null) references.push(handle.reference);
      }
      return references;
    },
    finish: references => {
      for (let index = references.length - 1; index >= 0; index--)
        this.#resolveActionBuff(references[index]!)?.finish('other');
    },
  };

  #applyPhysicalInfliction(
    parameters: Exclude<
      ResolvedCombatStepParameters['applyPhysicalInfliction'],
      { type: 'knockDown' }
    >,
    sourceId: string,
    target: BuffOperationTarget,
    context: CombatOperationContext,
  ): void {
    if (target.apply === undefined)
      throw new Error(
        `physical infliction target '${target.ownerId}' does not support Buff application`,
      );
    const noGuardCount = target.container.countMatching({
      kind: 'id',
      buffIds: [PHYSICAL_NO_GUARD_BUFF],
    });
    const hasNoGuard = noGuardCount > 0;
    const entersPhysicalInfliction =
      hasNoGuard || (parameters.type === 'airborne' && parameters.force);
    const crushBlackboardValues: Readonly<Record<string, number>> =
      hasNoGuard && parameters.type === 'crush'
        ? (() => {
            const values: Record<string, number> = {};
            const multiplier = resolveActionValueOperand(
              parameters.damageMultiplier,
              context.blackboard,
            );
            if (Math.abs(multiplier - 1) > 1e-5) {
              values.dmg_multiplier = multiplier;
            }
            if (parameters.ignoreHitEffect) {
              values.ignore_hit_effect = 1;
            }
            return values;
          })()
        : {};
    if (entersPhysicalInfliction) {
      const predefine = this.dependencies.physicalTagPredefine;
      if (predefine === undefined)
        throw new Error('physical infliction requires native tag admission');
      if (!predefine.canAddTag(target.container, PHYSICAL_INFLICTION_TAGS[parameters.type])) return;
      this.dependencies.onBeforeOutputPhysicalInfliction?.({
        sourceId: sourceId,
        targetId: target.ownerId,
        type: parameters.type,
        isExtra: parameters.isExtra,
        skillCastInfo: context.skillCastInfo,
        ...(context.attachBuffToCurrentSkill === undefined
          ? {}
          : { attachBuffToCurrentSkill: context.attachBuffToCurrentSkill }),
      });
    }
    const request: BuffApplicationRequest = !entersPhysicalInfliction
      ? {
          buffId: PHYSICAL_NO_GUARD_BUFF,
          sourceId: sourceId,
          ...(this.dependencies.sourceActionId === undefined
            ? {}
            : { sourceActionId: this.dependencies.sourceActionId }),
          blackboardValues: {},
          skillCastInfo: context.skillCastInfo,
        }
      : parameters.type === 'crush'
        ? {
            buffId: PHYSICAL_INFLICTION_BUFFS.crush,
            sourceId: sourceId,
            ...(this.dependencies.sourceActionId === undefined
              ? {}
              : { sourceActionId: this.dependencies.sourceActionId }),
            blackboardValues: crushBlackboardValues,
            skillCastInfo: context.skillCastInfo,
          }
        : parameters.type === 'fracture'
          ? {
              buffId: PHYSICAL_INFLICTION_BUFFS.fracture,
              sourceId: sourceId,
              ...(this.dependencies.sourceActionId === undefined
                ? {}
                : { sourceActionId: this.dependencies.sourceActionId }),
              blackboardValues: {},
              skillCastInfo: context.skillCastInfo,
            }
          : {
              buffId: PHYSICAL_INFLICTION_BUFFS.airborne,
              sourceId: sourceId,
              ...(this.dependencies.sourceActionId === undefined
                ? {}
                : { sourceActionId: this.dependencies.sourceActionId }),
              blackboardValues: {},
              skillCastInfo: context.skillCastInfo,
            };
    const definition = this.dependencies.resolveBuffDefinition?.(request.buffId);
    if (definition === undefined)
      throw new Error(
        `physical infliction Buff '${request.buffId}' is missing from the definition repository`,
      );
    target.apply({
      ...request,
      isExtra: entersPhysicalInfliction && parameters.isExtra,
      definition,
      definitionOwnerId: this.dependencies.definitionOwnerId ?? this.dependencies.sourceId,
      physicalInflictionType: parameters.type,
      producedBy: operationProducer(context, {
        ownerId: sourceId,
        actionId: this.dependencies.sourceActionId,
      }),
    });
    if (entersPhysicalInfliction) {
      this.dependencies.onPhysicalInflictionApplied?.({
        sourceId: sourceId,
        targetId: target.ownerId,
        type: parameters.type,
        isExtra: parameters.isExtra,
        skillCastInfo: context.skillCastInfo,
        ...(context.attachBuffToCurrentSkill === undefined
          ? {}
          : { attachBuffToCurrentSkill: context.attachBuffToCurrentSkill }),
      });
    }
  }

  #matchesPhysicalTarget(
    condition: ConditionFor<'targets'>,
    context: CombatOperationContext,
  ): boolean {
    if (!this.dependencies.targetTypes)
      throw new Error('physical infliction requires target type queries');
    return this.dependencies.targetTypes.evaluate(condition, context);
  }

  execute(
    step: OperationFor<'buffs'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'boneAttach') {
      const state = requireOperationState(data, step.kind);
      const query = this.dependencies.queryTargets;
      const resolve = this.dependencies.resolveEventTarget;
      if (!context || !query || !resolve)
        throw new Error('bone attachment requires target queries and action state');
      if (state.targetId !== null) return true;
      // 原生挂接持有单个目标与挂点来源，缺少任一对象则不建立控制。
      const selected = query(step.parameters.target, context)[0];
      const anchor = query(step.parameters.anchor, context)[0];
      if (!selected || !anchor) return false;
      const id = runtimeTargetEntityId(selected);
      if (id === undefined) return false;
      const target = resolve(id);
      state.targetId = id;
      target.container.addEntityTags([CAUGHT_TAG]);
      return true;
    }
    if (step.kind === 'disableNormalSkill') {
      const state = requireOperationState(data, step.kind);
      const { container, tag } = this.#normalSkillRestriction(step.parameters.normalOnly, context);
      container.addEntityTags([tag]);
      state.applications += 1;
      return true;
    }
    if (step.kind === 'triggerBuffConsumeEvent') {
      const { queryTargets, publishBuffConsumeEvent } = this.dependencies;
      if (!context || !queryTargets || !publishBuffConsumeEvent)
        throw new Error('Buff consumption event requires target queries and an event publisher');
      const layers = Math.trunc(
        resolveActionValueOperand(step.parameters.layers, context.blackboard),
      );
      if (layers <= 0) return false;
      const source = firstRuntimeEntityTarget(queryTargets(step.parameters.source, context));
      const owner = firstRuntimeEntityTarget(queryTargets(step.parameters.owner, context));
      if (!source || !owner) return false;
      const buffId = step.parameters.buffId;
      const target = this.#resolveContextTarget(owner);
      const definition = this.dependencies.resolveBuffDefinition?.(buffId);
      const tags = definition ? (definition.applyTags ?? []) : target.definitionTags?.(buffId);
      if (!tags) throw new Error('missing consumed Buff definition: ' + buffId);
      publishBuffConsumeEvent({
        buff: null,
        sourceOperatorId: runtimeTargetEntityId(source),
        targetId: target.ownerId,
        buffId,
        layers,
        buffTags: tags,
        blackboardValues: {},
        skillCastInfo: context.skillCastInfo,
      });
      return true;
    }
    if (step.kind === 'triggerCharacterInflictionEvent') {
      const ownerId = context?.actionOwnerId ?? context?.buffOwnerId ?? this.dependencies.sourceId;
      // 只转发身份，来源（例如已回收的投射物）不必仍有活动容器。
      const { eventSource, event, element } = step.parameters;
      const sourceId =
        eventSource === 'eventSource' || eventSource === 'buffSource' || eventSource === 'buffOwner'
          ? this.#contextEntityId(eventSource, context)
          : this.#resolveSingleTarget(eventSource, context).ownerId;
      const emit = this.dependencies.triggerCharacterInflictionEvent;
      if (emit === undefined)
        throw new Error('character infliction event publisher is not configured');
      emit(ownerId, sourceId, event, element);
      return true;
    }
    if (step.kind === 'applyCharacterInfliction') {
      if (context === undefined) throw new Error('character infliction requires an action context');
      const source = this.#resolveCreationSource(step.parameters, context);
      if (source === undefined) return false;
      const query = this.dependencies.queryTargets;
      if (query === undefined) throw new Error('character infliction requires target queries');
      const isCharacter = this.dependencies.isCharacterTarget;
      if (isCharacter === undefined)
        throw new Error('character infliction requires an entity type resolver');
      const nativeElement = (
        { heat: 'Fire', electric: 'Pulse', cryo: 'Cryst', nature: 'Natural' } as const
      )[step.parameters.element];
      const ids = CHARACTER_INFLICTION_BUFFS[nativeElement];
      for (const selected of query(step.parameters.target, context)) {
        const id = runtimeTargetEntityId(selected);
        if (id === undefined || !isCharacter(id)) continue;
        const target = this.#resolveContextTarget(selected);
        if (
          !step.parameters.ignoreWeakImmune &&
          target.container.matchesEntityTags(
            [`Immune/SpellInflictOnChar/${nativeElement}InflictOnChar/Weak`],
            'hasAny',
          )
        )
          continue;
        if (!step.parameters.directToTriggered) {
          const emit = this.dependencies.triggerCharacterInflictionEvent;
          if (emit === undefined) throw new Error('character infliction requires its Before event');
          emit(
            target.ownerId,
            source.ownerId,
            'beforeTakeSpellInfliction',
            step.parameters.element,
          );
        }
        const buffId = ids[step.parameters.directToTriggered ? 1 : 0]!;
        const definition = this.dependencies.resolveBuffDefinition?.(buffId);
        if (definition === undefined)
          throw new Error(`missing character infliction Buff '${buffId}'`);
        if (
          !step.parameters.directToTriggered &&
          !step.parameters.ignoreAddingCooldown &&
          definition.addingCooldownSeconds !== undefined
        ) {
          if (target.runtimeState === undefined)
            throw new Error('character infliction requires Buff cooldown state');
          if (
            target.runtimeState.addingCooldowns
              .get(definition.stackingKey ?? buffId)
              ?.some(value => value > 0.00001)
          )
            continue;
        }
        if (step.parameters.directToTriggered)
          target.container.finishMatching(
            { kind: 'id', buffIds: [ids[0]!] },
            { reason: 'ignite', sourceId: source.ownerId, skillCastInfo: null },
          );
        const count = step.parameters.directToTriggered
          ? 1
          : Math.trunc(resolveActionValueOperand(step.parameters.count, context.blackboard));
        if (target.apply === undefined)
          throw new Error('character infliction target cannot receive Buffs');
        for (let index = 0; index < count; index++)
          target.apply({
            buffId,
            definition,
            sourceId: source.ownerId,
            definitionOwnerId: this.dependencies.definitionOwnerId ?? this.dependencies.sourceId,
            sourceActionId: this.dependencies.sourceActionId,
            blackboardValues: {},
            ...(context.skillCastInfo === undefined
              ? {}
              : { skillCastInfo: context.skillCastInfo }),
            producedBy: operationProducer(context, {
              ownerId: this.dependencies.sourceId,
              actionId: this.dependencies.sourceActionId ?? buffId,
            }),
          });
      }
      return true;
    }
    if (step.kind === 'storeShieldValue') {
      if (context === undefined)
        throw new Error('storeShieldValue requires a combat operation context');
      if (this.dependencies.queryTargets === undefined)
        throw new Error('storeShieldValue requires target queries');
      const selected = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(step.parameters.target, context),
      );
      const ownerId = selected === undefined ? undefined : runtimeTargetEntityId(selected);
      if (ownerId === undefined) return true;
      const resolve = this.dependencies.resolveEventTarget;
      if (resolve === undefined)
        throw new Error('storeShieldValue requires an entity target resolver');
      const target = resolve(ownerId);
      let value: number;
      if (step.parameters.value === 'current') {
        const current = target.container.currentFiniteShieldValue;
        if (current === undefined) throw new Error('storeShieldValue target has no shield reader');
        value = current;
      } else {
        const shield = shieldAbilityEvent(context?.event);
        if (shield === undefined) return true;
        value = shield.payload.gainedValue;
      }
      context.blackboard.assignDynamic(step.parameters.outputKey, value);
      return true;
    }
    if (step.kind === 'skillAffix') {
      const state = requireOperationState(data, step.kind);
      if (state.registrationId !== null) throw new Error('SkillAffix action is already active');
      if (context?.bindCurrentBuffSkillAffix === undefined || context.buffOwnerId === undefined)
        return false;
      if (this.dependencies.readProcessingSkillCastId === undefined)
        throw new Error('SkillAffix requires a processing-skill resolver');
      const id = this.dependencies.readProcessingSkillCastId(context.buffOwnerId);
      if (id === undefined) return false;
      state.registrationId = context.bindCurrentBuffSkillAffix(id);
      return true;
    }
    if (step.kind === 'forceSpellStatus') {
      if (context === undefined) throw new Error('forceSpellStatus requires an action context');
      let sourceId = context.actionSourceId ?? context.buffSourceId ?? this.dependencies.sourceId;
      if (step.parameters.source !== undefined) {
        if (!this.dependencies.queryTargets)
          throw new Error('forceSpellStatus requires target queries');
        const source = firstRuntimeEntityTarget(
          this.dependencies.queryTargets(step.parameters.source, context),
        );
        const id = source && runtimeTargetEntityId(source);
        if (id === undefined) return false;
        sourceId = id;
      }
      const buffId = FORCED_SPELL_STATUS_BUFFS[step.parameters.element];
      const definition = this.dependencies.resolveBuffDefinition?.(buffId);
      if (definition === undefined)
        throw new Error(
          `forceSpellStatus requires Buff definition '${buffId}' and an application target`,
        );
      // 原生三个 BlackboardInt 在消费之前求值；消费回调不能改变本次已确定的参数。
      const layers = Math.trunc(
        resolveActionValueOperand(step.parameters.consumedLayers, context.blackboard),
      );
      const count = Math.trunc(
        resolveActionValueOperand(step.parameters.count, context.blackboard),
      );
      // 数值与解释来源一起快照，避免消费附着触发的回调覆盖来源变量。
      const blackboardValueCalculations: NonNullable<
        BuffApplicationRequest['blackboardValueCalculations']
      > = Object.fromEntries(
        Object.entries({
          consumed_layer: step.parameters.consumedLayers,
          count: step.parameters.count,
        }).flatMap(([key, input]) => {
          const sourceKey = valueInputBlackboardKey(input);
          const calculation =
            sourceKey === undefined ? undefined : context.blackboard.getValueCalculation(sourceKey);
          return calculation === undefined ? [] : [[key, calculation]];
        }),
      );
      const attachment: BuffLookupQuery = {
        kind: 'tag',
        buffTags: [ELEMENTAL_ATTACHMENT_TAGS[step.parameters.consumedElement]],
        tagQueryType: 'hasAny',
      };
      if (typeof step.parameters.target !== 'string' && !this.dependencies.queryTargets)
        throw new Error('forceSpellStatus requires target queries');
      const targets =
        typeof step.parameters.target === 'string'
          ? [this.dependencies.resolveTarget(step.parameters.target)]
          : this.dependencies.queryTargets!(step.parameters.target, context)
              .filter(target => target.kind !== 'spatialPoint')
              .map(target =>
                this.#resolveContextTarget(
                  this.dependencies.resolvePartBuffSource?.(target) ?? target,
                ),
              );
      for (const target of targets) {
        if (!target.apply) throw new Error('forceSpellStatus requires an application target');
        if (layers > 0) {
          // 层数不足只跳过本目标，原生动作本身仍返回成功。
          if (target.container.countMatching(attachment) < layers) continue;
          target.container.finishMatching(attachment, {
            count: layers,
            reason: 'early',
            sourceId,
            skillCastInfo: context.skillCastInfo ?? null,
          });
        }
        target.apply({
          buffId,
          definition,
          definitionOwnerId: this.dependencies.definitionOwnerId,
          sourceId,
          sourceActionId: this.dependencies.sourceActionId,
          producedBy: operationProducer(context, {
            ownerId: this.dependencies.sourceId,
            actionId: this.dependencies.sourceActionId,
          }),
          blackboardValues: {
            consumed_type: NATIVE_ELEMENT_VALUES[step.parameters.consumedElement],
            consumed_layer: layers,
            count,
          },
          ...(Object.keys(blackboardValueCalculations).length === 0
            ? {}
            : { blackboardValueCalculations }),
          skillCastInfo: context.skillCastInfo,
          isExtra: step.parameters.isExtra,
        });
      }
      return true;
    }
    if (step.kind === 'applyPhysicalInfliction') {
      if (step.parameters.type === 'knockDown') {
        if (!this.dependencies.knockDown) throw new Error('knock-down handler is not configured');
        return this.dependencies.knockDown.execute(step, context);
      }
      if (context === undefined || this.dependencies.queryTargets === undefined)
        throw new Error('physical infliction requires an action target query context');
      const source = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(step.parameters.source, context),
      );
      const sourceId = source === undefined ? undefined : runtimeTargetEntityId(source);
      if (sourceId === undefined) return false;
      const targets = this.dependencies.queryTargets(step.parameters.target, context);
      if (!(step.parameters.type === 'airborne' && step.parameters.targetFilter === 'skipAll')) {
        for (const receiver of targets) {
          if (runtimeTargetEntityId(receiver) === undefined) continue;
          const normalized = this.dependencies.resolvePartBuffSource?.(receiver) ?? receiver;
          if (step.parameters.type !== 'airborne' && normalized.kind !== 'enemy') {
            if (
              normalized.kind !== 'abilityEntity' ||
              !this.#matchesPhysicalTarget(
                {
                  kind: 'targetObjectTypeMatch',
                  target: { kind: 'inputTarget' },
                  objectTypes: ['enemy'],
                },
                { ...context, actionInputTargets: singleTargetList(normalized) },
              )
            )
              continue;
          }
          const target = this.#resolveContextTarget(normalized);
          this.#applyPhysicalInfliction(step.parameters, sourceId, target, context);
        }
      }
      return step.parameters.type === 'airborne'
        ? step.parameters.returnWhen === 'always'
        : targets.length > 0;
    }

    if (step.kind === 'applyBuff') {
      if ('definition' in step.parameters)
        throw new Error('applyBuff must reference an owner Buff definition');
      const attachToSkill = step.parameters.lifetimeOwner === 'currentCastSkill';
      const attachBuff =
        context?.event === undefined
          ? undefined
          : (physicalAbilityEvent(context.event)?.payload.attachBuffToCurrentSkill ??
            skillAbilityEvent(context.event)?.payload.attachBuffToCurrentSkill);
      if (context === undefined || this.dependencies.queryTargets === undefined)
        throw new Error('applyBuff requires an action target query context');
      const receivers = [...this.dependencies.queryTargets(step.parameters.targets, context)];
      const finishByAction = step.parameters.finishByAction === true;
      const asChildBuff = step.parameters.asChildBuff === true;
      const addOwnerChild =
        context.addCurrentBuffChild ??
        context.addAbilityChildBuff ??
        context.attachBuffToCurrentSkill;
      if (asChildBuff && addOwnerChild === undefined) {
        throw new Error('asChildBuff applyBuff requires a Buff, Ability, or Skill owner context');
      }
      const count =
        step.parameters.count === undefined
          ? 1
          : resolveActionValueOperand(step.parameters.count, context.blackboard);
      // CreateBuffAction.FillSkillCastInfo 读取动作环境，事件来源只供事件条件读取。
      if (!Number.isFinite(count)) throw new RangeError('applyBuff count must be finite');
      // CreateBuffAction 每次实际施加都读 ID 和参数；前一个子 Buff 启动后可以改变后续读取值。
      const actionBuffs = finishByAction ? requireOperationState(data, step.kind) : undefined;
      if (actionBuffs?.active) {
        throw new Error('action-duration applyBuff step is already active');
      }
      const scoped: BuffReference[] | undefined = finishByAction ? [] : undefined;
      // 原生用从 0 开始的整数计数器与 float 次数比较，正小数因此会多执行一次。
      for (const receiver of receivers) {
        // 前一个接收者的同步回调可能回收后一个实体，不能提前解析整组容器。
        if (
          runtimeTargetEntityId(receiver) === undefined ||
          this.dependencies.isEntityAvailable?.(receiver) === false
        )
          continue;
        const target = this.#resolveContextTarget(receiver);
        if (finishByAction || asChildBuff || attachToSkill) {
          if (target.applyScoped === undefined)
            throw new Error('applyBuff requires a scoped Buff application port');
        } else if (target.apply === undefined) {
          throw new Error('applyBuff requires a Buff application port');
        }
        // CreateBuffAction 在接收者循环内解析一次来源；空来源跳过该接收者，不读取 Buff ID 或赋值。
        const source = this.#resolveCreationSource(step.parameters, context);
        if (source === undefined) continue;
        for (let repetition = 0; repetition < count; repetition += 1) {
          for (const entry of step.parameters.buffs) {
            const request = this.#createBuffRequest(step.parameters, entry, context, source);
            if (finishByAction || asChildBuff || attachToSkill) {
              const handle = target.applyScoped!(request);
              if (handle !== null) {
                scoped?.push(handle.reference);
                if (asChildBuff) addOwnerChild!(handle);
                if (attachToSkill) {
                  // 原生派生钩子只对创建成功的实例读取 CastSkillContext。
                  if (attachBuff === undefined) {
                    throw new Error(
                      'currentCastSkill Buff lifetime requires a native CastSkillContext attachment port',
                    );
                  }
                  attachBuff(handle);
                }
              }
            } else {
              target.apply!(request);
            }
          }
        }
      }
      if (actionBuffs && scoped) {
        actionBuffs.references.length = 0;
        for (const reference of scoped) actionBuffs.references.push(reference);
        actionBuffs.active = true;
      }
      return true;
    }

    if (step.kind === 'readBuffBlackboard') {
      if (context === undefined) {
        throw new Error('readBuffBlackboard requires a combat operation context');
      }
      const target = this.#resolveBuffReadTarget(step.parameters.target, context);
      if (!target) return false;
      const buff = target.container.findFirstMatching(step.parameters.query);
      if (buff === undefined) return false;

      copyBuffNumber(context.blackboard, buff.blackboard, step.parameters);
      return true;
    }

    if (step.kind === 'readEventBuffBlackboard') {
      if (context === undefined)
        throw new Error('readEventBuffBlackboard requires an action context');
      // 当前转换仅准入 GetTargetBuffBBAdvanced(Target, Context)。不能以事件 targetId
      // 替代 Sequence 传入的 TargetHandle；目标为空时原生先返回失败。
      if (context.actionInputTargets?.[0] === undefined) return false;
      const event = context.event;
      if (
        event === undefined ||
        (event.event !== 'outputBuff' &&
          event.event !== 'buffConsumed' &&
          event.event !== 'buffAbsorbed' &&
          event.event !== 'buffAbsorbedFrameEnd' &&
          event.event !== 'buffConsumedFrameEnd' &&
          event.event !== 'finishedBuff' &&
          event.event !== 'buffEndsEarly')
      ) {
        return false;
      }
      if (event.payload.buff === null) return false;
      copyBuffNumber(context.blackboard, event.payload.buff.blackboard, step.parameters);
      return true;
    }

    if (step.kind === 'readBuffRemainingDuration') {
      if (context === undefined || this.dependencies.queryTargets === undefined)
        throw new Error('Buff lifetime query requires an action target resolver');
      const selected = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(step.parameters.target, context),
      );
      let remaining = 0;
      if (selected !== undefined) {
        const target = this.#resolveContextTarget(selected);
        if (step.parameters.query.kind === 'environment') {
          if (target.ownerId === context.buffOwnerId)
            remaining = context.getCurrentBuffRemainingDuration?.() ?? 0;
        } else {
          for (const buff of target.container.findMatching(step.parameters.query)) {
            if (buff.remainingDuration != null) remaining = buff.remainingDuration;
          }
        }
      }
      // 原生只在差值超过容差时写回，避免触发无变化的变量更新。
      if (
        Math.abs((context.blackboard.getNumber(step.parameters.outputKey) ?? 0) - remaining) > 1e-5
      )
        context.blackboard.assignDynamic(step.parameters.outputKey, remaining);
      return true;
    }

    if (step.kind === 'setBuffRemainingDuration') {
      if (context === undefined)
        throw new Error('Buff duration mutation requires an action context');
      if (this.dependencies.queryTargets === undefined)
        throw new Error('Buff duration mutation requires an action target resolver');
      const selected = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(step.parameters.target, context),
      );
      if (selected === undefined || runtimeTargetEntityId(selected) === undefined) return true;
      const target = this.#resolveContextTarget(selected);
      const { query, operation, value } = step.parameters;
      const operand = resolveActionValueOperand(value, context.blackboard);
      for (const buff of target.container.findMatching(query)) {
        if (buff.remainingDuration !== null)
          buff.rawSetRemainingDuration(
            adjustedDuration(buff.remainingDuration, operation, operand),
          );
      }
      return true;
    }
    if (step.kind === 'setCurrentBuffRemainingDuration') {
      if (
        context?.getCurrentBuffRemainingDuration === undefined ||
        context.setCurrentBuffRemainingDuration === undefined
      ) {
        throw new Error('setCurrentBuffRemainingDuration requires a Buff operation context');
      }
      if (
        step.parameters.target !== undefined &&
        this.#resolveSingleTarget(step.parameters.target, context).ownerId !== context.buffOwnerId
      )
        return true;
      const current = context.getCurrentBuffRemainingDuration();
      if (current === null) return true;
      const operand = resolveActionValueOperand(step.parameters.value, context.blackboard);
      context.setCurrentBuffRemainingDuration(
        adjustedDuration(current, step.parameters.operation, operand),
      );
      return true;
    }

    if (step.kind === 'refreshCurrentBuffAttributeModifiers') {
      if (context?.refreshCurrentBuffAttributeModifiers === undefined) {
        throw new Error('refreshCurrentBuffAttributeModifiers requires a Buff operation context');
      }
      context.refreshCurrentBuffAttributeModifiers();
      return true;
    }

    if (step.kind === 'readBuffStackCount') {
      if (context === undefined) {
        throw new Error('readBuffStackCount requires a combat operation context');
      }
      if (step.parameters.query.kind === 'environment') {
        if (context.getCurrentBuffEnhanceCount === undefined) {
          throw new Error('readBuffStackCount environment query requires a Buff operation context');
        }
        context.blackboard.assignDynamic(
          step.parameters.outputKey,
          context.getCurrentBuffEnhanceCount(),
        );
        return true;
      }
      const target = this.#resolveBuffReadTarget(step.parameters.target, context);
      const skillCastId = step.parameters.sameSourceSkillCast
        ? this.#requireSkillCastId(context, 'readBuffStackCount')
        : undefined;
      const { query, countType, outputKey } = step.parameters;
      const count = readBuffCount(target, query, countType, skillCastId);
      context.blackboard.assignDynamic(outputKey, count);
      const sourceKey =
        query.kind === 'id' && query.buffIds.length === 1
          ? query.buffIds[0]
          : query.kind === 'tag' &&
              query.buffTags.length === 1 &&
              (query.tagQueryType === 'hasAny' || query.tagQueryType === 'hasAll')
            ? query.buffTags[0]
            : undefined;
      if (countType !== 'instance' && sourceKey !== undefined) {
        context.blackboard.setValueCalculation(outputKey, {
          operation: 'assign',
          left: 0,
          right: count,
          result: count,
          sourceKind: query.kind === 'id' ? 'buffIdStackCount' : 'buffTagStackCount',
          rightKey: sourceKey,
        });
      }
      return true;
    }

    if (step.kind === 'dispelBuffs') {
      if (context === undefined || this.dependencies.queryTargets === undefined)
        throw new Error('dispelBuffs requires an action target resolver');
      const source = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(step.parameters.source, context),
      );
      const sourceId = source === undefined ? undefined : runtimeTargetEntityId(source);
      if (sourceId === undefined) return true;
      const targets = this.dependencies.queryTargets(step.parameters.targets, context);
      for (const ref of targets) {
        if (runtimeTargetEntityId(ref) === undefined) continue;
        const target = this.#resolveContextTarget(ref);
        if (target.container.dispel === undefined)
          throw new Error(`Buff target '${target.ownerId}' does not support dispel`);
        target.container.dispel(sourceId, step.parameters.level, step.parameters.query);
      }
      return true;
    }

    if (step.kind === 'finishBuffsByTag' || step.kind === 'finishBuffsById') {
      if (context === undefined || this.dependencies.queryTargets === undefined) {
        throw new Error(`${step.kind} requires an action target resolver`);
      }
      const targets = [...this.dependencies.queryTargets(step.parameters.targets, context)];
      // 原生先构造一次结束选项，再遍历目标；同步回调不能改写后续目标使用的数值和来源。
      const source =
        step.parameters.reason === 'other'
          ? undefined
          : firstRuntimeEntityTarget(
              this.dependencies.queryTargets(step.parameters.finishSource, context),
            );
      const options = {
        reason: step.parameters.reason,
        sourceId: source === undefined ? undefined : runtimeTargetEntityId(source),
        count:
          step.parameters.count === undefined
            ? undefined
            : Math.trunc(resolveActionValueOperand(step.parameters.count, context.blackboard)),
        skillCastInfo: context.skillCastInfo ?? null,
      };
      let buffSourceId: string | undefined;
      if (step.parameters.buffSource) {
        const applier = firstRuntimeEntityTarget(
          this.dependencies.queryTargets(step.parameters.buffSource, context),
        );
        if (!applier) return true;
        buffSourceId = runtimeTargetEntityId(applier);
      }
      for (const ref of targets) {
        if (runtimeTargetEntityId(ref) === undefined) continue;
        if (step.kind === 'finishBuffsByTag') {
          const target = this.#resolveContextTarget(
            this.dependencies.resolvePartBuffSource?.(ref) ?? ref,
          );
          const { buffTags, tagQueryType } = step.parameters;
          target.container.finishMatching(
            { kind: 'tag', buffTags, tagQueryType, buffSourceId },
            options,
          );
        } else {
          // 按配置顺序逐 ID 结束，不把多个 ID 合成一次筛选。
          const target = this.#resolveContextTarget(ref);
          for (const id of step.parameters.buffIds)
            target.container.finishMatching({ kind: 'id', buffIds: [id], buffSourceId }, options);
        }
      }
      return true;
    }

    if (step.kind === 'finishCurrentBuff') {
      if (context?.finishCurrentBuff === undefined) {
        throw new Error('finishCurrentBuff requires a Buff operation context');
      }
      // FinishCurBuff 原生传空 finishSource 和默认 SkillCastInfo，不继承当前动作的施法身份。
      if (step.parameters.finishSource === 'none') {
        context.finishCurrentBuff(step.parameters.reason, undefined, null);
        return true;
      }
      const sourceId =
        step.parameters.finishSource === 'actionOwner'
          ? (context.actionOwnerId ?? context.buffOwnerId)
          : (context.actionSourceId ?? context.buffSourceId);
      if (sourceId === undefined)
        throw new Error(`finishCurrentBuff requires ${step.parameters.finishSource} identity`);
      context.finishCurrentBuff(step.parameters.reason, sourceId, context.skillCastInfo ?? null);
      return true;
    }

    if (step.kind === 'setCurrentBuffTimePaused') {
      if (context?.setCurrentBuffTimePaused === undefined) {
        throw new Error('setCurrentBuffTimePaused requires a Buff operation context');
      }
      context.setCurrentBuffTimePaused(step.parameters.paused);
      return true;
    }

    if (step.kind === 'igniteBuffs') {
      const { source, target: query, igniteType, successTargetContextKey } = step.parameters;
      const queryTargets = this.dependencies.queryTargets;
      let sourceId: string | undefined;
      if (typeof source === 'string') {
        sourceId =
          source === 'currentBuffSource'
            ? context?.buffSourceId
            : this.#resolveSingleTarget(source, context).ownerId;
      } else {
        if (!context || !queryTargets) throw new Error('igniteBuffs requires target queries');
        const first = firstRuntimeEntityTarget(queryTargets(source, context));
        sourceId = first === undefined ? undefined : runtimeTargetEntityId(first);
      }
      if (sourceId === undefined) return false;
      const legacyTarget =
        typeof query === 'string' ? this.#resolveSingleTarget(query, context) : undefined;
      const targets =
        legacyTarget !== undefined
          ? [runtimeTargetFromEntityId(legacyTarget.ownerId)]
          : (() => {
              if (!context || !queryTargets || typeof query === 'string')
                throw new Error('igniteBuffs requires target queries');
              return [...queryTargets(query, context)];
            })();
      if (targets.length === 0) return false;
      const successful: RuntimeTargetRef[] = [];
      for (const selected of targets) {
        if (selected.kind === 'spatialPoint') continue;
        const receiver = this.dependencies.resolvePartBuffSource?.(selected) ?? selected;
        const target = legacyTarget ?? this.#resolveContextTarget(receiver);
        if (target.container.ignite === undefined)
          throw new Error(`Buff target '${target.ownerId}' does not support ignite events`);
        const originalId = runtimeTargetEntityId(selected);
        const transfer = copyEnemyPartTransferInfo(
          resolveOperationPartTransferInfo(context),
          target.ownerId,
          originalId !== target.ownerId ? originalId : undefined,
        );
        if (target.container.ignite(igniteType, sourceId, context?.skillCastInfo, transfer) > 0)
          successful.push(receiver);
      }
      if (successTargetContextKey) {
        if (!context?.targetContext)
          throw new Error('igniteBuffs success targets require a target context');
        context.targetContext.set(successTargetContextKey, successful);
      }
      return true;
    }

    if (step.kind === 'holdBuffsById') {
      const actionBuffs = requireOperationState(data, step.kind);
      if (actionBuffs.active) {
        throw new Error('holdBuffsById step is already active');
      }
      const hold = this.dependencies
        .resolveTarget(step.parameters.target)
        .container.holdByIds(step.parameters.buffIds);
      if (hold.references === undefined) {
        throw new Error('holdBuffsById target must expose held Buff references');
      }
      actionBuffs.references.push(...hold.references);
      actionBuffs.active = true;
      return true;
    }

    const actionBuffs = requireOperationState(data, step.kind);
    if (actionBuffs.active) {
      throw new Error('inheritBuffById step is already active');
    }
    const target = this.dependencies.resolveTarget(step.parameters.target);
    const handle = target.container.findFirstMatching({
      kind: 'id',
      buffIds: [step.parameters.buffId],
    });
    actionBuffs.active = true;
    if (handle === undefined) return true;
    if (context?.detachBuffFromCurrentSkill === undefined) {
      throw new Error('inheritBuffById requires a current-skill detachment port');
    }
    context.detachBuffFromCurrentSkill(handle);
    actionBuffs.references.push(handle.reference);
    return true;
  }

  #resolveCreationSource(
    parameters: Pick<ResolvedCombatStepForKind<'applyBuff'>['parameters'], 'source'>,
    context: CombatOperationContext | undefined,
  ): Pick<BuffOperationTarget, 'ownerId' | 'getAttributeValue'> | undefined {
    if (context === undefined || this.dependencies.queryTargets === undefined)
      throw new Error('applyBuff requires an action target query context');
    const first = firstRuntimeEntityTarget(
      this.dependencies.queryTargets(parameters.source ?? { kind: 'source' }, context),
    );
    const id = first === undefined ? undefined : runtimeTargetEntityId(first);
    // 原生无位置输出的 GetActionTarget 读取首个实体。
    return id === undefined ? undefined : { ownerId: id };
  }

  /** Context 的实例身份是唯一依据，单层查询可能返回干员、敌人或另一能力实体。 */
  #resolveBuffReadTarget(
    target: BuffSingleTarget | CompiledTargetQuery,
    context: CombatOperationContext,
  ): BuffOperationTarget | undefined {
    if (typeof target === 'string') return this.#resolveSingleTarget(target, context);
    if (!this.dependencies.queryTargets || !this.dependencies.resolvePartBuffSource)
      throw new Error('Buff read requires target queries and part resolution');
    const selected = firstRuntimeEntityTarget(this.dependencies.queryTargets(target, context));
    return selected
      ? this.#resolveContextTarget(this.dependencies.resolvePartBuffSource(selected))
      : undefined;
  }

  #resolveContextTarget(target: RuntimeTargetRef | undefined): BuffOperationTarget {
    if (target === undefined)
      throw new Error('currentTarget Buff operation requires a current target');
    const id = runtimeTargetEntityId(target);
    if (id === undefined || this.dependencies.resolveEventTarget === undefined)
      throw new Error('Buff Context requires an AbilitySystem target resolver');
    return this.dependencies.resolveEventTarget(id);
  }

  end(
    step: OperationFor<'buffs'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind === 'boneAttach') {
      const state = requireOperationState(data, step.kind);
      if (state.targetId === null) return;
      const target = this.dependencies.resolveEventTarget?.(state.targetId);
      if (!target) throw new Error('bone attachment requires entity tags');
      state.targetId = null;
      target.container.removeEntityTags([CAUGHT_TAG]);
      return;
    }
    if (step.kind === 'disableNormalSkill') {
      const state = requireOperationState(data, step.kind);
      const { container, tag } = this.#normalSkillRestriction(step.parameters.normalOnly, context);
      const { applications } = state;
      state.applications = 0;
      for (let i = 0; i < applications; i++) container.removeEntityTags([tag]);
      return;
    }
    if (step.kind === 'skillAffix') {
      const state = requireOperationState(data, step.kind);
      if (state.registrationId !== null) {
        if (context?.finishCurrentBuffSkillAffix === undefined)
          throw new Error('SkillAffix requires a current Buff finish port');
        releaseActionRegistration(state, context.finishCurrentBuffSkillAffix);
      }
      return;
    }
    if (step.kind === 'holdBuffsById') {
      const actionBuffs = requireOperationState(data, step.kind);
      const target = this.dependencies.resolveTarget(step.parameters.target);
      if (target.container.releaseHeld === undefined) {
        throw new Error(`Buff target '${target.ownerId}' cannot release a restored hold`);
      }
      target.container.releaseHeld(actionBuffs.references);
      actionBuffs.references.length = 0;
      actionBuffs.active = false;
      return;
    }
    if (step.kind === 'inheritBuffById') {
      const actionBuffs = requireOperationState(data, step.kind);
      const reference = actionBuffs.references[0];
      actionBuffs.references.length = 0;
      actionBuffs.active = false;
      if (reference === undefined || !step.parameters.finishByAction) return;
      const handle = this.#resolveActionBuff(reference);
      if (handle === undefined) return;
      const hasNextSkill = context?.pendingNextSkillId !== undefined;
      const inherited =
        hasNextSkill && step.parameters.inheritToNextSkillIds.includes(context.pendingNextSkillId!);
      // 原生 InheritBuffAction.OnEnd 先检查继承名单；附着开关不能放行名单外技能。
      // 名单内且不要求随下一技能结束时，仅释放动作引用，保留 Buff 自身寿命。
      if (inherited && !step.parameters.finishWithNextSkillIfNotInherited) return;
      if (inherited) {
        if (context?.attachBuffToNextSkill === undefined) {
          throw new Error('inheritBuffById requires a next-skill attachment port');
        }
        context.attachBuffToNextSkill(handle);
      } else {
        handle.finish('other');
      }
      return;
    }
    if (step.kind === 'applyBuff' && step.parameters.finishByAction === true) {
      const actionBuffs = requireOperationState(data, step.kind);
      const handles = actionBuffs.references.flatMap(reference => {
        const handle = this.#resolveActionBuff(reference);
        return handle === undefined ? [] : [handle];
      });
      const inherited =
        context?.pendingNextSkillId !== undefined &&
        step.parameters.inheritToNextSkillIds?.includes(context.pendingNextSkillId) === true;
      if (inherited) {
        if (
          context.detachBuffFromCurrentSkill === undefined ||
          context.attachBuffToNextSkill === undefined
        ) {
          throw new Error('inherited action-duration Buff requires a next-skill attachment port');
        }
        for (const handle of handles) {
          context.detachBuffFromCurrentSkill(handle);
          context.attachBuffToNextSkill(handle);
        }
      } else {
        for (const handle of handles) handle.finish('other');
      }
      actionBuffs.references.length = 0;
      actionBuffs.active = false;
      return;
    }
  }

  #createBuffRequest(
    parameters: Pick<
      ResolvedCombatStepForKind<'applyBuff'>['parameters'],
      | 'iconDurationSource'
      | 'inheritSourceSkillCastInfo'
      | 'delayedTriggerInputKey'
      | 'isExtra'
      | 'passTargetGroupsToBuff'
    >,
    entry: ResolvedCombatStepForKind<'applyBuff'>['parameters']['buffs'][number],
    context: CombatOperationContext | undefined,
    source: Pick<BuffOperationTarget, 'ownerId' | 'getAttributeValue'>,
  ): BuffApplicationRequest {
    if (parameters.passTargetGroupsToBuff && context?.targetContext === undefined)
      throw new Error('passTargetGroupsToBuff requires an action target context');
    const identity = stringInputExpression(entry.buffId);
    const dynamicId = typeof identity !== 'string';
    const assignments = entry.blackboardAssignments ?? {};
    const stringAssignments = entry.stringBlackboardAssignments ?? {};
    const copiedAssignments = { ...entry.copiedBlackboardAssignments };
    let inheritedTargetGroups = parameters.passTargetGroupsToBuff
      ? context?.targetContext?.runtimeState
      : undefined;
    if (parameters.delayedTriggerInputKey !== undefined) {
      if (!context) throw new Error('inherited Buff blackboard requires an action context');
      const captured = new RuntimeTargetContext(
        inheritedTargetGroups && { groups: new Map(inheritedTargetGroups.groups) },
      );
      captured.set(parameters.delayedTriggerInputKey, context.actionInputTargets ?? []);
      inheritedTargetGroups = captured.runtimeState;
      for (const key of Object.keys(context.blackboard.snapshot())) {
        if (
          !Object.hasOwn(assignments, key) &&
          !Object.hasOwn(stringAssignments, key) &&
          !Object.hasOwn(copiedAssignments, key)
        )
          copiedAssignments[key] = key;
      }
    }
    if (
      (Object.keys(assignments).length > 0 ||
        Object.keys(stringAssignments).length > 0 ||
        Object.keys(copiedAssignments).length > 0) &&
      context === undefined
    ) {
      throw new Error('applyBuff runtime values require a combat operation context');
    }

    const buffId =
      typeof identity === 'string'
        ? identity
        : context?.blackboard.getString(identity.blackboardKey);
    if (buffId === undefined || buffId.trim().length === 0)
      throw new Error(
        `Buff ID '${typeof identity === 'string' ? identity : identity.blackboardKey}' 缺失、为空或不是字符串`,
      );
    let definition = this.dependencies.resolveBuffDefinition?.(buffId);
    if (dynamicId && definition === undefined) {
      throw new Error(`动态 Buff ID '${buffId}' 在定义目录中不存在`);
    }
    if (entry.keywordEnhancements?.length) {
      if (definition === undefined) throw new Error(`关键词 Buff '${buffId}' 在定义目录中不存在`);
      if (definition.keywordEnhancements?.length)
        throw new Error(`关键词 Buff '${buffId}' 的共享定义已含实例增强规则`);
      definition = {
        ...definition,
        keywordEnhancements: entry.keywordEnhancements.map(enhancement => ({
          triggerBuffIds: enhancement.triggerBuffIds,
          operation: enhancement.operation,
          targetKey: 'rate',
          initialValue: { blackboardKey: 'rate' },
          value: resolveActionValueOperand(enhancement.value, context!.blackboard),
        })),
      };
    }
    const requiresSourceAttributeValue = definition?.shields?.some(
      shield =>
        typeof shield.value === 'object' &&
        'attribute' in shield.value &&
        shield.value.attributeSource === 'buffSource',
    );
    const sourceTarget =
      requiresSourceAttributeValue && source.getAttributeValue === undefined
        ? (this.dependencies.resolveEventTarget?.(source.ownerId) ??
          (source.ownerId === this.dependencies.sourceId
            ? this.dependencies.resolveTarget('caster')
            : undefined))
        : source;
    if (requiresSourceAttributeValue && sourceTarget?.getAttributeValue === undefined)
      throw new Error(`Buff shield requires source attributes for '${source.ownerId}'`);
    let iconDurationSourceTargetId: string | undefined;
    if (parameters.iconDurationSource?.kind === 'actionOwnerAbilityEntity') {
      if (context?.actionOwnerAbilityEntity === undefined) {
        throw new Error(
          'AbilityEntity Buff icon duration source requires an AbilityEntity action owner',
        );
      }
      iconDurationSourceTargetId = logicalAbilityEntityRuntimeId(
        context.actionOwnerAbilityEntity.instanceId,
      );
    } else if (parameters.iconDurationSource?.kind === 'actionOwnerTimedMarker') {
      if (context?.actionOwnerAbilityEntity === undefined) {
        throw new Error(
          'TimedMarker Buff icon duration source requires an AbilityEntity action owner',
        );
      }
      const resolve = this.dependencies.resolveAbilityEntityTimedMarkerSource;
      if (resolve === undefined) {
        throw new Error('TimedMarker Buff icon duration source runtime is not configured');
      }
      iconDurationSourceTargetId = resolve(
        context.actionOwnerAbilityEntity,
        parameters.iconDurationSource.markerId,
      );
      if (iconDurationSourceTargetId === undefined) {
        throw new Error(
          `AbilityEntity TimedMarker '${parameters.iconDurationSource.markerId}' is not active`,
        );
      }
    }
    return {
      buffId,
      ...(inheritedTargetGroups === undefined ? {} : { inheritedTargetGroups }),
      partTransferInfo: resolveOperationPartTransferInfo(context),
      producedBy: operationProducer(context, {
        ownerId: this.dependencies.sourceId,
        actionId: this.dependencies.sourceActionId,
      }),
      ...(definition === undefined ? {} : { definition }),
      sourceId: source.ownerId,
      definitionOwnerId: this.dependencies.definitionOwnerId ?? this.dependencies.sourceId,
      // 已解析定义且没有来源属性消费者时，不建立多余的活对象依赖；来源身份仍保留。
      ...((definition !== undefined && !requiresSourceAttributeValue) ||
      sourceTarget?.getAttributeValue === undefined
        ? {}
        : {
            getSourceAttributeValue: sourceTarget.getAttributeValue.bind(sourceTarget),
            sourceAttributeOwnerId: sourceTarget.ownerId,
          }),
      ...(this.dependencies.sourceActionId === undefined
        ? {}
        : { sourceActionId: this.dependencies.sourceActionId }),
      blackboardValues: Object.fromEntries([
        ...Object.entries(assignments).map(
          ([key, operand]) =>
            [key, resolveActionValueOperand(operand, context!.blackboard)] as const,
        ),
        ...Object.entries(stringAssignments),
        ...Object.entries(copiedAssignments).map(([targetKey, sourceKey]) => {
          const value = context!.blackboard.getValue(sourceKey);
          if (value === undefined) {
            throw new Error(`action blackboard value '${sourceKey}' is missing`);
          }
          return [targetKey, value] as const;
        }),
      ]),
      ...(context === undefined
        ? {}
        : (() => {
            const factors = Object.fromEntries(
              Object.entries(
                Object.fromEntries([
                  ...Object.entries(assignments).map(
                    ([key, operand]) =>
                      [key, resolveSkillSettingFactor(operand, context.blackboard)] as const,
                  ),
                  ...Object.keys(stringAssignments).map(key => [key, undefined] as const),
                  ...Object.entries(copiedAssignments).map(
                    ([key, sourceKey]) =>
                      [key, context.blackboard.getArtsIntensityFactor(sourceKey)] as const,
                  ),
                ]),
              ).filter((entry): entry is [string, ArtsIntensityFactor] => entry[1] !== undefined),
            );
            return Object.keys(factors).length ? { blackboardArtsIntensityFactors: factors } : {};
          })()),
      ...(context === undefined
        ? {}
        : (() => {
            const calculations = Object.fromEntries(
              Object.entries(
                Object.fromEntries([
                  ...Object.entries(assignments).map(([key, operand]) => [
                    key,
                    (() => {
                      const sourceKey = valueInputBlackboardKey(operand);
                      return sourceKey === undefined
                        ? undefined
                        : context.blackboard.getValueCalculation(sourceKey);
                    })(),
                  ]),
                  ...Object.keys(stringAssignments).map(key => [key, undefined]),
                  ...Object.entries(copiedAssignments).map(([key, sourceKey]) => [
                    key,
                    context.blackboard.getValueCalculation(sourceKey),
                  ]),
                ]),
              ).filter(
                (entry): entry is [string, ActionValueCalculation] => entry[1] !== undefined,
              ),
            );
            return Object.keys(calculations).length
              ? { blackboardValueCalculations: calculations }
              : {};
          })()),
      ...(parameters.inheritSourceSkillCastInfo && context?.skillCastInfo !== undefined
        ? { skillCastInfo: context?.skillCastInfo }
        : {}),
      ...(parameters.isExtra ? { isExtra: true } : {}),
      ...(iconDurationSourceTargetId === undefined ? {} : { iconDurationSourceTargetId }),
    };
  }

  #resolveActionBuff(reference: BuffReference): BuffApplicationHandle | undefined {
    const resolve = this.dependencies.resolveBuffReference;
    if (!resolve) {
      throw new Error(
        `action-owned Buff '${buffReferenceKey(reference)}' cannot be rebound in the current branch`,
      );
    }
    // Buff 可以先于动作被消费。只从当前分支的容器取回仍活动的实例。
    const handle = resolve(reference);
    return handle?.isRecycled || handle?.isFinished ? undefined : handle;
  }

  #conditionContainer(target: RuntimeTargetRef, operation: string): BuffOperationContainer {
    if (target.kind === 'spatialPoint') throw new Error(`${operation} requires an entity`);
    const resolved =
      target.kind === 'abilityEntity'
        ? this.dependencies.resolveCurrentAbilityEntityTarget?.(target)
        : this.dependencies.resolveEventTarget?.(runtimeTargetEntityId(target));
    if (!resolved) throw new Error(`${operation} requires a target resolver`);
    return resolved.container;
  }

  evaluate(condition: ConditionFor<'buffs'>, context?: CombatOperationContext): boolean {
    if (
      condition.kind === 'buffStackCompare' ||
      condition.kind === 'buffTagIdCountCompare' ||
      condition.kind === 'buffIdStackCompare'
    ) {
      if (!context || !this.dependencies.queryTargets)
        throw new Error('Buff count requires an action target query');
      const queried = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(condition.target, context),
      );
      const first =
        queried !== undefined
          ? (this.dependencies.resolvePartBuffSource?.(queried) ?? queried)
          : queried;
      let count = 0;
      if (first === undefined || first.kind === 'spatialPoint') {
        if (!condition.compareZeroWhenTargetMissing) return false;
      } else {
        const container = this.#conditionContainer(first, 'Buff count');
        const castId =
          'sameSourceSkillCast' in condition && condition.sameSourceSkillCast
            ? this.#requireSkillCastId(context, condition.kind)
            : undefined;
        const query: BuffLookupQuery =
          condition.kind === 'buffIdStackCompare'
            ? { kind: 'id', buffIds: condition.buffIds }
            : { kind: 'tag', buffTags: condition.buffTags, tagQueryType: condition.tagQueryType };
        count = container.countMatching(
          query,
          condition.kind === 'buffTagIdCountCompare' ? 'distinctId' : 'enhance',
          castId,
        );
      }
      const value = resolveActionValueOperand(condition.value, context.blackboard);
      return compareCombatNumbers(count, value, condition.operator);
    }
    if (condition.kind === 'entityTagMatch') {
      if (!context || !this.dependencies.queryTargets)
        throw new Error('entity tag check requires an action target query');
      const targets = this.dependencies.queryTargets(condition.target, context);
      let found = false;
      for (let index = targets.length - 1; index >= 0; index -= 1) {
        const queried = targets[index]!;
        if (queried.kind === 'spatialPoint') continue;
        // 已回收的目标不参与标签判断。
        if (
          queried.kind === 'abilityEntity' &&
          this.dependencies.isEntityAvailable?.(queried) === false
        )
          continue;
        const reference =
          condition.checkPartTags === true
            ? queried
            : (this.dependencies.resolvePartBuffSource?.(queried) ?? queried);
        const container = this.#conditionContainer(reference, 'entity tag check');
        found = true;
        if (!container.matchesEntityTags(condition.tags, condition.tagQueryType)) return false;
      }
      return found;
    }
    if (condition.kind === 'currentBuffStackCompare') {
      if (!context?.getCurrentBuffEnhanceCount)
        throw new Error('currentBuffStackCompare requires a Buff operation context');
      return compareCombatNumbers(
        context.getCurrentBuffEnhanceCount(),
        resolveActionValueOperand(condition.value, context.blackboard),
        condition.operator,
      );
    }
    if (context === undefined) {
      throw new Error('buffBlackboardValueCompare requires a combat operation context');
    }
    const target = this.#resolveSingleTarget(condition.target, context);
    const buff = target.container.findFirstMatching(condition.query);
    if (buff === undefined) return false;
    const value = buff.blackboard.getNumber(condition.desiredKey) ?? 0;
    context.blackboard.assignDynamic(condition.outputKey, value);
    return compareCombatNumbers(
      value,
      resolveActionValueOperand(condition.value, context.blackboard),
      condition.operator,
    );
  }

  #resolveSingleTarget(
    target: BuffSingleTarget,
    context: CombatOperationContext | undefined,
  ): BuffOperationTarget {
    if (target === 'actionInputTarget') {
      const inputTarget = context?.actionInputTargets?.[0];
      if (inputTarget === undefined) {
        throw new Error('actionInputTarget Buff operation requires an action InputTarget');
      }
      return this.#resolveContextTarget(inputTarget);
    }
    if (
      target === 'eventSource' ||
      target === 'eventTarget' ||
      target === 'buffOwner' ||
      target === 'buffSource'
    ) {
      const resolve = this.dependencies.resolveEventTarget;
      if (!resolve) throw new Error(`${target} Buff operation is not configured`);
      return resolve(this.#contextEntityId(target, context));
    }
    if (target === 'currentTarget') {
      return this.#resolveContextTarget(context?.currentTarget);
    }
    if (target !== 'currentAbilityEntity') return this.dependencies.resolveTarget(target);
    if (context?.currentTarget?.kind !== 'abilityEntity') {
      throw new Error(
        'currentAbilityEntity Buff operation requires a current AbilityEntity target',
      );
    }
    const resolve = this.dependencies.resolveCurrentAbilityEntityTarget;
    if (resolve === undefined) {
      throw new Error('currentAbilityEntity Buff operation runtime is not configured');
    }
    return resolve(context.currentTarget);
  }

  #contextEntityId(
    target: 'buffOwner' | 'buffSource' | 'eventSource' | 'eventTarget',
    context: CombatOperationContext | undefined,
  ): string {
    if (target === 'buffOwner' || target === 'buffSource') {
      const id = target === 'buffOwner' ? context?.buffOwnerId : context?.buffSourceId;
      if (id === undefined)
        throw new Error(`${target} Buff operation requires a Buff lifecycle context`);
      return id;
    }
    const event = context?.event;
    if (target === 'eventTarget') {
      if (!event) throw new Error('eventTarget Buff operation requires an event context');
      const id = abilityEventTargetId(event);
      if (id === undefined) throw new Error(`event '${event.event}' does not expose a Buff target`);
      return id;
    }
    if (event) return abilityEventSourceId(event);
    const id = context?.actionSourceId ?? context?.buffSourceId;
    if (id === undefined)
      throw new Error('eventSource Buff operation requires an event or Buff source context');
    return id;
  }

  #requireSkillCastId(context: CombatOperationContext | undefined, operation: string): number {
    const skillCastId = context?.skillCastInfo?.skillCastId;
    if (skillCastId === undefined) {
      throw new Error(`${operation} same-source query requires skill cast info`);
    }
    return skillCastId;
  }
}

function copyBuffNumber(
  output: ActionBlackboard,
  source: Pick<ActionBlackboard, 'getNumber'> &
    Partial<Pick<ActionBlackboard, 'getArtsIntensityFactor' | 'getValueCalculation'>>,
  { desiredKey, outputKey }: { desiredKey: string; outputKey: string },
): void {
  const value = source.getNumber(desiredKey) ?? 0;
  const factor = source.getArtsIntensityFactor?.(desiredKey);
  const calculation = source.getValueCalculation?.(desiredKey);
  output.assignDynamic(outputKey, value);
  output.setArtsIntensityFactor(outputKey, factor);
  output.setValueCalculation(outputKey, calculation);
}
