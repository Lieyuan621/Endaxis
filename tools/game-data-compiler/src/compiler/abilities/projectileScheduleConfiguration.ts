import {
  projectileCollisionOrBlockIssue,
  projectileFrameIssue,
} from '../../../../../src/core/game-data/definitionGuards.ts';
import type {
  ProjectileCallbackEvent,
  ProjectileCallbackSchedule,
  ProjectileLaunchSchedule,
} from '../../../../../packages/game-data-contract/src/projectileSchedule.ts';

/** 发射覆盖和资源预设共用这一份格式。空数组表示不独立调度该事件。 */
export interface ProjectileScheduleConfiguration {
  readonly endFrame: number;
  readonly callbacks: Readonly<Partial<Record<ProjectileCallbackEvent, readonly number[]>>>;
  readonly hitKind?: ProjectileCallbackSchedule['hitKind'];
}

/** 只有一次回调，且与活动阶段结束同帧。 */
export function triggerAtEnd(
  event: ProjectileCallbackEvent,
  frame: number,
): ProjectileScheduleConfiguration {
  return { endFrame: frame, callbacks: { [event]: [frame] } };
}

export function indexProjectileSchedules(
  entries: readonly [string, ProjectileScheduleConfiguration][],
): ReadonlyMap<string, ProjectileScheduleConfiguration> {
  const result = new Map<string, ProjectileScheduleConfiguration>();
  for (const [key, schedule] of entries) {
    if (result.has(key)) throw new Error(`Duplicate projectile launcher: ${key}`);
    result.set(key, schedule);
  }
  return result;
}

/** 当前资源版本的定位键，不是写入用户存档的稳定发射 ID。 */
export function projectileLaunchSourceKey(resourceId: string, serverActionIndex: number): string {
  if (!resourceId.trim() || !Number.isSafeInteger(serverActionIndex) || serverActionIndex < 0)
    throw new Error(`Invalid projectile launch identity: ${resourceId}/${serverActionIndex}`);
  return `${resourceId}:${serverActionIndex}`;
}

/** 资源预设可由多个入口共用，只取当前入口启用的事件。具体发射覆盖保留其完整顺序。 */
export function resolveProjectileScheduleConfiguration(
  config: ProjectileScheduleConfiguration,
  sourceKey: string,
  events = Object.keys(config.callbacks) as readonly ProjectileCallbackEvent[],
): ProjectileLaunchSchedule {
  const { endFrame, callbacks, hitKind } = config;
  if (projectileFrameIssue(endFrame)) throw new Error(`Invalid projectile endFrame: ${sourceKey}`);
  if (new Set(events).size !== events.length)
    throw new Error(`Duplicate projectile callback event: ${sourceKey}`);
  if (hitKind === 'collisionOrBlock') {
    const issue = projectileCollisionOrBlockIssue(
      events.includes('hit') ? callbacks.hit : undefined,
      events.includes('block') ? callbacks.block : undefined,
    );
    if (issue) throw new Error(`${issue}: ${sourceKey}`);
  }
  return {
    endFrame,
    callbacks: events.map(event => {
      const triggerFrames = callbacks[event];
      if (!triggerFrames)
        throw new Error(`missing configured projectile event ${sourceKey}/${event}`);
      let previous = -1;
      for (const frame of triggerFrames) {
        if (projectileFrameIssue(frame, previous, endFrame))
          throw new Error(`Invalid projectile trigger frame: ${sourceKey}/${event}/${frame}`);
        previous = frame;
      }
      return event === 'hit' && hitKind !== undefined
        ? { event, triggerFrames, hitKind }
        : { event, triggerFrames };
    }),
  };
}
