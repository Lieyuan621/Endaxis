import { firstCombatEnemy, indexOperatorSkills } from './combatRuntimeProgram';
/**
 * 将已解析资源和已编译技能组装成一次可执行的战斗运行时。
 * 这里只负责依赖接线与原生阶段顺序，不解析存档，也不为还没做通的战斗操作提供默认行为。
 */
import {
  bindCombatOperations,
  unavailableAction,
  type CombatEffectHandlers,
  type CombatOperationHandlers,
} from '../actions/combatOperationDispatch';
import {
  createTimedMarkerState,
  createDodgeInputState,
  type CombatInputRuntimeState,
  type CombatSharedState,
  type ReactiveActionOrigin,
  type CombatSkillInput,
  type ConsumableUseInput,
  type DodgeInputRuntimeState,
  type CombatEnemyState,
  type TimeDilationInstanceSnapshot,
  type ScheduledSkillInput,
} from '../state/environmentState';
import { CountShieldUiOperationExecutor } from '../skills/countShieldUiOperationExecutor';
import { EntityTagOperationExecutor } from '../tags/entityTagOperationExecutor';
import { selectMainEnemyTarget } from '../enemies/enemyTargetSelection';
import type { TyphoeaArcheryRuntime } from '../abilities/typhoeaArcherySelection';
import { TyphoeaArcheryOperationExecutor } from '../abilities/typhoeaArcheryOperationExecutor';
import {
  CombatFramePipeline,
  type CombatFrameInputs,
  type FrameRuntime,
} from './combatFramePipeline';
import {
  CombatOperationSources,
  type CombatOperationSource,
  type SkillOperationSource,
  type ReactiveOperationOwner,
} from './combatOperationSources';
import { isAntiFaction, isFactionTargetUnmarkable } from '../abilities/targetFaction';
import type { CompiledTargetQuery } from '../../compiler/compiledGraphData';
import { cloneCombatAttributes, readCombatAttribute } from '../attributes/combatAttributeExecution';
import {
  ATTRIBUTE_MODIFIER_SOURCES,
  type CombatSkillCastInfo,
  type GlobalBuffInstanceState,
  type BuffReference,
  type PostSkillCastRequest,
  type SkillSimulationInputs,
} from '../state/foundationState';
import type {
  CombatFaction,
  CombatObjectType,
} from '../../../../packages/game-data-contract/src/primitives';
import type {
  CompiledSkillExecutionProgram,
  CompiledSkillProgram,
  ResolvedAbilityEntityDefinition,
} from '../../compiler/combatProgram';
import {
  runtimeTargetEntityId,
  singleTargetList,
  logicalAbilityEntityRuntimeId,
  runtimeTargetFromEntityId,
  type AbilityEntityTargetRef,
  type EntityTargetRef,
  type RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';
import type {
  NativeSkillType,
  PlayerSkillInput,
  CombatTarget,
} from '../../game-data/operatorDefinition';
import type { SkillSlotChange } from '../abilities/abilitySkillSlots';
import { createCallbackSkillHostFactory } from '../abilities/callbackSkillHost';
import { PassiveSkills } from './passiveSkills';
import {
  bindProjectileCallbackLifecycle,
  type ProjectileHitQueries,
} from '../abilities/projectileCallbackRuntime';
import {
  skillAbilityEvent,
  type AbilityPhysicalInflictionPayload,
} from '../events/combatAbilityEvent';
import type { CombatReceiptView } from '../receipt/combatReceiptHistory';
import { hasUnmodeledIncomingAttackTrigger } from '../skills/comboConditionCheckability';
import {
  type BasicAttackMappingRegistration,
  type SkillCastInput,
  type SkillCooldownSnapshot,
  type OperatorCenterState,
} from '../state/abilityState';
import type { CombatOperatorState, CombatStateGraph } from '../state/combatState';
import type { ProjectileHitTargets } from '../state/instanceState';
import { matchesGameplayTag, queryGameplayTags } from '../tags/gameplayTags';
import type { ConsumableDefinition } from '../../game-data/consumableDefinition';
import { EnemyLifecycle } from '../enemies/enemyLifecycle';
import { EnemyLifeRuntime } from '../enemies/enemyLifeRuntime';
import { CallbackSkillPrograms } from '../abilities/callbackSkillPrograms';
import { AbilityEntityInstanceIdAllocator } from '../abilities/abilityEntityInstanceIdAllocator';
import {
  AbilityEntityOperationExecutor,
  type AbilityEntityRuntimeDependencies,
} from '../abilities/abilityEntityOperationExecutor';
import {
  failAfterAbilityHostCleanup,
  runAbilityHostCleanup,
} from '../abilities/abilityEventHostLifecycle';
import {
  type AbilitySystemRuntime,
  type ResolvedPlayerAttack,
  type AbilitySystemHooks,
} from '../abilities/abilitySystemRuntime';
import {
  equipmentEventActionId,
  type EquipmentEventExecutionContext,
} from '../abilities/equipmentEventRuntime';
import {
  LogicalAbilityEntityRuntime,
  type LogicalAbilityEntitySpawnRequest,
  type LogicalAbilityEntityRuntimeHooks,
} from '../abilities/logicalAbilityEntityRuntime';
import {
  ProjectileLifecycleRuntime,
  type ProjectileBuffLifecycle,
} from '../abilities/projectileLifecycleRuntime';
import {
  EnemyRankConditionExecutor,
  EnemySuperArmorConditionExecutor,
} from '../abilities/targetConditionExecutors';
import { TargetContextOperationExecutor } from '../abilities/targetContextOperationExecutor';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { ActionBlackboardOperationExecutor } from '../actions/actionBlackboardOperationExecutor';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import { ProgramIndex } from './programIndex';
import {
  BuffOperationExecutor,
  type BuffConsumedEvent,
  type BuffApplicationHandle,
  type BuffOperationDependencies,
  type BuffOperationTarget,
} from '../buffs/buffOperationExecutor';
import { GlobalBuffOperationExecutor, GlobalBuffRuntime } from '../buffs/globalBuffRuntime';
import { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import { CustomAbilityEventOperationExecutor } from '../events/customAbilityEventOperationExecutor';
import { EventContextConditionExecutor } from '../events/eventContextConditionExecutor';
import { nextInputFrame } from './scheduledInputBoundary';
import { indexFrameInputs, hasScheduledInputs } from './scheduledMarkerInputs';
import { ExternalCombatEventRuntime } from '../events/externalCombatEventRuntime';
import {
  CombatReceiptCollector,
  type CombatObjectRef,
  type CombatReceiptValue,
} from '../receipt/combatReceipt';
import { CombatResourceRuntime } from '../resources/combatResourceRuntime';
import { CombatResources } from '../resources/combatResources';
import type { CombatVitals } from '../resources/combatVitals';
import { CombatVitalsConditionExecutor } from '../resources/combatVitalsConditionExecutor';
import { SkillResourceOperationExecutor } from '../resources/skillResourceOperationExecutor';
import { CharacterPassiveUiOperationExecutor } from '../skills/characterPassiveUiOperationExecutor';
import {
  createCombatInputExecution,
  type SkillInputIssueEvent,
} from '../skills/combatInputExecution';
import { CombatSkillPrograms, skillStateKey } from '../skills/combatSkillPrograms';
import { prepareComboCast } from '../skills/comboCastPreparation';
import { OperatorComboConditions } from './operatorComboConditions';
import { ComboWindowOperationExecutor } from '../skills/comboWindowOperationExecutor';
import { ComboWindowRuntime, type ComboWindowConsumeResult } from '../skills/comboWindowRuntime';
import { DodgeInputRuntime } from '../skills/dodgeInputRuntime';
import { GlobalCooldowns } from '../skills/globalCooldowns';
import { HideUiOperationExecutor } from '../skills/hideUiOperationExecutor';
import { OperatorCenterStateRuntime } from '../skills/operatorCenterStateRuntime';
import { OperatorControlConditionExecutor } from '../skills/operatorControlConditionExecutor';
import { OperatorControlRuntime } from '../skills/operatorControlRuntime';
import { PlayerMultiDashRuntime } from '../skills/playerMultiDashRuntime';
import { SkillCastIdAllocator } from '../skills/skillCastInfo';
import {
  BasicAttackSkillCastInheritanceRegistry,
  SkillCastInheritanceOperationExecutor,
} from '../skills/skillCastInheritanceOperationExecutor';
import { SkillCastOperationExecutor } from '../skills/skillCastOperationExecutor';
import {
  adjustMatchingSkillCooldowns,
  type CooldownAdjustment,
  SkillCooldownOperationExecutor,
} from '../skills/skillCooldownOperationExecutor';
import { SkillInputGroupTiming } from '../skills/skillInputGroupTiming';
import {
  type QueryCombatTargets,
  type SkillRuntime,
  type RestoredSkill,
  type CombatOperationContext,
  type CombatOperationExecutor,
  type LaunchProjectile,
  type ProjectileRuntimeDependencies,
} from '../skills/skillRuntime';
import { sameSkillSimulationInputs } from '../skills/skillSimulationInputs';
import { SkillSlotOperationExecutor } from '../skills/skillSlotOperationExecutor';
import { UltimatePresentationRuntime } from '../skills/ultimatePresentationRuntime';
import { TimedMarkerOperationExecutor } from '../status/timedMarkerOperationExecutor';
import { TimedMarkerContainer } from '../status/timedMarkers';
import { COMBAT_FRAME_INTERVAL, COMBAT_FRAMES_PER_SECOND, CombatClock } from '../time/combatClock';
import { TimeDilationOperationExecutor } from '../time/timeDilationOperationExecutor';
import {
  TimeDilationRuntime,
  uniformAbilityTickDeltas,
  type TimeDilationEndReason,
  type TimeDilationInstanceKind,
  type TimeDilationPrograms,
} from '../time/timeDilationRuntime';
import type { CombatFrameInput } from './combatFrameInput';
import { advanceRecordedAttack } from '../skills/recordedAttackInput';
import {
  advanceRecordedSkillButtons,
  advancePendingSlotSkill,
} from '../skills/recordedSkillButtons';
import {
  CombatInputRuntime,
  type ContinuationPlan,
  type SkillSchedulePhase,
} from './combatInputRuntime';
import { CombatSharedRuntime, type CombatSharedRuntimeOptions } from './combatSharedRuntime';
import { bindRestoredCombatRuntimeAbilityEntityRelations } from './restoration/combatRuntimeAbilityEntityRelationRestoration';
import { bindRestoredCombatAbilityEntityDirectory } from './restoration/combatRuntimeAbilityEntityRestoration';
import {
  CombatBuffRestoration,
  createRestoredBuffResolver,
} from './restoration/combatBuffRestoration';
import { configureRestoredCombatObjectReferences } from './restoration/combatRuntimeObjectReferenceRestoration';
import { bindOperatorHost, bindOperatorSkill, type OperatorHost } from './operatorHost';
import { OperatorSources, type OperatorSourceBindings } from './operatorSources';
import {
  bindRestoredCombatProjectileRelations,
  createRestoredCombatProjectileDirectory,
} from './restoration/combatRuntimeProjectileRestoration';
import {
  bindRestoredCombatRuntimeFoundation,
  type RestoredCombatEnvironmentInput,
  type RestoredCombatRuntimeFoundation,
} from './restoration/combatRuntimeRestoreFoundation';
import {
  prepareCombatRuntimeRestore,
  type CombatRuntimeRestorePreparation,
} from './restoration/combatRuntimeRestorePreparation';
import { bindOperatorAbilitySystem } from './operatorAbilitySystem';
import { registerCooldownCast } from './operatorSkillCooldowns';
import {
  type CombatOperatorProgram,
  type CombatSkillCastProgram,
  type CombatEnemyProgram,
  type CombatRuntimeScenarioOptions,
  type CombatRuntimeProgram,
} from './combatRuntimeProgram';
import {
  getCombatRuntimeProgram,
  type CombatRuntimeOperator,
  type AbilityEntityBuffRuntime,
  type CombatEffectBindings,
  type CombatBattleDirectory,
  type BoundCombatBattleRuntimes,
  type CombatRuntimeEnvironmentOptions,
} from './combatRuntimeEnvironment';

export interface CombatRuntimeAssemblyOptions
  extends CombatRuntimeScenarioOptions, CombatRuntimeEnvironmentOptions {
  readonly operators: readonly CombatRuntimeOperator[];
}

/** 固定定义与回调在分支间共享。普通技能还有本分支的施放绑定，单独分叉。 */
export class FixedCombatPrograms {
  readonly entityDefinitions = new ProgramIndex<ResolvedAbilityEntityDefinition>(
    'ability entity definition',
  );
  readonly entitySkills = new CallbackSkillPrograms();
  constructor(
    readonly projectileCallbacks: CallbackSkillPrograms,
    readonly timeDilation?: TimeDilationPrograms,
  ) {}
}

/** 从同一切面树的固定程序与标准环境配置建立完整的当前分支装配。 */
export interface CombatRuntimeAssemblyRestoreOptions extends CombatRuntimeProgram {
  readonly receiptHistory: CombatReceiptView;
  readonly graph: CombatStateGraph;
  readonly environment: RestoredCombatEnvironmentInput;
  readonly fixedPrograms: FixedCombatPrograms;
  readonly combatSkillPrograms: CombatSkillPrograms;
}

interface SkillStartRequest {
  readonly skillId: string;
  readonly castId?: string;
  readonly resolveSkillSlot?: boolean;
  readonly inheritedSkillCastInfo?: CombatSkillCastInfo;
  readonly initialBlackboard?: Readonly<Record<string, number>>;
  /** 录制输入必须成功消费候选，显式输入可在诊断后施放。省略时不访问连携队列。 */
  readonly combo?: 'required' | 'forced';
}

interface PreparedCombatRuntimeAssemblyRestore {
  readonly preparation: CombatRuntimeRestorePreparation;
  readonly options: CombatRuntimeAssemblyRestoreOptions;
}

const noEffects: CombatEffectHandlers = {
  damage: unavailableAction,
  recovery: unavailableAction,
  infliction: unavailableAction,
  knockDown: unavailableAction,
};

/** 每个宿主只有一组目标查询和操作端口，实时状态由本场战斗提供。 */
interface OwnerOperations {
  readonly buffs: BuffOperationDependencies;
  readonly targets: TargetContextOperationExecutor;
  readonly queryTargets: TargetContextOperationExecutor['queryTargets'];
  readonly blackboard: ActionBlackboardOperationExecutor;
  readonly projectiles: ProjectileRuntimeDependencies;
  readonly entityRuntime: AbilityEntityRuntimeDependencies;
  readonly skillBlackboard: ActionBlackboardOperationExecutor;
  readonly handlers: Pick<
    CombatOperationHandlers,
    | 'cooldowns'
    | 'skillSlots'
    | 'passiveUi'
    | 'customEvents'
    | 'timedMarkers'
    | 'enemySuperArmor'
    | 'enemyRank'
    | 'comboWindows'
    | 'countShieldUi'
    | 'entityTags'
    | 'vitals'
  >;
}

/** Center Dash 是固定行为程序；单次输入身份由 producedBy 保留，不进入程序查找键。 */
const CENTER_DASH_ACTION_ID = 'center:dash';

/** 一次战斗的时钟、账本、实体能力系统与回执的唯一装配根。 */
export class CombatRuntimeAssembly {
  /** 全场共享数据的内部装配入口；不等于完整战斗切面。 */
  readonly sharedState: CombatSharedState;
  readonly stateGraph: CombatStateGraph;
  /** 只读排程按当前帧取值，切面恢复无需保存每种标记的消费位置。 */
  readonly #markers: ReturnType<typeof indexFrameInputs>;
  readonly #scheduledFrameInputs = {
    controlInputs: () =>
      this.#operatorControl.advanceFrame(this.#markers.get(this.clock.frame)?.controlledOperatorId),
    skillInputs: () => {
      const input = this.#markers.get(this.clock.frame);
      if (input) this.#applyItemsAndDodges(input);
      this.#inputRuntime.applyCurrentFrame(this.#inputExecution);
    },
    externalEvents: () =>
      this.#externalEventRuntime.applyInputs(this.#markers.get(this.clock.frame)?.externalEvents),
  };
  readonly #frameEndEvents: FrameRuntime | undefined;
  readonly #inputRuntime: CombatInputRuntime;
  readonly #dodgeInputRuntime: DodgeInputRuntime;
  readonly #dodgeInputState: DodgeInputRuntimeState;
  readonly #inputExecution: SkillSchedulePhase;
  #groupTiming: SkillInputGroupTiming | undefined;
  #framePickupInputs: CombatFrameInput['externalEvents'];
  readonly #externalEventRuntime: ExternalCombatEventRuntime;
  get fixedInputPrograms() {
    return {
      skills: this.#inputRuntime.fixedInputs,
      markers: this.#markers,
    };
  }
  readonly #options: CombatRuntimeAssemblyOptions;
  readonly #enemyLives = new Map<string, EnemyLifeRuntime>();
  readonly #castParameters: Map<string, SkillSimulationInputs>;
  readonly clock: CombatClock;
  readonly resources: CombatResources;
  readonly receipt: CombatReceiptCollector;
  readonly ultimatePresentation: UltimatePresentationRuntime;
  /** 全场唯一的连携窗口队列；诊断和投影应读取它，不得自行重算窗口顺序。 */
  readonly comboWindows: ComboWindowRuntime;
  /** 配装、连携和养成监听器共用的语义事件中心。 */
  readonly semanticEvents: CombatSemanticEventRuntime;
  readonly timeDilation: TimeDilationRuntime | null;
  /** 按实际战斗帧驱动各个运行时；每个对象自行消费对应的局部 delta。 */
  readonly simulation: CombatFramePipeline;
  readonly #operatorControl: OperatorControlRuntime;
  /** 全场唯一的零空间能力实体实例目录。 */
  readonly abilityEntities: LogicalAbilityEntityRuntime;
  readonly fixedPrograms: FixedCombatPrograms;
  /** 普通技能恢复时按固定身份复用已编译程序。 */
  readonly combatSkillPrograms: CombatSkillPrograms;
  /** syncTimeScale=false 的投射物 duration-finish 使用全局战斗时间，且不归技能寿命所有。 */
  readonly #abilityEntityInstanceIds: AbilityEntityInstanceIdAllocator;
  readonly projectileLifetimes: ProjectileLifecycleRuntime;
  /** 战斗级父实例与队员子 Buff 镜像的唯一目录。 */
  readonly globalBuffs: GlobalBuffRuntime;
  /** 实际运行时干员；Buff 生命周期按宿主切换执行身份时复用其构筑与面板。 */
  readonly #operators = new Map<string, OperatorHost>();
  readonly #consumables = new Map<string, ConsumableDefinition>();
  /** Buff 恢复实例后才能连接技能引用，再一起启用能力系统和闪避状态。 */
  readonly #operatorSystems = new Map<
    string,
    {
      readonly ability: AbilitySystemRuntime;
      readonly center: OperatorCenterStateRuntime;
    }
  >();
  readonly #playerMultiDash: PlayerMultiDashRuntime;
  readonly #primaryEnemyId: string;
  readonly #enemyTargeting: NonNullable<CombatRuntimeProgram['enemyTargeting']>;
  readonly #abilityEntityBuffs = new Map<number, AbilityEntityBuffRuntime>();
  /** 仅恢复分支的跨宿主引用查找表。实体回收后不再持有它的容器。 */
  readonly #restoredBuffTargets?: Map<string, BuffOperationTarget>;
  readonly #operatorOrder: readonly string[];
  readonly #enemyTimedMarkers = new Map<string, TimedMarkerContainer>();
  readonly #globalCooldowns: GlobalCooldowns;
  readonly #skillCastIds: SkillCastIdAllocator;
  readonly #typhoeaArchery: TyphoeaArcheryRuntime;
  readonly #basicAttackSkillCastInheritance: BasicAttackSkillCastInheritanceRegistry;
  readonly #nativeSkillKeys = new Map<string, string | null>();
  readonly #operatorSources = new OperatorSources();
  readonly #operationSources: CombatOperationSources;
  readonly #comboConditions: OperatorComboConditions;
  /** 每个能力实体实例独占自身的原生被动 Ability；实体结束时立即对称注销。 */
  readonly #abilityEntityPassives = new Map<number, PassiveSkills>();
  readonly #ownerOperations = new Map<string, OwnerOperations>();

  static restore(options: CombatRuntimeAssemblyRestoreOptions): CombatRuntimeAssembly {
    const preparation = prepareCombatRuntimeRestore(
      options.graph,
      options.operators,
      options.combatSkillPrograms,
    );
    return new CombatRuntimeAssembly({ preparation, options });
  }

  constructor(input: CombatRuntimeAssemblyOptions | PreparedCombatRuntimeAssemblyRestore) {
    let options: CombatRuntimeAssemblyOptions;
    let restored: PreparedCombatRuntimeAssemblyRestore | undefined;
    let restoredFoundation: RestoredCombatRuntimeFoundation | undefined;
    if (!('preparation' in input)) {
      options = input;
      if (options.sceneInitialization && options.operators.length !== 0)
        throw new Error('scene-only initialization requires an empty squad');
      this.combatSkillPrograms = options.combatSkillPrograms ?? new CombatSkillPrograms();
    } else {
      restored = input;
      const restoreOptions = restored.options;
      this.combatSkillPrograms = restoreOptions.combatSkillPrograms;
      restoredFoundation = bindRestoredCombatRuntimeFoundation({
        preparation: restored.preparation,
        shared: {
          receipt: new CombatReceiptCollector(restoreOptions.receiptHistory),
          comboSkillPendingInterval: restoreOptions.comboSkillPendingInterval,
          comboSkillOrder: restoreOptions.comboSkillOrder,
          resources: restoreOptions.resources,
          resourceResolvers: {
            maxUltimateEnergy: operatorId =>
              restoredFoundation!.environment.runtimeOptions.resolveMaxUltimateEnergy?.(
                operatorId,
              ) ??
              restoreOptions.graph.shared.resources.squad.find(
                member => member.operatorId === operatorId,
              )!.maxUltimateEnergy,
            ultimateEnergyGainMultiplier: operatorId =>
              restoredFoundation!.environment.runtimeOptions.resolveUltimateEnergyGainMultiplier?.(
                operatorId,
              ) ??
              restoreOptions.graph.shared.resources.squad.find(
                member => member.operatorId === operatorId,
              )!.ultimateEnergyGainMultiplier,
          },
          timeDilation: this.#bindTimeDilation(restoreOptions.timeDilation),
        },
        timeDilationPrograms: restoreOptions.fixedPrograms.timeDilation,
        environment: restoreOptions.environment,
        enemyPrograms: restoreOptions.enemyPrograms,
        directory: this.#battleDirectory(),
      });
      options = {
        ...restoredFoundation.environment.runtimeOptions,
        ...getCombatRuntimeProgram(restoreOptions),
        operators: [...restored.preparation.programs.values()],
        combatSkillPrograms: restoreOptions.combatSkillPrograms,
        isOperatorControlled: restoreOptions.environment.isOperatorControlled,
        resolveDashControllerState: restoreOptions.environment.resolveDashControllerState,
      };
    }

    for (const definition of options.consumables ?? []) {
      if (this.#consumables.has(definition.id)) {
        throw new Error(`duplicate consumable '${definition.id}'`);
      }
      this.#consumables.set(definition.id, definition);
    }
    const externalControlQuery = options.isOperatorControlled;
    // 切面记录的是已经生效的主控，恢复不需要重新提供初始排程或查询。
    const hasControlQuery =
      restored !== undefined ||
      options.operatorControl !== undefined ||
      externalControlQuery !== undefined;
    const controlState =
      restored?.preparation.graph.inputs.control ??
      new Map(
        options.operators.map(operator => [
          operator.operatorId,
          options.operatorControl === undefined
            ? (externalControlQuery?.(operator.operatorId, options.initialFrame ?? 0) ?? false)
            : operator.operatorId === options.operatorControl.initialOperatorId,
        ]),
      );
    const isOperatorControlled = (operatorId: string) => controlState.get(operatorId) ?? false;
    if (hasControlQuery) options = { ...options, isOperatorControlled };
    this.#options = options;
    this.#operatorOrder = options.operators.map(operator => operator.operatorId);
    const { enemyInstances, enemyPrograms } = options;
    const [primaryId, primary] = firstCombatEnemy(enemyPrograms);
    if (enemyPrograms.size !== enemyInstances.size || !enemyInstances.has(primaryId))
      throw new Error('enemy Buff runtime owner must match its program');
    for (const [id, program] of enemyPrograms) {
      const enemy = enemyInstances.get(id);
      if (
        enemy?.buffRuntime.ownerId !== id ||
        (program.id !== undefined && program.id !== id) ||
        (enemy.program !== undefined && enemy.program !== program)
      )
        throw new Error(`enemy '${id}' has an inconsistent runtime identity`);
    }
    this.#primaryEnemyId = primaryId;
    this.#enemyTargeting = options.enemyTargeting ?? {
      order: [...enemyPrograms.keys()],
      switches: [],
    };
    this.#dodgeInputState = restored?.preparation.graph.inputs.dodges ?? createDodgeInputState();
    this.#castParameters = restored?.preparation.graph.inputs.castParameters ?? new Map();
    if (options.deferInitialInput || restored?.preparation.graph.inputs.initialInputPending) {
      this.#requireLiveInputs();
    }
    const sharedRuntime =
      restoredFoundation?.shared ??
      new CombatSharedRuntime({
        comboSkillPendingInterval: options.comboSkillPendingInterval,
        resources: options.resources,
        resourceResolvers: {
          ultimateEnergyGainMultiplier: options.resolveUltimateEnergyGainMultiplier,
          maxUltimateEnergy: options.resolveMaxUltimateEnergy,
        },
        operatorOrder: this.#operatorOrder,
        comboSkillOrder: options.comboSkillOrder,
        initialFrame: options.initialFrame,
        receipt: options.receipt,
        timeDilation: this.#bindTimeDilation(options.timeDilation),
      });

    this.#playerMultiDash = new PlayerMultiDashRuntime(
      sharedRuntime.runtimeState.multiDash,
      options.dashTiming,
    );
    this.clock = sharedRuntime.clock;
    this.resources = sharedRuntime.resources;
    this.receipt = sharedRuntime.receipt;
    const clock = this.clock;
    this.#inputExecution = {
      ...createCombatInputExecution(input => this.tryStartPlayerInput(input), this.receipt),
      get frame() {
        return clock.frame;
      },
      canContinue: previous => this.#canContinueInputGroup(previous),
      resolveContinuation: (input, previous, plan) =>
        this.#resolveContinuation(input, previous, plan),
    };
    this.#operatorControl = new OperatorControlRuntime({
      clock: this.clock,
      state: controlState,
      configuration: options.operatorControl,
      readControl: externalControlQuery,
      switching: (from, to) => this.#updateControlSwitchCooldown(from, to),
      controlChanged: (id, controlled) => this.#onOperatorControlChanged(id, controlled),
      isInPresentation: () => sharedRuntime.ultimatePresentation.inUltimateCasting,
      controlSwitchBlocker: (id, entering) => this.#operatorControlSwitchBlocker(id, entering),
      emit: options.emitAbilityEvent,
      receipt: this.receipt,
    });
    this.ultimatePresentation = sharedRuntime.ultimatePresentation;
    this.comboWindows = sharedRuntime.comboWindows;
    this.#comboConditions = new OperatorComboConditions({
      environment: options,
      windows: this.comboWindows,
      operators: this.#operators,
      currentSkill: (ownerId, slot) =>
        this.#requireAbilitySystem(ownerId).skillSlots.require(slot).currentSkillKey,
      resolveTarget: entityId => this.#resolveRuntimeTarget(entityId),
      createOperations: (operator, source) =>
        this.#createReactiveOperations(operator, source, 'comboCondition'),
    });
    this.timeDilation = sharedRuntime.timeDilation;
    this.#globalCooldowns = sharedRuntime.globalCooldowns;
    this.#abilityEntityInstanceIds = sharedRuntime.abilityEntityInstanceIds;
    this.sharedState = sharedRuntime.runtimeState;
    this.#skillCastIds = sharedRuntime.skillCastIds;
    this.#basicAttackSkillCastInheritance = sharedRuntime.basicAttackInheritance;
    this.#typhoeaArchery = sharedRuntime.typhoeaArchery;
    const inputBoundary = restored ? nextInputFrame(restored.preparation.graph) : -Infinity;
    // 开场动作可能立即开启拾取区，必须先让它能查询本帧标记。
    this.#markers = indexFrameInputs({
      scheduledSwitches: options.operatorControl?.scheduledSwitches,
      consumableUses: options.consumableUses,
      dodges: options.dodgeInputs,
      externalEvents: options.externalEvents,
    });
    this.#externalEventRuntime = this.#createExternalCombatEventRuntime();
    this.#dodgeInputRuntime = this.#createDodgeInputRuntime(options);
    this.globalBuffs = new GlobalBuffRuntime(
      // 全局 Buff 按 CharacterTeamFinder 的逆序遍历已装配干员。
      () => [...this.#operatorOrder].reverse().map(id => this.#requireOperatorBuffTarget(id)),
      (sourceOperatorId, buffId) => {
        if (sourceOperatorId !== 'battle') {
          return this.#operators.get(sourceOperatorId)?.buffDefinitions?.[buffId];
        }
        for (const operator of this.#operators.values()) {
          const definition = operator.buffDefinitions?.[buffId];
          if (definition !== undefined) return definition;
        }
        return undefined;
      },
      this.resources.sharedSpGainModifiers,
      this.resources.sharedSpRecoveryModifiers,
      restored?.preparation.graph.instances.globalBuffs,
      (state, producedBy) => this.#recordGlobalBuffCreated(state, producedBy),
    );

    this.abilityEntities = new LogicalAbilityEntityRuntime({
      restoredState: restored?.preparation.graph.instances.abilityEntities,
      allocateInstanceId: () => this.#abilityEntityInstanceIds.allocate(),
      timedMarkerClocks: { globalScaled: this.timeDilation ?? this.clock },
      resolveDeltaSeconds: entity =>
        COMBAT_FRAME_INTERVAL *
        (this.timeDilation?.getEntityScale(logicalAbilityEntityRuntimeId(entity.instanceId)) ?? 1),
      hooks: this.#createAbilityEntityEventHooks(),
    });

    if (restored !== undefined) {
      this.fixedPrograms = restored.options.fixedPrograms;
      const preparation = restored.preparation;
      const foundation = restoredFoundation!;
      this.#frameEndEvents = foundation.boundEnvironment.frameEndEvents;
      this.semanticEvents = foundation.semanticEvents;
      this.#bindEnemyTimedMarkers(preparation.graph.enemies);

      for (const [operatorId, program] of preparation.programs) {
        const buffRuntime = foundation.operatorBuffTargets.get(operatorId);
        if (buffRuntime === undefined) {
          throw new Error(`restored operator '${operatorId}' has no Buff target`);
        }
        this.#registerOperator({ ...program, buffRuntime }, preparation.operators.get(operatorId)!);
      }

      this.projectileLifetimes = createRestoredCombatProjectileDirectory({
        preparation,
        foundation,
        callbackPrograms: this.fixedPrograms.projectileCallbacks,
        buffLifecycle: this.#projectileBuffLifecycle(),
      });
      const entities = bindRestoredCombatAbilityEntityDirectory({
        preparation,
        foundation,
        runtime: this.abilityEntities,
        register: (target, buffs) => this.#registerEntityBuffs(target, buffs),
      });
      this.#restoredBuffTargets = entities.targets;
      this.#operationSources = this.#bindOperationSources();
      configureRestoredCombatObjectReferences({ entities, projectiles: this.projectileLifetimes });
      for (const target of entities.targets.values()) this.#configureBuffLifecycle(target, options);

      // 先创建 Buff 实例，所有宿主就绪后再连接跨对象引用。
      const buffs = new CombatBuffRestoration({
        targets: entities.targets,
        globalBuffs: this.globalBuffs,
        resolveDefinition: (definitionOwnerId, definitionId) =>
          this.#operators.get(definitionOwnerId)?.buffDefinitions?.[definitionId] ??
          this.#readEnemyProgram(runtimeTargetFromEntityId(definitionOwnerId))?.birthBuffs
            ?.definitions[definitionId] ??
          options.sceneInitialization?.buffDefinitions[definitionId],
      });
      buffs.bindInstances();

      const resolveBuff = createRestoredBuffResolver(entities.targets);
      for (const [operatorId, operator] of this.#operators) {
        const state = preparation.operators.get(operatorId)!;
        const skills = preparation.skills.get(operatorId)!.map(({ program, state }) =>
          this.#createSkillRuntime(operator, program, state.castId, {
            state,
            resolveAttachedBuff: resolveBuff,
          }),
        );
        this.#bindOperatorAbilities(operator, skills, state);
      }
      this.#operatorSources.restore(
        this.#operatorSourceBindings(),
        preparation.operators,
        resolveBuff,
      );

      try {
        const abilityEntityRelations = bindRestoredCombatRuntimeAbilityEntityRelations({
          foundation,
          entities,
          operators: this.#operators,
          childSkillPrograms: this.fixedPrograms.entitySkills,
          definitionPrograms: this.fixedPrograms.entityDefinitions,
          createPassiveOperations: (ownerId, sourceActionId) =>
            this.#createOperatorEventOperations(this.#operators.get(ownerId)!, sourceActionId),
          registerPassive: options.registerAbilityEventAction,
          createChildSkillBindings: ({ ownerId, entityId, program, origin }) => ({
            operations: this.#createOperations(
              this.#operationSources.forEntitySkill(ownerId, entityId, program, origin),
            ),
            ...this.#bindOwnerOperations(ownerId).projectiles,
          }),
        });
        for (const [instanceId, passives] of abilityEntityRelations.passives) {
          this.#abilityEntityPassives.set(instanceId, passives);
        }

        // Buff 的 SkillAffix 先接回投射物 reset 监听，投射物随后核对完整的监听登记。
        buffs.bindRelations();
        bindRestoredCombatProjectileRelations({
          hitQueries: this.#projectileHitQueries,
          projectiles: this.projectileLifetimes,
          foundation,
          entities,
          createCallbackBindings: state => ({
            operations: this.#createOperations(this.#operationSources.forProjectile(state)),
            projectiles: this.#bindOwnerOperations(state.definitionOperatorId).projectiles,
          }),
        });
        this.#comboConditions.install();

        this.#inputRuntime = this.#createCombatInputRuntime(
          options,
          preparation.graph.inputs.skills,
          inputBoundary,
        );
        this.simulation = this.#createFramePipeline(
          foundation.boundEnvironment,
          this.#bindEnemyLives(preparation.graph.enemies),
        );
        this.stateGraph = preparation.graph;
      } catch (error) {
        this.#failAssembly(error);
      }
      return;
    }
    this.projectileLifetimes = new ProjectileLifecycleRuntime(
      () => this.#abilityEntityInstanceIds.allocate(),
      undefined,
      this.#projectileBuffLifecycle(),
    );
    this.fixedPrograms = new FixedCombatPrograms(
      this.projectileLifetimes.callbackPrograms,
      this.timeDilation?.programs,
    );
    const boundBattleRuntimes =
      options.bindBattleRuntime?.({
        isOperatorControlled,
        enemy: primary,
        clock: this.clock,
        resources: this.resources,
        receipt: this.receipt,
        resolveCombatSemanticEvents: () => this.semanticEvents,
        operators: options.operators,
        ...this.#battleDirectory(),
      }) ?? {};
    const enemies =
      boundBattleRuntimes.enemyStates ??
      new Map(
        Array.from(enemyInstances.values(), ({ buffRuntime }) => [
          buffRuntime.ownerId,
          { buffs: buffRuntime.runtimeState ?? null, timedMarkers: createTimedMarkerState() },
        ]),
      );
    this.#bindEnemyTimedMarkers(enemies);
    // 原生事件目录及其恢复绑定端口属于环境。先绑定环境，再建立依赖它的语义事件层。
    this.#frameEndEvents = boundBattleRuntimes.frameEndEvents;
    this.semanticEvents = new CombatSemanticEventRuntime(options.registerCombatAbilityEvent);
    this.#operationSources = this.#bindOperationSources();
    for (const operator of options.operators) {
      const buffRuntime =
        operator.buffRuntime ??
        options.createOperatorBuffRuntime?.(operator.operatorId, operator.panel);
      const { host, definitions } = this.#registerOperator(
        buffRuntime === operator.buffRuntime ? operator : { ...operator, buffRuntime },
      );
      this.#bindOperatorAbilities(
        host,
        definitions.map(program => this.#createSkillRuntime(host, program)),
      );
    }

    try {
      this.#operatorSources.registerEvents(this.#operatorSourceBindings());

      for (const enemy of enemyInstances.values())
        this.#configureBuffLifecycle(enemy.buffRuntime, options);
      for (const { buffRuntime } of this.#operators.values())
        if (buffRuntime) this.#configureBuffLifecycle(buffRuntime, options);

      // 所有角色、槽位和动作处理器就绪后、任何开局动作前注册；构造失败不可遗留外部事件监听。
      this.#comboConditions.install();
      this.#operatorSources.start(
        (operatorId, key) =>
          this.#recordOperatorEvent('OperatorUpgradeInitialized', operatorId, { key }),
        (operatorId, key) => this.#recordPassiveEnabled(operatorId, key),
      );

      // 原生 OnEnterFight 晚于开局常驻 Buff 的创建与事件注册；本模型一场模拟只入战一次。
      for (const operator of options.operators) {
        const id = operator.operatorId;
        options.emitAbilityEvent?.(id, 'enterFight', { sourceId: id, targetId: id });
      }
      // BattleManager.AddEnemy 为首次加入战斗的敌人发布独立事件；切面恢复不重放开局。
      const enemyLifecycle = this.#bindEnemyLives(enemies);
      if (enemyLifecycle === undefined)
        options.emitAbilityEvent?.(this.#primaryEnemyId, 'enemyEnterFight', {
          sourceId: this.#primaryEnemyId,
        });
      else enemyLifecycle.advanceFrame();

      this.simulation = this.#createFramePipeline(boundBattleRuntimes, enemyLifecycle);
      this.#inputRuntime = this.#createCombatInputRuntime(options);
      this.#dodgeInputRuntime = this.#createDodgeInputRuntime(options);
      if (!options.deferInitialInput) {
        this.#scheduledFrameInputs.controlInputs();
        this.#scheduledFrameInputs.skillInputs();
        this.#scheduledFrameInputs.externalEvents();
        this.#frameEndEvents?.advanceFrame();
      }
      this.stateGraph = {
        shared: this.sharedState,
        inputs: {
          castParameters: this.#castParameters,
          initialInputPending: options.deferInitialInput === true,
          control: this.#operatorControl.runtimeState,
          skills: this.#inputRuntime.runtimeState,
          dodges: this.#dodgeInputState,
        },
        environment: boundBattleRuntimes.environmentState ?? null,
        events: {
          native: boundBattleRuntimes.eventStates ?? null,
        },
        operators: new Map(
          Array.from(
            this.#operators,
            ([operatorId, operator]) =>
              [
                operatorId,
                {
                  center: this.#operatorSystems.get(operatorId)!.center.runtimeState,
                  blackboard: operator.entityBlackboard.runtimeState,
                  ability: this.#requireAbilitySystem(operatorId).runtimeState,
                  skills: operator.skillStates,
                  ...this.#operatorSources.stateFor(operatorId),
                  comboConditions: operator.comboConditions,
                  cooldowns: new Map(
                    Array.from(
                      operator.cooldowns,
                      ([skillId, binding]) => [skillId, binding.cooldown.runtimeState] as const,
                    ),
                  ),
                  timedMarkers: operator.timedMarkers.runtimeState,
                  buffs: operator.buffRuntime?.runtimeState ?? null,
                },
              ] as const,
          ),
        ),
        primaryEnemyId: this.#primaryEnemyId,
        enemies,
        instances: {
          abilityEntities: this.abilityEntities.runtimeState,
          projectiles: this.projectileLifetimes.runtimeState,
          globalBuffs: this.globalBuffs.runtimeState,
        },
      };
      if (options.sceneInitialization) this.#initializeScenePrograms(options.sceneInitialization);
    } catch (error) {
      this.#failAssembly(error);
    }
  }

  #bindTimeDilation(
    options: CombatRuntimeProgram['timeDilation'],
  ): CombatSharedRuntimeOptions['timeDilation'] {
    if (!options) return undefined;
    return {
      config: options.config,
      observer: {
        started: (kind, instance, entityId) =>
          this.#recordTimeDilation('TimeDilationStarted', kind, instance, entityId),
        rejected: (kind, instance, entityId) =>
          this.#recordTimeDilation('TimeDilationRejected', kind, instance, entityId),
        ended: (kind, instance, reason, entityId) =>
          this.#recordTimeDilation('TimeDilationEnded', kind, instance, entityId, reason),
      },
    };
  }

  #createFramePipeline(
    boundBattleRuntimes: BoundCombatBattleRuntimes,
    enemyLifecycle: FrameRuntime | undefined,
  ): CombatFramePipeline {
    return new CombatFramePipeline(this.clock, {
      enemyLifecycle,
      typhoeaArchery: { advanceFrame: () => this.#advanceTyphoeaArchery() },
      isEnemyAlive: id => this.#queryEntityLifeState(runtimeTargetFromEntityId(id)) === 'alive',
      timeDilation: this.timeDilation,
      control: this.#operatorControl,
      frameEndEvents: boundBattleRuntimes.frameEndEvents,
      enemies: [...this.#options.enemyInstances.values()],
      resources: new CombatResourceRuntime(this.resources, this.clock, this.receipt),
      globalBuffs: this.globalBuffs,
      abilityEntities: this.abilityEntities,
      projectiles: this.projectileLifetimes,
      comboWindows: this.comboWindows,
      playerMultiDash: {
        advanceFrame: () =>
          this.#playerMultiDash.advanceFrame(this.timeDilation?.currentGlobalScale ?? 1),
      },
      operatorCenters: this.#centerFrameRuntimes(),
      abilities: this.#operatorOrder.map(id => this.#requireAbilitySystem(id)),
    });
  }

  tryStartSkill(operatorId: string, skillId: string, castId?: string): boolean {
    const ability = this.#requireAbilitySystem(operatorId);
    this.#ensureCastInstance(operatorId, ability.resolveSkillId(skillId), castId);
    if (!ability.canStartSkill(skillId, castId)) return false;
    return this.#withPreparedSkillStart(operatorId, { skillId, castId, combo: 'forced' }, input =>
      ability.tryStartSkill(skillId, castId, true, input),
    );
  }

  /** 按键的 Attack 请求记录当时的实际映射，不依赖轴上存在对应技能块。 */
  resolvePlayerAttack(operatorId: string): ResolvedPlayerAttack | undefined {
    if (!this.#operatorControl.isControlled(operatorId)) return undefined;
    const ability = this.#requireAbilitySystem(operatorId);
    const candidate = ability.resolveBasicAttackCommand(false);
    if (candidate.status !== 'resolved') return undefined;
    const { status: _status, ...request } = candidate;
    return request;
  }

  /** 消费一个按键请求；暂时不允许接续时，由输入调度器掌管缓存期限。 */
  tryStartPlayerAttack(
    operatorId: string,
    skillId: string,
    pressIndex: number,
    mapping?: BasicAttackMappingRegistration,
  ): 'started' | 'waiting' | 'unavailable' {
    const readiness = this.#inspectPlayerAttack(operatorId, skillId, mapping);
    if (readiness !== 'ready') return readiness;
    return this.#startRecordedSkill(operatorId, skillId, 'basicAttack', pressIndex)
      ? 'started'
      : 'unavailable';
  }

  #startRecordedSkill(
    operatorId: string,
    skillId: string,
    action: PlayerSkillInput,
    pressIndex: number,
    inputTarget?: RuntimeTargetRef | null,
  ): boolean {
    const ability = this.#requireAbilitySystem(operatorId);
    const program = this.combatSkillPrograms.get(operatorId, skillId);
    if (
      program?.switchToCenterBeforeCast &&
      !this.#operatorControl.isControlled(operatorId) &&
      action !== 'basicAttack'
    ) {
      if (this.#operatorControlSwitchBlocker(operatorId, true)) return false;
      this.#operatorControl.beforeSkillInput(
        operatorId,
        action,
        program.skillType,
        undefined,
        true,
        skillId,
      );
    }
    const source = `recorded/${this.clock.frame}/${pressIndex}/${operatorId}/${action}`;
    let castId = source;
    for (let suffix = 1; this.combatSkillPrograms.forCast(castId); suffix++)
      castId = `${source}/${suffix}`;
    const jumpFrame =
      action === 'basicAttack' && skillId === ability.availableAirAttack
        ? ability.runtimeState.freeJump?.startFrame
        : undefined;
    const started =
      jumpFrame !== undefined
        ? ability.tryStartPlungingAttack(skillId, castId)
        : this.#withPreparedSkillStart(
            operatorId,
            {
              skillId,
              castId,
              resolveSkillSlot: false,
              combo: action === 'comboSkill' ? 'required' : undefined,
            },
            input =>
              ability.tryStartSkill(skillId, castId, false, {
                ...input,
                inputTarget:
                  inputTarget === undefined
                    ? (this.#defaultSkillTarget(operatorId, program) ?? null)
                    : inputTarget,
              }),
          );
    if (started) {
      this.#recordOperatorEvent('PlayerSkillStarted', operatorId, {
        castId,
        skillId,
        action,
        pressIndex,
        ...(jumpFrame !== undefined && { jumpFrame }),
      });
    }
    return started;
  }

  #inspectPlayerAttack(
    operatorId: string,
    skillId: string,
    mapping?: BasicAttackMappingRegistration,
  ): 'ready' | 'waiting' | 'unavailable' {
    if (!this.#operatorControl.isControlled(operatorId)) return 'unavailable';
    const ability = this.#requireAbilitySystem(operatorId);
    if (
      mapping !== undefined &&
      mapping.cacheEndByAction !== false &&
      !ability.hasAttackMapping(mapping)
    )
      return 'unavailable';
    if (ability.inAirMovement && ability.availableAirAttack !== skillId) return 'unavailable';
    if (
      !ability.inAirMovement &&
      this.#operators.get(operatorId)?.plungingAttack?.endSkillId === skillId
    )
      return 'unavailable';
    return this.#inspectRecordedSkill(operatorId, skillId);
  }

  #acceptsRecordedInput(operatorId: string) {
    return (
      !this.ultimatePresentation.inUltimateCasting &&
      this.#queryEntityLifeState({ kind: 'operator', operatorId }) === 'alive'
    );
  }

  /** 槽位可选时仍可能无法接续当前动作。只有提交时才检查动作窗口，等待中的主控请求可以进入缓存。 */
  #inspectRecordedSkill(
    operatorId: string,
    skillId: string,
    phase: 'select' | 'start' = 'start',
  ): 'ready' | 'waiting' | 'unavailable' {
    if (!this.#acceptsRecordedInput(operatorId)) return 'unavailable';
    const program = this.combatSkillPrograms.get(operatorId, skillId);
    if (!program || this.#skillCastBlocker(operatorId, skillId)) return 'unavailable';
    if (phase === 'start') {
      const ability = this.#requireAbilitySystem(operatorId);
      if (this.#blockedAttackWindow(operatorId, ability.nativeSkillTypeForSkill(skillId)))
        return 'waiting';
      const interruption = ability.evaluatePlayerInputInterruption(skillId);
      if (interruption.status === 'unknown') return 'unavailable';
      if (
        interruption.status === 'blocked' ||
        (!ability.canStartSkill(skillId, undefined, false) && ability.currentSkillId !== skillId)
      )
        return 'waiting';
    }
    const operator = this.#operators.get(operatorId)!;
    if (operator.cooldowns.get(skillId)?.cooldown.canCast === false) return 'waiting';
    const costs = this.#resolveSkillCosts(operator, program, program.costs);
    return this.resources.canPay(
      operatorId,
      this.clock.frame < 0 ? costs.filter(c => c.resource !== 'sp') : costs,
    )
      ? 'ready'
      : 'waiting';
  }

  #blockedAttackWindow(operatorId: string, skillType: NativeSkillType) {
    if (skillType !== 'attack') return;
    const center = this.#operatorSystems.get(operatorId)?.center;
    if (!center) return;
    const { canConsumeAttack, canLeaveForAttack } = center.inspect();
    if (canConsumeAttack === false || canLeaveForAttack === false)
      return {
        dodgeId: center.runtimeState.dashId,
        attackInputBlocked: canConsumeAttack === false,
        attackTransitionBlocked: canLeaveForAttack === false,
      };
  }

  /** 原生 CheckTag 先检查公共标签，命中后不再检查技能类型。两种输入遵循同一顺序。 */
  #skillCastBlocker(operatorId: string, skillId: string) {
    const rules = this.#options.skillAvailabilityTags;
    if (!rules) return;
    const caster = this.#resolveBuffTarget('caster', operatorId).container;
    const common = rules.getCommonSkillCastBlocker(caster);
    if (common) return { rules, caster, blocker: common, nativeSkillType: undefined };

    const ability = this.#requireAbilitySystem(operatorId);
    const normal = ability.currentNormalSkillId;
    const nativeSkillType = ability.nativeSkillTypeForSkill(skillId);
    const blocker = rules.getSkillTypeCastBlocker(
      caster,
      nativeSkillType,
      normal === undefined ? undefined : skillId === normal,
      ability.normalSkillSubTypeForSkill(skillId),
    );
    if (blocker) return { rules, caster, blocker, nativeSkillType };
  }

  #preparePlayerControl(
    operatorId: string,
    skillId: string,
    castId?: string,
    action?: PlayerSkillInput,
  ) {
    const program = this.combatSkillPrograms.forInput(operatorId, skillId, castId);
    this.#operatorControl.beforeSkillInput(
      operatorId,
      action,
      program?.skillType,
      castId,
      program?.switchToCenterBeforeCast,
      skillId,
    );
  }

  /** 玩家时间轴输入记录原生槽位解析差异，但始终执行块中显式声明的技能。 */
  tryStartPlayerInput(input: CombatSkillInput): boolean {
    const {
      operatorId,
      skillId: expectedSkillId,
      castId,
      action,
      simulationInputs = {},
      operationType,
    } = input;
    const ability = this.#requireAbilitySystem(operatorId);
    const parameterKey = `${operatorId}\u0000${castId ?? expectedSkillId}`;
    const existingParameters = this.#castParameters.get(parameterKey);
    if (
      existingParameters !== undefined &&
      !sameSkillSimulationInputs(existingParameters, simulationInputs)
    ) {
      throw new Error(`cannot change submitted skill parameters '${parameterKey}'`);
    }
    if (existingParameters === undefined)
      this.#castParameters.set(parameterKey, structuredClone(simulationInputs));
    if (castId !== undefined)
      this.#options.submitCastRandomSeed?.(castId, simulationInputs.randomSeed);
    else if (simulationInputs.randomSeed !== undefined)
      throw new Error('a cast seed requires a cast id');
    this.#ensureCastInstance(operatorId, expectedSkillId, castId);
    this.#preparePlayerControl(operatorId, expectedSkillId, castId, action);
    this.#diagnosePlayerInput(input, ability);
    if (castId !== undefined && operationType === 'plungingAttack') {
      if (this.#options.plungingAttackMotion === undefined)
        throw new Error('plunging attack movement parameters are not configured');
      if (!ability.tryStartPlungingAttack(expectedSkillId, castId)) return false;
      // 复合输入先起跳，内部 SkillStarted 仍记录起手/落地技能各自的执行时刻。
      this.#recordOperatorEvent('SkillInputStarted', operatorId, {
        skillId: expectedSkillId,
        castId,
      });
      return true;
    }
    if (!ability.canStartSkill(expectedSkillId, castId, false)) return false;
    return this.#startTimelineSkill(operatorId, expectedSkillId, castId, action === 'comboSkill');
  }

  #recordOperatorEvent(
    event: string,
    sourceId: string,
    data: Record<string, CombatReceiptValue>,
  ): void {
    this.receipt.record(
      { frame: this.clock.frame, time: this.clock.time, event, sourceId, data },
      'take',
    );
  }

  #diagnosePlayerInput(input: CombatSkillInput, ability: AbilitySystemRuntime): void {
    const { operatorId, skillId, castId } = input;
    const report = (event: SkillInputIssueEvent, details?: Record<string, CombatReceiptValue>) => {
      this.#recordOperatorEvent(event, operatorId, {
        skillId,
        ...details,
        ...(castId !== undefined && { castId }),
      });
    };
    const window = this.#blockedAttackWindow(operatorId, ability.nativeSkillTypeForSkill(skillId));
    if (window) report('SkillInputBlockedByDashWindow', window);
    // 记录实际按钮映射出的技能及其中断判定，但手排仍执行输入指定的技能。
    const resolution = this.#resolvePlayerInputSkill(input);
    const assessedSkillId = 'actualSkillKey' in resolution ? resolution.actualSkillKey : skillId;
    const blocked = this.#skillCastBlocker(operatorId, assessedSkillId);
    const blockingTags = blocked
      ? blocked.rules.getSkillCastBlockerTags(blocked.caster, blocked.blocker).join('|')
      : '';
    if (blocked && blocked.nativeSkillType === undefined)
      report('SkillInputBlockedByCommonTag', { blocker: blocked.blocker, blockingTags });
    if (this.ultimatePresentation.inUltimateCasting) report('SkillInputBlockedByPresentation');
    if (resolution.status === 'mismatched')
      report('SkillInputResolvedToDifferentSkill', { actualSkillId: assessedSkillId });
    else if (resolution.status === 'unknown')
      report('SkillInputResolutionUnknown', { reason: resolution.reason });
    if (blocked?.nativeSkillType !== undefined)
      report('SkillInputBlockedByTypeTag', {
        assessedSkillId,
        nativeSkillType: blocked.nativeSkillType,
        blocker: blocked.blocker,
        blockingTags,
      });

    const interruption = ability.evaluatePlayerInputInterruption(
      assessedSkillId,
      assessedSkillId === skillId ? castId : undefined,
    );
    if (interruption.status === 'blocked') {
      // 技能局部帧受时间膨胀和同帧顺序影响，不能由两个全局输入时刻相减。
      const currentCastId = ability.currentSkillCastId;
      const currentSkillTimelineFrame = ability.currentSkillTimelineFrame;
      report('SkillInputCannotInterruptCurrentSkill', {
        assessedSkillId,
        currentSkillId: interruption.currentSkillKey,
        ...(currentCastId !== undefined && { currentCastId }),
        ...(currentSkillTimelineFrame !== undefined && { currentSkillTimelineFrame }),
      });
    } else if (interruption.status === 'unknown')
      report('SkillInputInterruptionUnknown', { assessedSkillId, reason: interruption.reason });
  }

  /** 玩家输入与复合输入的内部阶段共用目标、来源和强制扣费初始化。 */
  #startTimelineSkill(
    operatorId: string,
    expectedSkillId: string,
    castId: string | undefined,
    consumeComboWindow = false,
  ): boolean {
    const initialBlackboard = this.#castParameters.get(
      `${operatorId}\u0000${castId ?? expectedSkillId}`,
    )?.initialBlackboard;
    return this.#withPreparedSkillStart(
      operatorId,
      {
        skillId: expectedSkillId,
        castId,
        resolveSkillSlot: false,
        combo: consumeComboWindow ? 'forced' : undefined,
        initialBlackboard,
      },
      (input, program) =>
        this.#requireAbilitySystem(operatorId).tryStartTimelineSkill(expectedSkillId, castId, {
          ...input,
          inputTarget: this.#defaultSkillTarget(operatorId, program) ?? null,
        }),
    );
  }

  #defaultSkillTarget(
    operatorId: string,
    program?: CompiledSkillProgram,
  ): RuntimeTargetRef | undefined {
    if (program?.defaultTarget === 'enemy') return this.#defaultAttackTarget();
    if (program?.defaultTarget === 'owner') return { kind: 'operator', operatorId };
    return undefined;
  }

  /** 通知承受附着的干员；异常生效后再倒序通知队伍。 */
  readonly #publishCharacterInfliction: NonNullable<
    BuffOperationDependencies['triggerCharacterInflictionEvent']
  > = (ownerId, sourceId, event, element) => {
    const emit = this.#options.emitAbilityEvent;
    if (emit === undefined)
      throw new Error('character infliction event publisher is not configured');
    emit(ownerId, event, { sourceId: ownerId, targetId: sourceId, element });
    if (event !== 'afterTakeSpellAbnormal') return;
    // 原生倒序通知队伍；第二份事件上下文元素为池复位后的默认 Fire。
    for (const memberId of [...this.#operators.keys()].reverse())
      emit(memberId, 'squadTakeSpellAbnormal', {
        sourceId: memberId,
        targetId: ownerId,
        element: 'heat',
      });
  };

  /** 每个阶段先通知输出方，再同步通知承受方。 */
  #publishPhysicalInfliction(
    phase: 'before' | 'after',
    payload: AbilityPhysicalInflictionPayload,
  ): void {
    const emit = this.#options.emitAbilityEvent;
    if (!emit) throw new Error('physical infliction requires an ability event publisher');
    emit(payload.sourceId, `${phase}OutputPhysicalInfliction`, payload);
    emit(payload.targetId, `${phase}TakePhysicalInfliction`, payload);
  }

  #ensureCastInstance(operatorId: string, skillId: string, castId?: string): void {
    if (castId === undefined) return;
    if (this.#operators.get(operatorId)?.skillStates.has(skillStateKey(skillId, castId))) return;
    // 放置块和恢复后尚未开始的施放共用程序目录。只有临时输入需要派生新的施放身份。
    const program = this.combatSkillPrograms.forInput(operatorId, skillId, castId);
    if (!program) return;
    this.combatSkillPrograms.register(program, castId);
    const runtime = this.#createSkillRuntime(this.#operators.get(operatorId)!, program, castId);
    this.#requireAbilitySystem(operatorId).registerCastInstance(runtime);
  }

  #withPreparedSkillStart(
    operatorId: string,
    {
      skillId,
      castId,
      resolveSkillSlot = true,
      inheritedSkillCastInfo,
      combo,
      initialBlackboard,
    }: SkillStartRequest,
    start: (input: SkillCastInput, program?: CompiledSkillProgram) => boolean,
  ): boolean {
    const ability = this.#requireAbilitySystem(operatorId);
    const definitionSkillId = ability.resolveSkillId(skillId, undefined, resolveSkillSlot);
    this.#ensureCastInstance(operatorId, definitionSkillId, castId);
    const resolvedSkillId = ability.resolveSkillId(skillId, castId, resolveSkillSlot);
    const program = this.combatSkillPrograms.get(operatorId, resolvedSkillId, castId);
    const effectiveInheritedSkillCastInfo =
      inheritedSkillCastInfo ??
      (program?.skillType === 'basicAttack'
        ? this.#basicAttackSkillCastInheritance.get(operatorId)
        : undefined);
    const skillCastId =
      effectiveInheritedSkillCastInfo?.skillCastId ?? this.#skillCastIds.allocate();
    const initialValues =
      initialBlackboard && program
        ? Object.fromEntries(
            Object.entries(initialBlackboard).filter(([key]) =>
              Object.hasOwn(program.initialBlackboard, key),
            ),
          )
        : undefined;
    if (initialValues && Object.values(initialValues).some(value => !Number.isFinite(value)))
      throw new Error('skill initial blackboard values must be finite');
    const prepareAndStart = (result?: ComboWindowConsumeResult): boolean => {
      if (combo === 'required' && !result?.consumed) return false;
      const window = result?.consumed ? result.window : undefined;
      if (result?.reason !== undefined) {
        this.#recordOperatorEvent('ComboWindowUnavailableAtStart', operatorId, {
          skillId,
          ...(castId === undefined ? {} : { castId }),
          reason: result.reason,
          ...(result.reason === 'windowMissing' &&
          hasUnmodeledIncomingAttackTrigger(
            this.#operators.get(operatorId)?.comboConditionPrograms ?? [],
            resolvedSkillId,
          )
            ? { triggerNotModeled: true }
            : {}),
          expectedOperatorId: result.expected?.operatorId ?? null,
          expectedSkillId: result.expected?.nextSkillKey ?? null,
        });
      }
      const afterCastStart =
        program && (window?.nativeCondition !== undefined || program.smartTarget !== undefined)
          ? prepareComboCast(program, window?.nativeCondition, this.#defaultEnemyTarget(), target =>
              this.#canHitTarget(target),
            )
          : undefined;
      if (program !== undefined) {
        // 先由能力系统判定 Buff 旁路，只有实际施法时才发布 BeforeCastStart。
        ability.prepareBeforeSkillCastStart(
          skillId,
          castId,
          {
            sourceId: operatorId,
            targetId: operatorId,
            skillType: program.skillType,
            element: program.element,
            skillId: program.executionSkillId ?? program.skillId,
            skillTags: program.skillTags,
            skillCastId,
            skillCastInfo: effectiveInheritedSkillCastInfo ?? {
              skillCastId,
              originSkillId: program.skillId,
              originSkillTags: program.skillTags,
              originSkillType: program.skillType,
              ...(castId === undefined ? {} : { originCastId: castId }),
              nonReturnedSpCost: 0,
            },
          },
          resolveSkillSlot,
        );
      }
      return start(
        {
          skillCastId,
          afterCastStart,
          initialBlackboard:
            window && !window.nativeCondition
              ? { ...initialValues, ...window.blackboard }
              : initialValues,
        },
        program,
      );
    };
    if (program?.skillType === 'comboSkill' && combo)
      return this.comboWindows.consume(
        operatorId,
        resolvedSkillId,
        prepareAndStart,
        ability.skillSlots.keyForSkill(resolvedSkillId),
        skillCastId,
        castId,
        combo === 'forced',
      );
    return prepareAndStart();
  }

  requestPostSkillCast(operatorId: string, request: PostSkillCastRequest): void {
    this.#requireAbilitySystem(operatorId).requestPostSkillCast(request);
  }

  requestPostNativeSkillCast(
    operatorId: string,
    request: Omit<PostSkillCastRequest, 'skillId'> & { readonly nativeSkillId: string },
  ): void {
    const skillId = this.#nativeSkillKeys.get(`${operatorId}\u0000${request.nativeSkillId}`);
    if (skillId === null)
      throw new Error(`native skill '${request.nativeSkillId}' is ambiguous for '${operatorId}'`);
    if (skillId === undefined) {
      throw new Error(
        `native skill '${request.nativeSkillId}' is not registered for '${operatorId}'`,
      );
    }
    this.requestPostSkillCast(operatorId, { ...request, skillId, resolveSkillSlot: false });
  }

  #canContinueInputGroup(previous: ScheduledSkillInput): boolean {
    const center = this.#operatorSystems.get(previous.operatorId)?.center;
    // 已知闪避窗口时等待攻击接续开放，缺少时间配置时不阻塞连续组。
    if (center?.inspect().canLeaveForAttack === false) return false;
    const timing = this.#inputTiming();
    if (timing.canContinue(previous, this.clock.frame)) return true;
    const interruption = timing.find(previous.castId, 'SkillInterrupted');
    return (
      center !== undefined &&
      interruption?.data?.reason === 'dash' &&
      interruption.frame < this.clock.frame
    );
  }

  #inputTiming(): SkillInputGroupTiming {
    return (this.#groupTiming ??= new SkillInputGroupTiming(this.receipt.history, input => {
      const program = this.combatSkillPrograms.get(input.operatorId, input.skillId, input.castId);
      if (program === undefined) throw new Error(`missing group skill program '${input.castId}'`);
      return program.timelineBlockFrames;
    }));
  }

  /**
   * 只在对应玩家输入即将提交时，把单次释放程序接入当前分支。
   * 该登记会随检查点的 CombatSkillPrograms 复制，但不会进入纯数据状态图。
   */
  #bindSkillCastProgram({ castId, program }: CombatSkillCastProgram): void {
    if (castId.length === 0) throw new Error('combat cast id must not be empty');
    const operator = this.#operators.get(program.operatorId);
    if (operator === undefined) {
      throw new Error(
        `combat cast '${castId}' belongs to unknown operator '${program.operatorId}'`,
      );
    }
    if (!this.combatSkillPrograms.get(program.operatorId, program.skillId)) {
      throw new Error(
        `combat cast '${program.operatorId}:${program.skillId}:${castId}' has no fixed definition`,
      );
    }
    const binding = this.#operators.get(program.operatorId)?.cooldowns.get(program.skillId);
    if (!binding) {
      throw new Error(
        `combat cast '${program.operatorId}:${program.skillId}:${castId}' has no cooldown definition`,
      );
    }
    // 已提交输入的自定义定义随切面保存，与可被替换的未来排程区分。
    if (!this.combatSkillPrograms.get(program.operatorId, program.skillId, castId))
      registerCooldownCast(operator, binding, program);
    this.combatSkillPrograms.register(program, castId);
  }

  #createCombatInputRuntime(
    options: CombatRuntimeAssemblyOptions,
    restoredState?: CombatInputRuntimeState,
    inputBoundary = -Infinity,
  ): CombatInputRuntime {
    return new CombatInputRuntime({
      currentFrame: this.clock.frame,
      inputBoundary,
      inputs: options.inputs ?? [],
      skillInputGroups: options.skillInputGroups,
      continuationPlan: options.continuationPlan,
      restoredState,
    });
  }

  #resolveContinuation(
    input: ScheduledSkillInput,
    previous: ScheduledSkillInput,
    plan: ContinuationPlan,
  ): string | undefined {
    if (plan.mode === 'recursive') {
      if (previous.skillId === plan.terminalSkillKey) return;
      if (!this.#inputTiming().canExtend(previous, this.clock.frame)) return;
      // 自动切换主控可能重置普攻段数。与显式输入一样，先切换，再读实际槽位。
      this.#preparePlayerControl(input.operatorId, previous.skillId, input.castId, input.action);
      const result = this.#resolvePlayerInputSkill(previous);
      if (result.status === 'unknown') return;
      const key = result.status === 'notApplicable' ? previous.skillId : result.actualSkillKey;
      return plan.allowedSkillKeys.includes(key) ? key : undefined;
    }
    if (plan.mode === 'compact') {
      const timing = this.#inputTiming();
      const interruption =
        timing.find(previous.castId, 'SkillInputInterrupted') ??
        timing.find(previous.castId, 'SkillInterrupted');
      if (interruption !== undefined && interruption.frame <= this.clock.frame)
        return input.skillId;
      const boundary = timing.find(previous.castId, 'SkillOperableBoundaryReached');
      if (boundary !== undefined)
        return boundary.frame < this.clock.frame ? input.skillId : undefined;
      const processed = timing.find(previous.castId, 'SkillInputProcessed');
      const program = this.combatSkillPrograms.get(
        previous.operatorId,
        previous.skillId,
        previous.castId,
      );
      return program !== undefined &&
        (processed?.data?.accepted === false || program.timelineBlockFrames === 0) &&
        this.clock.frame >= previous.frame + Math.max(1, program.timelineBlockFrames + 1)
        ? input.skillId
        : undefined;
    }
    const ability = this.#requireAbilitySystem(input.operatorId);
    const resolution = this.#resolvePlayerInputSkill(input);
    return resolution.status === 'matched' &&
      ability.evaluatePlayerInputInterruption(input.skillId).status === 'allowed'
      ? input.skillId
      : undefined;
  }

  readonly #receiveHit = (operatorId: string) => {
    const source = this.#defaultEnemyTarget();
    if (!source) return;
    this.#options.emitAbilityEvent?.(operatorId, 'beforeTakeDamage', {
      external: true,
      sourceId: runtimeTargetEntityId(source),
      targetId: operatorId,
      tags: [],
    });
  };

  #createExternalCombatEventRuntime(): ExternalCombatEventRuntime {
    return new ExternalCombatEventRuntime({
      clock: this.clock,
      receiveHit: this.#receiveHit,
      controlComboCooldown: (operatorId, mode) => {
        for (const ledger of this.#operators.get(operatorId)?.cooldowns.values() ?? []) {
          if (ledger.program.skillType !== 'comboSkill') continue;
          if (!ledger.cooldown.overrideByTimeline(mode === 'ready')) continue;
          this.#recordSkillCooldownAdjusted(
            operatorId,
            ledger.program.skillId,
            { operation: 'set', basis: 'baseDurationRatio', value: mode === 'ready' ? 0 : 1 },
            ledger.cooldown.snapshot,
          );
          this.#recordOperatorEvent('TimelineComboCooldownControlled', operatorId, {
            skillId: ledger.program.skillId,
            mode,
          });
        }
      },
    });
  }

  /** 无干员构筑的场景初始化以敌人实例为动作宿主；不创建虚构的干员。 */
  #initializeScenePrograms({
    programs,
    buffDefinitions,
  }: NonNullable<CombatRuntimeScenarioOptions['sceneInitialization']>): void {
    const ownerId = this.stateGraph.primaryEnemyId;
    for (const program of programs) {
      const operations = this.#createReactiveOperations(
        { ownerId, buffDefinitions },
        `scene-initialization:${program.key}`,
        'scene',
      );
      const runtime = new CombatActionSequenceRuntime(
        operations,
        {
          blackboard: new ActionBlackboard(program.initialBlackboard ?? {}),
          actionOwnerId: ownerId,
          actionSourceId: ownerId,
        },
        {},
        this.semanticEvents,
        ownerId,
      );
      runtime.createSequence(program.sequence).executeInstant();
    }
  }

  #applyEnemyBirthBuffs(enemyId: string, program: CombatEnemyProgram): void {
    const birth = program.birthBuffs;
    if (!birth) return;
    this.#operationSources.remember(enemyId, 'enemy-birth', 'enemyBirth');
    const target = this.#resolveBuffTargetById(enemyId);
    if (!target.applyScoped) throw new Error(`enemy '${enemyId}' cannot apply birth Buffs`);
    for (const application of birth.applications) {
      const definition = birth.definitions[application.buffId];
      if (!definition) throw new Error(`missing birth Buff '${application.buffId}'`);
      target.applyScoped({
        buffId: application.buffId,
        definition,
        sourceId: enemyId,
        definitionOwnerId: enemyId,
        sourceActionId: 'enemy-birth',
        blackboardValues: application.blackboard,
        producedBy: { kind: 'action', ownerId: enemyId, actionId: 'enemy-birth' },
      });
    }
  }

  #bindEnemyLives(states: CombatStateGraph['enemies']): FrameRuntime | undefined {
    const options = this.#options;
    for (const [enemyId, program] of options.enemyPrograms) {
      const enemy = options.enemyInstances.get(enemyId)!;
      // 查询目录也可接入外部管理的对象；未声明生命周期时不安装驱动。
      if (options.enemyAutomaticDeath === undefined && program.lifecycle === undefined) continue;
      const { vitals } = enemy;
      if (!vitals || !options.bindEnemyHealthChanged)
        throw new Error('enemy lifecycle requires a health ledger and health change observer');
      const state = states.get(enemyId);
      if (!state) throw new Error(`enemy '${enemyId}' has no runtime state`);
      const lifecycle = new EnemyLifecycle(
        program.lifecycle ?? {
          spawnFrame: options.initialFrame ?? 0,
          presenceChanges: [],
          deathFrame: null,
        },
        options.enemyAutomaticDeath ?? false,
        state.lifecycle,
      );
      state.lifecycle = lifecycle.runtimeState;
      const runtime = new EnemyLifeRuntime(lifecycle, vitals, {
        spawn: () => {
          this.#applyEnemyBirthBuffs(enemyId, program);
          options.emitAbilityEvent?.(enemyId, 'enemyEnterFight', { sourceId: enemyId });
        },
        healthCleared: previousHealth =>
          this.receipt.record({
            frame: this.clock.frame,
            time: this.clock.time,
            event: 'EnemyHealthCleared',
            sourceId: enemyId,
            targetId: enemyId,
            data: { previousHealth, currentHealth: 0 },
          }),
        emit: event =>
          options.emitAbilityEvent?.(enemyId, event, { sourceId: enemyId, targetId: enemyId }),
        died: () => {
          this.abilityEntities.notifyEntityDied(runtimeTargetFromEntityId(enemyId));
          // Entity.Die 在死亡通知后同步进入 AbilitySystem.OnFinish，Clear 走 Release 而非自然结束。
          enemy.buffRuntime.releaseAll();
        },
        transition: event =>
          this.receipt.record({
            frame: event.frame,
            time: event.frame / COMBAT_FRAMES_PER_SECOND,
            event: 'EnemyLifecycleChanged',
            targetId: enemyId,
            data: { transition: event.kind, previous: event.previous, current: event.current },
          }),
      });
      this.#enemyLives.set(enemyId, runtime);
      options.bindEnemyHealthChanged(
        enemyId,
        () => runtime.healthChanged(this.clock.frame),
        lifecycle,
      );
    }
    if (this.#enemyLives.size === 0) return undefined;
    return {
      advanceFrame: () => {
        for (const runtime of this.#enemyLives.values()) runtime.advanceFrame(this.clock.frame);
      },
    };
  }

  advanceFrame(): void {
    this.advanceFrames(1);
  }

  advanceFrames(count: number): void {
    if (count > 0) this.#requireInitialInputApplied();
    this.simulation.advanceFrames(count, this.#scheduledFrameInputs);
  }

  /** 逐帧驱动只用于没有预置人工排程的装配，避免混用游标和即时输入。 */
  advanceInputFrame(input: CombatFrameInput): void {
    this.#requireInitialInputApplied();
    this.#framePickupInputs = input.externalEvents;
    try {
      this.simulation.advanceFrame(this.#liveFrameInputs(input));
    } finally {
      this.#framePickupInputs = undefined;
    }
  }

  /** 输入间隔复用空的提交入口。录制的按住、预输入和技能回调仍逐帧执行。 */
  advanceEmptyInputFrames(count: number): void {
    if (count === 0) return;
    this.#requireInitialInputApplied();
    this.simulation.advanceFrames(count, this.#liveFrameInputs({}));
  }

  /** 起始帧只处理输入，不 Tick、不推进时钟；顺序与旧装配的起始输入一致。 */
  applyInitialInput(input: CombatFrameInput): void {
    if (!this.stateGraph.inputs.initialInputPending) {
      throw new Error('initial combat input has already been applied');
    }
    const phases = this.#liveFrameInputs(input);
    this.stateGraph.inputs.initialInputPending = false;
    this.#framePickupInputs = input.externalEvents;
    try {
      phases.controlInputs!();
      phases.skillInputs();
      phases.externalEvents();
      this.#frameEndEvents?.advanceFrame();
    } finally {
      this.#framePickupInputs = undefined;
    }
  }

  #requireInitialInputApplied(): void {
    if (this.stateGraph.inputs.initialInputPending) {
      throw new Error('apply initial combat input before advancing frames');
    }
  }

  #requireLiveInputs(): void {
    if (hasScheduledInputs(this.#options)) {
      throw new Error('live frame input requires an assembly without scheduled inputs');
    }
  }

  #liveFrameInputs(input: CombatFrameInput): CombatFrameInputs {
    this.#requireLiveInputs();
    return {
      controlInputs: () => {
        if (input.controlledOperatorId !== undefined) {
          this.#operatorControl.applyInput(input.controlledOperatorId);
          return;
        }
        const request = input.recordedControlSwitch;
        if (!request) return;
        const alive = (id: string) =>
          this.#queryEntityLifeState({ kind: 'operator', operatorId: id }) === 'alive';
        const target =
          'rotation' in request
            ? this.#operatorControl.nextLivingOperator(request.rotation, alive)
            : request.operatorId;
        if (!target) return;
        const readyFrame = this.#operatorSystems.get(target)?.center.runtimeState.switchReadyFrame;
        if ((readyFrame == null || this.clock.frame >= readyFrame) && alive(target))
          this.#operatorControl.tryApplyPlayerInput(target, request.pressIndex);
      },
      skillInputs: () => {
        this.#applyItemsAndDodges(input);
        if (input.recordedJump) this.#applyRecordedJump(input.recordedJump.pressIndex);
        const state = this.stateGraph.inputs;
        const needsSkillButtons =
          input.skillButtonEvents?.length || state.heldSlotButtons?.size || state.pendingSlotSkill;
        // 没有技能或按键等待处理的帧无需创建本帧专用的提交端口。
        if (!input.skills && !needsSkillButtons && !input.replayPrefix) {
          this.#advanceRecordedAttack(input);
          return;
        }
        const execution = this.#inputExecution;
        const authored: CombatSkillInput[] | undefined =
          needsSkillButtons || input.replayPrefix ? [] : undefined;
        const submit = (skill: ScheduledSkillInput, frame: number) => {
          const accepted = execution.submit(skill, frame);
          if (accepted || !input.replayPrefix) authored?.push(skill);
          return accepted;
        };
        if (typeof input.skills === 'function') {
          let active = true;
          const requireCurrentPhase = (frame = this.clock.frame) => {
            if (!active || frame !== this.clock.frame) {
              throw new Error('skill input port is only valid in the current frame input phase');
            }
          };
          try {
            input.skills({
              frame: execution.frame,
              resolvePlayerInputSkill: skill => {
                requireCurrentPhase();
                return this.#resolvePlayerInputSkill(skill);
              },
              submit: (skill, frame, skillProgram) => {
                requireCurrentPhase(frame);
                if (skillProgram !== undefined) {
                  if (
                    skill.castId !== skillProgram.castId ||
                    skill.operatorId !== skillProgram.program.operatorId ||
                    skill.skillId !== skillProgram.program.skillId
                  ) {
                    throw new Error('custom skill program does not match the submitted input');
                  }
                  this.#bindSkillCastProgram(skillProgram);
                }
                return submit(skill, frame);
              },
              groupBlocked: event => {
                requireCurrentPhase(event.frame);
                execution.groupBlocked(event);
              },
              canContinue: previous => {
                requireCurrentPhase();
                return execution.canContinue(previous);
              },
              resolveContinuation: (input, previous, plan) => {
                requireCurrentPhase();
                return execution.resolveContinuation(input, previous, plan);
              },
            });
          } finally {
            active = false;
          }
        } else {
          for (const skill of input.skills ?? []) {
            submit({ ...skill, frame: this.clock.frame }, this.clock.frame);
          }
        }
        if (authored) this.#advanceRecordedSkills(input, authored);
        this.#advanceRecordedAttack(input, authored);
      },
      externalEvents: () => this.#externalEventRuntime.applyInputs(input.externalEvents),
    };
  }

  #resolvePlayerInputSkill(input: CombatSkillInput) {
    // 原生连携输入优先使用 HUD 当前候选，而非无候选时的静态技能槽。
    const pendingCombo = input.action === 'comboSkill' ? this.comboWindows.first : undefined;
    if (
      pendingCombo !== undefined &&
      pendingCombo.operatorId === input.operatorId &&
      pendingCombo.nativeCondition === undefined
    ) {
      return pendingCombo.nextSkillKey === input.skillId
        ? ({ status: 'matched', actualSkillKey: pendingCombo.nextSkillKey } as const)
        : ({ status: 'mismatched', actualSkillKey: pendingCombo.nextSkillKey } as const);
    }
    return this.#requireAbilitySystem(input.operatorId).resolvePlayerInputSkill(
      input.skillId,
      input.action,
      (input.action === undefined || input.action === 'basicAttack') &&
        this.#availableFinisher(input.operatorId) !== undefined,
    );
  }

  /** 处决资格在请求实际消费时读取；费用或标签不允许处决时仍可普攻。 */
  #availableFinisher(operatorId: string): string | undefined {
    const target = this.#defaultAttackTarget();
    if (
      target === undefined ||
      !this.#selectorBuffContainer(target)?.matchesEntityTags(
        ['Status/CanBeBreakingAttacked'],
        'hasAny',
      ) ||
      this.#operators
        .get(operatorId)
        ?.buffRuntime?.container.matchesEntityTags(['Status/DisableBreakingAttack'], 'hasAny')
    )
      return undefined;
    const skillId = this.#requireAbilitySystem(operatorId).breakingAttackSkillKey;
    return skillId !== undefined &&
      this.#inspectRecordedSkill(operatorId, skillId, 'select') === 'ready'
      ? skillId
      : undefined;
  }

  #advanceRecordedSkills(input: CombatFrameInput, authored: readonly CombatSkillInput[]): void {
    const state = this.stateGraph.inputs;
    const isAuthored = (operatorId: string, skillId: string, action: PlayerSkillInput) =>
      authored.some(
        s =>
          (s.operatorId === operatorId && (s.action === action || s.skillId === skillId)) ||
          (action === 'comboSkill' && s.action === 'comboSkill'),
      );
    const cast = (
      operatorId: string,
      skillId: string,
      action: PlayerSkillInput,
      pressIndex: number,
      inputTarget?: RuntimeTargetRef | null,
    ) => {
      if (isAuthored(operatorId, skillId, action)) return 'unavailable';
      const readiness = this.#inspectRecordedSkill(operatorId, skillId);
      if (readiness !== 'ready') return readiness;
      if (
        input.replayPrefix !== undefined ||
        !this.#startRecordedSkill(operatorId, skillId, action, pressIndex, inputTarget)
      )
        return 'unavailable';
      return 'started';
    };
    const castSlot = (id: string, action: 'battleSkill' | 'ultimate', pressIndex: number) => {
      const ability = this.#requireAbilitySystem(id);
      const slot = ability.playerSkillSlotState(action);
      if (!slot || this.#inspectRecordedSkill(id, slot.currentSkillKey, 'select') !== 'ready')
        return;
      const skillId = slot.currentSkillKey;
      const controlled = this.#operatorControl.isControlled(id);
      if (controlled) {
        delete state.pendingSlotSkill;
        if (state.recordedAttack) state.recordedAttack.pending = null;
      }
      const result = cast(id, skillId, action, pressIndex);
      if (controlled && result === 'waiting') {
        const remainingSeconds =
          slot.cacheTimeSeconds ??
          (action === 'ultimate' ? 0.01 : this.#options.normalSkillCacheSeconds);
        if (remainingSeconds === undefined)
          throw new Error('recorded normal skill requires command cache settings');
        state.pendingSlotSkill = {
          operatorId: id,
          skillId,
          action,
          pressIndex,
          inputTarget:
            this.#defaultSkillTarget(id, this.combatSkillPrograms.get(id, skillId)) ?? null,
          remainingSeconds,
        };
      }
    };
    const pending = state.pendingSlotSkill;
    if (input.skillButtonEvents?.length || state.heldSlotButtons?.size) {
      const held = (state.heldSlotButtons ??= new Map());
      advanceRecordedSkillButtons(
        held,
        input.skillButtonEvents ?? [],
        (this.clock.frame * 1e6) / COMBAT_FRAMES_PER_SECOND,
        {
          timing: this.#options.skillButtonTiming,
          isPaused: () => this.ultimatePresentation.inUltimateCasting,
          mode: id => {
            if (!this.#acceptsRecordedInput(id)) return;
            const ultimate = this.#requireAbilitySystem(id).resolvePlayerSkillSlot('ultimate');
            return ultimate !== undefined &&
              this.#inspectRecordedSkill(id, ultimate, 'select') === 'ready'
              ? 'ultimate'
              : 'normal';
          },
          castSlot,
          castCombo: pressIndex => {
            const first = this.comboWindows.first;
            if (!first || this.comboWindows.isLocked) return;
            const { operatorId } = first;
            const skillId = first.nativeCondition
              ? this.#requireAbilitySystem(operatorId).skillSlots.require(
                  first.nativeCondition.skillSlotKey,
                ).currentSkillKey
              : first.nextSkillKey;
            cast(operatorId, skillId, 'comboSkill', pressIndex);
          },
        },
      );
    }
    if (pending && pending === state.pendingSlotSkill) {
      if (
        !advancePendingSlotSkill(pending, {
          deltaSeconds: this.#recordedInputDeltaSeconds(pending.operatorId),
          selected:
            this.#operatorControl.isControlled(pending.operatorId) &&
            this.#requireAbilitySystem(pending.operatorId).resolvePlayerSkillSlot(
              pending.action,
            ) === pending.skillId,
          attackPressed: input.attackButtonChanges?.some(c => c.kind === 'press') === true,
          retry: () =>
            cast(
              pending.operatorId,
              pending.skillId,
              pending.action,
              pending.pressIndex,
              pending.inputTarget,
            ),
        })
      )
        delete state.pendingSlotSkill;
    }
    if (input.replayPrefix) {
      for (const skill of authored) {
        if (skill.action !== 'battleSkill' && skill.action !== 'ultimate') continue;
        state.heldSlotButtons?.delete(skill.operatorId);
        if (
          state.pendingSlotSkill?.operatorId === skill.operatorId &&
          state.pendingSlotSkill.action === skill.action
        )
          delete state.pendingSlotSkill;
      }
    }
    if (state.heldSlotButtons?.size === 0) delete state.heldSlotButtons;
  }

  #recordedInputDeltaSeconds(operatorId: string | undefined): number {
    return operatorId === undefined || this.timeDilation === null
      ? COMBAT_FRAME_INTERVAL
      : this.timeDilation.getAbilityTickDeltas(operatorId, COMBAT_FRAME_INTERVAL)
          .globalAndSelfScaledDeltaSeconds;
  }

  #advanceRecordedAttack(input: CombatFrameInput, authored?: readonly CombatSkillInput[]): void {
    const changes = input.attackButtonChanges;
    const inputs = this.stateGraph.inputs;
    if (
      !changes?.length &&
      inputs.recordedAttack?.heldPressIndex == null &&
      !inputs.recordedAttack?.pending
    )
      return;
    const state = (inputs.recordedAttack ??= { heldPressIndex: null, pending: null });
    const operatorId = this.#operatorControl.currentOperatorId;
    const configuration = this.#options.attackCacheSeconds;
    if (configuration === undefined)
      throw new Error('recorded attack requires command cache settings');
    advanceRecordedAttack(state, changes ?? [], {
      operatorId,
      deltaSeconds: this.#recordedInputDeltaSeconds(operatorId),
      resolve: id => (inputs.pendingSlotSkill ? undefined : this.resolvePlayerAttack(id)),
      cacheSeconds: (id, mappingCacheTimeSeconds) => {
        const center = this.#operatorSystems.get(id)?.center.runtimeState;
        if (center?.state === 'dash') return configuration.dash;
        if (center?.perfectDodgeActive && this.#requireAbilitySystem(id).currentSkillId !== null)
          return configuration.perfectDodge;
        return mappingCacheTimeSeconds ?? configuration.normal;
      },
      start: request => {
        if (input.consumedAttackPresses?.includes(request.pressIndex)) return 'handled';
        const skillKey = this.#availableFinisher(request.operatorId) ?? request.skillKey;
        if (
          !input.replayPrefix ||
          (input.replayPrefix === 'airAttackProbe' &&
            this.#requireAbilitySystem(request.operatorId).availableAirAttack === request.skillKey)
        ) {
          return this.tryStartPlayerAttack(
            request.operatorId,
            skillKey,
            request.pressIndex,
            request.mapping,
          );
        }
        if (
          authored?.some(
            skill =>
              skill.operatorId === request.operatorId &&
              (skill.action === 'basicAttack' || skill.skillId === skillKey),
          )
        )
          return 'handled';
        // 重推起点之前由已有行为执行。尚未起手的预输入可以延续到重推区间。
        const readiness = this.#inspectPlayerAttack(request.operatorId, skillKey, request.mapping);
        return readiness === 'ready' ? 'handled' : readiness;
      },
    });
    if (state.heldPressIndex === null && state.pending === null) delete inputs.recordedAttack;
  }

  #applyRecordedJump(pressIndex: number): void {
    const operatorId = this.#operatorControl.currentOperatorId;
    if (!operatorId || !this.#acceptsRecordedInput(operatorId)) return;
    const query = this.#options.skillAvailabilityTags?.getQuery('CantJump');
    if (
      query &&
      this.#resolveBuffTarget('caster', operatorId).container.matchesEntityTags(
        query.tags,
        query.queryType,
      )
    )
      return;
    if (!this.#requireAbilitySystem(operatorId).tryStartJump(this.clock.frame)) return;
    this.#recordOperatorEvent('PlayerJumpAccepted', operatorId, { pressIndex });
  }

  #applyConsumableUse(input: ConsumableUseInput): void {
    const definition = this.#consumables.get(input.consumableId);
    if (definition === undefined) {
      throw new Error(`unknown consumable '${input.consumableId}'`);
    }
    const operator = this.#operators.get(input.operatorId);
    if (operator === undefined) {
      throw new Error(`unknown consumable target operator '${input.operatorId}'`);
    }
    const target = this.#operators.get(input.operatorId)?.buffRuntime;
    if (target === undefined) {
      throw new Error(`operator '${input.operatorId}' has no Buff runtime for consumable use`);
    }
    const applyBuff = target.apply?.bind(target);
    if (applyBuff === undefined) {
      throw new Error(`operator '${input.operatorId}' Buff runtime cannot apply consumables`);
    }

    const replacedBuffIds = [...this.#consumables.values()]
      .filter(candidate => candidate.exclusiveGroup === definition.exclusiveGroup)
      .flatMap(candidate => candidate.applications.map(application => application.buffId));
    target.container.finishMatching(
      { kind: 'id', buffIds: replacedBuffIds },
      { reason: 'other', sourceId: input.operatorId, skillCastInfo: null },
    );
    for (const application of definition.applications) {
      const buffDefinition = operator.buffDefinitions?.[application.buffId];
      if (buffDefinition === undefined) {
        throw new Error(
          `consumable '${definition.id}' requires missing Buff '${application.buffId}' on operator '${input.operatorId}'`,
        );
      }
      applyBuff({
        buffId: application.buffId,
        definition: buffDefinition,
        sourceId: input.operatorId,
        definitionOwnerId: input.operatorId,
        sourceActionId: `consumable:${input.useId}`,
        blackboardValues: application.blackboardValues,
      });
    }
    this.receipt.record({
      frame: this.clock.frame,
      time: this.clock.time,
      event: 'ConsumableUsed',
      sourceId: input.operatorId,
      targetId: input.operatorId,
      data: { useId: input.useId, consumableId: definition.id },
    });
  }

  #applyItemsAndDodges(input: CombatFrameInput) {
    for (const use of input.consumableUses ?? []) this.#applyConsumableUse(use);
    const press = input.recordedDodge;
    if (press && !input.dodges?.some(dodge => dodge.kind === 'dash')) {
      const operatorId = this.#operatorControl.currentOperatorId;
      if (operatorId !== undefined) {
        const direction =
          press.hasMovementInput || !this.#defaultEnemyTarget() ? 'forward' : 'backward';
        this.#dodgeInputRuntime.applyDash(
          this.#dodgeInputState,
          {
            kind: 'dash',
            operatorId,
            direction,
            dodgeId: press.dodgeId,
          },
          press.pressIndex,
        );
      }
    }
    this.#dodgeInputRuntime.applyInputs(this.#dodgeInputState, input.dodges);
  }

  #projectileHitTargets(
    request: Parameters<LaunchProjectile>[0],
  ): ProjectileHitTargets | undefined {
    if (!request.hit) return undefined;
    const hitKind = request.schedule.callbacks.find(callback => callback.event === 'hit')?.hitKind;
    let targets: readonly RuntimeTargetRef[] | undefined;
    switch (request.hit.target) {
      case 'allOperators':
        targets = this.#operatorOrder.map(operatorId => ({ kind: 'operator', operatorId }));
        break;
      case 'controlledOperator': {
        const operatorId = this.#operatorControl.currentOperatorId;
        if (operatorId === undefined)
          throw new Error('projectile target requires a controlled operator');
        targets = [{ kind: 'operator', operatorId }];
        break;
      }
      case 'currentTarget':
        if (request.hitTarget === undefined)
          throw new Error('projectile current target is missing');
        targets = [request.hitTarget];
        break;
    }
    // 到达命中保留发射时目标，不应用碰撞筛选。没有目标也保存为空，避免恢复时改选。
    if (hitKind === 'arrival')
      return {
        targets: targets ?? singleTargetList(request.hitTarget ?? this.#defaultAttackTarget()),
      };
    return {
      targets,
      onlyHitTargets: request.onlyHitTargets,
      hitTagFilter: request.hit.hitTagFilter,
      blockOnMiss: hitKind === 'collisionOrBlock',
    };
  }

  #createProjectileRuntimeDependencies(operatorId: string): ProjectileRuntimeDependencies {
    return {
      createCallbackSkillHost: createCallbackSkillHostFactory({
        clock: this.clock,
        receipt: this.receipt,
        definitionOperatorId: operatorId,
        allocateSkillCastId: () => this.#skillCastIds.allocate(),
        emitEvent: (ownerId, event, payload) =>
          this.#options.emitAbilityEvent?.(ownerId, event, payload),
      }),
      launchProjectile: request => {
        const { skillCastInfo, producedBy } = request;
        const sourceId = request.sourceId ?? operatorId;
        const hitTargets = this.#projectileHitTargets(request);
        for (const callback of request.callbacks)
          if (
            callback.runtime.runtimeState.event === 'block' ||
            callback.runtime.runtimeState.event === 'reach'
          ) {
            // 保留回调的逻辑空间点身份，不从投射物轨迹推导坐标。
            callback.runtime.runtimeState.inputTarget = {
              kind: 'spatialPoint',
              pointId: this.sharedState.identities.spatialPoints.nextSpatialPointId++,
            };
          }
        const entity = this.projectileLifetimes.launch({
          faction: request.faction,
          schedule: request.schedule,
          originCastId: skillCastInfo?.originCastId,

          callbacks: request.callbacks.map(callback => callback.runtime.runtimeState),
          entityBlackboard: request.entityBlackboard,
          callbackPrograms: request.callbacks.map(callback => callback.program),
          source: this.#resolveRuntimeTarget(sourceId),

          recycleDelaySeconds: request.recycleDelaySeconds,

          hitTargets,
          released: () =>
            this.timeDilation?.releaseInheritedEntityScale(
              logicalAbilityEntityRuntimeId(entity.instanceId),
            ),
          ...bindProjectileCallbackLifecycle(
            request.callbacks.map(callback => callback.runtime),
            () =>
              COMBAT_FRAME_INTERVAL *
              (this.timeDilation?.getEntityScale(
                logicalAbilityEntityRuntimeId(entity.instanceId),
              ) ?? 1),
            hitTargets,
            this.#projectileHitQueries,
          ),
        });
        if (request.syncTimeScale)
          this.timeDilation?.inheritEntityScale(
            logicalAbilityEntityRuntimeId(entity.instanceId),
            sourceId,
          );
        this.receipt.record({
          frame: this.clock.frame,
          time: this.clock.time,
          event: 'ProjectileLaunched',
          sourceId,
          subject: entity.target,
          producedBy,
          runtimeSource: this.#resolveRuntimeTarget(sourceId),
          data: {
            projectileId: request.projectileId,
            ...(skillCastInfo?.originCastId === undefined
              ? {}
              : { castId: skillCastInfo.originCastId }),
          },
        });
        this.#options.emitAbilityEvent?.(sourceId, 'projectileLaunched', {
          sourceId,
          ...(skillCastInfo === undefined ? {} : { skillCastInfo }),
          entity: {
            instanceId: entity.target.instanceId,
            onReset: callback => entity.onReset(callback),
          },
        });
        return entity;
      },
    };
  }

  /** 干员的黑板、技能状态和定义只登记一次。恢复时沿用当前分支的数据，不写入开局初值。 */
  #registerOperator(operator: CombatRuntimeOperator, saved?: CombatOperatorState) {
    const { operatorId } = operator;
    if (this.#operators.has(operatorId))
      throw new Error(`duplicate combat operator '${operatorId}'`);
    const host = bindOperatorHost(
      operator,
      this.timeDilation?.getEntityClock(operatorId) ?? this.clock,
      this.timeDilation ?? this.clock,
      saved,
    );
    this.#operators.set(operatorId, host);
    return { host, definitions: this.#registerOperatorSkillPrograms(host) };
  }

  #bindOperatorAbilities(
    operator: OperatorHost,
    skills: readonly SkillRuntime[],
    state?: CombatOperatorState,
  ): void {
    const { operatorId } = operator;
    const ability = bindOperatorAbilitySystem({
      operator,
      state: state?.ability,
      skills,
      runtime: this.#createAbilityRuntimeBindings(operatorId),
      onCooldownReady: skillId => this.#recordCooldownReady(operatorId, skillId),
    });
    const center = this.#createOperatorCenter(operator, ability, state?.center);
    this.#operatorSystems.set(operatorId, { ability, center });
  }

  #registerOperatorSkillPrograms(operator: CombatOperatorProgram): readonly CompiledSkillProgram[] {
    const definitions: CompiledSkillProgram[] = [];
    const programs = indexOperatorSkills(operator);
    for (const { program, castId } of programs.values()) {
      if (castId !== undefined) {
        if (!programs.has(skillStateKey(program.skillId)))
          throw new Error(
            `combat cast '${operator.operatorId}:${program.skillId}:${castId}' has no fixed definition`,
          );
        this.combatSkillPrograms.planCast(program, castId);
        continue;
      }
      definitions.push(program);
      this.combatSkillPrograms.register(program);
      // 原生别名无法确定具体技能时，只拒绝按别名查找。各技能和施放仍有独立身份。
      if (program.nativeSkillType === undefined) continue;
      const nativeKey = `${operator.operatorId}\u0000${program.executionSkillId ?? program.skillId}`;
      const previous = this.#nativeSkillKeys.get(nativeKey);
      this.#nativeSkillKeys.set(
        nativeKey,
        previous === undefined || previous === program.skillId ? program.skillId : null,
      );
    }
    return definitions;
  }

  #resolveSkillCosts(
    operator: CombatRuntimeOperator,
    program: CompiledSkillProgram,
    costs: CompiledSkillExecutionProgram['costs'],
  ) {
    const attribute =
      program.nativeSkillType === 'comboSkill'
        ? 'ComboSkillAtbCostAddition'
        : program.nativeSkillType === 'normalSkill'
          ? 'AtbCostAddition'
          : undefined;
    const addition =
      attribute === undefined ? 0 : (operator.buffRuntime?.getAttributeValue?.(attribute) ?? 0);
    const resolved = costs.map(cost =>
      cost.resource === 'sp'
        ? { ...cost, value: Math.max(0, Math.fround(cost.value + addition)) }
        : cost,
    );
    // 原生即使没有基础 ATB 费用，也会为 NormalSkill/ComboSkill 读取附加费用。
    if (addition !== 0 && !costs.some(cost => cost.resource === 'sp'))
      resolved.push({ resource: 'sp', value: Math.max(0, Math.fround(addition)) });
    return resolved;
  }

  #createSkillRuntime(
    operator: OperatorHost,
    program: CompiledSkillProgram,
    castId: string | null = null,
    restored?: RestoredSkill,
  ): SkillRuntime {
    const { operatorId } = operator;
    const runtime: SkillRuntime = bindOperatorSkill(
      operator,
      program,
      {
        castId,
        clock: this.clock,
        resources: this.resources,
        resolveCosts: costs => this.#resolveSkillCosts(operator, program, costs),
        receipt: this.receipt,
        createOperations: () =>
          this.#createOperations({
            operator,
            program,
            sourceActionId: castId ?? program.skillId,
            ...(castId === null ? {} : { castId }),
            getNonReturnedSpCost: () => runtime.nonReturnedSpCost,
          }),
        allocateSkillCastId: () => this.#skillCastIds.allocate(),
        semanticEvents: this.semanticEvents,
        emitSkillEnd: payload => this.#options.emitAbilityEvent?.(operatorId, 'skillEnd', payload),
        onSkillExclusiveTimeExecuted: skillId =>
          this.#operatorSystems.get(operatorId)?.ability.onSkillExclusiveTimeExecuted(skillId),
        emitSkillInterrupted: payload =>
          this.#options.emitAbilityEvent?.(operatorId, 'skillInterrupted', payload),
        emitAfterSkillApplyCost: payload =>
          this.#options.emitAbilityEvent?.(operatorId, 'afterSkillApplyCost', payload),
        ...this.#bindOwnerOperations(operatorId).projectiles,
      },
      restored,
    );
    return runtime;
  }

  #createAbilityRuntimeBindings(operatorId: string): AbilitySystemHooks {
    const plunge = this.#operators.get(operatorId)?.plungingAttack;
    const movement = this.#options.plungingAttackMotion;
    return {
      ...(plunge === undefined || movement === undefined
        ? {}
        : {
            plungingAttack: {
              startSkillId: plunge.startSkillId,
              endSkillId: plunge.endSkillId,
              motion: {
                ...movement,
                startDurationSeconds: plunge.startDurationSeconds,
                downSpeed: plunge.downSpeed ?? movement.downSpeed,
              },
              jumpOffsetFrames: movement.jumpOffsetFrames,
              startSkill: (skillId: string, castId: string | undefined) =>
                this.#startTimelineSkill(operatorId, skillId, castId),
              inputInterrupted: (castId: string) => {
                this.#recordOperatorEvent('SkillInputInterrupted', operatorId, { castId });
              },
            },
          }),
      onPostSkillCastResolved: () =>
        this.#operatorSystems.get(operatorId)?.center.onPostSkillCastResolved(),
      onCurrentSkillChanged: type =>
        this.#operatorSystems.get(operatorId)?.center.onSkillChanged(type),
      ...(this.#options.dashTiming === undefined
        ? {}
        : {
            dashOffsetFrames: this.#options.dashTiming.dashOffsetFrames,
            skillOffsetFrames: this.#options.dashTiming.skillOffsetFrames,
          }),
      // 模拟环境默认功能已解锁；原生仍要求当前角色是主控，不能扩展到全队。
      canPreserveComboOnSkill: () =>
        this.#options.isOperatorControlled?.(operatorId, this.clock.frame) === true,
      onPostSkillCastRequest: info => this.#options.onPostSkillCastRequest?.(operatorId, info),
      beforePostSkillCastStart: request => {
        this.#withPreparedSkillStart(operatorId, request, input => {
          this.#requireAbilitySystem(operatorId).prepareCastInput(
            request.skillId,
            request.castId,
            {
              ...input,
              skipApplyCost: request.skipApplyCost,
              inputTarget: request.inputTarget ?? null,
              inheritedSkillCastInfo: request.inheritedSkillCastInfo,
              producedBy: request.producedBy,
            },
            request.resolveSkillSlot,
          );
          return true;
        });
      },
      emitBeforeSkillCast: payload =>
        this.#options.emitAbilityEvent?.(operatorId, 'beforeCastSkill', payload),
      onSkillSlotChanged: change => this.#onSkillSlotChanged(operatorId, change),
      resolveActualFrame: () => this.clock.frame,
      onSkillOperableBoundaryReached: fact =>
        this.receipt.record({
          frame: fact.reachedAtFrame,
          time: fact.reachedAtFrame / COMBAT_FRAMES_PER_SECOND,
          event: 'SkillOperableBoundaryReached',
          sourceId: operatorId,
          data: {
            castId: fact.castId,
            durationFrames: fact.durationFrames,
          },
        }),
      ...(this.timeDilation === null
        ? {}
        : {
            resolveTickDeltas: () =>
              this.timeDilation!.getAbilityTickDeltas(operatorId, COMBAT_FRAME_INTERVAL),
          }),
    };
  }

  #recordGlobalBuffCreated(state: GlobalBuffInstanceState, producedBy?: CombatObjectRef): void {
    this.receipt.record({
      frame: this.clock.frame,
      time: this.clock.time,
      event: 'GlobalBuffCreated',
      subject: { kind: 'globalBuff', instanceId: state.instanceId },
      producedBy,
      sourceId: state.sourceId,
      data: {
        buffId: state.id,
        ...(state.sourceActionId === undefined ? {} : { sourceActionId: state.sourceActionId }),
      },
    });
  }

  #createAbilityEntityEventHooks(): LogicalAbilityEntityRuntimeHooks {
    return {
      tickBuffs: entity => this.#tickEntityBuffs(entity.instanceId),
      recycleBuffs: entity =>
        this.#abilityEntityBuffs.get(entity.instanceId)?.recycleFinishedBuffs?.(),
      soulDisabled: (entity, mainBody) => {
        const mainBodyId = runtimeTargetEntityId(mainBody);
        this.#options.emitAbilityEvent?.(mainBodyId, 'soulDisabled', {
          sourceId: mainBodyId,
          targetId: runtimeTargetEntityId(entity),
        });
      },
      spawned: (entity, producedBy) => {
        const entityId = logicalAbilityEntityRuntimeId(entity.instanceId);
        this.receipt.record({
          frame: this.clock.frame,
          time: this.clock.time,
          event: 'AbilityEntitySpawned',
          subject: { kind: 'abilityEntity', instanceId: entity.instanceId },
          producedBy,
          runtimeSource: entity.source,
          sourceId: entity.ownerId,
          targetId: entityId,
          data: {
            abilityEntityId: entity.abilityEntityId,
            ...(entity.skillCastInfo?.originCastId === undefined
              ? {}
              : { castId: entity.skillCastInfo.originCastId }),
            childSkillId: entity.childSkillId ?? null,
            remainingDurationSeconds: entity.remainingDurationSeconds,
          },
        });
        this.#options.emitAbilityEvent?.(entity.ownerId, 'abilityEntitySpawned', {
          entity: {
            instanceId: entity.instanceId,
            onReset: callback =>
              this.abilityEntities.onReset(
                { kind: 'abilityEntity', instanceId: entity.instanceId },
                callback,
              ),
          },
          ...(entity.skillCastInfo === undefined ? {} : { skillCastInfo: entity.skillCastInfo }),
          sourceId: entity.ownerId,
          targetId: entityId,
        });
      },
      childSkillRequested: (entity, childSkillId) =>
        this.receipt.record({
          frame: this.clock.frame,
          time: this.clock.time,
          event: 'AbilityEntityChildSkillRequested',
          sourceId: entity.ownerId,
          targetId: logicalAbilityEntityRuntimeId(entity.instanceId),
          data: { abilityEntityId: entity.abilityEntityId, childSkillId },
        }),
      finished: (entity, reason) => {
        const entityId = logicalAbilityEntityRuntimeId(entity.instanceId);
        const finishReason =
          reason === 'durationExpired'
            ? 'lifetime'
            : reason === 'stackingLimit'
              ? 'stackEvicted'
              : reason === 'sourceDied' || reason === 'targetDied' || reason === 'soulMainBodyDied'
                ? reason
                : 'other';
        // 原生先通知自身，再通知来源；自身 Buff 在通知完成后才释放。
        this.#options.emitAbilityEvent?.(entityId, 'abilityEntitySelfFinished', {
          finishReason,
          ...(entity.skillCastInfo === undefined ? {} : { skillCastInfo: entity.skillCastInfo }),
          sourceId: entityId,
          targetId: entityId,
        });
        this.#options.emitAbilityEvent?.(entity.ownerId, 'abilityEntityFinished', {
          finishReason,
          ...(entity.skillCastInfo === undefined ? {} : { skillCastInfo: entity.skillCastInfo }),
          sourceId: entityId,
          targetId: entityId,
        });
        if (reason === 'durationExpired' || reason === 'explicit') {
          this.#options.emitAbilityEvent?.(entityId, 'ownerHpZero', {
            sourceId: entityId,
            targetId: entityId,
          });
        }
        this.#disposeAbilityEntityPassiveSkills(entity.instanceId);
        this.#abilityEntityBuffs.get(entity.instanceId)?.releaseAll();
        this.#forgetEntityBuffs(entity.instanceId);
        this.#options.clearPendingAbilityEvents?.(entityId);
        this.receipt.record({
          frame: this.clock.frame,
          time: this.clock.time,
          event: 'AbilityEntityFinished',
          sourceId: entity.ownerId,
          targetId: entityId,
          data: { abilityEntityId: entity.abilityEntityId, reason },
        });
      },
      timedMarkerCreated: marker =>
        this.receipt.record({
          frame: this.clock.frame,
          time: this.clock.time,
          event: 'TimedMarkerCreated',
          sourceId: marker.ownerId,
          targetId: marker.sourceTargetId,
          data: {
            markerId: marker.markerId,
            createdAt: marker.createdAt,
            expiresAt: marker.expiresAt,
          },
        }),
      timedMarkerFinished: (marker, reason) =>
        this.receipt.record({
          frame: this.clock.frame,
          time: this.clock.time,
          event: 'TimedMarkerFinished',
          sourceId: marker.ownerId,
          targetId: marker.sourceTargetId,
          data: { markerId: marker.markerId, reason },
        }),
    };
  }

  /** 冷却就绪属于技能定义，不绑定到具体的施放块。 */
  #recordCooldownReady(operatorId: string, skillId: string): void {
    this.#recordOperatorEvent('SkillCooldownReady', operatorId, { skillId });
  }

  /** 中途失败也要撤回已绑定的监听，切面候选不能继续响应外部事件。 */
  #failAssembly(error: unknown): never {
    failAfterAbilityHostCleanup(error, [
      () => this.disposeEquipmentEvents(),
      () => this.disposePassiveAbilityEvents(),
      () => this.disposeComboSkillConditions(),
    ]);
  }

  disposeComboSkillConditions(): void {
    this.#comboConditions.dispose();
  }

  disposePassiveAbilityEvents(): void {
    const hosts = [...this.#abilityEntityPassives.values()];
    this.#abilityEntityPassives.clear();
    runAbilityHostCleanup([
      () => this.#operatorSources.disposePassives(),
      ...hosts.map(skills => () => skills.dispose()),
    ]);
  }

  #prepareSoul(
    target: RuntimeTargetRef,
    definition: NonNullable<ResolvedAbilityEntityDefinition['soul']>,
  ): NonNullable<LogicalAbilityEntitySpawnRequest['soul']> {
    const mainBody = this.abilityEntities.mainBody(target);
    if (
      mainBody.kind !== 'enemy' ||
      definition.damageTransferType !== 'sharedDamage' ||
      definition.useMainBodyHp
    )
      throw new Error('Soul initialization requires an enemy body and independent SharedDamage HP');
    const bodyVitals = this.#readTargetVitals(mainBody);
    if (bodyVitals === undefined) throw new Error('Soul initialization requires main-body vitals');
    return {
      mainBody,
      damageTransferType: 'sharedDamage',
      canBeDirectlyBuffed: definition.canBeDirectlyBuffed,
      asIndividualInExcludeTargetProcessor: definition.asIndividualInExcludeTargetProcessor,
      canBeHitIndividually: definition.canBeHitIndividually,
      onlyHitByNormalAttack: definition.onlyHitByNormalAttack,
      halfBlockAngle: definition.halfBlockAngle ?? 0,
      useMainBodyPoise: definition.useMainBodyPoise,
      damageRatio: definition.damageRatio,
      poiseRatio: definition.poiseRatio,
      vitals: {
        health: 0,
        maxHealth: bodyVitals.maxHealth,
        poise: 0,
        maxPoise: 0,
        poiseRecoveryTime: 0,
        poiseRecoveryTimeMultiplier: 1,
        poiseBrokenEndTime: 0,
        poiseImmune: false,
      },
    };
  }

  #initializeSoul(entity: RuntimeTargetRef, definition: ResolvedAbilityEntityDefinition): void {
    if (entity.kind !== 'abilityEntity' || definition.soul === undefined)
      throw new Error('Soul initialization requires a Soul ability entity');
    const state = this.abilityEntities.runtimeState.instances.get(entity.instanceId)?.soul;
    const vitals = this.abilityEntities.soulVitals(entity);
    if (state === undefined || vitals === undefined)
      throw new Error('Soul state is not registered');
    const source = this.#resolveBuffTargetById(runtimeTargetEntityId(state.mainBody)).runtimeState;
    const target = this.#resolveAbilityEntityBuffTarget(entity, this.#options).runtimeState;
    if (source === undefined || target === undefined)
      throw new Error('Soul initialization requires attribute containers');
    cloneCombatAttributes(source.attributes, target.attributes);
    this.#installAbilityEntityPassiveSkills(entity, definition);
    // 基类 _DoStart 末尾设置满生命，随后 Soul 才读取自己的倍率和生命覆盖。
    const maximum = target.attributes.rawValues.has('MaxHp')
      ? readCombatAttribute(target.attributes, 'MaxHp', 'final', ATTRIBUTE_MODIFIER_SOURCES.all)
      : vitals.maxHealth;
    vitals.initializeHealth(maximum);
    const blackboard = this.abilityEntities.entityBlackboard(entity);
    const resolve = (
      value: number | { readonly blackboardKey: string; readonly fallback: number },
    ) =>
      typeof value === 'number'
        ? value
        : (blackboard.getNumber(value.blackboardKey) ?? value.fallback);
    state.damageRatio = resolve(definition.soul.soulDamageRatio);
    state.poiseRatio = resolve(definition.soul.soulPoiseRatio);
    if (!Number.isFinite(state.damageRatio) || !Number.isFinite(state.poiseRatio))
      throw new Error('Soul transfer ratios must be finite');
    const health = blackboard.getNumber(definition.soul.soulHpBlackboardKey) ?? 0;
    if (health > 0) {
      target.attributes.rawValues.set('MaxHp', health);
      vitals.initializeHealth(health);
    }
  }

  #installAbilityEntityPassiveSkills(
    target: RuntimeTargetRef,
    definition: ResolvedAbilityEntityDefinition,
  ): void {
    if (target.kind !== 'abilityEntity') {
      throw new Error('AbilityEntity passive installation requires an AbilityEntity target');
    }
    const passiveSkills = definition.passiveSkills;
    if (passiveSkills === undefined || passiveSkills.length === 0) return;
    const entity = this.abilityEntities.read(target);
    const operator = this.#operators.get(entity.ownerId);
    if (operator === undefined) {
      throw new Error(
        `AbilityEntity '${entity.abilityEntityId}' passive owner '${entity.ownerId}' does not exist`,
      );
    }
    if (this.#abilityEntityPassives.has(entity.instanceId)) {
      throw new Error(`AbilityEntity '${entity.instanceId}' passive skills are already installed`);
    }
    const entityId = logicalAbilityEntityRuntimeId(entity.instanceId);
    const state = this.abilityEntities.runtimeState.instances.get(entity.instanceId)!;
    const passives = new PassiveSkills(state.passiveAbilities);
    this.#abilityEntityPassives.set(entity.instanceId, passives);
    try {
      passives.start(
        {
          owner: { entity: target, skillCastInfo: entity.skillCastInfo },
          entityBlackboard: this.abilityEntities.entityBlackboard(target),
          programs: passiveSkills,
          semanticEvents: this.semanticEvents,
          createOperations: source => this.#createOperatorEventOperations(operator, source),
          register: this.#options.registerAbilityEventAction,
        },
        key => this.#recordPassiveEnabled(entityId, key, entity.abilityEntityId),
      );
    } catch (error) {
      this.#abilityEntityPassives.delete(entity.instanceId);
      throw error;
    }
  }

  #recordPassiveEnabled(sourceId: string, passiveKey: string, abilityEntityId?: string): void {
    this.receipt.record({
      frame: this.clock.frame,
      time: this.clock.time,
      event: 'PassiveSkillEnabled',
      sourceId,
      data: abilityEntityId === undefined ? { passiveKey } : { passiveKey, abilityEntityId },
    });
  }

  #disposeAbilityEntityPassiveSkills(instanceId: number): void {
    const passives = this.#abilityEntityPassives.get(instanceId);
    this.#abilityEntityPassives.delete(instanceId);
    passives?.dispose();
  }

  disposeEquipmentEvents(): void {
    this.#operatorSources.disposeEquipment();
  }

  #readTargetVitals(
    target: RuntimeTargetRef,
    property?: 'currentHealth' | 'maxHealth' | 'currentPoise',
  ): CombatVitals | undefined {
    switch (target.kind) {
      case 'enemy':
        return this.#options.enemyInstances.get(target.enemyId)?.vitals;
      case 'operator':
        return this.#options.resolveOperatorVitals?.(target.operatorId);
      case 'abilityEntity': {
        const soul = this.abilityEntities.runtimeState.instances.get(target.instanceId)?.soul;
        if (property === 'currentPoise' && soul?.useMainBodyPoise)
          return this.#readTargetVitals(soul.mainBody, property);
        return this.abilityEntities.soulVitals(target);
      }
      default:
        return undefined;
    }
  }

  #resolveRuntimeTarget(entityId: string): RuntimeTargetRef {
    const target = runtimeTargetFromEntityId(entityId);
    if (target.kind === 'enemy' || (target.kind === 'operator' && this.#operators.has(entityId)))
      return target;
    // Buff 可以在来源实体回收后继续发布事件。这里只核对身份是否曾被分配。
    if (
      target.kind === 'abilityEntity' &&
      target.instanceId < this.#abilityEntityInstanceIds.runtimeState.next
    )
      return target;
    throw new Error(`combo condition references unknown entity '${entityId}'`);
  }

  #onSkillSlotChanged(operatorId: string, change: SkillSlotChange): void {
    const { skillSlotKey, previousSkillKey, targetSkillKey, inheritOriginSkillCooldownProgress } =
      change;
    let inheritedCooldownProgress: number | undefined;
    if (inheritOriginSkillCooldownProgress && previousSkillKey !== targetSkillKey) {
      const cooldowns = this.#operators.get(operatorId)?.cooldowns;
      const source = cooldowns?.get(previousSkillKey);
      const target = cooldowns?.get(targetSkillKey);
      if ((source === undefined) !== (target === undefined)) {
        throw new Error(
          `ability skill slot '${skillSlotKey}' cannot inherit cooldown from ` +
            `'${previousSkillKey}' to '${targetSkillKey}' before both skills are assembled`,
        );
      }
      if (source && target) {
        inheritedCooldownProgress = source.cooldown.snapshot.progress;
        target.cooldown.setProgress(inheritedCooldownProgress);
      }
    }
    this.#recordOperatorEvent('SkillSlotChanged', operatorId, {
      ...change,
      ...(inheritedCooldownProgress === undefined ? {} : { inheritedCooldownProgress }),
    });
  }

  #recordSkillCooldownAdjusted(
    operatorId: string,
    skillId: string,
    adjustment: CooldownAdjustment,
    { remainingFrames, ready }: SkillCooldownSnapshot,
  ): void {
    this.#recordOperatorEvent('SkillCooldownAdjusted', operatorId, {
      skillId,
      ...adjustment,
      remainingFrames,
      ready,
    });
  }

  #bindOperationSources(): CombatOperationSources {
    return new CombatOperationSources({
      operators: this.#operators,
      skills: this.combatSkillPrograms,
      entitySkills: this.fixedPrograms.entitySkills,
      instances: this.abilityEntities.runtimeState.instances,
      origins: this.sharedState.reactiveOperationSources,
      enemyBirthDefinitions: id =>
        this.#readEnemyProgram(runtimeTargetFromEntityId(id))?.birthBuffs?.definitions,
      sceneDefinitions: this.#options.sceneInitialization?.buffDefinitions,
    });
  }

  #bindOwnerOperations(operatorId: string): OwnerOperations {
    const bound = this.#ownerOperations.get(operatorId);
    if (bound) return bound;

    const targets = this.#createTargetContextOperations(operatorId);
    const queryTargets = targets.queryTargets.bind(targets);
    const cooldowns = new SkillCooldownOperationExecutor({
      queryTargets,
      adjust: (skill, adjustment, targetId = operatorId) => {
        const ledgers = this.#operators.get(targetId)?.cooldowns;
        if (!ledgers) return;
        adjustMatchingSkillCooldowns(
          ledgers,
          targetId,
          skill,
          adjustment,
          (skillId, snapshot) =>
            this.#recordSkillCooldownAdjusted(targetId, skillId, adjustment, snapshot),
          skillId => this.#requireAbilitySystem(targetId).nativeSkillTypeForSkill(skillId),
        );
      },
    });
    const skillSlots = new SkillSlotOperationExecutor((id = operatorId) =>
      this.#requireAbilitySystem(id),
    );
    const passiveUi = new CharacterPassiveUiOperationExecutor({
      sourceOperatorId: operatorId,
      queryTargets,
      clock: this.clock,
      receipt: this.receipt,
    });
    const customEvents = new CustomAbilityEventOperationExecutor({
      sourceId: operatorId,
      queryTargets,
      emit: (entityId, payload) => {
        if (this.#options.emitAbilityEvent === undefined) {
          throw new Error('custom ability event requires an AbilitySystem event emitter');
        }
        this.#options.emitAbilityEvent(entityId, 'customAbilityEvent', payload);
      },
    });
    const timedMarkers = new TimedMarkerOperationExecutor({
      globalCooldowns: this.#globalCooldowns,
      queryTargets,
      resolveEventTarget: targetId => this.#resolveTimedMarkerContainerById(targetId),
      globalScaledClock: this.timeDilation ?? this.clock,
    });
    const enemySuperArmor = new EnemySuperArmorConditionExecutor(
      target => this.#readEnemyProgram(target)?.superArmor,
      queryTargets,
    );
    const enemyRank = new EnemyRankConditionExecutor(
      target => this.#readEnemyProgram(target)?.rank,
      queryTargets,
    );
    const comboWindows = new ComboWindowOperationExecutor(
      operatorId,
      this.comboWindows,
      (skillSlotKey, ownerId) =>
        this.#requireAbilitySystem(ownerId).skillSlots.require(skillSlotKey).currentSkillKey,
      queryTargets,
      (ownerId, skillKey) => this.#comboConditions.canTrigger(ownerId, skillKey),
    );
    const countShieldUi = new CountShieldUiOperationExecutor(
      this.clock,
      this.receipt,
      queryTargets,
    );
    const entityTags = new EntityTagOperationExecutor(queryTargets, target =>
      this.#entityTagContainer(target),
    );
    const requireVitals = (
      entityId: string,
      property?: 'currentHealth' | 'maxHealth' | 'currentPoise',
    ) => {
      const vitals = this.#readTargetVitals(this.#resolveRuntimeTarget(entityId), property);
      if (vitals === undefined) {
        throw new Error(`action owner '${operatorId}' cannot resolve vitals for '${entityId}'`);
      }
      return vitals;
    };
    const blackboard = new ActionBlackboardOperationExecutor({
      probabilitySamples: this.#options.probabilitySamples,
      readSourceAttribute: this.#options.readSourceAttributeValue,
      queryTargets,
      casterId: operatorId,
      readSquadSlot: index => this.#readSquadSlot(index),
      readOperator: id => this.#operators.get(id),
      readDeckAttributes: ownerId => this.#resolveOwnerDeckAttributes(ownerId),
      entityProperties: {
        read: (entityId, property) => {
          const vitals = requireVitals(entityId, property);
          return property === 'currentHealth'
            ? vitals.health
            : property === 'maxHealth'
              ? vitals.maxHealth
              : vitals.poise;
        },
        pushRawOverride: (entityId, attribute, value) => {
          const target = this.#resolveBuffTargetById(entityId);
          if (!target.pushRawAttributeOverride)
            throw new Error(`entity '${entityId}' has no raw attribute override writer`);
          return target.pushRawAttributeOverride(attribute, value);
        },
        popRawOverride: (entityId, attribute, token) =>
          this.#popRawAttributeOverride(entityId, attribute, token),
        setHealthFloor: (entityId, mode, value) => {
          const vitals = requireVitals(entityId);
          return vitals.requestHealthFloor(
            mode === 'maxHealthRatio' ? vitals.maxHealth * value : value,
          );
        },
        removeHealthFloor: (entityId, handle) => {
          const vitals = requireVitals(entityId);
          vitals.removeHealthFloor(handle);
        },
      },
    });
    // 只有技能动作允许查询宿主当前的技能帧。
    const skillBlackboard = new ActionBlackboardOperationExecutor({
      ...blackboard.dependencies,
      resolveOwnerCurrentSkillTimelineFrame: ownerId =>
        this.#operatorSystems.get(ownerId)?.ability.currentSkillTimelineFrame,
    });
    const projectiles = this.#createProjectileRuntimeDependencies(operatorId);
    const entityRuntime: AbilityEntityRuntimeDependencies = {
      resolveOperations: (childProgram, origin, entityId) =>
        this.#createOperations(
          this.#operationSources.forEntitySkill(operatorId, entityId, childProgram, origin),
        ),
      semanticEvents: this.semanticEvents,
      installPassiveSkills: (entity, definition) =>
        this.#installAbilityEntityPassiveSkills(entity, definition),
      prepareSoul: (target, definition) => this.#prepareSoul(target, definition),
      initializeSoul: (entity, definition) => this.#initializeSoul(entity, definition),
      programs: this.fixedPrograms.entitySkills,
      finishProjectile: target => this.projectileLifetimes.finishByAction(target),
      ...projectiles,
    };
    const vitals = new CombatVitalsConditionExecutor({
      usesDummyHealthChecks: target =>
        target.kind !== 'enemy' || (this.#enemyLife(target.enemyId)?.usesDummyHealthChecks ?? true),
      queryTargets,
      resolveVitals: (target, property) => this.#readTargetVitals(target, property),
    });
    const buffs: BuffOperationDependencies = {
      sourceId: operatorId,
      queryTargets,
      targetTypes: targets,
      physicalTagPredefine: this.#options.skillAvailabilityTags,
      isEntityAvailable: target => this.#queryEntityLifeState(target) !== undefined,
      publishBuffConsumeEvent: event => this.#publishBuffConsumption('BuffConsumed', event),
      triggerCharacterInflictionEvent: this.#publishCharacterInfliction,
      isCharacterTarget: id => this.#operators.has(id),
      readProcessingSkillCastId: ownerId =>
        this.#operatorSystems.get(ownerId)?.ability.currentProcessingSkillCastId,
      resolveTarget: target => this.#resolveBuffTarget(target, operatorId),
      resolvePartBuffSource: this.#resolvePartBuffSource,
      resolveCurrentAbilityEntityTarget: target =>
        this.#resolveAbilityEntityBuffTarget(target, this.#options),
      resolveAbilityEntityTimedMarkerSource: (target, markerId) =>
        this.abilityEntities.timedMarkers(target).latestActiveSourceTargetId(markerId),
      resolveEventTarget: targetId => this.#resolveBuffTargetById(targetId),
      resolveBuffReference: reference => this.#resolveBuffReference(reference),
      onPhysicalInflictionApplied: event => this.#publishPhysicalInfliction('after', event),
      onBeforeOutputPhysicalInfliction: event => this.#publishPhysicalInfliction('before', event),
    };
    const operations = {
      targets,
      buffs,
      projectiles,
      entityRuntime,
      queryTargets,
      blackboard,
      skillBlackboard,
      handlers: {
        vitals,
        cooldowns,
        skillSlots,
        passiveUi,
        customEvents,
        timedMarkers,
        enemySuperArmor,
        enemyRank,
        comboWindows,
        countShieldUi,
        entityTags,
      },
    };
    this.#ownerOperations.set(operatorId, operations);
    return operations;
  }

  /** 首次启动与切面恢复使用同一来源解析，独立子技能不继承创建动作的回执身份。 */
  #createTargetContextOperations(operatorId: string): TargetContextOperationExecutor {
    const { isOperatorControlled, resolveOperatorVitals } = this.#options;
    return new TargetContextOperationExecutor(
      operatorId,
      {
        characterTeam: {
          readSquadSlot: index => this.#readSquadSlot(index),
          squadSlotCount: this.#options.squadSlotCount,
          listOperatorIds: () => this.#operatorOrder,
          isOperatorControlled: candidate => {
            if (isOperatorControlled === undefined) {
              throw new Error(
                `character-team query for '${operatorId}' requires the current controlled operator`,
              );
            }
            return isOperatorControlled(candidate, this.clock.frame);
          },
          resolveVitals: candidate => {
            if (resolveOperatorVitals === undefined) {
              throw new Error(`character-team query for '${operatorId}' requires operator vitals`);
            }
            return resolveOperatorVitals(candidate);
          },
        },
        findAbilitySystemSource: id => this.#findAbilitySystemSource(runtimeTargetFromEntityId(id)),
        resolveAbilityEntityObjectType: id => this.#resolveAbilityEntityObjectType(id),
        listUnfinishedProjectiles: () => this.projectileLifetimes.getUnfinishedTargets(),
        // MainTargetFinder 读取当前可用主目标。
        height: target => this.#queryGroundHeight(target),
        hasPosition: target =>
          target.kind === 'spatialPoint' || this.#queryEntityLifeState(target) !== undefined,
        // 本地 99 个敌人、34 个干员模板均登记 PullComponent；能力实体不能因此视作敌人。
        processPullTarget: target => target.kind === 'enemy' || target.kind === 'operator',
        mainTarget: () => this.#defaultEnemyTarget(),
        enemiesByTags: query => this.#queryEnemiesByTags(query),
        typhoeaArcherySelected: () => this.sharedState.typhoeaArcherySelection.selected,
        ownerSpawned: query => this.abilityEntities.findOwnerSpawned(query),
        hasMatchingBuff: (target, query) => this.#hasMatchingBuff(target, query),
        matchesTags: (target, query) => {
          const source = this.#selectorBuffContainer(target);
          return source?.matchesEntityTags(query.tags, query.tagQueryType);
        },
        mainBody: target => this.abilityEntities.mainBody(target),
        exclusionTarget: target => this.abilityEntities.exclusionTarget(target),
        factionHitBox: (owner, query, context) =>
          this.#queryFactionHitBox(owner, query, context, operatorId),
        abilityEntityTarget: owner => this.abilityEntities.targets(owner),
        ownerSoul: owner => this.abilityEntities.ownerSoul(owner),
        partBuffSource: this.#resolvePartBuffSource,
        ownerSpawnedProjectiles: ownerId => this.projectileLifetimes.findOwnerSpawned(ownerId),
        entityLifeState: target => this.#queryEntityLifeState(target),
      },
      this.sharedState.identities.spatialPoints,
    );
  }

  #createPickupInteraction(
    operatorId: string,
    { group, parameters }: NonNullable<SkillOperationSource['pickup']>,
  ): NonNullable<BuffOperationDependencies['areaInteraction']> {
    return {
      parameters,
      activeChanged: (context, active) => {
        if (!context.actionOwnerId) return;
        this.receipt.record({
          frame: this.clock.frame,
          time: this.clock.time,
          event: active ? 'PickupOpened' : 'PickupClosed',
          sourceId: operatorId,
          targetId: context.actionOwnerId,
          data: { group },
        });
      },
      targets: (context, opening): readonly RuntimeTargetRef[] => {
        if (!context.actionOwnerId) return [];
        const frame = this.clock.frame;

        const manual = this.#options.automaticPickup === false;
        if (!manual && !opening) return [];
        const controlled = this.#operatorControl.currentOperatorId;
        if (!controlled) return [];
        if (
          manual &&
          !this.#externalEventRuntime.consumePickup(
            operatorId,
            group,
            this.#framePickupInputs ?? this.#markers.get(this.clock.frame)?.externalEvents,
          )
        )
          return [];
        this.receipt.record({
          frame,
          time: this.clock.time,
          event: 'PickupEntered',
          sourceId: controlled,
          targetId: context.actionOwnerId,
          data: { owner: operatorId, group },
        });
        return [{ kind: 'operator', operatorId: controlled }];
      },
    };
  }

  #createEffects(
    source: CombatOperationSource,
    operator: CombatOperatorProgram | undefined,
    queryTargets: OwnerOperations['queryTargets'],
  ): CombatEffectHandlers {
    const origin = 'origin' in source ? source.origin : undefined;
    if (origin === 'comboCondition' || origin === 'scene') return noEffects;
    const options = this.#options;
    if (origin === 'enemyBirth')
      return {
        ...noEffects,
        recovery:
          options.createBirthRecovery?.({
            clock: this.clock,
            receipt: this.receipt,
            semanticEvents: this.semanticEvents,
            queryTargets,
          }) ?? unavailableAction,
      };
    if (!operator) throw new Error(`expected operator for '${source.sourceActionId}'`);
    const { operatorId } = operator;
    const bindings: CombatEffectBindings = {
      queryTargets,
      resolveInflictionTarget: this.#resolvePartBuffSource,
      targetExists: this.#damageTargetExists,
      resolveSharedDamageTransfer: this.#resolveSharedDamageTransfer,
      buffDefinitions: operator.buffDefinitions,
      enemy: options.enemyPrograms.get(this.#primaryEnemyId)!,
      panel: operator.panel,
      clock: this.clock,
      resources: this.resources,
      receipt: this.receipt,
      semanticEvents: this.semanticEvents,
    };
    if (typeof origin === 'object') {
      if (!options.createEquipmentEffects)
        throw new Error('equipment event executor is not configured');
      return options.createEquipmentEffects({ ...bindings, operatorId, ...origin });
    }

    const skill = 'program' in source ? source : undefined;
    // 保持原始程序身份，只有伤害归属使用当前动作宿主。
    const program = skill
      ? skill.operator.operatorId === skill.program.operatorId
        ? skill.program
        : { ...skill.program, operatorId: skill.operator.operatorId }
      : { operatorId, skillId: source.sourceActionId };
    const castId = skill ? skill.castId : source.sourceActionId;
    return options.createOperatorEffects({
      ...bindings,
      program,
      castId,
      sourceOperatorId: operatorId,
      readSimulationInputs: skill
        ? () => this.#castParameters.get(`${operatorId}\u0000${castId ?? program.skillId}`)
        : undefined,
      resolveDefaultDamageTarget: skill ? this.#defaultAttackTarget : undefined,
      resolveAbilitySystemSourceId: this.#resolveAbilitySystemSourceId,
      equipmentContributions: operator.equipmentContributions ?? [],
    });
  }

  /** 技能、Buff 和常驻事件共用动作绑定。执行宿主、定义归属和事件来源可能不同。 */
  #createOperations(source: CombatOperationSource): CombatOperationExecutor {
    const { isOperatorControlled } = this.#options;
    const { operator, sourceActionId } = source;
    const operatorId = 'ownerId' in operator ? operator.ownerId : operator.operatorId;
    const skill = 'program' in source ? source : undefined;
    // 跨干员 Buff 在接收者身上执行，面板、装备和后代资源仍由定义来源提供。
    const definitionOperator =
      skill?.definitionOperator ?? ('ownerId' in operator ? undefined : operator);
    const definitionOwnerId = definitionOperator?.operatorId ?? operatorId;

    const actionId = skill?.program.skillId ?? sourceActionId;
    const pickup = skill?.pickup;
    const owner = this.#bindOwnerOperations(operatorId);
    const { targets, queryTargets } = owner;
    const effects = this.#createEffects(source, definitionOperator, queryTargets);
    const abilityEntities = new AbilityEntityOperationExecutor(
      operatorId,
      this.abilityEntities,
      targets,
      owner.entityRuntime,
      abilityEntityId =>
        definitionOperator === undefined
          ? undefined
          : this.#resolveOperatorAbilityEntityDefinition(
              definitionOperator,
              abilityEntityId,
              skill?.program,
            ),
      this.fixedPrograms.entityDefinitions,
    );
    const buffs = new BuffOperationExecutor({
      ...owner.buffs,
      sourceActionId,
      ...(skill ? { definitionOwnerId } : {}),
      areaInteraction: pickup && this.#createPickupInteraction(operatorId, pickup),
      resolveBuffDefinition: buffId => (definitionOperator ?? operator).buffDefinitions?.[buffId],
      knockDown: effects.knockDown,
    });
    const globalBuffs = new GlobalBuffOperationExecutor({
      sourceId: operatorId,
      sourceActionId,
      runtime: this.globalBuffs,
      queryTargets,
    });
    const control = new OperatorControlConditionExecutor({
      queryTargets,
      isOperatorControlled: targetId => {
        if (isOperatorControlled === undefined) {
          throw new Error(
            `${skill ? 'skill' : 'reactive event'} '${actionId}' requires the current controlled operator`,
          );
        }
        return isOperatorControlled(targetId, this.clock.frame);
      },
    });
    const events = new EventContextConditionExecutor({
      resolveCurrentSkillType: targetId =>
        this.#operatorSystems.get(targetId)?.ability.currentSkillType,
      resolveNormalSkillSubType: (target, context) =>
        this.#resolveNormalSkillSubType(target, context),
      queryTargets,
      entityTags: buffs,
    });
    const skillCastInheritance = new SkillCastInheritanceOperationExecutor(
      definitionOwnerId,
      this.#basicAttackSkillCastInheritance,
    );
    const skillCasts = new SkillCastOperationExecutor({
      casterId: operatorId,
      queryTargets,
      interruptCurrentSkill: target => {
        if (target.kind === 'operator')
          this.#requireAbilitySystem(target.operatorId).interruptCurrentSkill();
        else if (target.kind === 'abilityEntity')
          this.abilityEntities.childSkillHosts(target).ability.interruptCurrentSkill();
      },
      request: (request, caster, context) => {
        if (caster?.kind === 'abilityEntity') {
          if (!context) throw new Error('entity skill cast requires its action context');
          abilityEntities.requestSkillCast(caster, request, context);
        } else {
          this.requestPostNativeSkillCast(
            caster?.kind === 'operator' ? caster.operatorId : operatorId,
            request,
          );
        }
      },
    });
    const resources = new SkillResourceOperationExecutor({
      sourceOperatorId: operatorId,
      sourceActionId: actionId,
      clock: this.clock,
      resources: this.resources,
      receipt: this.receipt,
      queryTargets,
      getNonReturnedSpCost: skill?.getNonReturnedSpCost ?? (() => 0),
      readFinisherSpRecovery: target => this.#readFinisherSpRecovery(target),
      onSpGained: event => {
        if (this.#options.emitAbilityEvent === undefined)
          throw new Error('SP gain requires an ability event publisher');
        this.#options.emitAbilityEvent(event.sourceId, 'skillSpGained', event);
      },
      onPerfectDodge: sourceOperatorId => {
        if (this.#options.emitAbilityEvent === undefined)
          throw new Error('perfect Dodge record requires an ability event publisher');
        this.#options.emitAbilityEvent(sourceOperatorId, 'perfectDodge', {
          sourceId: sourceOperatorId,
          targetId: sourceOperatorId,
        });
      },
      control,
    });
    const frame = () => this.clock.frame;
    const recorder = this.#options.executionTrace;
    return {
      frame,
      projectileSource: () => this.#operationSources.projectileSource(source),
      executionTrace: recorder && {
        recorder,
        frame,
        receiptCount: () => this.receipt.history.length,
      },
      aura: buffs.aura,
      queryTargets,
      comboWindows: this.comboWindows,
      ownerTagQuery: buffs.ownerTagQuery,
      channelingCountTarget: target => this.abilityEntities.channelingCountTarget(target),
      ...bindCombatOperations({
        ...owner.handlers,
        ...effects,
        targets,
        abilityEntities,
        buffs,
        globalBuffs,
        control,
        events,
        skillCastInheritance,
        blackboard: skill ? owner.skillBlackboard : owner.blackboard,
        resources,
        skillCasts,
        archery: this.#bindTyphoeaArcheryOperations(operatorId, definitionOwnerId, sourceActionId),
        ...this.#createPresentationAndTimeOperations(operatorId, actionId, queryTargets),
      }),
    };
  }

  #operatorSourceBindings(): OperatorSourceBindings[] {
    const options = this.#options;
    return Array.from(this.#operators.values(), operator => {
      const { operatorId } = operator;
      if (
        !options.createEquipmentEffects &&
        operator.equipmentContributions?.some(c => c.eventHandlers.length > 0)
      ) {
        throw new Error(
          `operator '${operatorId}' has equipment event handlers but no equipment event executor`,
        );
      }
      return {
        operator,
        semanticEvents: this.semanticEvents,
        createOperations: source => this.#createOperatorEventOperations(operator, source),
        registerAbilityEventAction: options.registerAbilityEventAction,
        getProjectiles: () => this.#bindOwnerOperations(operatorId).projectiles,
      };
    });
  }

  #createOperatorEventOperations(
    operator: CombatOperatorProgram,
    source: string | EquipmentEventExecutionContext,
  ): CombatOperationExecutor {
    return typeof source === 'string'
      ? this.#createReactiveOperations(operator, source, 'operator')
      : this.#createReactiveOperations(operator, equipmentEventActionId(source), {
          source: source.source,
          handlerKey: source.handlerKey,
        });
  }

  #createReactiveOperations(
    operator: ReactiveOperationOwner,
    sourceActionId: string,
    origin: ReactiveActionOrigin,
  ): CombatOperationExecutor {
    const ownerId = 'ownerId' in operator ? operator.ownerId : operator.operatorId;
    this.#operationSources.remember(ownerId, sourceActionId, origin);
    return this.#createOperations({ operator, sourceActionId, origin });
  }

  #requireOperatorSystems(operatorId: string) {
    const systems = this.#operatorSystems.get(operatorId);
    if (!systems) throw new Error(`combat operator '${operatorId}' is not configured`);
    return systems;
  }

  #requireAbilitySystem(operatorId: string): AbilitySystemRuntime {
    return this.#requireOperatorSystems(operatorId).ability;
  }

  #createPresentationAndTimeOperations(
    operatorId: string,
    sourceActionId: string,
    queryTargets: QueryCombatTargets | undefined,
  ) {
    const hideUi = new HideUiOperationExecutor(
      this.ultimatePresentation,
      operatorId,
      sourceActionId,
    );
    const timeDilation =
      this.timeDilation === null
        ? unavailableAction
        : new TimeDilationOperationExecutor({
            queryTargets,
            runtime: this.timeDilation,
            resolveTargetIds: target => {
              if (target === 'caster') return [operatorId];
              if (target === 'enemy') {
                const enemy = this.#defaultEnemyTarget();
                return enemy === undefined ? [] : [runtimeTargetEntityId(enemy)];
              }
              return this.#controlledOperators(`time dilation '${sourceActionId}'`);
            },
            resolveAbilityEntityTargetIds: query => {
              if (query.kind !== 'ownerSpawned') {
                throw new Error(`unsupported ability-entity target query '${String(query.kind)}'`);
              }
              return this.abilityEntities
                .findOwnerSpawned({
                  ownerId: operatorId,
                })
                .filter(target =>
                  (query.tagFilters ?? []).every(
                    filter =>
                      this.#selectorBuffContainer(target)?.matchesEntityTags(
                        filter.tags,
                        filter.queryType,
                      ) !== false,
                  ),
                )
                .map(target => {
                  if (target.kind !== 'abilityEntity') {
                    throw new Error(
                      'owner-spawned AbilityEntity query returned a non-entity target',
                    );
                  }
                  return logicalAbilityEntityRuntimeId(target.instanceId);
                });
            },
            resolveContextAbilityEntityId: instanceId => {
              const target = { kind: 'abilityEntity' as const, instanceId };
              return this.abilityEntities.isActive(target) ||
                this.projectileLifetimes.isActive(target)
                ? logicalAbilityEntityRuntimeId(instanceId)
                : null;
            },
            sourceId: operatorId,
            sourceActionId,
          });
    return { hideUi, timeDilation };
  }

  #recordTimeDilation(
    event: 'TimeDilationStarted' | 'TimeDilationRejected' | 'TimeDilationEnded',
    kind: TimeDilationInstanceKind,
    instance: TimeDilationInstanceSnapshot,
    entityId?: string,
    reason?: TimeDilationEndReason,
  ): void {
    this.receipt.record({
      frame: this.clock.frame,
      time: this.clock.time,
      event,
      ...(instance.source?.sourceId === undefined ? {} : { sourceId: instance.source.sourceId }),
      ...(event === 'TimeDilationEnded' || instance.source?.producedBy === undefined
        ? {}
        : { producedBy: instance.source.producedBy }),
      ...(entityId === undefined ? {} : { targetId: entityId }),
      data: {
        instanceId: instance.id,
        kind,
        durationSeconds: instance.durationSeconds,
        slot: instance.slot,
        priority: instance.priority,
        currentScale: instance.currentScale,
        ...(instance.source?.curveKey === undefined ? {} : { curveKey: instance.source.curveKey }),
        ...(instance.source?.sourceActionId === undefined
          ? {}
          : { sourceActionId: instance.source.sourceActionId }),
        ...(instance.source?.sourceCastId === undefined
          ? {}
          : { sourceCastId: instance.source.sourceCastId }),
        ...(reason === undefined ? {} : { reason }),
      },
    });
  }

  #requireTimedMarkerContainer(operatorId: string): TimedMarkerContainer {
    const container = this.#operators.get(operatorId)?.timedMarkers;
    if (container === undefined) {
      throw new Error(`combat operator '${operatorId}' has no timed marker container`);
    }
    return container;
  }

  #bindEnemyTimedMarkers(enemies: ReadonlyMap<string, CombatEnemyState>): void {
    for (const [id, state] of enemies) {
      this.#enemyTimedMarkers.set(
        id,
        new TimedMarkerContainer(
          id,
          this.timeDilation?.getEntityClock(id) ?? this.clock,
          undefined,
          state.timedMarkers,
          { globalScaled: this.timeDilation ?? this.clock },
        ),
      );
    }
  }

  /** Buff 生命周期使用实际宿主身份；敌人和能力实体不能按干员 ID 查询。 */
  #resolveTimedMarkerContainerById(targetId: string): TimedMarkerContainer {
    const target = runtimeTargetFromEntityId(targetId);
    if (target.kind === 'abilityEntity') return this.abilityEntities.timedMarkers(target);
    return this.#enemyTimedMarkers.get(targetId) ?? this.#requireTimedMarkerContainer(targetId);
  }

  #controlledOperators(caller: string) {
    const controlled = this.#options.isOperatorControlled;
    if (!controlled) throw new Error(`${caller} requires the current controlled operator`);
    return this.#operatorOrder.filter(id => controlled(id, this.clock.frame));
  }

  #resolveBuffTarget(
    target: CombatTarget | 'controlledOperator',
    operatorId: string,
  ): BuffOperationTarget {
    if (target === 'controlledOperator') {
      const controlled = this.#controlledOperators("Buff target 'controlledOperator'");
      if (controlled.length !== 1)
        throw new Error(
          "Buff target 'controlledOperator' requires exactly one controlled operator",
        );
      return this.#requireOperatorBuffTarget(controlled[0]!);
    }
    if (target === 'enemy') {
      const selected = this.#defaultEnemyTarget();
      if (selected === undefined)
        throw new Error('enemy Buff operation requires a selected target');
      return this.#resolveBuffTargetById(runtimeTargetEntityId(selected));
    }
    return this.#requireOperatorBuffTarget(operatorId);
  }

  #requireOperatorBuffTarget(operatorId: string) {
    const casterBuffs = this.#operators.get(operatorId)?.buffRuntime;
    if (casterBuffs === undefined) {
      throw new Error(`combat operator '${operatorId}' has no Buff operation target`);
    }
    return casterBuffs;
  }

  /** 原生 ObjectPtr 的旧引用可随宿主回收失效；不能用必须存活的新动作目标入口解析。 */
  #resolveBuffReference(reference: BuffReference): BuffApplicationHandle | undefined {
    if (!Number.isSafeInteger(reference.instanceId) || reference.instanceId <= 0)
      throw new Error('Buff reference requires a positive instance id');
    const owner = runtimeTargetFromEntityId(reference.ownerId);
    if (owner.kind === 'abilityEntity') {
      if (owner.instanceId >= this.#abilityEntityInstanceIds.runtimeState.next)
        throw new Error(`Buff owner '${reference.ownerId}' was never allocated`);
      const target = this.#abilityEntityBuffs.get(owner.instanceId);
      if (target !== undefined) return target.container.resolveHandle(reference);
      if (
        !this.abilityEntities.isActive(owner) &&
        !this.projectileLifetimes.runtimeState.instances.has(owner.instanceId)
      )
        return undefined;
      throw new Error(`live Buff owner '${reference.ownerId}' has no Buff container`);
    }
    return this.#resolveBuffTargetById(reference.ownerId).container.resolveHandle(reference);
  }

  /** 帧端口只保存干员身份；中心算法在步进中取得当前分支的数据。 */
  #centerFrameRuntimes(): readonly FrameRuntime[] {
    return Array.from(this.#operatorSystems, ([operatorId, { ability, center }]) => ({
      advanceFrame: () => {
        const scale = this.timeDilation?.getEntityScale(operatorId) ?? 1;
        if (ability.runtimeState.freeJump) ability.advanceFreeJump(COMBAT_FRAME_INTERVAL * scale);
        center.advanceFrame(scale);
      },
    }));
  }

  #createOperatorCenter(
    operator: OperatorHost,
    ability: AbilitySystemRuntime,
    state?: OperatorCenterState,
  ): OperatorCenterStateRuntime {
    const { operatorId, buffRuntime } = operator;
    const dashBuffs = operator.dodgeProgram?.dashBuffs ?? [];
    if (dashBuffs.length > 0)
      this.#operationSources.remember(operatorId, CENTER_DASH_ACTION_ID, 'operator');
    return new OperatorCenterStateRuntime(
      {
        operatorId,
        clock: this.clock,
        timing: this.#options.dashTiming,
        receipt: this.receipt,
        interruptCurrentSkillForDash: () => ability.interruptCurrentSkillForDash(),
        addDashBuffs: dashId =>
          dashBuffs.map(application => {
            if (!buffRuntime?.applyScoped)
              throw new Error(
                `operator '${operatorId}' Buff runtime cannot apply scoped Dash Buffs`,
              );
            const definition = operator.buffDefinitions?.[application.buffId];
            if (definition === undefined)
              throw new Error(
                `operator '${operatorId}' Dash Buff '${application.buffId}' has no definition`,
              );
            const handle = buffRuntime.applyScoped({
              buffId: application.buffId,
              definition,
              sourceId: operatorId,
              definitionOwnerId: operatorId,
              sourceActionId: CENTER_DASH_ACTION_ID,
              blackboardValues: application.blackboard,
              producedBy: {
                kind: 'action',
                ownerId: operatorId,
                actionId: `dash:${dashId}`,
              },
            });
            if (handle === null)
              throw new Error(
                `operator '${operatorId}' Dash Buff '${application.buffId}' was rejected`,
              );
            return handle.reference;
          }),
        clearDashBuffs: references => {
          for (const reference of references)
            buffRuntime?.container.resolveHandle(reference)?.finish('early');
        },
      },
      state,
    );
  }

  #operatorControlSwitchBlocker(operatorId: string, entering: boolean) {
    return this.#options.skillAvailabilityTags?.getControlSwitchBlocker(
      this.#resolveBuffTarget('caster', operatorId).container,
      entering,
    );
  }

  #keepSkillOnSwitchIn(operatorId: string): boolean {
    if (this.#requireAbilitySystem(operatorId).currentSkillId === null) return false;
    const query = this.#options.skillAvailabilityTags?.getQuery('DontInterruptSkillBySwitchIn');
    return (
      query !== undefined &&
      this.#resolveBuffTarget('caster', operatorId).container.matchesEntityTags(
        query.tags,
        query.queryType,
      )
    );
  }

  #updateControlSwitchCooldown(leaving: string, entering: string): void {
    const duration = this.#options.controlSwitchCooldownSeconds;
    if (duration === undefined) return;
    const previous = this.#operatorSystems.get(leaving)?.center.runtimeState;
    const next = this.#operatorSystems.get(entering)?.center.runtimeState;
    if (next) next.switchReadyFrame = null;
    if (previous && !this.#keepSkillOnSwitchIn(entering)) {
      previous.switchReadyFrame = this.clock.frame + Math.ceil(duration * COMBAT_FRAMES_PER_SECOND);
    }
  }

  /** 进入主控默认进入 Free；原生保留技能标签命中时才进入保留当前技能的 Skill 状态。 */
  #onOperatorControlChanged(operatorId: string, controlled: boolean): void {
    const attack = this.stateGraph?.inputs.recordedAttack;
    if (attack?.pending?.operatorId === operatorId) attack.pending = null;
    const ability = this.#requireAbilitySystem(operatorId);
    ability.resetComboOnControlChange();
    if (controlled && !this.#keepSkillOnSwitchIn(operatorId))
      ability.interruptCurrentSkill('enterFreeState');
    if (!controlled) this.#operatorSystems.get(operatorId)?.center.leaveDash();
  }

  #createDodgeInputRuntime(options: CombatRuntimeAssemblyOptions): DodgeInputRuntime {
    return new DodgeInputRuntime({
      executeDash: (input, recordedPressIndex) => {
        const { center, ability } = this.#requireOperatorSystems(input.operatorId);
        const centerBefore = center.inspect();
        const multiDashBefore = this.#playerMultiDash.inspect(
          ability.runtimeState.overrideMultiDashLimit,
        );
        const operatorWasControlled = this.#operatorControl.isControlled(input.operatorId);
        const dashTagBlockers = options.skillAvailabilityTags?.getDashInputBlockers(
          this.#resolveBuffTarget('caster', input.operatorId).container,
        );
        const dashControllerState = options.resolveDashControllerState?.(input.operatorId);
        const movementGaitTooLow =
          dashControllerState?.movementGaitAllowsDash === false ||
          (ability.runtimeState.skillMovementGaitLimit !== null &&
            ability.runtimeState.skillMovementGaitLimit.max !== 'Sprint');
        const reasons = {
          duringPresentation: this.ultimatePresentation.inUltimateCasting,
          operatorNotControlled: !operatorWasControlled,
          perfectDodgeDashBlocked: centerBefore.perfectDodgeDashAvailable === false,
          repeatDashTooEarly: multiDashBefore.repeatDashTooEarly === true,
          multiDashLimitReached: multiDashBefore.multiDashLimitReached === true,
          ultimateCannotDash: ability.currentUltimateBlocksDash,
          inImmobilized: dashTagBlockers?.includes('InImmobilized') === true,
          inDisableDash: dashTagBlockers?.includes('InDisableDash') === true,
          hasSuperArmor: dashTagBlockers?.includes('SuperArmor') === true,
          playerActionDisabled: dashControllerState?.playerActionEnabled === false,
          movementGaitTooLow,
          isInAir: dashControllerState?.isInAir === true || ability.verticalHeight > 0,
        };
        const blocked = Object.values(reasons).some(Boolean);
        if (
          recordedPressIndex !== undefined &&
          (blocked ||
            this.#queryEntityLifeState({ kind: 'operator', operatorId: input.operatorId }) !==
              'alive')
        )
          return false;
        const payment = this.resources.consumeDashEnergy();
        if (recordedPressIndex !== undefined && !payment.accepted) return false;
        const interrupted = center.enterDash(input);
        this.#playerMultiDash.recordDash();
        if (recordedPressIndex !== undefined) {
          center.recordDodge(input.dodgeId, {
            event: 'PlayerDodgeAccepted',
            data: { direction: input.direction, pressIndex: recordedPressIndex },
          });
        } else if (blocked) {
          center.recordDodge(input.dodgeId, {
            event: 'DodgeInputForced',
            data: {
              ...reasons,
              ...(interrupted === null
                ? {}
                : {
                    interruptedSkillId: interrupted.skillId,
                    interruptedTimelineFrame: interrupted.timelineFrame,
                  }),
            },
          });
        }
        const missing = {
          missingDashTiming: options.dashTiming === undefined,
          missingDodgeProgram: this.#operators.get(input.operatorId)?.dodgeProgram === undefined,
          missingDashTagRules: options.skillAvailabilityTags === undefined,
        };
        if (Object.values(missing).some(Boolean))
          center.recordDodge(input.dodgeId, {
            event: 'DodgeInputPartiallySimulated',
            data: missing,
          });
        return true;
      },
      declarePerfectDodgeSuccess: ({ operatorId, dodgeId }) => {
        const { center, ability } = this.#requireOperatorSystems(operatorId);
        const skillId = this.#operators.get(operatorId)?.dodgeProgram?.skillId;
        center.declarePerfectDodge(
          dodgeId,
          skillId,
          options.emitAbilityEvent &&
            (expected => {
              const previous = ability.runtimeState.postSkillCastRequest;
              this.#receiveHit(operatorId);
              const pending = ability.runtimeState.postSkillCastRequest;
              return pending !== previous && pending?.skillId === expected;
            }),
        );
      },
    });
  }

  #popRawAttributeOverride(entityId: string, attribute: string, token: number): void {
    const owner = runtimeTargetFromEntityId(entityId);
    const target =
      owner.kind === 'abilityEntity'
        ? this.#abilityEntityBuffs.get(owner.instanceId)
        : this.#attachedBuffTarget(entityId);
    // 原生保存弱目标句柄；目标已回收时撤销操作不重新创建 AbilitySystem。
    if (target === undefined) return;
    if (!target.popRawAttributeOverride)
      throw new Error(`entity '${entityId}' has no raw attribute override writer`);
    target.popRawAttributeOverride(attribute, token);
  }

  #attachedBuffTarget(id: string) {
    return (
      this.#options.enemyInstances.get(id)?.buffRuntime ?? this.#operators.get(id)?.buffRuntime
    );
  }

  #resolveBuffTargetById(targetId: string): BuffOperationTarget {
    const owner = runtimeTargetFromEntityId(targetId);
    if (owner.kind === 'abilityEntity')
      return this.#resolveAbilityEntityBuffTarget(owner, this.#options);
    const target = this.#attachedBuffTarget(targetId);
    if (target === undefined) {
      throw new Error(`combat entity '${targetId}' has no Buff operation target`);
    }
    return target;
  }

  #resolveOwnerDeckAttributes(ownerId: string) {
    const owner = this.#operators.get(ownerId);
    if (owner === undefined) return undefined;
    if (owner.panel === undefined) throw new Error(`operator '${ownerId}' has no Deck snapshot`);
    return owner.panel.attributes;
  }

  #readSquadSlot(index: number): string | undefined {
    if (!Number.isInteger(index) || index < 0) return undefined;
    for (const operator of this.#operators.values()) {
      if (operator.squadSlotIndex === index) return operator.operatorId;
    }
    return undefined;
  }

  #battleDirectory(): CombatBattleDirectory {
    return {
      resolveAbilitySystemSourceId: this.#resolveAbilitySystemSourceId,
      targetExists: this.#damageTargetExists,
      resolveSharedDamageTransfer: this.#resolveSharedDamageTransfer,
      resolveProjectileRuntimeDependencies: operatorId =>
        this.#bindOwnerOperations(operatorId).projectiles,
    };
  }

  readonly #resolveAbilitySystemSourceId = (entityId: string): string => {
    let target = runtimeTargetFromEntityId(entityId);
    if (target.kind !== 'abilityEntity') return entityId;
    const visited = new Set<number>();
    while (target.kind === 'abilityEntity') {
      if (visited.has(target.instanceId)) throw new Error(`cyclic ability source '${entityId}'`);
      visited.add(target.instanceId);
      target = this.#findAbilitySystemSource(target);
    }
    return runtimeTargetEntityId(target);
  };

  #resolveOperatorAbilityEntityDefinition(
    operator: CombatOperatorProgram,
    abilityEntityId: string,
    preferredProgram?: SkillOperationSource['program'],
  ): ResolvedAbilityEntityDefinition | undefined {
    const preferred = preferredProgram?.abilityEntityDefinitions?.[abilityEntityId];
    if (preferred !== undefined) return preferred;
    const direct = operator.abilityEntityDefinitions?.[abilityEntityId];
    if (direct !== undefined) return direct;
    const fixedPrograms = new Set([
      ...operator.skills,
      ...(operator.definitionSkillPrograms ?? []),
    ]);
    const candidatePrograms = new Set([
      ...fixedPrograms,
      ...(operator.skillCasts ?? []).map(binding => binding.program),
    ]);
    const candidates = [...candidatePrograms].flatMap(program => {
      const definition = program.abilityEntityDefinitions?.[abilityEntityId];
      return definition === undefined ? [] : [{ program, definition }];
    });
    if (candidates.length === 0) return undefined;
    if (candidates.every(candidate => candidate.definition === candidates[0]!.definition)) {
      return candidates[0]!.definition;
    }
    const skillIds = new Set(candidates.map(candidate => candidate.program.skillId));
    if (skillIds.size !== 1) return undefined;
    const fixedCandidates = candidates.filter(candidate => fixedPrograms.has(candidate.program));
    return fixedCandidates.length === 1 ? fixedCandidates[0]!.definition : undefined;
  }

  readonly #resolvePartBuffSource = (target: RuntimeTargetRef) =>
    this.abilityEntities.resolvePartBuffSource(target);
  readonly #resolveSharedDamageTransfer = (target: RuntimeTargetRef) =>
    this.abilityEntities.sharedDamageTransfer(target);

  readonly #damageTargetExists = (target: RuntimeTargetRef): boolean => {
    switch (target.kind) {
      case 'enemy':
        return this.#options.enemyInstances.has(target.enemyId);
      case 'godEntity':
        return true;
      case 'operator':
        return this.#operators.has(target.operatorId);
      case 'abilityEntity':
        return (
          this.abilityEntities.isActive(target) ||
          this.projectileLifetimes.runtimeState.instances.has(target.instanceId)
        );
      case 'spatialPoint':
        return false;
    }
  };

  readonly #projectileHitQueries: ProjectileHitQueries = {
    resolveTargets: () => singleTargetList(this.#defaultAttackTarget()),
    canHit: target => this.#damageTargetExists(target) && this.#canHitTarget(target),
    matchesTags: (target, query) =>
      this.#selectorBuffContainer(target)?.matchesEntityTags(query.tags, query.tagQueryType) ??
      false,
  };

  /** Selector 的 Buff/标签过滤共用原生部位 Buff 归属。 */
  #selectorBuffContainer(target: RuntimeTargetRef) {
    if (!this.#canResolveEntityTags(target)) return undefined;
    return this.#entityTagContainer(
      target.kind === 'abilityEntity' ? this.abilityEntities.resolvePartBuffSource(target) : target,
    );
  }

  #canResolveEntityTags(target: RuntimeTargetRef): boolean {
    return (
      target.kind !== 'spatialPoint' &&
      (target.kind !== 'abilityEntity' ||
        this.abilityEntities.isActive(target) ||
        this.projectileLifetimes.findSource(target.instanceId) !== undefined)
    );
  }

  /** 直接标签动作修改所选实体，不把部位或能力实体改成其来源。 */
  #entityTagContainer(target: RuntimeTargetRef) {
    if (!this.#canResolveEntityTags(target)) return undefined;
    const id = runtimeTargetEntityId(target);
    if (id === undefined) return undefined;
    return this.#resolveBuffTargetById(id).container;
  }

  #hasMatchingBuff(
    target: RuntimeTargetRef,
    query: Extract<CompiledTargetQuery, { kind: 'buffFilter' }>['query'],
  ): boolean | undefined {
    const buffs = this.#selectorBuffContainer(target);
    if (!buffs) return undefined;
    return buffs.findFirstMatching(query) !== undefined;
  }

  #queryGroundHeight(target: RuntimeTargetRef): number | undefined {
    if (target.kind === 'enemy') return 0;
    if (target.kind !== 'operator') return undefined;
    const runtime = this.#operatorSystems.get(target.operatorId)?.ability;
    return runtime?.verticalHeight;
  }

  #bindTyphoeaArcheryOperations(
    operatorId: string,
    definitionOwnerId: string,
    sourceActionId: string | undefined,
  ) {
    return new TyphoeaArcheryOperationExecutor(
      (request, context) => {
        this.sharedState.typhoeaArcherySelection.configuration = {
          markBuffId: request.markBuffId,
          priorityTags: request.priorityTags,
          priorityTagQueryType: request.priorityTagQueryType,
          sourceId: context.actionSourceId ?? operatorId,
          definitionOwnerId,
          sourceActionId,
          skillCastInfo: context.skillCastInfo ?? undefined,
        };
        return this.#typhoeaArchery.register(request.targetCount);
      },
      id => {
        this.#typhoeaArchery.unregister(id);
        this.#syncTyphoeaArcheryMarks();
      },
    );
  }

  #advanceTyphoeaArchery(): void {
    const state = this.sharedState.typhoeaArcherySelection;
    const configuration = state.configuration;
    if (state.registrations.size === 0 || configuration === null) return;
    const candidates = [
      ...this.#queryEnemiesByTags({ kind: 'enemyByTags', tags: [], tagQueryType: 'hasAll' }),
    ];
    const preferred = (target: RuntimeTargetRef) =>
      this.#selectorBuffContainer(target)?.matchesEntityTags(
        configuration.priorityTags,
        configuration.priorityTagQueryType,
      )
        ? 1
        : 0;
    // 重合木桩的空间分数相同，同优先级保持敌人目录顺序；满员时不因新候选重排。
    candidates.sort((left, right) => preferred(right) - preferred(left));
    this.#typhoeaArchery.update(candidates);
    this.#syncTyphoeaArcheryMarks();
  }

  #syncTyphoeaArcheryMarks(): void {
    const state = this.sharedState.typhoeaArcherySelection;
    const selected = new Set(state.selected.map(target => runtimeTargetEntityId(target)));
    for (const [id, reference] of state.marks) {
      if (selected.has(id)) continue;
      state.marks.delete(id);
      this.#resolveBuffReference(reference)?.finish('other');
    }
    const configuration = state.configuration;
    if (state.registrations.size === 0) {
      state.configuration = null;
      return;
    }
    if (configuration === null) throw new Error('archery marks require registration configuration');
    const definition = this.#operators.get(configuration.definitionOwnerId)?.buffDefinitions?.[
      configuration.markBuffId
    ];
    if (!definition) throw new Error(`unknown archery mark Buff '${configuration.markBuffId}'`);
    for (const id of selected) {
      if (id === undefined || state.marks.has(id)) continue;
      const target = this.#resolveBuffTargetById(id);
      if (!target.applyScoped) throw new Error('archery marks require scoped Buff application');
      const handle = target.applyScoped({
        buffId: configuration.markBuffId,
        definition,
        sourceId: configuration.sourceId,
        definitionOwnerId: configuration.definitionOwnerId,
        sourceActionId: configuration.sourceActionId,
        skillCastInfo: configuration.skillCastInfo,
        blackboardValues: {},
      });
      if (handle) state.marks.set(id, handle.reference);
    }
  }

  #queryEnemiesByTags(
    query: Extract<CompiledTargetQuery, { kind: 'enemyByTags' }>,
  ): readonly RuntimeTargetRef[] {
    const ids = this.#options.enemyPrograms.keys();
    const targets: RuntimeTargetRef[] = [];
    for (const id of ids) {
      const target = runtimeTargetFromEntityId(id);
      const available =
        query.scope === 'global'
          ? this.#queryEntityLifeState(target) === 'alive'
          : this.#canHitTarget(target);
      if (
        available &&
        this.#selectorBuffContainer(target)?.matchesEntityTags(query.tags, query.tagQueryType)
      )
        targets.push(target);
    }
    return query.reverse ? targets.reverse() : targets;
  }

  #readFinisherSpRecovery(target: RuntimeTargetRef): number | undefined {
    if (target.kind !== 'enemy') return undefined;
    return this.#readEnemyProgram(target)?.stagger.finisherSpRecovery;
  }

  #readEnemyProgram(target: RuntimeTargetRef): CombatEnemyProgram | undefined {
    if (target.kind !== 'enemy') return undefined;
    return this.#options.enemyPrograms.get(runtimeTargetEntityId(target));
  }

  readonly #defaultAttackTarget = (): RuntimeTargetRef | undefined => {
    const target = this.#defaultEnemyTarget();
    return target === undefined ? undefined : this.abilityEntities.preferredAttackTarget(target);
  };

  #enemyLife(id: string) {
    return this.#enemyLives.get(id)?.lifecycle ?? this.#options.enemyInstances.get(id)?.lifecycle;
  }

  #enemyPresent(id: string): boolean {
    return this.#enemyLife(id)?.present ?? this.#options.enemyInstances.has(id);
  }

  #canHitTarget(target: RuntimeTargetRef): boolean {
    return target.kind === 'enemy'
      ? this.#enemyPresent(target.enemyId)
      : this.#queryEntityLifeState(target) === 'alive';
  }

  #defaultEnemyTarget(): EntityTargetRef | undefined {
    const id = selectMainEnemyTarget(this.#enemyTargeting, this.clock.frame, id =>
      this.#enemyPresent(id),
    );
    return id === undefined ? undefined : runtimeTargetFromEntityId(id);
  }

  #queryEntityLifeState(target: RuntimeTargetRef): 'alive' | 'dead' | 'unknown' | undefined {
    if (target.kind === 'spatialPoint') return undefined;
    if (target.kind === 'enemy') {
      const life = this.#enemyLife(target.enemyId);
      if (!life) return this.#options.enemyInstances.has(target.enemyId) ? 'alive' : undefined;
      if (life.runtimeState.phase === 'unspawned') return undefined;
      return life.alive ? 'alive' : 'dead';
    }
    if (target.kind === 'abilityEntity') {
      const alive = this.abilityEntities.isAlive(target);
      if (alive !== undefined) return alive ? 'alive' : 'dead';
      // 飞行结束不等于原生实体死亡，未闭合死亡接口前不替换为 phase 判断。
      return this.projectileLifetimes.findSource(target.instanceId) === undefined
        ? undefined
        : 'unknown';
    }
    if (target.kind === 'operator' && !this.#operators.has(target.operatorId)) return undefined;
    return this.abilityEntities.isMarkedDead(target) ? 'dead' : 'alive';
  }

  #queryFactionHitBox(
    owner: RuntimeTargetRef,
    query: Extract<CompiledTargetQuery, { kind: 'factionHitBox' }>,
    context: CombatOperationContext,
    operatorId: string,
  ): readonly RuntimeTargetRef[] {
    const factionOf = (target: RuntimeTargetRef): CombatFaction | undefined =>
      target.kind === 'enemy'
        ? 'bad'
        : target.kind === 'operator'
          ? 'good'
          : target.kind === 'abilityEntity'
            ? (this.projectileLifetimes.runtimeState.instances.get(target.instanceId)?.faction ??
              this.abilityEntities.faction(target))
            : undefined;
    const faction = factionOf(owner);
    if (faction === undefined)
      throw new Error(`hit-box owner has no declared faction: ${runtimeTargetEntityId(owner)}`);
    const candidates: EntityTargetRef[] = [
      ...Array.from(this.#options.enemyInstances.keys())
        .filter(id => this.#enemyPresent(id))
        .map(runtimeTargetFromEntityId),
      ...this.#operatorOrder.map(operatorId => ({ kind: 'operator' as const, operatorId })),
      ...Array.from(this.abilityEntities.runtimeState.instances.keys(), instanceId => ({
        kind: 'abilityEntity' as const,
        instanceId,
      })),
    ];
    const matches = candidates.filter(target => {
      const targetFaction = factionOf(target);
      if (targetFaction === undefined) throw new Error('hit-box candidate has no declared faction');
      if (
        query.targetFactions !== undefined
          ? !query.targetFactions.includes(targetFaction)
          : query.factionTarget === 'ally'
            ? targetFaction !== faction
            : !isAntiFaction(faction, targetFaction)
      )
        return false;
      if (query.checkAlive && this.#queryEntityLifeState(target) !== 'alive') return false;
      if (query.containsUnmarkable) return true;
      const rules = this.#options.skillAvailabilityTags;
      if (!rules) throw new Error('hit-box selection requires predefined gameplay tags');
      const tags = this.#resolveBuffTargetById(runtimeTargetEntityId(target)).container;
      return !isFactionTargetUnmarkable(faction, targetFaction, name => {
        const rule = rules.getQuery(name);
        return tags.matchesEntityTags(rule.tags, rule.queryType);
      });
    });
    const originSkillId = context.skillCastInfo?.originSkillId;
    // Buff/实体动作的宿主可能不同于来源技能干员；按来源技能身份读类型。
    const originProgram =
      originSkillId === undefined
        ? undefined
        : (this.combatSkillPrograms.get(operatorId, originSkillId) ??
          this.combatSkillPrograms.findBySkillId(originSkillId));
    const filtered = this.abilityEntities.filterHitBoxParts(
      matches,
      context.actionInputTargets?.[0],
      originProgram?.nativeSkillType === 'attack',
    );
    // 原生先筛选互斥部位，之后才进行显式主体替换。
    return query.replacePartsWithMainBodies
      ? filtered.map(target => this.abilityEntities.mainBody(target))
      : filtered;
  }

  #resolveAbilityEntityObjectType(instanceId: number): CombatObjectType {
    // 共享实例编号不改变对象自身的语义类型。
    if (this.projectileLifetimes.findSource(instanceId) !== undefined) return 'projectile';
    this.abilityEntities.read({ kind: 'abilityEntity', instanceId });
    return 'abilityEntity';
  }

  #findAbilitySystemSource(target: EntityTargetRef): EntityTargetRef {
    if (target.kind !== 'abilityEntity') return target;
    const source =
      this.projectileLifetimes.findSource(target.instanceId) ??
      this.abilityEntities.read(target).source;
    if (source.kind === 'spatialPoint')
      throw new Error('spatial points cannot be AbilitySystem sources');
    return source;
  }

  /** 普通实体与能力实体共用 Buff 生命周期接线，发布与兼容订阅只能维护一份。 */
  #publishBuffConsumption(
    eventName: 'BuffConsumed' | 'BuffAbsorbed',
    event: BuffConsumedEvent,
  ): void {
    this.receipt.record({
      frame: this.clock.frame,
      time: this.clock.time,
      event: eventName,
      sourceId: event.sourceOperatorId,
      targetId: event.targetId,
      data: {
        buffId: event.buffId,
        ...(event.buff === null ? {} : { instanceId: event.buff.instanceId }),
        layers: event.layers,
        ...(event.skillCastInfo?.originCastId === undefined
          ? {}
          : { castId: event.skillCastInfo.originCastId }),
      },
    });
    this.#options.emitAbilityEvent?.(
      event.sourceOperatorId,
      eventName === 'BuffConsumed' ? 'buffConsumed' : 'buffAbsorbed',
      { ...event, sourceId: event.sourceOperatorId },
    );
  }

  #configureBuffLifecycle(
    target: BuffOperationTarget,
    options: CombatRuntimeAssemblyOptions,
  ): void {
    target.configureSourceEntityBlackboard?.(sourceId => {
      const enemy = options.enemyInstances.get(sourceId)?.buffRuntime;
      if (enemy !== undefined) {
        const state = enemy.runtimeState?.entityBlackboard;
        return state === undefined ? undefined : ActionBlackboard.bindRuntimeState(state);
      }
      const source = runtimeTargetFromEntityId(sourceId);
      if (source.kind !== 'abilityEntity') return this.#operators.get(sourceId)?.entityBlackboard;
      if (this.abilityEntities.isActive(source))
        return this.abilityEntities.entityBlackboard(source);
      const projectile = this.projectileLifetimes.runtimeState.instances.get(source.instanceId);
      return projectile === undefined
        ? undefined
        : ActionBlackboard.bindRuntimeState(projectile.entityBlackboard);
    });
    const entity = runtimeTargetFromEntityId(target.ownerId);
    if (entity.kind === 'abilityEntity') {
      target.configureBuffApplicationRecipient?.(applyTags => {
        const soul = this.abilityEntities.runtimeState.instances.get(entity.instanceId)?.soul;
        if (soul === undefined) return;
        // 1.6.3 CanAddToSoul 的 HasAny 查询；与 canBeDirectlyBuffed 的法术附着转发不同。
        if (
          queryGameplayTags(applyTags, ['Skill/Character/chr_0036_jsspsi/soul/SoulBuff'], 'hasAny')
        )
          return;
        return this.#resolveBuffTargetById(runtimeTargetEntityId(soul.mainBody));
      });
    }
    target.configureLifecycleOperations?.(source =>
      this.#createOperations(this.#operationSources.forBuff(source)),
    );
    const tags = options.skillAvailabilityTags;
    if (tags !== undefined) {
      target.container.configureEntityTagAdded?.(tag => {
        // 恢复时先绑定 Buff，再绑定技能系统；执行时取当前宿主。
        const ability = this.#operatorSystems.get(target.ownerId)?.ability;
        if (ability === undefined) return;
        if (matchesGameplayTag(tag, tags.getTag('Immobilized')))
          ability.applyControlTagChange(true, true);
        const silence = tags.getQuery('InSilence');
        if (queryGameplayTags([tag], silence.tags, silence.queryType))
          ability.applyControlTagChange(true, false);
        const disarmed = tags.getQuery('InDisarmed');
        if (target.container.matchesEntityTags(disarmed.tags, disarmed.queryType))
          ability.applyControlTagChange(false, true);
      });
    }
    target.configureBuffConsumedObserver?.(event =>
      this.#publishBuffConsumption('BuffConsumed', event),
    );
    target.configureBuffAbsorbedObserver?.(event =>
      this.#publishBuffConsumption('BuffAbsorbed', event),
    );
  }

  #registerEntityBuffs(target: AbilityEntityTargetRef, buffs: AbilityEntityBuffRuntime): void {
    const { instanceId } = target;
    if (this.#abilityEntityBuffs.has(instanceId))
      throw new Error(`duplicate AbilityEntity Buff runtime '${instanceId}'`);
    if (!this.projectileLifetimes.runtimeState.instances.has(instanceId)) {
      const vitals = this.abilityEntities.soulVitals(target);
      if (vitals !== undefined)
        buffs.bindAttributeChangeObserver?.('MaxHp', (value, previous) =>
          vitals.synchronizeMaxHealth(value, previous),
        );
    }
    this.#abilityEntityBuffs.set(instanceId, buffs);
  }

  #forgetEntityBuffs(instanceId: number): void {
    this.#abilityEntityBuffs.delete(instanceId);
    this.#restoredBuffTargets?.delete(logicalAbilityEntityRuntimeId(instanceId));
  }

  #tickEntityBuffs(instanceId: number): void {
    const buffs = this.#abilityEntityBuffs.get(instanceId);
    if (buffs === undefined) return;
    buffs.advanceWithDeltas(
      this.timeDilation?.getAbilityTickDeltas(
        logicalAbilityEntityRuntimeId(instanceId),
        COMBAT_FRAME_INTERVAL,
      ) ?? uniformAbilityTickDeltas(COMBAT_FRAME_INTERVAL),
    );
  }

  #projectileBuffLifecycle(): ProjectileBuffLifecycle {
    return {
      tick: instanceId => this.#tickEntityBuffs(instanceId),
      recycleFinished: instanceId => {
        this.#abilityEntityBuffs.get(instanceId)?.recycleFinishedBuffs?.();
      },
      recycled: instanceId => {
        this.#options.clearPendingAbilityEvents?.(logicalAbilityEntityRuntimeId(instanceId));
        if (!this.projectileLifetimes.runtimeState.instances.has(instanceId))
          this.#forgetEntityBuffs(instanceId);
      },
    };
  }

  #resolveAbilityEntityBuffTarget(
    target: RuntimeTargetRef,
    options: CombatRuntimeAssemblyOptions,
  ): AbilityEntityBuffRuntime {
    const projectile =
      target.kind === 'abilityEntity'
        ? this.projectileLifetimes.runtimeState.instances.get(target.instanceId)
        : undefined;
    if (
      target.kind !== 'abilityEntity' ||
      (!this.abilityEntities.isActive(target) && projectile === undefined)
    ) {
      throw new Error('current Buff target is not an active AbilityEntity');
    }
    let runtime = this.#abilityEntityBuffs.get(target.instanceId);
    if (runtime !== undefined) return runtime;
    const create = options.createAbilityEntityBuffRuntime;
    if (create === undefined) {
      throw new Error('AbilityEntity Buff runtime is not configured');
    }
    runtime = create(
      logicalAbilityEntityRuntimeId(target.instanceId),
      projectile
        ? ActionBlackboard.bindRuntimeState(projectile.entityBlackboard)
        : this.abilityEntities.entityBlackboard(target),
      target,
      projectile ? [] : (this.abilityEntities.read(target).definition.bornTags ?? []),
    );
    if (runtime.ownerId !== logicalAbilityEntityRuntimeId(target.instanceId)) {
      throw new Error(
        `AbilityEntity Buff owner '${runtime.ownerId}' does not match instance '${target.instanceId}'`,
      );
    }
    this.#configureBuffLifecycle(runtime, options);
    this.#registerEntityBuffs(target, runtime);
    if (projectile) projectile.buffs = runtime.runtimeState ?? null;
    else {
      const entityState = this.abilityEntities.runtimeState.instances.get(target.instanceId)!;
      entityState.buffContainerCreated = true;
      entityState.buffs = runtime.runtimeState ?? null;
    }
    return runtime;
  }

  #resolveNormalSkillSubType(target: string, context?: CombatOperationContext) {
    if (target === 'event') {
      const event = skillAbilityEvent(context?.event);
      if (event === undefined) throw new Error('skill subtype query requires a skill event');
      return this.#requireAbilitySystem(event.payload.sourceId).normalSkillSubTypeForSkill(
        event.payload.skillId,
      );
    }
    const ability = this.#requireAbilitySystem(target);
    const skillId = ability.currentSkillId;
    if (skillId === null) throw new Error('skill subtype query requires a current skill');
    return ability.normalSkillSubTypeForSkill(skillId);
  }
}
