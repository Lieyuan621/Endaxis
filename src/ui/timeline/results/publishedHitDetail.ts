import type { ScenarioDocument } from '../../../core/project/schema';
import { projectTimelineHitDetailEntries, type TimelineHitReceipts } from './timelineHitEffects';

/** 技能身份跨换轨保持稳定；查看旧结果不能使用当前轨道下标查找旧回执。 */
export function projectPublishedHitDetail(
  scenario: ScenarioDocument,
  receipts: TimelineHitReceipts,
  target: { castId: string; hitId: string; executionFrame?: number } | null,
  enemyId?: string,
) {
  if (target === null) return null;
  for (const track of scenario.tracks) {
    const cast = track?.skillCasts.find(candidate => candidate.id === target.castId);
    if (track === null || cast === undefined) continue;
    return {
      track,
      cast,
      entries: projectTimelineHitDetailEntries(
        receipts,
        cast.id,
        target.hitId,
        target.executionFrame,
        enemyId,
      ),
    };
  }
  return null;
}
