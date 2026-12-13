import type { SkillOperableBoundaryFact, SkillOperableBoundaryState } from '../state/abilityState';

/** 避免 0.2 × 150 等浮点累加将边界推迟一帧。 */
const BOUNDARY_EPSILON_FRAMES = 0.00001;

/** 登记已经开始的技能边界；拒绝重复身份。 */
export function beginSkillOperableBoundary(
  state: SkillOperableBoundaryState,
  castId: string,
  durationFrames: number,
  actualStartFrame: number,
): void {
  if (typeof castId !== 'string' || castId.length === 0) {
    throw new TypeError('castId must be a non-empty string');
  }
  if (!Number.isFinite(durationFrames) || durationFrames <= 0) {
    throw new RangeError('durationFrames must be a positive finite number');
  }
  if (!Number.isInteger(actualStartFrame)) {
    throw new RangeError('actualStartFrame must be an integer');
  }
  if (state.registeredCastIds.has(castId)) {
    throw new Error(`duplicate skill operable boundary registration for cast '${castId}'`);
  }
  state.registeredCastIds.add(castId);
  state.pendingByCastId.set(castId, {
    castId,
    durationFrames,
    actualStartFrame,
    accumulatedFrames: 0,
  });
}

/** 按局部时间推进，依登记顺序发布本帧到达的边界。 */
export function advanceSkillOperableBoundaries(
  state: SkillOperableBoundaryState,
  deltaFrames: number,
  updateFrame: number,
): readonly SkillOperableBoundaryFact[] {
  if (!Number.isFinite(deltaFrames) || deltaFrames < 0) {
    throw new RangeError('deltaFrames must be a non-negative finite number');
  }
  if (!Number.isInteger(updateFrame)) {
    throw new RangeError('updateFrame must be an integer');
  }
  if (deltaFrames === 0 || state.pendingByCastId.size === 0) return [];

  const reached: SkillOperableBoundaryFact[] = [];
  for (const [castId, pending] of state.pendingByCastId) {
    // 输入发生在本帧 AbilitySystem 推进之前；本帧启动的技能从下一实际帧区间开始累计。
    if (pending.actualStartFrame >= updateFrame) continue;
    pending.accumulatedFrames += deltaFrames;
    if (pending.accumulatedFrames + BOUNDARY_EPSILON_FRAMES < pending.durationFrames) continue;
    reached.push(
      Object.freeze({
        castId,
        durationFrames: pending.durationFrames,
        reachedAtFrame: updateFrame,
      }),
    );
    state.pendingByCastId.delete(castId);
  }
  return reached;
}
