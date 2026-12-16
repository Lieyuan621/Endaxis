import { publishBeforeBuffImmunity, type BeforeBuffImmunityEvents } from './buffApplicationEvents';
/**
 * 把只读 Buff 定义与单场战斗的 Buff 容器组合成技能操作端口。
 * 定义负责稳定身份解析，容器只持有实例；未知身份必须在施加点明确失败。
 */
import { bindBuffDefinition } from './combatBuffDefinitions';
import type { ResolvedSkillBuffDefinition } from '../../compiler/combatProgram';
import type { ActionBlackboard } from '../actions/actionBlackboard';
import { copyEnemyPartTransferInfo } from '../abilities/runtimeTargetContext';
import type { AbilityOutputBuffPayload } from '../events/combatAbilityEvent';
import type { FrameRuntime } from '../runtime/combatFramePipeline';
import type { CombatOperationExecutor } from '../skills/skillRuntime';
import type { CombatSkillCastInfo, BuffReference } from '../state/foundationState';
import type { BuffInstanceState } from '../state/instanceState';
import type { GameplayTag } from '../tags/gameplayTags';
import { COMBAT_FRAME_INTERVAL } from '../time/combatClock';
import type { AbilityTickDeltas } from '../time/timeDilationRuntime';
import {
  type BindRestoredSkillAffixObjectReference,
  bindBuffOperations,
  type BuffLifecycleBindings,
} from './buffLifecycleSequenceRuntime';
import type {
  BuffApplicationHandle,
  BuffApplicationRequest,
  BuffAppliedEvent,
  BuffConsumedEvent,
  BuffLifecycleOperationSource,
  BuffOperationTarget,
} from './buffOperationExecutor';
import {
  CombatBuffContainer,
  type CombatBuff,
  type CombatBuffAddOptions,
  type CombatBuffDefinition,
} from './combatBuffs';

export interface CombatBuffDefinitionResolver<Key extends string> {
  get(id: string): CombatBuffDefinition<Key> | undefined;
}

interface BuffTargetBindings<Key extends string> extends BuffLifecycleBindings {
  readonly beforeImmunityEvents?: BeforeBuffImmunityEvents;
  readonly onBuffApplied?: (event: BuffAppliedEvent, buff: CombatBuff<Key>) => void;
  readonly onBeforeBuffApplied?: (event: BuffAppliedEvent) => void;
  readonly onOutputBuff?: (event: AbilityOutputBuffPayload) => void;
  readonly onBeforeBuffAdded?: (event: BuffAppliedEvent) => void;
}

export class BuffDefinitionOperationTarget<Key extends string>
  implements BuffOperationTarget, FrameRuntime
{
  readonly #inlineDefinitions = new WeakMap<
    ResolvedSkillBuffDefinition,
    CombatBuffDefinition<Key>
  >();
  #resolveLifecycleOperations:
    ((source: BuffLifecycleOperationSource) => CombatOperationExecutor) | undefined;
  #bindRestoredSkillAffixObjectReference: BindRestoredSkillAffixObjectReference | undefined;
  #resolveApplicationRecipient:
    ((applyTags: readonly GameplayTag[]) => BuffOperationTarget | undefined) | undefined;
  constructor(
    readonly container: CombatBuffContainer<Key>,
    readonly definitions: CombatBuffDefinitionResolver<Key>,
    readonly bindings: BuffTargetBindings<Key> = {},
  ) {
    this.#bindRestoredSkillAffixObjectReference = bindings.bindRestoredSkillAffixObjectReference;
  }

  definitionTags(id: string): readonly GameplayTag[] | undefined {
    const definition = this.definitions.get(id);
    return definition === undefined ? undefined : (definition.applyTags ?? []);
  }

  get ownerId(): string {
    return this.container.ownerId;
  }

  get runtimeState() {
    return this.container.runtimeState;
  }
  bindAttributeChangeObserver(
    attribute: Key,
    observer: (value: number, previous: number) => void,
  ): void {
    this.container.attributes.bindChangeObserver(attribute, observer);
  }

  get entityBlackboard() {
    return this.container.entityBlackboard;
  }

  configureSourceEntityBlackboard(
    resolve: (sourceId: string) => ActionBlackboard | undefined,
  ): void {
    this.container.resolveSourceEntityBlackboard = resolve;
  }

  /**
   * 为恢复的实例绑定当前目标的定义和生命周期端口。
   * 此阶段不解析父子 Buff 或 SkillAffix 的对象引用。
   */
  bindRestoredDefinitionInstances(
    resolveDefinition: (
      id: string,
      definitionOwnerId: string,
    ) => ResolvedSkillBuffDefinition | undefined,
    resolveOptions?: (state: BuffInstanceState<Key>) => CombatBuffAddOptions | undefined,
  ): void {
    this.container.bindRestoredInstances(state => {
      const id = state.identity.definitionId;
      const configured = this.definitions.get(id);
      if (
        configured !== undefined &&
        (state.actionHost === null || configured.bindRestoredActions !== undefined)
      ) {
        return configured;
      }
      const source = resolveDefinition(id, state.definitionOwnerId);
      return source === undefined ? configured : this.#bindInlineDefinition(id, source);
    }, resolveOptions);
  }

  configureRestoredSkillAffixObjectReferenceBinder(
    bind: BindRestoredSkillAffixObjectReference,
  ): void {
    this.#bindRestoredSkillAffixObjectReference = bind;
  }

  bindRestoredBuffRecycleCallback(
    reference: BuffReference,
    registrationId: number,
    callback: () => void,
  ): { dispose(): void } {
    if (reference.ownerId !== this.ownerId) {
      throw new Error(
        `Buff recycle reference belongs to '${reference.ownerId}', not '${this.ownerId}'`,
      );
    }
    const buff = this.container.getInstance(reference.instanceId);
    if (buff === undefined) {
      throw new Error(`restored Buff recycle target '${reference.instanceId}' is missing`);
    }
    return buff.bindRecycledCallback(registrationId, callback);
  }

  getAttributeValue(attribute: string): number {
    return this.container.attributes.get(attribute as Key);
  }
  pushRawAttributeOverride(attribute: string, value: number): number {
    return this.container.attributes.pushRawOverride(attribute as Key, value);
  }
  popRawAttributeOverride(attribute: string, token: number): void {
    this.container.attributes.popRawOverride(attribute as Key, token);
  }

  apply(request: BuffApplicationRequest): boolean {
    return this.#apply(request) !== null;
  }

  configureBuffApplicationRecipient(
    resolve: (applyTags: readonly GameplayTag[]) => BuffOperationTarget | undefined,
  ): void {
    this.#resolveApplicationRecipient = resolve;
  }

  applyScoped(request: BuffApplicationRequest): BuffApplicationHandle | null {
    // 返回稳定的实例句柄，使重复施加/刷新后的 Skill.AttachBuff 可以按身份去重。
    return this.#apply(request);
  }

  #apply(request: BuffApplicationRequest) {
    const definition =
      request.definition === undefined
        ? this.definitions.get(request.buffId)
        : this.#bindInlineDefinition(request.buffId, request.definition);
    if (definition === undefined) throw new Error(`unknown combat buff '${request.buffId}'`);
    const recipient = this.#resolveApplicationRecipient?.(definition.applyTags ?? []);
    if (recipient !== undefined && recipient !== this) {
      if (recipient.applyScoped === undefined)
        throw new Error(`Buff recipient '${recipient.ownerId}' cannot return an applied instance`);
      return recipient.applyScoped({
        ...request,
        partTransferInfo: copyEnemyPartTransferInfo(
          request.partTransferInfo,
          recipient.ownerId,
          this.ownerId,
        ),
      });
    }
    const event: BuffAppliedEvent = {
      ...(request.partTransferInfo === undefined
        ? {}
        : { partTransferInfo: request.partTransferInfo }),
      ...(request.physicalInflictionType === undefined
        ? {}
        : { physicalInflictionType: request.physicalInflictionType }),
      ...(request.producedBy === undefined ? {} : { producedBy: request.producedBy }),
      targetId: this.ownerId,
      buffId: request.buffId,
      sourceId: request.sourceId,
      buffTags: definition.applyTags ?? [],
      skillCastInfo: request.skillCastInfo ?? null,
      isExtra: request.isExtra ?? false,
      ...(request.iconDurationSourceTargetId === undefined
        ? {}
        : { iconDurationSourceTargetId: request.iconDurationSourceTargetId }),
    };
    try {
      if (!publishBeforeBuffImmunity(event, this.bindings.beforeImmunityEvents)) return null;
      return this.container.add(
        definition,
        request.sourceId,
        request,
        buff => {
          // 接收侧 Added → 来源侧 Output → 容器执行已有关键词增强。
          this.bindings.onBuffApplied?.(event, buff);
          this.bindings.onOutputBuff?.({ ...event, buff });
        },
        () => {
          // 通过添加冷却后，先来源侧 BeforeOutput，再接收侧 BeforeAdded。
          this.bindings.onBeforeBuffApplied?.(event);
          this.bindings.onBeforeBuffAdded?.(event);
        },
      );
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new Error(
        `failed to apply combat buff '${request.buffId}' from action '${
          request.sourceActionId ?? request.buffId
        }': ${error.message}`,
        { cause: error },
      );
    }
  }

  #consumptionListener(observer: (event: BuffConsumedEvent) => void) {
    return (
      buff: CombatBuff<Key>,
      sourceOperatorId: string,
      layers: number,
      skillCastInfo?: CombatSkillCastInfo | null,
    ) =>
      observer({
        buff,
        sourceOperatorId,
        ...(skillCastInfo === undefined ? {} : { skillCastInfo }),
        targetId: this.ownerId,
        buffId: buff.definition.id,
        layers,
        buffTags: buff.definition.applyTags ?? [],
        blackboardValues: buff.blackboard.snapshot(),
      });
  }

  configureBuffConsumedObserver(observer: (event: BuffConsumedEvent) => void): void {
    this.container.configureConsumedObserver(this.#consumptionListener(observer));
  }

  configureBuffAbsorbedObserver(observer: (event: BuffConsumedEvent) => void): void {
    this.container.configureAbsorbedObserver(this.#consumptionListener(observer));
  }

  /**
   * 场景装配完成后绑定生命周期步骤使用的完整操作链。
   * 同一运行时只能配置一次，避免定义缓存跨装配规则混用。
   */
  configureLifecycleOperations(
    resolveOperations: (source: BuffLifecycleOperationSource) => CombatOperationExecutor,
  ): void {
    if (this.#resolveLifecycleOperations !== undefined) {
      throw new Error(`combat Buff runtime '${this.ownerId}' lifecycle operations are configured`);
    }
    this.#resolveLifecycleOperations = resolveOperations;
  }

  /** 内置语义 Buff 和资源 Buff 共用装配层提供的操作链。 */
  resolveLifecycleOperations(source: BuffLifecycleOperationSource): CombatOperationExecutor {
    if (this.#resolveLifecycleOperations === undefined)
      throw new Error(
        `combat Buff runtime '${this.ownerId}' lifecycle operations are not configured`,
      );
    return this.#resolveLifecycleOperations(source);
  }

  #bindInlineDefinition(
    id: string,
    source: ResolvedSkillBuffDefinition,
  ): CombatBuffDefinition<Key> {
    const cached = this.#inlineDefinitions.get(source);
    // 同一对象可以被多个 Buff ID 引用。ID 决定叠层、查找和结束动作的归属。
    if (cached?.id === id) return cached;
    const definition = bindBuffDefinition<Key>(
      id,
      source,
      this.#resolveLifecycleOperations && bindBuffOperations(this.#resolveLifecycleOperations),
      {
        ...this.bindings,
        bindRestoredSkillAffixObjectReference: this.#bindRestoredSkillAffixObjectReference,
      },
    );
    this.#inlineDefinitions.set(source, definition);
    return definition;
  }

  advanceFrame(): void {
    this.container.tick(COMBAT_FRAME_INTERVAL);
  }

  /** Buff 容器的默认时间是全局缩放时间，与技能冷却的默认时间不同。 */
  advanceWithDeltas(deltas: AbilityTickDeltas): void {
    this.container.tick(deltas);
  }

  releaseAll(): void {
    this.container.releaseAll();
  }

  recycleFinishedBuffs(): void {
    this.container.recycleFinishedBuffs();
  }
}
