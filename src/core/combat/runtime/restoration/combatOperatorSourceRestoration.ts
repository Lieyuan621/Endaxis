/**
 * 按正式装配顺序恢复一名干员的装备、潜能事件、初始化和常驻被动来源。
 *
 * 四类来源共享事件目录、装备黑板和 Buff 所有权关系，不能由完整装配随意穿插创建。本协调器先
 * 建立所有来源宿主，再一次性解析其子 Buff；恢复失败时清理已经建立的当前分支宿主。
 */
import {
  EquipmentEventRuntime,
  type CreateEquipmentEventOperationExecutor,
  type RegisterEquipmentAbilityEventAction,
} from '../../abilities/equipmentEventRuntime';
import {
  failAfterAbilityHostCleanup,
  runAbilityHostCleanup,
} from '../../abilities/abilityEventHostLifecycle';
import {
  OperatorUpgradeEventRuntime,
  type CreateOperatorUpgradeEventExecutor,
} from '../../abilities/operatorUpgradeEventRuntime';
import type { ActionBlackboard } from '../../actions/actionBlackboard';
import type { BuffApplicationHandle } from '../../buffs/combatBuffs';
import type { CombatSemanticEventRuntime } from '../../events/combatSemanticEventRuntime';
import type { CombatOperatorState } from '../../state/combatState';
import { type BuffReference } from '../../state/foundationState';
import type { CombatOperatorProgram } from '../combatRuntimeAssembly';
import { PassiveSkills, type PassiveSkillBindings } from '../passiveSkills';
import type { ProjectileRuntimeDependencies } from '../../skills/skillRuntime';
import {
  bindRestoredCombatOperatorInitializations,
  type RestoreCombatOperatorInitializationsOptions,
  type RestoredCombatOperatorInitialization,
} from './combatOperatorInitializationRestoration';

export interface RestoreCombatOperatorSourcesOptions {
  readonly operator: CombatOperatorProgram;
  readonly state: CombatOperatorState;
  readonly operatorBlackboard: ActionBlackboard;
  readonly semanticEvents: CombatSemanticEventRuntime;
  readonly createEquipmentExecutor: CreateEquipmentEventOperationExecutor;
  readonly registerEquipmentAbilityEventAction?: RegisterEquipmentAbilityEventAction;
  readonly createInitializationOperations: RestoreCombatOperatorInitializationsOptions['createOperations'];
  readonly createPassiveOperations: PassiveSkillBindings['createOperations'];
  readonly projectileRuntime?: ProjectileRuntimeDependencies;
  readonly registerPassive?: PassiveSkillBindings['register'];
  readonly createUpgradeExecutor: CreateOperatorUpgradeEventExecutor;
}

export interface RestoredCombatOperatorSources {
  readonly equipment: EquipmentEventRuntime | null;
  readonly upgradeEvents: OperatorUpgradeEventRuntime | null;
  readonly initializations: ReadonlyMap<string, RestoredCombatOperatorInitialization>;
  readonly passives: PassiveSkills;
  bindRestoredChildren(
    resolve: (reference: BuffReference) => BuffApplicationHandle | undefined,
  ): void;
  dispose(): void;
}

export function bindRestoredCombatOperatorSources(
  options: RestoreCombatOperatorSourcesOptions,
): RestoredCombatOperatorSources {
  const operatorId = options.operator.operatorId;
  let equipment: EquipmentEventRuntime | null = null;
  let upgradeEvents: OperatorUpgradeEventRuntime | null = null;
  let passives: PassiveSkills | undefined;
  const dispose = () =>
    runAbilityHostCleanup([
      () => passives?.dispose(),
      () => upgradeEvents?.dispose(),
      () => equipment?.dispose(),
    ]);
  try {
    if (options.state.equipment !== null)
      equipment = new EquipmentEventRuntime(
        options.semanticEvents,
        operatorId,
        options.operator.equipmentContributions ?? [],
        options.createEquipmentExecutor,
        options.registerEquipmentAbilityEventAction,
        options.state.equipment,
      );
    if (options.state.upgradeEvents !== null)
      upgradeEvents = new OperatorUpgradeEventRuntime(
        options.semanticEvents,
        operatorId,
        options.operator.upgradeEventPrograms ?? [],
        options.createUpgradeExecutor,
        options.state.upgradeEvents,
      );
    const initializations = bindRestoredCombatOperatorInitializations({
      operatorId,
      programs: options.operator.initializationPrograms ?? [],
      states: options.state.initializations,
      semanticEvents: options.semanticEvents,
      equipment: equipment ?? undefined,
      createOperations: options.createInitializationOperations,
    });
    passives = PassiveSkills.restore(
      {
        owner: { operatorId, projectileRuntime: options.projectileRuntime },
        entityBlackboard: options.operatorBlackboard,
        programs: options.operator.passivePrograms ?? [],
        semanticEvents: options.semanticEvents,
        createOperations: options.createPassiveOperations,
        register: options.registerPassive,
      },
      options.state.passives,
    );
    const boundPassives = passives;
    return {
      equipment,
      upgradeEvents,
      initializations,
      passives,
      bindRestoredChildren(resolve) {
        boundPassives.bindRestoredChildren(resolve);
        equipment?.bindRestoredChildren(resolve);
      },
      dispose,
    };
  } catch (error) {
    failAfterAbilityHostCleanup(error, [dispose]);
  }
}
