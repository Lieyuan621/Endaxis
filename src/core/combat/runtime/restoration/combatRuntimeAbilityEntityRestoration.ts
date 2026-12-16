/**
 * 在已装配的实体目录上恢复 Buff 容器。收齐各宿主后才能绑定实例之间的引用。
 * 实体的逐帧推进与结束清理由同一套战斗钩子负责。
 */
import { ActionBlackboard } from '../../actions/actionBlackboard';
import { collectRestoredCombatBuffTargets } from './combatBuffRestoration';
import type { CombatRuntimeRestorePreparation } from './combatRuntimeRestorePreparation';
import type { RestoredCombatRuntimeFoundation } from './combatRuntimeRestoreFoundation';
import type { LogicalAbilityEntityRuntime } from '../../abilities/logicalAbilityEntityRuntime';
import {
  logicalAbilityEntityRuntimeId,
  type AbilityEntityTargetRef,
} from '../../../game-data/logicalAbilityEntity';
import type { BuffOperationTarget } from '../../buffs/buffOperationExecutor';
import type { AbilityEntityBuffRuntime } from '../combatRuntimeEnvironment';

export interface RestoreCombatAbilityEntityDirectoryOptions {
  readonly preparation: CombatRuntimeRestorePreparation;
  readonly foundation: RestoredCombatRuntimeFoundation;
  readonly runtime: LogicalAbilityEntityRuntime;
  readonly register: (target: AbilityEntityTargetRef, buffs: AbilityEntityBuffRuntime) => void;
}

export interface RestoredCombatAbilityEntityDirectory {
  readonly runtime: LogicalAbilityEntityRuntime;
  readonly targets: ReadonlyMap<string, BuffOperationTarget>;
}

export function bindRestoredCombatAbilityEntityDirectory(
  options: RestoreCombatAbilityEntityDirectoryOptions,
) {
  const { runtime } = options;
  const createAbilityEntityTarget =
    options.foundation.environment.runtimeOptions.createAbilityEntityBuffRuntime;
  if (createAbilityEntityTarget === undefined) {
    throw new Error('standard environment cannot create AbilityEntity Buff targets');
  }
  const operatorStates = new Map(
    [...options.preparation.graph.operators].map(([operatorId, state]) => [
      operatorId,
      state.buffs,
    ]),
  );
  const targets = collectRestoredCombatBuffTargets({
    enemyStates: options.preparation.graph.enemies,
    enemyTargets: new Map(
      [...options.foundation.environment.runtimeOptions.enemyInstances!].map(([id, enemy]) => [
        id,
        enemy.buffRuntime,
      ]),
    ),
    operatorStates,
    operatorTargets: options.foundation.operatorBuffTargets,
    abilityEntities: runtime,
    createAbilityEntityTarget: (id, blackboard, target, tags, state) => {
      const buffs = createAbilityEntityTarget(id, blackboard, target, tags, state);
      options.register(target, buffs);
      return buffs;
    },
  });
  for (const [instanceId, state] of options.preparation.graph.instances.projectiles.instances) {
    if (state.buffs === null) continue;
    const target = { kind: 'abilityEntity' as const, instanceId };
    const ownerId = logicalAbilityEntityRuntimeId(instanceId);
    const buffs = createAbilityEntityTarget(
      ownerId,
      ActionBlackboard.bindRuntimeState(state.entityBlackboard),
      target,
      [],
      state.buffs,
    );
    if (buffs.ownerId !== ownerId || buffs.runtimeState !== state.buffs)
      throw new Error(`projectile '${instanceId}' Buff target does not bind its saved state`);
    options.register(target, buffs);
    targets.set(ownerId, buffs);
  }
  return { runtime, targets };
}
