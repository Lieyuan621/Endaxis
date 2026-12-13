import type { ScenarioDocument, TrackIndex } from '../../../core/project/schema';
import {
  type ScenarioMarkerDocument,
  operatorOwner,
  markerSupportsPreparation,
  hasOperatorOwner,
  resolveScenarioMarkerTrack,
} from '../../../core/project/scenarioMarkers';
import { getSkillCastPlacementChains } from '../../../core/project/skillCastPlacement';
import { assertScenarioEditAllowed } from '../../../application/editor/scenarioEditConstraints';
import {
  removeSkillCasts,
  clearSimulationRangeBoundary,
  setSimulationRangeBoundary,
} from './timelineDocumentCommands';

export type TimelineMarkerKind =
  | 'cycleBoundary'
  | 'controlSwitch'
  | 'pickup'
  | 'operatorHit'
  | 'comboCooldownControl'
  | 'dodge'
  | 'simulationStart'
  | 'simulationEnd';
export type TimelineItemKind = 'skill' | 'consumableUse' | TimelineMarkerKind;
export type TimelinePointKind = Exclude<
  TimelineItemKind,
  'skill' | 'simulationStart' | 'simulationEnd'
>;
export interface TimelineItemRef {
  readonly kind: TimelineItemKind;
  readonly id: string;
}
export const timelineItemKey = (ref: TimelineItemRef): string => JSON.stringify([ref.kind, ref.id]);

/** 折叠准备区只保留展开入口，不允许输入被拖进隐藏的负帧区域。 */
export function minimumEditableTimelineInputFrame(scenario: ScenarioDocument): number {
  return Math.max(
    scenario.inheritance?.frame ?? -Infinity,
    scenario.editor.prepExpanded ? -scenario.battle.prepFrames : 0,
  );
}

/** 编辑对象只描述作者输入。自动切人、hit 等模拟投影不注册为可编辑对象。 */
export interface TimelineItem {
  readonly ref: TimelineItemRef;
  readonly key: string;
  readonly trackIndex?: TrackIndex;
  readonly frame: number | undefined;
  readonly multiple: boolean;
  readonly minimumFrame: number;
  readonly maximumFrame: number;
  readonly blocked: boolean;
  /** 接续成员与组首共用移动锚点，不把接续位置物化为绝对帧。 */
  readonly moveAnchor: string;
  readonly copy?: () => TimelinePointCopy;
}

type TimelinePoint = Extract<ScenarioMarkerDocument, { kind: TimelinePointKind }>;

export interface TimelinePointCopy {
  readonly marker: TimelinePoint;
  readonly trackIndex?: TrackIndex;
  readonly minimumFrame: number;
}

export function cloneTimelineDocument<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneTimelineDocument) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, cloneTimelineDocument(entry)]),
    ) as T;
  }
  return value;
}

function pointItem(scenario: ScenarioDocument, marker: TimelinePoint): TimelineItem {
  const { kind, id, frame } = marker;
  const ref = { kind, id };
  const key = timelineItemKey(ref);
  const trackIndex = hasOperatorOwner(marker)
    ? resolveScenarioMarkerTrack(scenario.tracks, marker.owner)
    : undefined;
  const preparation = markerSupportsPreparation(kind);
  const input = kind !== 'cycleBoundary';
  return {
    ref,
    key,
    trackIndex,
    frame,
    multiple: true,
    minimumFrame: Math.max(
      preparation ? -scenario.battle.prepFrames : 0,
      input ? minimumEditableTimelineInputFrame(scenario) : -Infinity,
    ),
    maximumFrame: scenario.battle.durationFrames,
    blocked: input && frame < (scenario.inheritance?.frame ?? -Infinity),
    moveAnchor: key,
    copy: () => ({
      marker: cloneTimelineDocument(marker),
      trackIndex,
      minimumFrame: preparation ? -Infinity : 0,
    }),
  };
}

export function instantiateTimelinePoint(
  scenario: ScenarioDocument,
  point: TimelinePointCopy,
  id: string,
  frame: number,
  destination?: TrackIndex,
): TimelinePoint {
  let marker = { ...cloneTimelineDocument(point.marker), id, frame };
  if (hasOperatorOwner(marker)) {
    if (destination === undefined) throw new Error('missing destination track');
    marker = { ...marker, owner: operatorOwner(scenario, destination) };
  }
  return marker;
}

export function collectTimelineItems(
  scenario: ScenarioDocument,
  starts: ReadonlyMap<string, number> = new Map(),
): ReadonlyMap<string, TimelineItem> {
  const items: TimelineItem[] = scenario.markers.flatMap(marker =>
    marker.kind === 'enemyTargetSwitch' ? [] : [pointItem(scenario, marker)],
  );
  scenario.tracks.forEach((track, index) => {
    if (track === null) return;
    for (const chain of getSkillCastPlacementChains(track.skillCasts)) {
      const anchorFrame = chain.anchor.placement.startFrame!;
      const moveAnchor = timelineItemKey({ kind: 'skill', id: chain.anchor.id });
      for (const cast of chain.casts) {
        const ref = { kind: 'skill', id: cast.id } as const;
        items.push({
          ref,
          key: timelineItemKey(ref),
          trackIndex: index as TrackIndex,
          frame: cast.placement.startFrame ?? starts.get(cast.id),
          multiple: true,
          minimumFrame: minimumEditableTimelineInputFrame(scenario),
          maximumFrame: scenario.battle.durationFrames,
          blocked:
            !!cast.presentation?.locked || anchorFrame < (scenario.inheritance?.frame ?? -Infinity),
          moveAnchor,
        });
      }
    }
  });
  for (const boundary of ['start', 'end'] as const) {
    const frame = scenario.battle.simulationRange?.[`${boundary}Frame`];
    if (frame === undefined) continue;
    const kind = boundary === 'start' ? 'simulationStart' : 'simulationEnd';
    const ref = { kind, id: kind } as const;
    const key = timelineItemKey(ref);
    items.push({
      ref,
      key,
      frame,
      multiple: false,
      minimumFrame: boundary === 'end' ? (scenario.battle.simulationRange?.startFrame ?? 0) : 0,
      maximumFrame:
        boundary === 'start'
          ? (scenario.battle.simulationRange?.endFrame ?? scenario.battle.durationFrames)
          : scenario.battle.durationFrames,
      blocked: boundary === 'start' && scenario.inheritance !== undefined,
      moveAnchor: key,
    });
  }
  return new Map(items.map(item => [item.key, item]));
}

export interface TimelineMovePlan {
  readonly items: readonly TimelineItem[];
  readonly anchors: readonly TimelineItem[];
  readonly minimumDelta: number;
  readonly maximumDelta: number;
}
export function planTimelineItemMove(
  items: ReadonlyMap<string, TimelineItem>,
  keys: ReadonlySet<string>,
): TimelineMovePlan | null {
  const selected = [...keys].map(key => items.get(key));
  if (!selected.length || selected.some(item => !item)) return null;
  const anchorKeys = new Set(selected.map(item => item!.moveAnchor));
  const affected = [...items.values()].filter(item => anchorKeys.has(item.moveAnchor));
  const anchors = [...anchorKeys].map(key => items.get(key)!);
  if (
    affected.some(item => item.blocked) ||
    anchors.some(item => item.frame === undefined) ||
    (keys.size > 1 && selected.some(item => !item!.multiple))
  )
    return null;
  let minimumDelta = -Infinity;
  let maximumDelta = Infinity;
  for (const anchor of anchors) {
    minimumDelta = Math.max(minimumDelta, anchor.minimumFrame - anchor.frame!);
    maximumDelta = Math.min(maximumDelta, anchor.maximumFrame - anchor.frame!);
  }
  if (minimumDelta > maximumDelta) return null;
  return { items: affected, anchors, minimumDelta, maximumDelta };
}
export function moveTimelineItems(
  scenario: ScenarioDocument,
  plan: TimelineMovePlan,
  requestedDelta: number,
): { scenario: ScenarioDocument; delta: number } {
  if (!Number.isInteger(requestedDelta))
    throw new Error('Timeline movement requires integer frames');
  const delta = Math.max(plan.minimumDelta, Math.min(plan.maximumDelta, requestedDelta));
  if (!delta) return { scenario, delta };
  // 只改组首，每条受影响的轨道和标记列表各复制一次。
  const skills = new Map<string, number>();
  const tracks = new Set<TrackIndex>();
  const markers = new Map<string, number>();
  let next = scenario;
  for (const item of plan.anchors) {
    const frame = item.frame! + delta;
    const { kind, id } = item.ref;
    if (kind === 'skill') {
      skills.set(id, frame);
      tracks.add(item.trackIndex!);
    } else if (kind === 'simulationStart' || kind === 'simulationEnd') {
      next = setSimulationRangeBoundary(next, kind === 'simulationStart' ? 'start' : 'end', frame);
    } else markers.set(item.key, frame);
  }
  if (tracks.size) {
    next = { ...next, tracks: [...next.tracks] };
    for (const index of tracks) {
      const track = next.tracks[index]!;
      const skillCasts = track.skillCasts.map(cast => {
        const startFrame = skills.get(cast.id);
        return startFrame === undefined ? cast : { ...cast, placement: { startFrame } };
      });
      next.tracks[index] = { ...track, skillCasts };
    }
  }
  if (markers.size) {
    next = {
      ...next,
      markers: next.markers.map(marker => {
        if (marker.kind === 'enemyTargetSwitch') return marker;
        const frame = markers.get(timelineItemKey(marker));
        return frame === undefined ? marker : { ...marker, frame };
      }),
    };
  }
  assertScenarioEditAllowed(scenario, next, {});
  return { scenario: next, delta };
}
export function removeTimelineItems(
  scenario: ScenarioDocument,
  items: readonly TimelineItem[],
): ScenarioDocument {
  if (!items.length || items.some(item => item.blocked)) return scenario;
  // 一次删除整个技能集合，避免逐段重接连续组造成不同结果。
  const skills = new Set(items.filter(item => item.ref.kind === 'skill').map(item => item.ref.id));
  let next = removeSkillCasts(scenario, skills);
  const markers = new Set<string>();
  for (const { ref, key } of items) {
    if (ref.kind === 'simulationStart' || ref.kind === 'simulationEnd')
      next = clearSimulationRangeBoundary(next, ref.kind === 'simulationStart' ? 'start' : 'end');
    else if (ref.kind !== 'skill') markers.add(key);
  }
  if (markers.size) {
    next = {
      ...next,
      markers: next.markers.filter(
        marker => marker.kind === 'enemyTargetSwitch' || !markers.has(timelineItemKey(marker)),
      ),
    };
  }
  assertScenarioEditAllowed(scenario, next, {});
  return next;
}
