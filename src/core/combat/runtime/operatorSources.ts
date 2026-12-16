/**
 * 干员的装备、养成和常驻被动按干员归属，按全队阶段注册。
 * 所有监听就绪后才能执行开局动作。恢复直接接回保存的订阅和子 Buff。
 */
import {
  failAfterAbilityHostCleanup,
  runAbilityHostCleanup,
} from '../abilities/abilityEventHostLifecycle';
import {
  EquipmentEventRuntime,
  requiresEquipmentRuntime,
  type EquipmentEventExecutionContext,
} from '../abilities/equipmentEventRuntime';
import { OperatorUpgradeEventRuntime } from '../abilities/operatorUpgradeEventRuntime';
import type { OperatorHost } from './operatorHost';
import type { BuffApplicationHandle } from '../buffs/combatBuffs';
import type { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import type {
  CombatOperationExecutor,
  ProjectileRuntimeDependencies,
} from '../skills/skillRuntime';
import type { CombatOperatorState } from '../state/combatState';
import type { BuffReference } from '../state/foundationState';
import type { CombatOperatorProgram } from './combatRuntimeProgram';
import { bindOperatorInitializations } from './operatorInitializations';
import { PassiveSkills, type PassiveSkillBindings } from './passiveSkills';

type SourceState = Pick<
  CombatOperatorState,
  'equipment' | 'initializations' | 'upgradeEvents' | 'passives'
>;

export interface OperatorSourceBindings {
  readonly operator: CombatOperatorProgram & Pick<OperatorHost, 'entityBlackboard'>;
  readonly semanticEvents: CombatSemanticEventRuntime;
  readonly createOperations: (
    source: string | EquipmentEventExecutionContext,
  ) => CombatOperationExecutor;
  readonly registerAbilityEventAction?: PassiveSkillBindings['register'];
  readonly getProjectiles?: () => ProjectileRuntimeDependencies;
}

interface SourceHosts {
  readonly bindings: OperatorSourceBindings;
  readonly equipment?: EquipmentEventRuntime;
  upgradeEvents?: OperatorUpgradeEventRuntime;
  initializations?: SourceState['initializations'];
  passives?: PassiveSkills;
}

export class OperatorSources {
  readonly #hosts = new Map<string, SourceHosts>();

  #registerEquipment(bindings: OperatorSourceBindings, state?: SourceState): SourceHosts {
    const { operator, semanticEvents, createOperations, registerAbilityEventAction } = bindings;
    const contributions = operator.equipmentContributions ?? [];
    const equipment = contributions.some(requiresEquipmentRuntime)
      ? new EquipmentEventRuntime(
          semanticEvents,
          operator.operatorId,
          contributions,
          createOperations,
          registerAbilityEventAction,
          state?.equipment ?? undefined,
        )
      : undefined;
    const hosts = { bindings, equipment };
    this.#hosts.set(operator.operatorId, hosts);
    return hosts;
  }

  #registerUpgrades(hosts: SourceHosts, state?: SourceState): void {
    const { operator, semanticEvents, createOperations } = hosts.bindings;
    const programs = operator.upgradeEventPrograms;
    if (!programs?.length) return;
    hosts.upgradeEvents = new OperatorUpgradeEventRuntime(
      semanticEvents,
      operator.operatorId,
      programs,
      context => createOperations(`upgrade-event:${context.programKey}`),
      state?.upgradeEvents ?? undefined,
    );
  }

  registerEvents(operators: readonly OperatorSourceBindings[]): void {
    for (const bindings of operators) this.#registerEquipment(bindings);
    for (const hosts of this.#hosts.values()) this.#registerUpgrades(hosts);
  }

  start(
    onInitialized: (operatorId: string, key: string) => void,
    onPassiveEnabled: (operatorId: string, key: string) => void,
  ): void {
    for (const hosts of this.#hosts.values()) {
      const { operator, semanticEvents, createOperations } = hosts.bindings;
      const { operatorId } = operator;
      hosts.initializations = bindOperatorInitializations(
        { operator, semanticEvents, createOperations, equipment: hosts.equipment },
        { onInitialized: key => onInitialized(operatorId, key) },
      );
      const passives = new PassiveSkills();
      hosts.passives = passives;
      if (operator.passivePrograms?.length)
        passives.start(passiveBindings(hosts.bindings), key => onPassiveEnabled(operatorId, key));
    }
  }

  restore(
    operators: readonly OperatorSourceBindings[],
    states: ReadonlyMap<string, SourceState>,
    resolve: (reference: BuffReference) => BuffApplicationHandle | undefined,
  ): void {
    try {
      for (const bindings of operators) {
        const { operator, semanticEvents, createOperations } = bindings;
        const state = states.get(operator.operatorId)!;
        const hosts = this.#registerEquipment(bindings, state);
        this.#registerUpgrades(hosts, state);
        hosts.initializations = bindOperatorInitializations(
          { operator, semanticEvents, createOperations, equipment: hosts.equipment },
          { states: state.initializations },
        );
        hosts.passives = PassiveSkills.restore(passiveBindings(bindings), state.passives);
      }
      for (const hosts of this.#hosts.values()) {
        hosts.passives!.bindRestoredChildren(resolve);
        hosts.equipment?.bindRestoredChildren(resolve);
      }
    } catch (error) {
      failAfterAbilityHostCleanup(error, [
        () => this.disposePassives(),
        () => this.disposeEquipment(),
      ]);
    }
  }

  stateFor(operatorId: string): SourceState {
    const hosts = this.#hosts.get(operatorId);
    if (!hosts?.passives || !hosts.initializations)
      throw new Error(`operator '${operatorId}' sources are not initialized`);
    return {
      passives: hosts.passives.runtimeState,
      equipment: hosts.equipment?.runtimeState ?? null,
      initializations: hosts.initializations,
      upgradeEvents: hosts.upgradeEvents?.runtimeState ?? null,
    };
  }

  disposePassives(): void {
    const hosts = [...this.#hosts.values()];
    runAbilityHostCleanup([
      ...hosts.map(host => () => host.upgradeEvents?.dispose()),
      ...hosts.map(host => () => host.passives?.dispose()),
    ]);
  }

  disposeEquipment(): void {
    runAbilityHostCleanup([...this.#hosts.values()].map(host => () => host.equipment?.dispose()));
  }
}

function passiveBindings(bindings: OperatorSourceBindings): PassiveSkillBindings {
  const { operator, semanticEvents, createOperations, registerAbilityEventAction } = bindings;
  return {
    owner: { operatorId: operator.operatorId, projectileRuntime: bindings.getProjectiles?.() },
    programs: operator.passivePrograms ?? [],
    entityBlackboard: operator.entityBlackboard,
    semanticEvents,
    createOperations,
    register: registerAbilityEventAction,
  };
}
