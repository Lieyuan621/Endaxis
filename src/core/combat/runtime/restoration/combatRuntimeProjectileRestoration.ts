/**
 * 建立投射物纯数据目录，并在回调宿主和对象 reset 处理函数齐备后提交关系。
 *
 * 数据阶段只核对固定回调程序编号，不创建回调技能。关系阶段用回调状态保存的定义干员选择当前
 * 操作链；命中前的回调仍保持未创建，命中后的回调宿主从保存技能帧继续。
 */
import type { CallbackSkillHostFactory } from '../../abilities/callbackSkillHost';

import {
  logicalAbilityEntityRuntimeId,
  runtimeTargetEntityId,
} from '../../../game-data/logicalAbilityEntity';
import type { CallbackSkillPrograms } from '../../abilities/callbackSkillPrograms';
import {
  bindProjectileCallbackLifecycle,
  type ProjectileHitQueries,
  restoreProjectileCallback,
} from '../../abilities/projectileCallbackRuntime';
import {
  ProjectileLifecycleRuntime,
  type ProjectileBuffLifecycle,
} from '../../abilities/projectileLifecycleRuntime';
import { createRestoredBuffResolver } from './combatBuffRestoration';
import type {
  CombatOperationExecutor,
  ProjectileRuntimeDependencies,
} from '../../skills/skillRuntime';
import type { ProjectileCallbackState } from '../../state/instanceState';
import { COMBAT_FRAME_INTERVAL } from '../../time/combatClock';
import type { RestoredCombatAbilityEntityDirectory } from './combatRuntimeAbilityEntityRestoration';
import type { RestoredCombatRuntimeFoundation } from './combatRuntimeRestoreFoundation';
import type { CombatRuntimeRestorePreparation } from './combatRuntimeRestorePreparation';

export interface ProjectileCallbackRestoreBindings {
  readonly operations: CombatOperationExecutor;
  readonly createCallbackSkillHost: CallbackSkillHostFactory;
  readonly launchProjectile: ProjectileRuntimeDependencies['launchProjectile'];
}

export function createRestoredCombatProjectileDirectory(options: {
  readonly preparation: CombatRuntimeRestorePreparation;
  readonly foundation: RestoredCombatRuntimeFoundation;
  readonly callbackPrograms: CallbackSkillPrograms;
  readonly buffLifecycle?: ProjectileBuffLifecycle;
}): ProjectileLifecycleRuntime {
  for (const [instanceId, state] of options.preparation.graph.instances.projectiles.instances) {
    for (const callback of state.callbacks) {
      if (!options.preparation.programs.has(callback.definitionOperatorId)) {
        throw new Error(
          `restored projectile '${instanceId}' definition operator '${callback.definitionOperatorId}' does not exist`,
        );
      }
    }
  }
  return new ProjectileLifecycleRuntime(
    () => options.foundation.shared.abilityEntityInstanceIds.allocate(),
    {
      state: options.preparation.graph.instances.projectiles,
      callbackPrograms: options.callbackPrograms,
    },
    options.buffLifecycle,
  );
}

export function bindRestoredCombatProjectileRelations(options: {
  readonly hitQueries?: ProjectileHitQueries;
  readonly projectiles: ProjectileLifecycleRuntime;
  readonly foundation: RestoredCombatRuntimeFoundation;
  readonly entities: RestoredCombatAbilityEntityDirectory;
  readonly createCallbackBindings: (input: {
    readonly instanceId: number;
    readonly definitionOperatorId: string;
    readonly state: ProjectileCallbackState;
  }) => ProjectileCallbackRestoreBindings;
}): void {
  if (options.projectiles.runtimeState.instances.size === 0) return;
  const resolveAttachedBuff = createRestoredBuffResolver(options.entities.targets);
  options.projectiles.bindRestoredRelations({
    resolveHost: instanceId => {
      const resolveTickDeltaSeconds = () =>
        COMBAT_FRAME_INTERVAL *
        (options.foundation.shared.timeDilation?.getEntityScale(
          logicalAbilityEntityRuntimeId(instanceId),
        ) ?? 1);
      const state = options.projectiles.runtimeState.instances.get(instanceId);
      if (state === undefined) throw new Error(`restored projectile '${instanceId}' is missing`);
      const callbacks = state.callbacks.map(callback => {
        const bindings = options.createCallbackBindings({
          instanceId,
          definitionOperatorId: callback.definitionOperatorId,
          state: callback,
        });
        return restoreProjectileCallback(
          callback,
          instanceId,
          options.projectiles.callbackPrograms,
          bindings.operations,
          bindings,
          resolveAttachedBuff,
          state.source === undefined ? undefined : runtimeTargetEntityId(state.source),
        );
      });
      return {
        ...bindProjectileCallbackLifecycle(
          callbacks,
          resolveTickDeltaSeconds,
          state.hitTargets,
          options.hitQueries,
        ),
        released: () =>
          options.foundation.shared.timeDilation?.releaseInheritedEntityScale(
            logicalAbilityEntityRuntimeId(instanceId),
          ),
      };
    },
  });
}
