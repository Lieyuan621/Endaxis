/** 容器计数与冷却推进，不持有 Buff 对象或生命周期回调。 */
import type { BuffContainerState } from '../state/instanceState';
import type { GameplayTag } from '../tags/gameplayTags';

/** 返回实体是否获得第一个或失去最后一个同名标签，供容器逐项通知。 */
export function updateBuffEntityTag(
  state: BuffContainerState,
  tag: GameplayTag,
  change: 1 | -1,
): boolean {
  const counts = state.entityTagCounts;
  const next = (counts.get(tag) ?? 0) + change;
  if (next <= 0) return counts.delete(tag);
  counts.set(tag, next);
  return next === 1 && change === 1;
}

export function advanceBuffAddingCooldowns(state: BuffContainerState, deltaTime: number): void {
  if (!Number.isFinite(deltaTime)) throw new TypeError('buff delta time must be finite');
  if (state.addingCooldowns.size === 0) return;
  const delta = Math.max(0, deltaTime);
  for (const [stackingKey, values] of state.addingCooldowns) {
    // 冷却数组由容器独占；原地保留未到期项，避免每帧创建两份数组。
    let count = 0;
    for (const value of values) {
      const remaining = value - delta;
      if (remaining > 0.00001) values[count++] = remaining;
    }
    values.length = count;
    if (count === 0) state.addingCooldowns.delete(stackingKey);
  }
}
