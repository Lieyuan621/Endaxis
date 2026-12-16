/** 连续组的选择资格和拖动范围；只整理释放实例，不解释技能的接续边界。 */
import type { ScenarioDocument } from '../../../core/project/schema';
import {
  trackSkillCastChains,
  type SkillCastPlacementChain,
} from '../../../core/project/skillCastPlacement';
import type { TimelineMovePlan } from './timelineItems';

export type SkillCastGroupSelection =
  | { readonly ok: true; readonly castIds: ReadonlySet<string>; readonly alreadyGrouped: boolean }
  | {
      readonly ok: false;
      readonly reason:
        'count' | 'mixed' | 'nonAdjacent' | 'locked' | 'partialGroup' | 'actualStartUnavailable';
    };

export function resolveGroupInsertionTargets(scenario: ScenarioDocument, castId: string) {
  const track = scenario.tracks.find(track => track?.skillCasts.some(cast => cast.id === castId));
  if (!track) return;
  const chains = trackSkillCastChains(track);
  const source = chains.find(chain => chain.casts.some(cast => cast.id === castId));
  if (!source || source.casts.length !== 1 || source.anchor.presentation?.locked) return;
  const targets = chains.filter(
    chain => chain.casts.length >= 2 && !chain.casts.some(cast => cast.presentation?.locked),
  );
  return { source, targets };
}

/** 只插入同轨现有组的内部；重叠多组时不猜目标，已有组成员也不隐式拆组。 */
export function findSkillCastGroupInsertion(
  scenario: ScenarioDocument,
  castId: string,
  startFrames: ReadonlyMap<string, number>,
): string | undefined {
  const insertion = resolveGroupInsertionTargets(scenario, castId);
  if (!insertion) return;
  const { source, targets } = insertion;
  // 松手后新模拟可能还没返回。独立块的落点已经提交，只有目标组的接续间距需要参考回执。
  const frame = source.anchor.placement.startFrame!;
  const candidates = targets.flatMap(chain => {
    const first = startFrames.get(chain.anchor.id);
    const last = startFrames.get(chain.casts.at(-1)!.id);
    if (first === undefined || last === undefined || frame <= first || frame > last) return [];
    const next = chain.casts
      .slice(1)
      .find(cast => (startFrames.get(cast.id) ?? -Infinity) >= frame);
    return next ? [next.id] : [];
  });
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function resolveSkillCastGroupSelection(
  scenario: ScenarioDocument,
  selectedIds: ReadonlySet<string>,
  startFrames: ReadonlyMap<string, number>,
): SkillCastGroupSelection {
  if (selectedIds.size < 2) return { ok: false, reason: 'count' };
  const tracks = scenario.tracks.filter(track =>
    track?.skillCasts.some(cast => selectedIds.has(cast.id)),
  );
  const track = tracks[0];
  if (tracks.length !== 1 || track === null || track === undefined)
    return { ok: false, reason: 'mixed' };
  const selected = track.skillCasts.filter(cast => selectedIds.has(cast.id));
  if (selected.length !== selectedIds.size) return { ok: false, reason: 'mixed' };
  if (selected.some(cast => cast.presentation?.locked)) return { ok: false, reason: 'locked' };
  const allChains = trackSkillCastChains(track);
  const chains = allChains.filter(chain => chain.casts.some(cast => selectedIds.has(cast.id)));
  if (chains.some(chain => chain.casts.some(cast => !selectedIds.has(cast.id))))
    return { ok: false, reason: 'partialGroup' };
  // 菜单和提交使用同一份顺序。同帧沿用原链顺序，尚无回执的独立块按存档起点排序。
  const ordered: { id: string; frame: number }[] = [];
  for (const chain of allChains) {
    let previous = -Infinity;
    for (const cast of chain.casts) {
      const frame = startFrames.get(cast.id) ?? cast.placement.startFrame;
      if (frame === undefined || !Number.isInteger(frame) || frame < previous)
        return { ok: false, reason: 'actualStartUnavailable' };
      ordered.push({ id: cast.id, frame });
      previous = frame;
    }
  }
  ordered.sort((a, b) => a.frame - b.frame);
  const first = ordered.findIndex(cast => selectedIds.has(cast.id));
  const range = ordered.slice(first, first + selected.length);
  if (range.some(cast => !selectedIds.has(cast.id))) return { ok: false, reason: 'nonAdjacent' };
  return {
    ok: true,
    castIds: new Set(range.map(cast => cast.id)),
    alreadyGrouped: chains.length === 1,
  };
}

/** 组标记和成员共同使用这个位置；快模拟发布后立即采用新间距，只补尚未发布的整体位移。 */
export function projectMovingSkillCastStartFrames(
  starts: ReadonlyMap<string, number>,
  move: { readonly plan: TimelineMovePlan; readonly delta: number } | null,
): ReadonlyMap<string, number> {
  if (move === null) return starts;
  const offsets = new Map<string, number>();
  for (const anchor of move.plan.anchors) {
    if (anchor.ref.kind !== 'skill') continue;
    const start = starts.get(anchor.ref.id);
    if (start === undefined) continue;
    const offset = anchor.frame! + move.delta - start;
    if (offset !== 0) offsets.set(anchor.key, offset);
  }
  if (!offsets.size) return starts;
  const result = new Map(starts);
  for (const item of move.plan.items) {
    const offset = offsets.get(item.moveAnchor);
    if (offset === undefined) continue;
    const frame = starts.get(item.ref.id);
    if (frame !== undefined) result.set(item.ref.id, frame + offset);
  }
  return result;
}

/** 建组、拆组、改成员后，旧固定排轴的同 ID 回执不能充当新连续组的执行事实。 */
export function matchPublishedSkillCasts(
  current: readonly (readonly SkillCastPlacementChain[])[],
  published: ScenarioDocument['tracks'] | undefined,
): { ids: ReadonlySet<string>; placementOffsets: ReadonlyMap<string, number> } {
  const ids = new Set<string>();
  const placementOffsets = new Map<string, number>();
  if (published === undefined) return { ids, placementOffsets };
  current.forEach((chains, trackIndex) => {
    const previousChains = new Map(
      trackSkillCastChains(published[trackIndex]).map(chain => [chain.anchor.id, chain] as const),
    );
    for (const chain of chains) {
      const previous = previousChains.get(chain.anchor.id);
      if (
        previous?.casts.length === chain.casts.length &&
        previous.casts.every((cast, index) => cast.id === chain.casts[index]!.id)
      ) {
        // 拖动或撤销后，旧回执仍能提供组内间距，整组位置以当前方案的组首为准。
        const offset = chain.anchor.placement.startFrame! - previous.anchor.placement.startFrame!;
        for (const cast of chain.casts) {
          ids.add(cast.id);
          if (offset !== 0) placementOffsets.set(cast.id, offset);
        }
      }
    }
  });
  return { ids, placementOffsets };
}
