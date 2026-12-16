import {
  projectileCollisionOrBlockIssue,
  projectileFrameIssue,
} from '../../game-data/definitionGuards';
import type { ProjectileLaunchSchedule } from '../../../../packages/game-data-contract/src/projectileSchedule';

/** 发射时固定时间表；后续黑板写入和恢复都不重新求值。 */
export function resolveProjectileSchedule<Input>(
  schedule: ProjectileLaunchSchedule<Input>,
  resolve: (input: Input) => number,
): ProjectileLaunchSchedule {
  let latest = -1;
  const callbacks = schedule.callbacks.map(callback => {
    let previous = -1;
    const triggerFrames = callback.triggerFrames.map(input => {
      const frame = resolve(input);
      const issue = projectileFrameIssue(frame, previous);
      if (issue) throw new Error(`projectile ${callback.event}: ${issue}`);
      previous = frame;
      return frame;
    });
    latest = Math.max(latest, previous);
    return { ...callback, triggerFrames };
  });
  const collision = callbacks.find(callback => callback.hitKind === 'collisionOrBlock');
  if (collision) {
    const issue = projectileCollisionOrBlockIssue(
      collision.triggerFrames,
      callbacks.find(callback => callback.event === 'block')?.triggerFrames,
    );
    if (issue) throw new Error(issue);
  }
  // 动态输入按回调声明顺序求值，结束帧最后读取。
  const endFrame = resolve(schedule.endFrame);
  const issue = projectileFrameIssue(endFrame);
  if (issue) throw new Error(`projectile endFrame: ${issue}`);
  if (latest > endFrame) throw new Error('projectile end frame precedes a scheduled callback');
  return { ...schedule, callbacks, endFrame };
}
