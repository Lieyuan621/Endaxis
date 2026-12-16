import type { AbilityEvent } from '../../../../packages/game-data-contract/src/abilityEvents';
import { equipmentEventActionId } from '../abilities/equipmentEventRuntime';
import type {
  CombatEventSubscription,
  RegisterCombatAbilityEvent,
  CombatSemanticEventRuntime,
} from '../events/combatSemanticEventRuntime';
import type { EnemyLifecycle } from '../enemies/enemyLifecycle';
import { bindOperatorResistanceDerivation } from '../attributes/operatorAttackAttributes';
import type { BeforeBuffImmunityEvents } from '../buffs/buffApplicationEvents';
import type { RegisterAbilityEventAction } from '../events/abilityEventResponseContext';
import type { TrackedAbilityEventRegistration } from '../events/abilityEventDispatcher';
import type { ResolvedCombatStepForKind } from '../../compiler/combatProgram';
import type { CombatBuffDefinitionCompilerPorts } from '../buffs/combatBuffDefinitions';
import type { CombatBuffDefinition } from '../buffs/combatBuffs';
import type { AbilityEventRuntimeActionContext } from '../events/abilityEventActionContext';
import type { AbilityEventPayloadMap, CombatAbilityEvent } from '../events/combatAbilityEvent';
import { submitSimulationCastSeed } from '../random/simulationRandom';
import { createBuffReceipts } from '../receipt/buffReceipts';
import type { CombatReceiptEntry } from '../receipt/combatReceipt';
import {
  registerPostSkillRequestListener,
  requirePostSkillRequestListener,
  unregisterPostSkillRequestListener,
} from '../skills/postSkillRequestListenerExecution';
import type { CombatStateGraph } from '../state/combatState';
import type { SimulationRandomState } from '../state/environmentState';
import {
  createPostSkillRequestListenerState,
  createTimedMarkerState,
  type EnemyEnvironmentState,
  type StandardCombatEnvironmentState,
} from '../state/environmentState';
import type { CombatSkillCastInfo } from '../state/foundationState';
import type { BuffContainerState } from '../state/instanceState';
/**
 * 标准战斗环境：一场模拟里敌人的元素附着、反应和 Buff 都由它管；
 * 敌人生命与失衡账本由场景装配层创建并以明确依赖注入，本环境只持有同一实例。
 *
 * 能做的就做，做不了的（Buff、瞬时属性、没确认的随机等）直接报错，
 * 绝不用假数据糊弄。调用方必须把命中时需要的数值显式传进来。
 */
import type { CombatBuffDefinitionsDocument } from '../../../../packages/game-data-contract/src/buffs';
import type { HealModifierSide } from '../../../../packages/game-data-contract/src/modifiers';
import type { ResolvedSkillBuffDefinition } from '../../compiler/combatProgram';
import type { ResolvedOperatorPanel } from '../../compiler/resolveOperatorPanel';
import {
  MAIN_ATTRIBUTE_ATTACK_FACTOR,
  SECONDARY_ATTRIBUTE_ATTACK_FACTOR,
} from '../../game-data/battleConstants';
import {
  runtimeTargetFromEntityId,
  isEnemyInstanceId,
  runtimeTargetEntityId,
  type RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';
import type { MultiplyAttributeCalculationAttribute } from '../../game-data/operatorDefinition';
import { ActionBlackboard } from '../actions/actionBlackboard';
import {
  CombatAttributeSet,
  createCombatAttributeModifier,
  type SourceAttributeRequest,
} from '../attributes/combatAttributes';
import {
  ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE,
  createOperatorAttackAttributes,
} from '../attributes/operatorAttackAttributes';
import { BuffDefinitionOperationTarget } from '../buffs/buffDefinitionOperationTarget';
import {
  compileCombatBuffDefinitions,
  CompiledCombatBuffDefinitions,
} from '../buffs/combatBuffDefinitions';
import {
  CombatBuffContainer,
  type CombatBuffContainerOptions,
  type CombatBuff,
} from '../buffs/combatBuffs';
import {
  FINISHER_ELIGIBILITY_BUFF_ID,
  POISE_BREAK_BUFF_ID,
  PoiseBreakBuffRuntime,
} from '../buffs/poiseBreakBuffRuntime';
import type { HealthDamageEventPayload } from '../damage/healthDamage';
import type { PlayerDamageNonRandomRuntimeSnapshot } from '../damage/playerActiveDamageInput';
import {
  PlayerDamageOperationExecutor,
  type PlayerDamageOperationDependencies,
} from '../damage/playerDamageOperationExecutor';
import type { PoiseDamageModifier } from '../damage/poiseDamage';
import {
  initializeEnemyCombatAttributes,
  resolveStaticPlayerDamageSnapshots,
} from '../damage/staticPlayerDamageSnapshots';
import { resolveAbilityEventActionContextBinding } from '../events/abilityEventActionContext';
import {
  AbilityEventDispatcher,
  type AbilityEventFromMap,
  type AbilityEventListener,
} from '../events/abilityEventDispatcher';
import { RecoveryOperationExecutor } from '../heal/recoveryOperationExecutor';
import type { CompoundStatusFactoriesDocument } from '../infliction/compoundStatusFactories';
import { executeCompoundStatusFactory } from '../infliction/compoundStatusFactory';
import type { ElementalInflictionStartedPayload } from '../infliction/elementalInflictionBuffAdapter';
import { ElementalInflictionBuffAdapter } from '../infliction/elementalInflictionBuffAdapter';
import {
  ElementalInflictionOperationExecutor,
  type ElementalInflictionEvent,
  type ElementalInflictionEventPayload,
} from '../infliction/elementalInflictionOperationExecutor';
import type {
  CompoundStatusSkillSettingSource,
  SkillSettingsDocument,
} from '../infliction/skillSettings';
import { createSkillSettingSource } from '../infliction/skillSettings';
import { executeSpellBurst } from '../infliction/spellBurstRuntime';
import type { CriticalSampleSource } from '../random/criticalSampleSource';
import type { ProbabilitySampleSource } from '../random/probabilitySampleSource';
import type { SimulationRandomMode } from '../random/simulationRandom';
import type { CombatReceiptSink } from '../receipt/combatReceipt';
import type { CombatResources } from '../resources/combatResources';
import { CombatVitals } from '../resources/combatVitals';
import { createEnemyCombatVitals } from '../resources/combatVitalsFactory';
import {
  firstCombatEnemy,
  type EnemyPrograms,
  type CombatEnemyProgram,
} from './combatRuntimeProgram';
import { CombatVitalsRuntime } from '../resources/combatVitalsRuntime';
import { ComboSkillConditionRuntime } from '../skills/comboSkillConditionRuntime';
import {
  DeferredCombatAction,
  unavailableAction,
  type CombatEffectHandlers,
} from '../actions/combatOperationDispatch';
import type { ProjectileRuntimeDependencies } from '../skills/skillRuntime';
import type { AbilityEventState } from '../state/foundationState';
import { ATTRIBUTE_MODIFIER_SOURCES, type BuffFinishReason } from '../state/foundationState';
import {
  KnockDownOperationExecutor,
  type KnockDownAbilityEvent,
  type KnockDownEventPayload,
} from '../status/knockDownOperationExecutor';
import { OrdinaryKnockDownRuntime } from '../status/ordinaryKnockDownRuntime';
import type { GameplayTagPredefine } from '../tags/gameplayTagPredefine';
import type { CombatClock } from '../time/combatClock';
import type {
  CombatBattleRuntimeContext,
  CombatRuntimeBindings,
  CombatEffectContext,
  OperatorEffectContext,
} from './combatRuntimeEnvironment';
import type { FrameRuntime } from './combatFramePipeline';

type DamageStep = ResolvedCombatStepForKind<'dealDamage'>;

type BindableCombatRuntimeContext = Pick<
  CombatBattleRuntimeContext,
  'enemy' | 'clock' | 'resources' | 'receipt'
> &
  Partial<CombatBattleRuntimeContext>;

/** 名称从载荷表派生，不另维护可能漂移的广播键清单；不等于公共可配置事件集合。 */
export type StandardPlayerDamageEvent = keyof StandardPlayerDamagePayloadMap;

/**
 * 公共键沿用唯一载荷表；组件/流程通知直接复用生产端类型。
 * 这些额外键不是新增的可配置 AbilityEvent，不借内部通知类型化扩大游戏机制范围。
 */
export interface StandardPlayerDamagePayloadMap
  extends
    AbilityEventPayloadMap,
    Record<Exclude<KnockDownAbilityEvent, keyof AbilityEventPayloadMap>, KnockDownEventPayload> {
  beforeKillEntity: HealthDamageEventPayload;
  beforeOutputPoiseDamage: PoiseDamageModifier;
  beforeTakePoiseDamage: PoiseDamageModifier;
  takePoiseDamage: PoiseDamageModifier;
  beforeTakeSpellBurst: AbilityEventPayloadMap['beforeOutputSpellBurst'];
  elementalInflictionStarted: ElementalInflictionStartedPayload;
  poiseRecovered: Readonly<Record<string, never>>;
}

/** 场景装配和恢复共用的规则，不能捕获单次模拟的随机状态。 */
export interface PlayerDamageRules {
  /** 有施法上下文时可补充额外倍率和分类，伤害标签仍参与判定。 */
  readonly resolveNonRandomRuntimeSnapshot?: (
    context: CombatEffectContext,
    step: DamageStep,
  ) => PlayerDamageNonRandomRuntimeSnapshot;
  /** 提供后，`applyElementalInfliction` 步骤按定义附着状态机执行。 */
  readonly elementalInflictionDocument?: CombatBuffDefinitionsDocument;
  /** 法术爆发倍率来源；缺失时爆发触发会明确失败。 */
  readonly spellInflictionSettings?: SkillSettingsDocument;
  /** 异类附着按元素方向读取的原生短生命周期工厂。 */
  readonly compoundStatusFactories?: CompoundStatusFactoriesDocument;
}

export interface PlayerDamageOptions extends PlayerDamageRules {
  readonly criticalSamples: CriticalSampleSource;
  /** RandomUtil.Dice 的独立样本源，不与暴击随机流混用。 */
  readonly probabilitySamples?: ProbabilitySampleSource;
  readonly randomMode?: SimulationRandomMode;
  /** 必须与两个样本端口实际消费的状态一致；自定义源不能用空状态冒充。 */
  readonly randomState?: SimulationRandomState;
}

export interface StandardPlayerDamageEnvironmentOptions extends PlayerDamageOptions {
  readonly enemyPrograms: EnemyPrograms;
  readonly weaknessBreakStagger?: ReadonlyMap<string, number>;
  readonly hitCriticalOverrides?: Readonly<Record<string, boolean>>;
  /** 已复制的环境数据；提供时构造过程只绑定数据，不重新初始化其中的账本。 */
  readonly restoredState?: StandardCombatEnvironmentState;
  /** 与 restoredState 同一切面中的原生事件目录；处理函数由各来源宿主随后按编号重绑。 */
  readonly restoredEventStates?: NonNullable<CombatStateGraph['events']['native']>;
  /** 与整场候选图共享的实体 Buff 数据；实例对象和生命周期关系由装配层随后统一绑定。 */
  readonly restoredOperatorBuffs?: ReadonlyMap<string, BuffContainerState<string>>;
  /** 当前帧主控身份由场景控制时间线提供；仅在伤害修正使用该条件时需要。 */
  readonly isOperatorControlled?: (operatorId: string, frame: number) => boolean;
  /**
   * 普通倒地的装配端口，由调用方提供倒地结束后的处理。
   * 标准伤害模拟到期直接解除倒地，不模拟起身动画阶段。
   */
  readonly tagPredefine?: GameplayTagPredefine;
  readonly knockDown?: {
    readonly predefine: GameplayTagPredefine;
    readonly onDurationElapsed: (runtime: OrdinaryKnockDownRuntime) => void;
  };
}

function panelAttackDetail(panel: ResolvedOperatorPanel) {
  if (panel.attackDetail === undefined) return undefined;
  return {
    panelAttack: panel.attack,
    ...panel.attackDetail,
    mainAttribute: panel.mainAttribute,
    secondaryAttribute: panel.secondaryAttribute,
    attributes: panel.attributes,
    coefficients: Object.fromEntries(
      Object.keys(ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE).map(attribute => [
        attribute,
        (panel.mainAttribute === attribute ? MAIN_ATTRIBUTE_ATTACK_FACTOR : 0) +
          (panel.secondaryAttribute === attribute ? SECONDARY_ATTRIBUTE_ATTACK_FACTOR : 0),
      ]),
    ) as Record<keyof typeof ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE, number>,
  };
}
interface EnemyCombatRuntime {
  readonly program: CombatEnemyProgram;
  readonly ownerId: string;
  readonly vitals: CombatVitals;
  readonly attributes: CombatAttributeSet<string>;
  readonly buffs: CombatBuffContainer<string>;
  readonly buffRuntime: BuffDefinitionOperationTarget<string>;
  readonly knockDown: OrdinaryKnockDownRuntime | null;
  readonly poiseBreakBuffs: PoiseBreakBuffRuntime;
  vitalsRuntime: CombatVitalsRuntime | null;
  healthChanged?: () => void;
  lifecycle?: EnemyLifecycle;
}

export class StandardPlayerDamageEnvironment {
  readonly #beforeBuffImmunityEvents: BeforeBuffImmunityEvents = {
    beforeOutput: event => this.#emit(event.sourceId, 'beforeOutputBuffBeforeImmune', event),
    beforeAdded: event => this.#emit(event.targetId, 'beforeAddedBuffBeforeImmune', event),
  };

  readonly runtimeState: StandardCombatEnvironmentState;
  readonly runtimeOptions: CombatRuntimeBindings;
  readonly #events = new Map<
    string,
    AbilityEventDispatcher<StandardPlayerDamageEvent, StandardPlayerDamagePayloadMap>
  >();
  readonly #operatorBuffRuntimes = new Map<string, BuffDefinitionOperationTarget<string>>();
  readonly #postSkillRequestListeners = new Map<
    string,
    Map<number, (info: CombatSkillCastInfo | null) => void>
  >();
  readonly #postSkillRequestListenerState: ReturnType<typeof createPostSkillRequestListenerState>;
  readonly #inflictionAdapters = new Map<string, ElementalInflictionBuffAdapter<string>>();
  #resolveAbilitySystemSourceId: (entityId: string) => string = entityId => entityId;
  #resolveSharedDamageTransfer: PlayerDamageOperationDependencies['resolveSharedDamageTransfer'];
  #targetExists: PlayerDamageOperationDependencies['targetExists'];
  #resolveCombatSemanticEvents: (() => CombatSemanticEventRuntime) | undefined;
  #resolveProjectileRuntimeDependencies:
    ((definitionOperatorId: string) => ProjectileRuntimeDependencies) | null = null;
  readonly #operatorPanels = new Map<string, ResolvedOperatorPanel>();
  readonly #operatorVitals = new Map<string, CombatVitals>();
  #clock: CombatClock | null = null;
  #isOperatorControlled: ((operatorId: string, frame: number) => boolean) | undefined;
  #receipt: CombatReceiptSink | null = null;
  #elementalDefinitions: CompiledCombatBuffDefinitions<string> | null = null;
  #skillSettings: CompoundStatusSkillSettingSource | null = null;
  readonly #poiseBreakDefinitions = new Map<
    string,
    Readonly<Record<string, ResolvedSkillBuffDefinition>>
  >();
  readonly #primaryEnemyId: string;
  #resources: CombatResources | null = null;
  #boundByAssembly = false;
  readonly #eventStates: NonNullable<CombatStateGraph['events']['native']>;

  readonly #enemies = new Map<string, EnemyCombatRuntime>();

  get #primaryEnemy(): EnemyCombatRuntime {
    const enemy = this.#enemies.get(this.#primaryEnemyId);
    if (enemy === undefined) throw new Error('primary enemy is not initialized');
    return enemy;
  }

  #createEnemyRuntime(
    ownerId: string,
    program: CombatEnemyProgram,
    restored?: EnemyEnvironmentState,
  ): EnemyCombatRuntime {
    const restoredEnemyBuffs = restored?.buffs;
    const vitals = restored
      ? CombatVitals.bindRuntimeState(restored.vitals)
      : createEnemyCombatVitals(program);
    this.#bindHealthChangeEvent(ownerId, vitals);
    const options = this.options;
    const enemyAttributes = new CombatAttributeSet<string>(restoredEnemyBuffs?.attributes);
    if (restoredEnemyBuffs === undefined)
      enemyAttributes.define('MaxHp', vitals.maxHealth, { minimum: 0 });
    enemyAttributes.bindChangeObserver('MaxHp', (value, previous) =>
      vitals.synchronizeMaxHealth(value, previous),
    );
    if (restoredEnemyBuffs === undefined) {
      enemyAttributes.define('PoiseRecTime', vitals.runtimeState.poiseRecoveryTime, {});
      enemyAttributes.define(
        'PoiseRecTimeScalar',
        vitals.runtimeState.poiseRecoveryTimeMultiplier,
        { minimum: 0 },
      );
    }
    enemyAttributes.bindChangeObserver('PoiseRecTime', value => {
      vitals.runtimeState.poiseRecoveryTime = value;
    });
    enemyAttributes.bindChangeObserver('PoiseRecTimeScalar', value => {
      vitals.runtimeState.poiseRecoveryTimeMultiplier = value;
    });
    if (!restored) {
      enemyAttributes.define('MaxPoise', vitals.maxPoise, {});
      enemyAttributes.define('Level', program.source.level, {});
      initializeEnemyCombatAttributes(enemyAttributes, program.defenderAttributes);
    }
    enemyAttributes.bindChangeObserver('MaxPoise', (value, previous) => {
      const previousPoise = vitals.poise;
      vitals.synchronizeMaxPoise(value, previous);
      const clock = this.#requireClock();
      this.#requireReceipt().record({
        frame: clock.frame,
        time: clock.time,
        event: 'MaxPoiseChanged',
        targetId: ownerId,
        data: {
          previousPoise,
          previousMaxPoise: previous,
          currentPoise: vitals.poise,
          maxPoise: value,
        },
      });
    });
    const enemyBlackboard =
      restoredEnemyBuffs === undefined
        ? undefined
        : ActionBlackboard.bindRuntimeState(restoredEnemyBuffs.entityBlackboard);
    const buffs = new CombatBuffContainer(ownerId, enemyAttributes, {
      ...this.#buffHooks(ownerId),
      entityBlackboard: enemyBlackboard,
      onBuffReleased: buff => this.#buffReceipts.removed(buff, 'other', 'BuffReleased'),
      restoredState: restoredEnemyBuffs,
    });
    const buffRuntime = this.#createBuffRuntime(buffs);
    const knockDown =
      options.knockDown === undefined
        ? null
        : new OrdinaryKnockDownRuntime(
            buffs,
            options.knockDown.predefine,
            options.knockDown.onDurationElapsed,
            restored?.knockDown ?? undefined,
          );
    const poiseBreakBuffs = new PoiseBreakBuffRuntime(buffRuntime, restored?.poiseBreakBuffs);
    return {
      ownerId,
      program,
      vitals,
      attributes: enemyAttributes,
      buffs,
      buffRuntime,
      knockDown,
      poiseBreakBuffs,
      vitalsRuntime: null,
    };
  }

  constructor(readonly options: StandardPlayerDamageEnvironmentOptions) {
    const restored = options.restoredState;
    this.#primaryEnemyId = firstCombatEnemy(options.enemyPrograms)[0];
    if (restored?.shared.random != null && restored.shared.random !== options.randomState) {
      throw new Error('restored random source must use the environment state ledger');
    }
    this.#eventStates = options.restoredEventStates ?? new Map();
    this.#postSkillRequestListenerState =
      restored?.shared.postSkillRequestListeners ?? createPostSkillRequestListenerState();
    for (const [operatorId, state] of restored?.shared.operatorVitals ?? []) {
      const vitals = CombatVitals.bindRuntimeState(state);
      this.#bindHealthChangeEvent(operatorId, vitals);
      this.#operatorVitals.set(operatorId, vitals);
    }
    this.runtimeState = restored ?? {
      enemies: new Map(),
      shared: {
        buffFrameEndEvents: new Map(),
        random: options.randomState ?? null,
        operatorVitals: new Map(),
        postSkillRequestListeners: this.#postSkillRequestListenerState,
      },
    };
    const ledgers = new Set<CombatVitals['runtimeState']>();
    for (const [id, program] of options.enemyPrograms) {
      if (!isEnemyInstanceId(id)) throw new Error(`invalid enemy instance identity '${id}'`);
      if (program.id !== undefined && program.id !== id)
        throw new Error(`enemy '${id}' has an inconsistent program identity`);
      const state = restored?.enemies.get(id);
      if (restored && !state) throw new Error(`restored enemy '${id}' is missing its state`);
      if (state) {
        if ((state.knockDown === null) !== (options.knockDown === undefined))
          throw new Error('restored knock-down state does not match the environment program');
        if (ledgers.has(state.vitals))
          throw new Error(`enemy '${id}' shares another enemy's health ledger`);
        ledgers.add(state.vitals);
      }
      this.#enemies.set(id, this.#createEnemyRuntime(id, program, state));
    }
    for (const id of restored?.enemies.keys() ?? []) {
      if (!this.#enemies.has(id)) throw new Error(`restored enemy '${id}' is missing its program`);
    }
    if (restored === undefined) {
      for (const [id, enemy] of this.#enemies)
        this.runtimeState.enemies.set(id, {
          timedMarkers: createTimedMarkerState(),
          initialVitals: {
            health: enemy.vitals.health,
            poise: enemy.vitals.poise,
            maxHealth: enemy.vitals.maxHealth,
            maxPoise: enemy.vitals.maxPoise,
          },
          lifecycle: enemy.lifecycle?.runtimeState,
          vitals: enemy.vitals.runtimeState,
          buffs: enemy.buffs.runtimeState,
          knockDown: enemy.knockDown?.runtimeState ?? null,
          poiseBreakBuffs: enemy.poiseBreakBuffs.runtimeState,
        });
    }
    this.runtimeOptions = {
      enemyInstances: this.#enemies,
      bindEnemyHealthChanged: (id, listener, lifecycle) => {
        const enemy = this.#enemies.get(id);
        if (!enemy) throw new Error(`enemy '${id}' has no environment state`);
        enemy.lifecycle = lifecycle;
        enemy.healthChanged = listener;
      },
      ...(options.probabilitySamples === undefined
        ? {}
        : { probabilitySamples: options.probabilitySamples }),
      submitCastRandomSeed: (castId, seed) => {
        const state = this.runtimeState.shared.random;
        if (state !== null) submitSimulationCastSeed(state, castId, seed);
        else if (seed !== undefined)
          throw new Error('cast seed requires stateful simulation random');
      },
      registerCombatAbilityEvent: this.#registerCombatEvent,
      bindBattleRuntime: context => {
        this.#bindBattleRuntime(context);
        const { enemies, shared: environmentState } = this.runtimeState;
        return {
          eventStates: this.#eventStates,
          environmentState,
          enemyStates: enemies,
          frameEndEvents: { advanceFrame: () => this.#flushBuffFrameEndEvents() },
        };
      },
      createOperatorBuffRuntime: (operatorId, panel, restoredState) => {
        if (!this.#boundByAssembly) this.#bindOperator(operatorId, panel);
        return this.#operatorBuffRuntime(operatorId, panel, restoredState);
      },
      resolveMaxUltimateEnergy: operatorId =>
        this.#operatorBuffRuntime(operatorId).container.attributes.get('MaxUltimateSp'),
      resolveUltimateEnergyGainMultiplier: operatorId =>
        this.#operatorBuffRuntime(operatorId).container.attributes.get('UltimateSpGainScalar'),
      createAbilityEntityBuffRuntime: (
        entityId,
        entityBlackboard,
        target,
        bornTags,
        restoredState,
      ) => {
        const container = new CombatBuffContainer(
          entityId,
          new CombatAttributeSet<string>(restoredState?.attributes),
          {
            ...this.#buffHooks(entityId),
            entityBlackboard,
            onBuffReleased: buff => this.#buffReceipts.removed(buff, 'other', 'BuffReleased'),
            restoredState,
          },
        );
        if (restoredState === undefined) container.addEntityTags(bornTags);
        return this.#createBuffRuntime(container, target);
      },
      createBirthRecovery: context => this.#createRecovery(context),
      createOperatorEffects: context => this.#bindEffects(context),
      readSourceAttributeValue: (sourceId, request) =>
        this.#readSourceAttributeValue(sourceId, request),
      emitAbilityEvent: (entityId, event, payload) => this.#emit(entityId, event, payload),
      onPostSkillCastRequest: (ownerId, info) => {
        const handlers = (
          this.#postSkillRequestListenerState.registrationsByOwner.get(ownerId) ?? []
        ).map(id => {
          const handle = this.#postSkillRequestListeners.get(ownerId)?.get(id);
          if (handle === undefined) {
            throw new Error(`post-skill request listener '${ownerId}:${id}' is not bound`);
          }
          return handle;
        });
        for (const handle of handlers) handle(info);
      },
      clearPendingAbilityEvents: entityId => {
        this.runtimeState.shared.buffFrameEndEvents.delete(entityId);
      },
      createEquipmentEffects: context => this.#bindEffects(context),
      registerAbilityEventAction: this.#registerAbilityAction,
      registerComboSkillCondition: registration =>
        this.comboConditions.registerPendingCondition(registration),
      // 固定木桩投影：没有干员死亡或敌方沉默状态；不把 HP=0 当 markDie，也不猜查询 Tag。
      // 未来若引入这两类外部事实，调用方必须覆盖该资格端口。
      comboConditionEligibility: { isAlive: () => true, isSilenced: () => false },
      resolveOperatorVitals: operatorId => this.#requireOperatorVitals(operatorId),
    };
  }

  get enemyVitals(): CombatVitals {
    return this.#primaryEnemy.vitals;
  }

  /** 按真实实体身份读取同一份生命、Buff、附着与控制状态，不从主敌人复制。 */
  enemyInstance(ownerId: string): EnemyCombatRuntime | undefined {
    return this.#enemies.get(ownerId);
  }

  /** 已绑定敌人时返回账本推进器；空场景（从未绑定敌人）返回 null。 */
  get enemyVitalsRuntime(): FrameRuntime | null {
    return this.#primaryEnemy.vitalsRuntime;
  }

  /** Buff.Reset 的接收侧与来源侧收集共用本次新实例黑板，早于寿命及修正参数求值。 */
  #collectBuffBlackboard(
    ownerId: string,
    definition: CombatBuffDefinition<string>,
    sourceId: string,
    blackboard: ActionBlackboard,
    modifiedKeys: Set<string>,
    skillCastInfo: CombatSkillCastInfo | null,
  ): void {
    const payload = {
      targetId: ownerId,
      sourceId,
      buffId: definition.id,
      buffTags: definition.applyTags ?? [],
      blackboard,
      modifiedKeys,
      skillCastInfo,
    };
    this.#emit(ownerId, 'collectAddedBuffBlackboard', payload);
    this.#emit(sourceId, 'collectOutputBuffBlackboard', payload);
  }

  #registerPostSkillRequest(
    ownerId: string,
    handle: (info: CombatSkillCastInfo | null) => void,
    restoredRegistrationId?: number,
  ): { readonly registrationId: number; dispose(): void } {
    const registrationId =
      restoredRegistrationId ??
      registerPostSkillRequestListener(this.#postSkillRequestListenerState, ownerId);
    if (restoredRegistrationId !== undefined) {
      requirePostSkillRequestListener(
        this.#postSkillRequestListenerState,
        ownerId,
        restoredRegistrationId,
      );
    }
    let listeners = this.#postSkillRequestListeners.get(ownerId);
    if (listeners === undefined) {
      listeners = new Map();
      this.#postSkillRequestListeners.set(ownerId, listeners);
    }
    if (listeners.has(registrationId)) {
      throw new Error(
        `post-skill request listener '${ownerId}:${registrationId}' is already bound`,
      );
    }
    listeners.set(registrationId, info => handle(info));
    return {
      registrationId,
      dispose: () => {
        if (!listeners.delete(registrationId)) return;
        unregisterPostSkillRequestListener(
          this.#postSkillRequestListenerState,
          ownerId,
          registrationId,
        );
        if (listeners.size === 0 && this.#postSkillRequestListeners.get(ownerId) === listeners)
          this.#postSkillRequestListeners.delete(ownerId);
      },
    };
  }

  eventsFor(
    entityId: string,
  ): AbilityEventDispatcher<StandardPlayerDamageEvent, StandardPlayerDamagePayloadMap> {
    let dispatcher = this.#events.get(entityId);
    if (dispatcher === undefined) {
      dispatcher = new AbilityEventDispatcher<
        StandardPlayerDamageEvent,
        StandardPlayerDamagePayloadMap
      >(
        this.#eventStates.get(entityId) as AbilityEventState<StandardPlayerDamageEvent> | undefined,
      );
      this.#events.set(entityId, dispatcher);
      this.#eventStates.set(entityId, dispatcher.runtimeState);
    }
    return dispatcher;
  }

  #bindOperator(
    operatorId: string,
    panel: ResolvedOperatorPanel | undefined,
    definitions?: CombatEffectContext['buffDefinitions'],
  ): void {
    if (definitions?.[POISE_BREAK_BUFF_ID] !== undefined)
      this.#poiseBreakDefinitions.set(operatorId, definitions);
    if (panel !== undefined) {
      this.#operatorPanels.set(operatorId, panel);
      this.#ensureOperatorVitals(operatorId, panel);
    }
  }

  #bindEffects(context: CombatEffectContext): CombatEffectHandlers {
    const operatorId =
      'program' in context
        ? (context.sourceOperatorId ?? context.program.operatorId)
        : context.operatorId;
    this.#bindBattleRuntime(context);
    if (!this.#boundByAssembly)
      this.#bindOperator(operatorId, context.panel, context.buffDefinitions);
    // 宿主属性在注册时就应可用，即使第一个动作只施加 Buff 而不造成伤害。
    this.#operatorBuffRuntime(operatorId, context.panel);
    return {
      damage: new DeferredCombatAction(
        () => new PlayerDamageOperationExecutor(this.#damageDependencies(operatorId, { context })),
      ),
      infliction:
        'program' in context
          ? new DeferredCombatAction(() => this.#createInflictionExecutor(context))
          : unavailableAction,
      knockDown:
        'program' in context
          ? new DeferredCombatAction(() => this.#createKnockDownExecutor(context))
          : unavailableAction,
      recovery: new DeferredCombatAction(() => this.#createRecovery(context)),
    };
  }

  #createKnockDownExecutor(context: OperatorEffectContext): CombatEffectHandlers['knockDown'] {
    const control = this.options.knockDown;
    if (!control) return unavailableAction;

    const record = (event: string, payload: KnockDownEventPayload) =>
      context.receipt.record({
        frame: context.clock.frame,
        time: context.clock.time,
        event,
        sourceId: payload.sourceId,
        targetId: payload.targetId,
        data: { type: 'knockDown' },
      });
    return new KnockDownOperationExecutor({
      exitOwnerControl: ownerId => {
        // 无受控组件的宿主无需处理；不能改为结束宿主的异常 Buff。
        this.#enemies.get(ownerId)?.knockDown?.exit();
      },
      queryTargets: (query, actionContext) => {
        if (context.queryTargets === undefined)
          throw new Error('knock-down target query is unavailable');
        return context.queryTargets(query, actionContext);
      },
      resolveTarget: selected => {
        const target = context.resolveInflictionTarget?.(selected) ?? selected;
        if (target.kind !== 'enemy')
          throw new Error('knock-down receiver requires a supported control binding');
        const receiver = this.#enemies.get(runtimeTargetEntityId(target));
        if (receiver?.knockDown == null)
          throw new Error('knock-down target has no control runtime');
        return {
          target: receiver.buffRuntime,
          isTargetAlive: () => receiver.lifecycle?.alive ?? true,
          getControl: () => receiver.knockDown!,
        };
      },
      predefine: control.predefine,
      readSourceDurationAddition: sourceId =>
        this.#entityBuffContainer(sourceId).attributes.get('KnockDownTimeAddition'),
      resolveBuffDefinition: id => context.buffDefinitions?.[id],
      emit: (event, payload) => {
        const output =
          event === 'beforeOutputKnockDown' ||
          event === 'afterOutputKnockDown' ||
          event === 'beforeOutputPhysicalInfliction' ||
          event === 'afterOutputPhysicalInfliction';
        this.#emit(output ? payload.sourceId : payload.targetId, event, payload);
      },
      onNoGuard: payload => record('PhysicalNoGuardApplied', payload),
      // 木桩不安装敌人动作/动画控制回调，组件的 Buff、标签、计时和事件已经保留。
      onControlApplied: () => {},
      onPhysicalInflictionApplied: payload => record('PhysicalInflictionApplied', payload),
    });
  }

  #createRecovery(
    context: Pick<OperatorEffectContext, 'clock' | 'receipt' | 'semanticEvents' | 'queryTargets'>,
  ): CombatEffectHandlers['recovery'] {
    return new RecoveryOperationExecutor({
      clock: context.clock,
      receipt: context.receipt,
      readAttribute: (id, attribute) => this.#readRecoveryAttribute(id, attribute),
      queryTargets: (query, operationContext) => {
        if (context.queryTargets === undefined)
          throw new Error('recovery target query is unavailable');
        return context.queryTargets(query, operationContext);
      },
      resolveVitals: entityId => this.#entityVitals(entityId),
      isTargetAlive: entityId => this.#enemies.get(entityId)?.lifecycle?.alive ?? true,
      applyHealModifiers: (timing, side, healContext) =>
        this.#healBuffContainer(
          side,
          healContext.healerId,
          healContext.receiverId,
        ).applyHealModifiers(timing, side, healContext),
      resolveHealingIncrease: (side, operatorId) =>
        this.#readSourceAttributeValue(operatorId, {
          attribute: {
            kind: 'specific',
            key: side === 'healer' ? 'healOutputIncrease' : 'healTakenIncrease',
          },
          stage: 'finalNonConverted',
        }),
      emitSuccessfulHeal: event => {
        this.#publish(
          event.event === 'outputHeal' ? event.payload.sourceId : event.payload.targetId,
          event,
        );
      },
    });
  }

  #createInflictionExecutor(context: OperatorEffectContext): CombatEffectHandlers['infliction'] {
    if (this.options.elementalInflictionDocument === undefined) return unavailableAction;
    return new ElementalInflictionOperationExecutor({
      resolveDefaultTarget: context.resolveDefaultDamageTarget,
      hasEnemy: id => this.#enemies.has(id),
      queryTargets: context.queryTargets,
      resolveInflictionTarget: context.resolveInflictionTarget,
      sourceOperatorId: context.program.operatorId,
      castId: context.castId,
      targetId: this.#primaryEnemyId,
      skillId: context.program.skillId,
      clock: context.clock,
      receipt: context.receipt,
      getExistingAttachment: (sourceId, targetId) =>
        this.#inflictionAdapter(sourceId, targetId).getExistingAttachment(),
      applyOperation: (operation, skillCastInfo, producedBy, sourceId, targetId) => {
        if (operation.kind === 'triggerBurst') {
          // 元素目录只提供系统身份；已生成的完整定义必须独占执行，不能再叠加旧聚合回调。
          const buffId = this.#ensureElementalDefinitions().getBurst(operation.element).id;
          const definition = context.buffDefinitions?.[buffId];
          if (definition !== undefined) {
            const buff = this.#enemies.get(targetId)!.buffRuntime.applyScoped({
              buffId,
              definition,
              sourceId,
              definitionOwnerId: context.program.operatorId,
              sourceActionId: context.program.skillId,
              blackboardValues: {},
              skillCastInfo,
              producedBy,
            });
            return buff === null ? undefined : { buffId, instanceId: buff.reference.instanceId };
          }
        }
        // 未迁移的定义继续走兼容目录；定义存在但无效时直接失败，不回退掩盖错误。
        return this.#inflictionAdapter(sourceId, targetId).apply(operation, {
          skillCastInfo,
          producedBy,
        });
      },
      // 原生 TriggerSpellBurstEventAction 只发布事件；后续 DamageAction 自己结算伤害。
      triggerSpellBurst: payload => this.#emitSpellBurstEvents(payload),
      emitSourceEvent: (event, payload) => this.#emitInfliction(payload.sourceId, event, payload),
      emitTargetEvent: (event, payload) => this.#emitInfliction(payload.targetId, event, payload),
    });
  }

  #bindBattleRuntime(context: BindableCombatRuntimeContext): void {
    if (this.#boundByAssembly && this.#clock !== context.clock) {
      throw new Error('standard player damage environment cannot be shared across battle clocks');
    }
    if (this.#boundByAssembly && this.#receipt !== context.receipt) {
      throw new Error('standard player damage environment cannot be shared across battle receipts');
    }
    if (this.#boundByAssembly && this.#resources !== context.resources) {
      throw new Error(
        'standard player damage environment cannot be shared across battle resources',
      );
    }
    if (this.#primaryEnemy.program !== context.enemy) {
      throw new Error('standard player damage environment cannot be shared across enemies');
    }
    if (this.#boundByAssembly) return;
    this.#resolveAbilitySystemSourceId =
      context.resolveAbilitySystemSourceId ?? this.#resolveAbilitySystemSourceId;
    this.#targetExists = context.targetExists ?? this.#targetExists;
    this.#resolveSharedDamageTransfer =
      context.resolveSharedDamageTransfer ?? this.#resolveSharedDamageTransfer;
    this.#resolveCombatSemanticEvents =
      context.resolveCombatSemanticEvents ?? this.#resolveCombatSemanticEvents;
    this.#clock = context.clock;
    this.#isOperatorControlled =
      context.isOperatorControlled ??
      this.#isOperatorControlled ??
      this.options.isOperatorControlled;
    this.#receipt = context.receipt;
    this.#resources = context.resources;
    if (context.resolveProjectileRuntimeDependencies !== undefined) {
      this.#resolveProjectileRuntimeDependencies = context.resolveProjectileRuntimeDependencies;
    }
    if (context.operators) {
      for (const operator of context.operators)
        this.#bindOperator(operator.operatorId, operator.panel, operator.buffDefinitions);
      this.#boundByAssembly = true;
    }
    for (const enemy of this.#enemies.values()) {
      if (enemy.vitalsRuntime !== null) continue;
      enemy.vitalsRuntime = new CombatVitalsRuntime({
        ownerId: enemy.ownerId,
        clock: context.clock,
        vitals: enemy.vitals,
        receipt: context.receipt,
        emitOwnerEvent: event => this.#emit(enemy.ownerId, event, {}),
        beforePoiseRecovered: () => enemy.poiseBreakBuffs.recover(),
      });
    }
  }

  #ensureOperatorVitals(operatorId: string, panel: ResolvedOperatorPanel): CombatVitals {
    const existing = this.#operatorVitals.get(operatorId);
    if (existing !== undefined) return existing;
    const vitals = new CombatVitals({
      health: panel.health,
      maxHealth: panel.health,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 0,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    this.#operatorVitals.set(operatorId, vitals);
    this.#bindHealthChangeEvent(operatorId, vitals);
    this.runtimeState.shared.operatorVitals.set(operatorId, vitals.runtimeState);
    return vitals;
  }

  #bindHealthChangeEvent(ownerId: string, vitals: CombatVitals): void {
    vitals.bindHealthChangeObserver(maximumChange => {
      if (maximumChange !== undefined) {
        const clock = this.#requireClock();
        this.#requireReceipt().record({
          frame: clock.frame,
          time: clock.time,
          event: 'MaxHealthChanged',
          sourceId: ownerId,
          targetId: ownerId,
          data: {
            ...maximumChange,
            currentHealth: vitals.health,
            maxHealth: vitals.maxHealth,
          },
        });
        if (vitals.health === maximumChange.previousHealth && vitals.health === 0) return;
      }
      this.#publish(ownerId, {
        event: 'hpChanged',
        payload: { sourceId: ownerId, targetId: ownerId },
      });
      this.#enemies.get(ownerId)?.healthChanged?.();
    });
  }

  #requireOperatorVitals(operatorId: string): CombatVitals {
    const vitals = this.#operatorVitals.get(operatorId);
    if (vitals === undefined) {
      throw new Error(`operator '${operatorId}' has no resolved health ledger`);
    }
    return vitals;
  }

  #entityVitals(entityId: string): CombatVitals {
    return this.#enemies.get(entityId)?.vitals ?? this.#requireOperatorVitals(entityId);
  }

  #operatorBuffRuntime(
    operatorId: string,
    panel?: ResolvedOperatorPanel,
    restoredState?: BuffContainerState<string>,
  ): BuffDefinitionOperationTarget<string> {
    let runtime = this.#operatorBuffRuntimes.get(operatorId);
    if (
      runtime !== undefined &&
      restoredState !== undefined &&
      runtime.runtimeState !== restoredState
    ) {
      throw new Error(`restored operator Buff container '${operatorId}' is already bound`);
    }
    if (runtime === undefined) {
      const configuredState = restoredState ?? this.options.restoredOperatorBuffs?.get(operatorId);
      const attributes =
        configuredState === undefined
          ? panel === undefined
            ? new CombatAttributeSet<string>()
            : createOperatorAttackAttributes(panel)
          : new CombatAttributeSet<string>(configuredState.attributes);
      if (panel !== undefined && configuredState === undefined)
        attributes.define('MaxHp', panel.health, { minimum: 0 });
      if (panel !== undefined && configuredState === undefined)
        attributes.define('Level', panel.level, {});
      if (configuredState === undefined) {
        const resource = this.#resources?.runtimeState.operators.get(operatorId);
        if (resource !== undefined)
          attributes.define('MaxUltimateSp', resource.maxUltimateEnergy, {});
      }
      if (configuredState !== undefined) bindOperatorResistanceDerivation(attributes);
      attributes.bindChangeObserver('MaxHp', (value, previous) =>
        this.#requireOperatorVitals(operatorId).synchronizeMaxHealth(value, previous),
      );
      attributes.bindChangeObserver('MaxUltimateSp', () => {
        if (this.#resources === null) return;
        const change = this.#resources.changeUltimateEnergy(operatorId, 0);
        if (!change.applied) return;
        const clock = this.#requireClock();
        this.#requireReceipt().record({
          frame: clock.frame,
          time: clock.time,
          event: 'UltimateEnergyChanged',
          sourceId: operatorId,
          targetId: operatorId,
          data: { ...change, recipient: 'operator' },
        });
      });
      const entityBlackboard =
        configuredState === undefined
          ? undefined
          : ActionBlackboard.bindRuntimeState(configuredState.entityBlackboard);
      const container = new CombatBuffContainer(operatorId, attributes, {
        ...this.#buffHooks(operatorId),
        entityBlackboard,
        resolveAttributeSelector: selector => {
          if (panel === undefined) {
            throw new Error(
              `operator '${operatorId}' attribute selector requires a resolved panel`,
            );
          }
          return selector.kind === 'main'
            ? [panel.mainAttribute]
            : selector.kind === 'secondary'
              ? [panel.secondaryAttribute]
              : (['strength', 'agility', 'intellect', 'will'] as const);
        },
        restoredState: configuredState,
      });
      runtime = this.#createBuffRuntime(container);
      this.#operatorBuffRuntimes.set(operatorId, runtime);
    }
    return runtime;
  }

  /** 能力实体携带自己的目标上下文。只有干员和敌人需要把施加事实投到状态栏。 */
  #createBuffRuntime(container: CombatBuffContainer<string>, currentTarget?: RuntimeTargetRef) {
    const { ownerId } = container;
    return new BuffDefinitionOperationTarget(
      container,
      {
        get: id => this.#resolveEnvironmentBuffDefinition(id),
      },
      {
        currentTarget,
        beforeImmunityEvents: this.#beforeBuffImmunityEvents,
        onBuffApplied: (event, buff) => {
          if (currentTarget === undefined) this.#buffReceipts.applied(event, buff);
          this.#emit(ownerId, 'addedBuff', event);
        },
        onBeforeBuffApplied: event => this.#emit(event.sourceId, 'beforeOutputBuff', event),
        onOutputBuff: event => this.#emit(event.sourceId, 'outputBuff', event),
        onBeforeBuffAdded: event => this.#emit(ownerId, 'beforeAddedBuff', event),
        registerAbilityEventAction: (...args) => this.#registerAbilityAction(ownerId, ...args),
        registerAbilityEventCallback: (event, handle, subscriptions) =>
          this.#subscribe(
            { ownerId, scope: 'operator', event, phase: 'callback', priority: 0, subscriptions },
            handle,
          ),
        registerPostSkillCastRequest: (handle, id) =>
          this.#registerPostSkillRequest(ownerId, handle, id),
        resolveProjectileRuntimeDependencies: id => this.#requireProjectileRuntimeDependencies(id),
        resolveCombatSemanticEvents: () => this.#resolveCombatSemanticEvents?.(),
      },
    );
  }

  readonly #registerAbilityAction: RegisterAbilityEventAction = (
    ownerId,
    event,
    priority,
    handle,
    subscriptions,
  ) =>
    this.#registerCombatEvent(
      { ownerId, scope: 'operator', event, phase: 'action', priority, subscriptions },
      handle,
    );

  readonly #registerCombatEvent: RegisterCombatAbilityEvent = (request, handle) =>
    this.#subscribe(request, context =>
      handle(context, this.#resolveAbilityEventRuntimeActionContext(context)),
    );

  #subscribe<Name extends AbilityEvent>(
    request: CombatEventSubscription<Name>,
    receive: (event: CombatAbilityEvent<Name>) => void,
  ): TrackedAbilityEventRegistration {
    const { ownerId, scope, subscriptions } = request;
    const count = scope === 'team' ? this.#operatorBuffRuntimes.size : 1;
    if (subscriptions && subscriptions.length !== count)
      throw new Error(
        `saved '${request.event}' subscription count does not match '${scope}' scope`,
      );

    // 只在本次订阅的发布者中匹配已有引用。全队订阅按目录身份恢复，允许队伍顺序变化。
    const attach = (id: string) => {
      const saved = subscriptions?.find(reference => reference.state === this.#eventStates.get(id));
      if (subscriptions && !saved)
        throw new Error(`saved '${request.event}' subscription does not belong to '${id}'`);
      return this.eventsFor(id).subscribe(request, receive, saved);
    };
    if (scope === 'operator') return attach(ownerId);

    const bindings: TrackedAbilityEventRegistration[] = [];
    const dispose = () => bindings.forEach(binding => binding.dispose());
    try {
      for (const id of this.#operatorBuffRuntimes.keys()) bindings.push(attach(id));
      return {
        subscriptions: subscriptions ?? bindings.flatMap(binding => binding.subscriptions),
        dispose,
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  #requireProjectileRuntimeDependencies(
    definitionOperatorId: string,
  ): ProjectileRuntimeDependencies {
    if (this.#resolveProjectileRuntimeDependencies === null) {
      throw new Error('Buff projectile runtime requires a bound battle runtime');
    }
    return this.#resolveProjectileRuntimeDependencies(definitionOperatorId);
  }

  #resolveAbilityEventRuntimeActionContext(
    event: CombatAbilityEvent,
  ): AbilityEventRuntimeActionContext | undefined {
    const ids = resolveAbilityEventActionContextBinding(event);
    if (ids === undefined) return undefined;
    return {
      inputTarget: runtimeTargetFromEntityId(ids.inputTargetId),
      triggerTarget:
        ids.triggerTargetId === null ? null : runtimeTargetFromEntityId(ids.triggerTargetId),
    };
  }

  #inflictionAdapter(operatorId: string, targetId: string): ElementalInflictionBuffAdapter<string> {
    const key = JSON.stringify([operatorId, targetId]);
    const enemy = this.#enemies.get(targetId);
    if (!enemy) throw new Error(`unknown infliction target '${targetId}'`);
    let adapter = this.#inflictionAdapters.get(key);
    if (adapter === undefined) {
      const resolveCompoundStatusBlackboard =
        this.options.compoundStatusFactories === undefined
          ? undefined
          : (
              consumedElement: 'heat' | 'electric' | 'cryo' | 'nature',
              incomingElement: 'heat' | 'electric' | 'cryo' | 'nature',
              inputBlackboard: Readonly<Record<string, number>>,
            ) => {
              const catalog = this.options.compoundStatusFactories!;
              const factory = catalog.factories.find(
                entry =>
                  entry.consumedElement === consumedElement &&
                  entry.incomingElement === incomingElement,
              );
              if (factory === undefined) {
                throw new Error(
                  `compound status '${consumedElement}->${incomingElement}' has no factory`,
                );
              }
              const settings = this.#ensureSkillSettings();
              const enhance = this.#operatorBuffRuntime(operatorId).container.attributes.get(
                'PhysicalAndSpellInflictionEnhance',
              );
              const result = executeCompoundStatusFactory(
                factory,
                inputBlackboard,
                enhance,
                settings,
              );
              const definition = this.#ensureElementalDefinitions().getCompoundStatus(
                consumedElement,
                incomingElement,
              );
              if (definition.id !== result.buffId) {
                throw new Error(
                  `compound-status factory '${factory.id}' creates '${result.buffId}', ` +
                    `but the registered definition is '${definition.id}'`,
                );
              }
              return { ...result.blackboardValues } as Record<string, number>;
            };
      adapter = new ElementalInflictionBuffAdapter(
        enemy.buffs,
        operatorId,
        this.#ensureElementalDefinitions(),
        undefined,
        (event, buff) => {
          this.#buffReceipts.applied(event, buff);
          this.#emit(targetId, 'addedBuff', event);
        },
        resolveCompoundStatusBlackboard,
        event => this.#emit(operatorId, 'beforeOutputBuff', event),
        event => this.#emit(operatorId, 'outputBuff', event),
        event => this.#emit(targetId, 'beforeAddedBuff', event),
        this.#beforeBuffImmunityEvents,
      );
      this.#inflictionAdapters.set(key, adapter);
    }
    return adapter;
  }

  #ensureElementalDefinitions(): CompiledCombatBuffDefinitions<string> {
    if (this.#elementalDefinitions !== null) return this.#elementalDefinitions;
    const document = this.options.elementalInflictionDocument;
    if (document === undefined) {
      throw new Error('elemental infliction requires an elemental infliction document');
    }
    this.#elementalDefinitions = compileCombatBuffDefinitions(document, {
      resolveLifecycleOperations: source =>
        (
          this.#enemies.get(source.ownerId)?.buffRuntime ??
          this.#operatorBuffRuntime(source.ownerId)
        ).resolveLifecycleOperations(source),
      emitElementalInflictionStarted: (payload, buff) =>
        this.#emit(buff.owner.ownerId, 'elementalInflictionStarted', payload),
      onSpellBurstTriggered: payload => this.#onSpellBurstTriggered(payload),
      onAttackScaledDamageTriggered: payload => this.#onBuffDamageTriggered(payload),
      readAttribute: (request, buff) => this.#readSourceAttributeValue(buff.sourceId, request),
    });
    return this.#elementalDefinitions;
  }

  #resolveEnvironmentBuffDefinition(id: string): CombatBuffDefinition<string> | undefined {
    return this.options.elementalInflictionDocument === undefined
      ? undefined
      : this.#ensureElementalDefinitions().get(id);
  }

  #readSourceAttributeValue(sourceId: string, request: SourceAttributeRequest): number {
    sourceId = this.#resolveAbilitySystemSourceId(sourceId);
    const { attribute, stage } = request;
    const enemy = this.#enemies.get(sourceId);
    const specific = attribute.kind === 'specific' ? attribute.key : undefined;
    const key = specific === 'maxHealth' ? 'MaxHp' : specific === 'level' ? 'Level' : specific;
    if (enemy) {
      if (key === undefined)
        throw new Error(`combat attribute source enemy has no '${attribute.kind}' attribute`);
      if (!enemy.attributes.has(key))
        throw new Error(`combat attribute source 'enemy' has no attribute '${specific}'`);
      return readNonConvertedAttribute(enemy.attributes, key, stage);
    }
    if (key === 'maxUltimateEnergy') {
      if (!this.#resources) throw new Error('combat resource ledger is not bound');
      return this.#resources.getMaxUltimateEnergy(sourceId);
    }
    const panel = this.#operatorPanels.get(sourceId);
    if (panel === undefined)
      throw new Error(`combat attribute source operator '${sourceId}' has no resolved panel`);
    const attributes = this.#operatorBuffRuntime(sourceId, panel).container.attributes;
    const read = (name: string) => {
      if (!attributes.has(name))
        throw new Error(`combat attribute source '${sourceId}' has no attribute '${name}'`);
      return readNonConvertedAttribute(attributes, name, stage);
    };
    if (key !== undefined) return read(key);
    if (attribute.kind === 'main') return read(panel.mainAttribute);
    if (attribute.kind === 'secondary') return read(panel.secondaryAttribute);
    return read('strength') + read('agility') + read('intellect') + read('will');
  }

  /** 原生事件动作按来源、目标顺序发布，不读取倍率、不抽随机数、不造成伤害。 */
  #emitSpellBurstEvents(payload: {
    readonly burstType: string;
    readonly targetId: string;
    readonly sourceId: string;
    readonly skillCastInfo?: CombatSkillCastInfo;
  }): void {
    const event = {
      sourceId: payload.sourceId,
      targetId: payload.targetId,
      burstType: payload.burstType,
      skillCastInfo: payload.skillCastInfo ?? null,
    };
    this.#emit(payload.sourceId, 'beforeOutputSpellBurst', event);
    this.#emit(payload.targetId, 'beforeTakeSpellBurst', event);
  }

  /** 旧语义目录聚合了事件、倍率读取与伤害；只允许该目录端口调用此兼容入口。 */
  #onSpellBurstTriggered(payload: {
    readonly burstType: string;
    readonly targetId: string;
    readonly sourceId: string;
    readonly skillCastInfo?: CombatSkillCastInfo;
  }): void {
    if (this.#enemies.get(payload.targetId)?.lifecycle?.alive === false) return;
    const index = this.#ensureElementalDefinitions();
    const definition = index.getSpellBurst(payload.burstType);
    if (definition === null) {
      throw new Error(`spell burst '${payload.burstType}' is not declared in the buff definition`);
    }
    if (this.options.spellInflictionSettings === undefined) {
      throw new Error(
        `spell burst '${payload.burstType}' requires SkillSetting data; export it from the game and inject spellInflictionSettings`,
      );
    }
    const panel = this.#operatorPanels.get(payload.sourceId);
    if (panel === undefined) {
      throw new Error(`spell burst source operator '${payload.sourceId}' has no resolved panel`);
    }
    const settings = this.#ensureSkillSettings();
    const operatorAttributes = this.#operatorBuffRuntime(payload.sourceId, panel).container
      .attributes;
    this.#emitSpellBurstEvents(payload);
    executeSpellBurst({
      definition,
      enhance: operatorAttributes.get('PhysicalAndSpellInflictionEnhance'),
      settings,
      damage: {
        ...this.#damageDependencies(payload.sourceId, { skillCastInfo: payload.skillCastInfo }),
        resolveDefaultDamageTarget: () => runtimeTargetFromEntityId(payload.targetId),
      },
    });
  }

  /** 技能、配装事件和独立伤害共用结算接线。只有技能宿主能提供程序类型与专属属性。 */
  #damageDependencies(
    operatorId: string,
    source:
      | { context: CombatEffectContext }
      | { skillCastInfo?: CombatSkillCastInfo; targetId?: string; canCritical?: boolean } = {},
  ): PlayerDamageOperationDependencies {
    const context = 'context' in source ? source.context : undefined;
    const {
      skillCastInfo,
      targetId = this.#primaryEnemyId,
      canCritical,
    } = 'context' in source ? {} : source;
    const panel = context ? context.panel : this.#operatorPanels.get(operatorId);
    if (!context && !panel)
      throw new Error(`damage source operator '${operatorId}' has no resolved panel`);
    const extra = this.options.resolveNonRandomRuntimeSnapshot;
    const program = context && 'program' in context ? context.program : undefined;
    const attacker = {
      operatorId,
      panel,
      program,
      canCritical,
      buffs: this.#operatorBuffRuntime(operatorId, panel).container,
    };
    return {
      ...this.#damageTargetPorts(attacker, targetId),
      resolveAttackerDependencies: id => this.#damageDependencies(id),
      resolveTargetDependencies: (id, current, step) => ({
        ...current,
        ...this.#damageTargetPorts(attacker, id, step),
      }),
      lifeDrain: this.#lifeDrainPorts,
      queryTargets: context?.queryTargets,
      sourceOperatorId: operatorId,
      resolveSharedDamageTransfer: context
        ? context.resolveSharedDamageTransfer
        : this.#resolveSharedDamageTransfer,
      targetExists: context ? context.targetExists : this.#targetExists,
      resolveDefaultDamageTarget: context?.resolveDefaultDamageTarget,
      skillCastInfo,
      castId: context && 'program' in context ? context.castId : skillCastInfo?.originCastId,
      sourceActionId:
        context && !('program' in context)
          ? equipmentEventActionId(context)
          : skillCastInfo?.originCastId,
      skillId: program?.skillId,
      executingSkillId: program?.executionSkillId ?? program?.skillId,
      skillType: program?.skillType,
      canCritical,
      isTargetAlive: id => this.#enemies.get(id)?.lifecycle?.alive ?? true,
      canTargetDie: id => this.#enemies.get(id)?.lifecycle?.automaticDeath ?? true,
      clock: context?.clock ?? this.#requireClock(),
      receipt: context?.receipt ?? this.#requireReceipt(),
      attackDetail: panel?.attackDetail === undefined ? undefined : panelAttackDetail(panel),
      criticalSamples: this.options.criticalSamples,
      randomMode: this.options.randomMode,
      resolveHitMarks: this.#resolveHitMarks,
      emitWeaknessBreak: this.#emitWeaknessBreak,
      resolveNonRandomRuntimeSnapshot: context && extra ? step => extra(context, step) : undefined,
      isSourceControlled: () =>
        this.#clock !== null &&
        (this.#isOperatorControlled?.(operatorId, this.#clock.frame) ?? false),
      emitHealthSourceEvent: (event, payload) => this.#emit(operatorId, event, payload),
      emitPoiseSourceEvent: (event, modifier) => this.#emit(operatorId, event, modifier),
    };
  }

  /** 抗性、伤害、护盾和失衡必须来自同一个实际接收者。 */
  #damageTargetPorts(
    attacker: {
      operatorId: string;
      panel?: ResolvedOperatorPanel;
      program?: OperatorEffectContext['program'];
      buffs: CombatBuffContainer<string>;
      canCritical?: boolean;
    },
    targetId: string,
    step?: ResolvedCombatStepForKind<'dealDamage' | 'dealStagger'>,
  ) {
    const receiver = this.#enemies.get(targetId);
    if (
      receiver === undefined &&
      step !== undefined &&
      (step.kind === 'dealStagger' ||
        step.parameters.stagger !== undefined ||
        step.parameters.calculation === 'breakingAttack')
    )
      throw new Error(`unsupported damage route for '${targetId}'`);
    const { operatorId, panel, program, buffs: operatorBuffs } = attacker;
    const defenderBuffs = receiver?.buffs ?? this.#entityBuffContainer(targetId);
    const context = {
      panel,
      enemy: receiver?.program,
      ...(program ? { program } : { operatorId }),
    };
    return {
      targetId,
      targetVitals: receiver?.vitals ?? this.#requireOperatorVitals(targetId),
      captureAttributeSnapshots: damageStep => {
        const snapshots = resolveStaticPlayerDamageSnapshots(
          context,
          damageStep,
          operatorBuffs.attributes,
          defenderBuffs.attributes,
          {
            attacker: operatorBuffs.captureAttributeModifierDetails('attacker'),
            defender: defenderBuffs.captureAttributeModifierDetails('defender'),
          },
        );
        // 禁暴击的 Buff 对应即时暴击率覆盖，禁止推进随机流。
        return attacker.canCritical === false
          ? { ...snapshots, attacker: { ...snapshots.attacker, criticalRate: 0 } }
          : snapshots;
      },
      damageAttributes: { attacker: operatorBuffs.attributes, defender: defenderBuffs.attributes },
      applyDamageModifiers: (timing, side, damageContext) =>
        (side === 'attacker' ? operatorBuffs : defenderBuffs).applyDamageModifiers(
          timing,
          side,
          damageContext,
        ),
      addInstantAttributeModifier: (side, request) => {
        const attributes = (side === 'attacker' ? operatorBuffs : defenderBuffs).attributes;
        if (!attributes.has(request.attribute)) {
          throw new Error(
            `instant attribute '${request.attribute}' is not available on the ${side} side`,
          );
        }
        attributes.addModifier(
          createCombatAttributeModifier(
            request.attribute,
            request.values,
            ATTRIBUTE_MODIFIER_SOURCES.instant,
            request.timing,
          ),
        );
      },
      clearInstantAttributeModifiers: side =>
        (side === 'attacker' ? operatorBuffs : defenderBuffs).attributes.clearInstantModifiers(),
      emitPreparationEvent: (event, payload) => this.#emit(operatorId, event, payload),
      emitHealthTargetEvent: (event, payload) => this.#emit(targetId, event, payload),
      absorbHealthDamage: (type, value) => defenderBuffs.absorbDamage(type, value),
      consumeFinisherEligibility: receiver && (() => receiver.poiseBreakBuffs.consumeFinisher()),
      beforePoiseZero: receiver && (payload => this.#beginPoiseBreak(payload.sourceId, receiver)),
      emitPoiseTargetEvent: (event, payload) => this.#emit(targetId, event, payload),
      // PoiseDamageOutputScalar 基值为 1，构筑面板保存 BaseAddition 增量。
      resolvePoiseMultipliers: () => ({
        output: 1 + (panel?.staggerDamagePercent ?? 0),
        taken: 1,
        attributes: { output: operatorBuffs.attributes, taken: defenderBuffs.attributes },
      }),
      applyPoiseModifiers: (timing, side, context) =>
        (side === 'attacker' ? operatorBuffs : defenderBuffs).applyPoiseModifiers(
          timing,
          side,
          context,
        ),
    } satisfies Partial<PlayerDamageOperationDependencies>;
  }

  #beginPoiseBreak(sourceId: string, enemy: EnemyCombatRuntime): void {
    const definitions = this.#poiseBreakDefinitions.get(sourceId);
    enemy.poiseBreakBuffs.begin(sourceId, definitions?.[POISE_BREAK_BUFF_ID]);
    enemy.poiseBreakBuffs.begin(
      sourceId,
      definitions?.[FINISHER_ELIGIBILITY_BUFF_ID],
      FINISHER_ELIGIBILITY_BUFF_ID,
    );
  }

  readonly #lifeDrainPorts: NonNullable<PlayerDamageOperationDependencies['lifeDrain']> = {
    resolveVitals: entityId => this.#entityVitals(entityId),
    readAttribute: (entityId, attribute) => {
      const attributes = this.#entityBuffContainer(entityId).attributes;
      if (!attributes.has(attribute))
        throw new Error(`life-drain source '${entityId}' has no attribute '${attribute}'`);
      return attributes.get(attribute);
    },
    emitPreparationEvent: (event, payload) => this.#emit(payload.sourceId, event, payload),
    emitSourceEvent: (event, payload) => this.#emit(payload.sourceId, event, payload),
    emitTargetEvent: (event, payload) => this.#emit(payload.targetId, event, payload),
    absorbDamage: (entityId, value) =>
      this.#entityBuffContainer(entityId).absorbDamage('lifeDrain', value),
  };

  /** 执行法术异常等 Buff 生命周期中的原生 DamageAction。 */
  #onBuffDamageTriggered(
    payload: Parameters<
      NonNullable<CombatBuffDefinitionCompilerPorts<string>['onAttackScaledDamageTriggered']>
    >[0],
  ): void {
    const buffIdentity = {
      buffId: payload.buffId,
      buffInstanceId: payload.buffInstanceId,
      buffOwnerId: payload.buffOwnerId,
      sourceActionId: payload.sourceActionId,
    };
    const receipt = this.#requireReceipt();
    let applied: CombatReceiptEntry['data'];
    // 仅补充本次 Buff 身份；结算数值与事件仍由公共执行器产生。
    const damage = new PlayerDamageOperationExecutor({
      ...this.#damageDependencies(payload.sourceId, {
        skillCastInfo: payload.skillCastInfo,
        canCritical: payload.canCritical,
      }),
      resolveDefaultDamageTarget: () => runtimeTargetFromEntityId(payload.buffOwnerId),
      sourceActionId: payload.sourceActionId,
      resolveHitMarks: (_producer, ownerId, targetId, supportsWeakness) =>
        this.#resolveHitMarks(
          { kind: 'buff', ownerId: payload.buffOwnerId, instanceId: payload.buffInstanceId },
          ownerId,
          targetId,
          supportsWeakness,
        ),
      receipt: {
        record: entry => {
          if (entry.event === 'DamageApplied') {
            applied = entry.data;
            receipt.record({
              ...entry,
              producedBy: {
                kind: 'buff',
                ownerId: payload.buffOwnerId,
                instanceId: payload.buffInstanceId,
              },
              data: { ...entry.data, ...buffIdentity, canCritical: payload.canCritical },
            });
          } else receipt.record(entry);
        },
      },
    });
    damage.execute({
      kind: 'dealDamage',
      parameters: {
        damageType: payload.damageType,
        attackScale: payload.attackScale,
        tags: payload.tags ?? [],
      },
    });
    if (applied === undefined) return;
    receipt.record({
      frame: this.#requireClock().frame,
      time: this.#requireClock().time,
      event: 'BuffDamageApplied',
      sourceId: payload.sourceId,
      targetId: payload.buffOwnerId,
      data: {
        ...buffIdentity,
        damageType: payload.damageType,
        attackScale: payload.attackScale,
        value: applied.value!,
        actualDamage: applied.actualDamage!,
        remainingHealth: applied.remainingHealth!,
      },
    });
  }

  #ensureSkillSettings(): CompoundStatusSkillSettingSource {
    const document = this.options.spellInflictionSettings;
    if (document === undefined) {
      throw new Error('spell burst requires SkillSetting data');
    }
    if (this.#skillSettings === null) {
      this.#skillSettings = createSkillSettingSource(document);
    }
    return this.#skillSettings;
  }

  #requireClock(): CombatClock {
    // 爆发只会在技能运行时触发，此时绑定敌人的执行器上下文时钟仍然可用。
    const clock = this.#clock;
    if (clock === null) {
      throw new Error('standard player damage environment has no battle clock');
    }
    return clock;
  }

  readonly #resolveHitMarks: NonNullable<PlayerDamageOperationDependencies['resolveHitMarks']> = (
    producer,
    sourceId,
    targetId,
    supportsWeakness,
  ) => {
    const hitIdentity = this.#requireReceipt().nextHitIdentity?.(producer, sourceId, targetId);
    if (hitIdentity === undefined) return undefined;
    const critical = this.options.hitCriticalOverrides?.[hitIdentity];
    const stagger = this.options.weaknessBreakStagger?.get(hitIdentity);
    return {
      hitIdentity,
      ...(critical === undefined ? {} : { hitCriticalOverride: critical }),
      ...(supportsWeakness && this.#enemies.has(targetId)
        ? {
            canBreakWeakness: true,
            breaksWeakness: stagger !== undefined,
            ...(stagger === undefined ? {} : { weaknessBreakStagger: stagger }),
          }
        : {}),
    };
  };

  readonly #emitWeaknessBreak = (sourceId: string, targetId: string, stagger: number) => {
    // 手动标注的招式失衡归于击破者，独立于命中技能的标签和倍率。
    if (stagger > 0) {
      const step: ResolvedCombatStepForKind<'dealStagger'> = {
        kind: 'dealStagger',
        parameters: { value: stagger },
      };
      const ports = this.#damageDependencies(sourceId, { targetId });
      new PlayerDamageOperationExecutor(ports).execute(step);
    }
    this.#emit(sourceId, 'afterOutputWeaknessTriggered', { sourceId, targetId });
  };

  #requireReceipt(): CombatReceiptSink {
    const receipt = this.#receipt;
    if (receipt === null) {
      throw new Error('standard player damage environment has no battle receipt');
    }
    return receipt;
  }

  readonly #buffReceipts = createBuffReceipts(entry => {
    const { frame, time } = this.#requireClock();
    this.#requireReceipt().record({ frame, time, ...entry }, 'take');
  });

  #buffHooks(ownerId: string): CombatBuffContainerOptions<string> {
    return {
      ...this.#buffReceipts.hooks,
      onBuffFinished: (buff, reason, skillCastInfo) => {
        this.#buffReceipts.removed(buff, reason);
        this.#emitBuffFinished(ownerId, buff, reason, skillCastInfo);
      },
      onBuffEnhanceChanged: (buff, layerCount, reason, skillCastInfo) =>
        this.#emitBuffEnhanceChanged(ownerId, buff, layerCount, reason, skillCastInfo),
      onShieldsAdded: (gainedValue, currentValue) =>
        this.#emit(ownerId, 'afterAddedShield', {
          sourceId: ownerId,
          targetId: ownerId,
          gainedValue,
          currentValue,
        }),
      collectBlackboard: (definition, sourceId, blackboard, modifiedKeys, skillCastInfo) =>
        this.#collectBuffBlackboard(
          ownerId,
          definition,
          sourceId,
          blackboard,
          modifiedKeys,
          skillCastInfo,
        ),
      tagPredefine: this.options.tagPredefine,
    };
  }

  #emitBuffFinished(
    ownerId: string,
    buff: CombatBuff<string>,
    reason: BuffFinishReason,
    skillCastInfo?: CombatSkillCastInfo | null,
  ): void {
    const payload = {
      buff,
      ...(skillCastInfo === undefined ? {} : { skillCastInfo }),
      sourceId: ownerId,
      targetId: ownerId,
      buffId: buff.definition.id,
      buffTags: buff.definition.applyTags ?? [],
      reason,
    };
    this.#emit(ownerId, 'finishedBuff', payload);
    // 提前消费先发 finishedBuff，再用同一份结束信息同步通知 buffEndsEarly。
    if (reason === 'early' || reason === 'ignite') this.#emit(ownerId, 'buffEndsEarly', payload);
  }

  #emitBuffEnhanceChanged(
    ownerId: string,
    buff: CombatBuff<string>,
    layerCount: number,
    reason?: BuffFinishReason,
    skillCastInfo?: CombatSkillCastInfo | null,
  ): void {
    if (layerCount > 0) this.#buffReceipts.enhanceAttempted(buff, layerCount, skillCastInfo);
    this.#emit(ownerId, 'buffEnhanceChanged', {
      // DoesEventHaveTarget(209)=false：只保留发布者，不补造自身目标。
      sourceId: ownerId,
      buff,
      buffId: buff.definition.id,
      buffTags: buff.definition.applyTags ?? [],
      layerCount,
      ...(skillCastInfo === undefined ? {} : { skillCastInfo }),
      ...(reason === undefined ? {} : { reason }),
    });
  }

  #healBuffContainer(
    side: HealModifierSide,
    healerId: string,
    receiverId: string,
  ): CombatBuffContainer<string> {
    const operatorId = side === 'healer' ? healerId : receiverId;
    return this.#entityBuffContainer(operatorId);
  }

  #entityBuffContainer(operatorId: string): CombatBuffContainer<string> {
    const enemy = this.#enemies.get(operatorId);
    if (enemy !== undefined) return enemy.buffs;
    return this.#operatorBuffRuntime(operatorId, this.#operatorPanels.get(operatorId)).container;
  }

  #readRecoveryAttribute(
    entityId: string,
    attribute: MultiplyAttributeCalculationAttribute,
  ): number {
    const enemy = this.#enemies.get(entityId);
    if (enemy !== undefined) {
      if (attribute === 'maxHealth') return enemy.vitals.maxHealth;
      return enemy.attributes.get(attribute);
    }
    return this.#readSourceAttributeValue(entityId, {
      attribute: { kind: 'specific', key: attribute },
      stage: 'finalNonConverted',
    });
  }

  /** 随战斗环境创建一次；由角色装配显式安装条件，不按技能块重复注册。 */
  readonly comboConditions = new ComboSkillConditionRuntime();

  readonly #inflictionComboListener: AbilityEventListener<
    StandardPlayerDamageEvent,
    StandardPlayerDamagePayloadMap
  > = {
    onAbilityEvent: context => {
      switch (context.event) {
        case 'beforeOutputInfliction':
        case 'beforeTakeInfliction':
        case 'afterOutputInfliction':
        case 'afterTakeInfliction':
          this.comboConditions.onAbilityEvent(context);
      }
    },
  };
  readonly #comboListener: AbilityEventListener<
    StandardPlayerDamageEvent,
    StandardPlayerDamagePayloadMap
  > = {
    onAbilityEvent: context => {
      switch (context.event) {
        case 'afterTakePhysicalInfliction':
        case 'beforeAddedBuff':
        case 'addedBuff':
        case 'outputBuff':
        case 'buffEndsEarly':
        case 'beforeTakeDamage':
        case 'beforeOutputDamage':
        case 'takeDamage':
        case 'outputDamage':
        case 'poiseZero':
        case 'poiseKnotBreak':
        case 'buffConsumed':
        case 'buffAbsorbed':
        case 'buffAbsorbedFrameEnd':
        case 'buffConsumedFrameEnd':
        case 'weaknessSet':
          this.comboConditions.onAbilityEvent(context);
      }
    },
  };

  #emitInfliction(
    entityId: string,
    event: ElementalInflictionEvent,
    payload: ElementalInflictionEventPayload,
  ): void {
    this.eventsFor(entityId).dispatch({ event, payload }, undefined, this.#inflictionComboListener);
  }

  #emit<Event extends keyof AbilityEventPayloadMap>(
    entityId: string,
    event: Event,
    payload: AbilityEventPayloadMap[Event],
  ): void;
  #emit<Event extends StandardPlayerDamageEvent>(
    entityId: string,
    event: Event,
    payload: StandardPlayerDamagePayloadMap[Event],
  ): void;
  #emit(entityId: string, event: StandardPlayerDamageEvent, payload: unknown): void {
    // 重载已校验事件名与载荷；实现签名只在此恢复两参数的键关联，不转换载荷。
    const published = { event, payload } as AbilityEventFromMap<
      StandardPlayerDamageEvent,
      StandardPlayerDamagePayloadMap
    >;
    this.#publish(entityId, published);
  }

  #publish(
    entityId: string,
    published: AbilityEventFromMap<StandardPlayerDamageEvent, StandardPlayerDamagePayloadMap>,
  ): void {
    if (published.event === 'buffConsumed' || published.event === 'buffAbsorbed') {
      const event =
        published.event === 'buffConsumed' ? 'buffConsumedFrameEnd' : 'buffAbsorbedFrameEnd';
      if (this.#needsBuffFrameEndEvent(entityId, event)) {
        const states = this.runtimeState.shared.buffFrameEndEvents;
        let state = states.get(entityId);
        if (state === undefined) {
          state = { pending: new Map() };
          states.set(entityId, state);
        }
        const { layers, buff, ...payload } = published.payload;
        const key = JSON.stringify([
          event,
          buff?.instanceId ?? [payload.targetId, payload.buffId],
          payload.skillCastInfo?.skillCastId ?? 0,
          this.#requireClock().frame,
        ]);
        const previous = state.pending.get(key);
        state.pending.set(
          key,
          previous === undefined
            ? {
                event,
                buff: buff?.runtimeState ?? null,
                payload: { ...payload, layerCount: layers },
              }
            : {
                ...previous,
                payload: { ...previous.payload, layerCount: previous.payload.layerCount + layers },
              },
        );
      }
    }
    const { event, payload } = published;
    const dispatcher = this.eventsFor(entityId);
    // battle 仅作全局 Buff 的归因身份，不提供角色的连携触发目标。
    dispatcher.dispatch(
      published,
      undefined,
      entityId === 'battle' ? undefined : this.#comboListener,
    );
    if (event === 'takeDamage' && isCriticalDamagePayload(payload)) {
      dispatcher.dispatch({ event: 'takeCriticalDamage', payload });
    }
    if (event === 'outputDamage' && isCriticalDamagePayload(payload)) {
      dispatcher.dispatch({ event: 'outputCriticalDamage', payload });
    }
  }

  #needsBuffFrameEndEvent(
    entityId: string,
    event: 'buffAbsorbedFrameEnd' | 'buffConsumedFrameEnd',
  ): boolean {
    return (
      this.eventsFor(entityId).hasListeners(event) ||
      (entityId !== 'battle' && this.comboConditions.hasListeners(event))
    );
  }

  #flushBuffFrameEndEvents(): void {
    // 取走当前批次后再调用监听器；同步回调入队不能扩展正在遍历的批次。
    for (const [ownerId, state] of [...this.runtimeState.shared.buffFrameEndEvents]) {
      if (this.runtimeState.shared.buffFrameEndEvents.get(ownerId) !== state) continue;
      const pending = state.pending;
      state.pending = new Map();
      for (const event of pending.values()) {
        if (this.runtimeState.shared.buffFrameEndEvents.get(ownerId) !== state) break;
        if (this.#needsBuffFrameEndEvent(ownerId, event.event)) {
          const state = event.buff;
          this.#publish(ownerId, {
            event: event.event,
            payload: {
              ...event.payload,
              buff:
                state === null
                  ? null
                  : {
                      runtimeState: state,
                      instanceId: state.identity.instanceId,
                      blackboard: ActionBlackboard.bindRuntimeState(state.blackboard),
                      get isFinished() {
                        return state.lifecycle.finished;
                      },
                    },
            },
          });
        }
      }
    }
  }
}

function isCriticalDamagePayload(
  payload: AbilityEventPayloadMap['takeDamage'],
): payload is AbilityEventPayloadMap['takeCriticalDamage'] {
  if ('external' in payload) return false;
  return (payload.triggersCriticalEffects ?? payload.result.isCritical) === true;
}

function readNonConvertedAttribute(
  attributes: CombatAttributeSet<string>,
  key: string,
  stage: SourceAttributeRequest['stage'],
): number {
  return stage === 'armedNonConverted'
    ? attributes.getArmed(key, ATTRIBUTE_MODIFIER_SOURCES.nonConverted)
    : attributes.get(key, ATTRIBUTE_MODIFIER_SOURCES.nonConverted);
}
