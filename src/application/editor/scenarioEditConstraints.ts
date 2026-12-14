import type { ScenarioDocument, SkillCastDocument } from '../../core/project/schema';

/** 编辑约束只检查作者输入，不把模拟结果或界面状态作为可编辑文档保存。 */
export class ScenarioEditConstraintError extends Error {
  constructor(readonly inputId: string) {
    super(`locked-input-position: ${inputId}`);
    this.name = 'ScenarioEditConstraintError';
  }
}

/**
 * 现有 locked 表示位置锁。检查旧文档的锁，避免“解锁并移动”在一笔事务中绕过保护。
 * 连续成员的位置依赖前驱，必须同时保护前驱链；不锁定定义计算出的展示宽度。
 */
export function assertScenarioEditAllowed(before: ScenarioDocument, after: ScenarioDocument): void {
  if (before === after) return;
  if (before.tracks === after.tracks) return;
  const locked = before.tracks.flatMap(track =>
    (track?.skillCasts ?? []).filter(cast => cast.presentation?.locked),
  );
  if (locked.length === 0) return;
  const index = (scenario: ScenarioDocument) => {
    const entries = new Map<string, { trackId: string; cast: SkillCastDocument }>();
    for (const track of scenario.tracks) {
      if (track === null) continue;
      for (const cast of track.skillCasts) {
        if (entries.has(cast.id)) throw new Error(`Duplicate skill input '${cast.id}'`);
        entries.set(cast.id, { trackId: track.id, cast });
      }
    }
    return entries;
  };
  const oldInputs = index(before);
  const newInputs = index(after);
  // 同一连续组的多个锁块共用前驱。只有本轮回到已检查的成员才是环。
  const checkedBy = new Map<string, string>();
  for (const lockedCast of locked) {
    let id: string | undefined = lockedCast.id;
    while (id !== undefined) {
      const checked = checkedBy.get(id);
      if (checked === lockedCast.id) throw new ScenarioEditConstraintError(lockedCast.id);
      if (checked !== undefined) break;
      checkedBy.set(id, lockedCast.id);
      const oldInput = oldInputs.get(id);
      const newInput = newInputs.get(id);
      if (
        oldInput === undefined ||
        newInput === undefined ||
        oldInput.trackId !== newInput.trackId ||
        oldInput.cast.placement.startFrame !== newInput.cast.placement.startFrame ||
        oldInput.cast.placement.afterCastId !== newInput.cast.placement.afterCastId
      )
        throw new ScenarioEditConstraintError(lockedCast.id);
      id = oldInput.cast.placement.afterCastId;
    }
  }
}
