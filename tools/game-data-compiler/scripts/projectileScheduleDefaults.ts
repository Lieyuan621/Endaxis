import { projectileSchedules } from '../config/projectileSchedules.ts';
import {
  projectileSchedulePresets,
  omittedCallbacklessProjectileIds,
} from '../config/projectileSchedulePresets.ts';
import type { ProjectileCallbackEvent } from '../../../packages/game-data-contract/src/projectileSchedule.ts';
import {
  projectileLaunchSourceKey,
  resolveProjectileScheduleConfiguration,
} from '../src/compiler/abilities/projectileScheduleConfiguration.ts';
import type { ProjectileLaunchActionSource } from '../src/source/referenceActions.ts';

/** 具体发射覆盖优先于资源预设；每个保留的发射必须显式配置时间表。 */
export function configuredProjectileSchedule(
  launch: Pick<ProjectileLaunchActionSource, 'projectileId' | 'serverActionIndex'>,
  sourcePath: string,
  events: readonly ProjectileCallbackEvent[],
) {
  const resource = /(?:^|\.)(SkillData|BuffData)\.([^.]+)/.exec(sourcePath);
  const resourceId = resource?.[2];
  if (resourceId) {
    const key = projectileLaunchSourceKey(resourceId, launch.serverActionIndex);
    const override = projectileSchedules.get(key);
    if (override) return resolveProjectileScheduleConfiguration(override, key);
  }
  const preset = projectileSchedulePresets[launch.projectileId];
  if (!Object.hasOwn(projectileSchedulePresets, launch.projectileId) || !preset)
    throw new Error(
      `${sourcePath}: missing projectile callback schedule for ${launch.projectileId} (serverActionIndex=${launch.serverActionIndex})`,
    );
  return resolveProjectileScheduleConfiguration(
    preset,
    `${sourcePath}: ${launch.projectileId}`,
    events,
  );
}

export function shouldOmitProjectileLaunch(
  launch: Pick<ProjectileLaunchActionSource, 'projectileId' | 'callbacks'>,
): boolean {
  return (
    omittedCallbacklessProjectileIds.has(launch.projectileId) &&
    !launch.callbacks.some(callback => callback.enabled)
  );
}
