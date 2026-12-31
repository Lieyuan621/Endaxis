/**
 * 复制、粘贴时间轴混合选区，使用一个时间原点。技能内部连线与接续关系随复制一起重建。
 * 剪贴板属于编辑器临时状态；粘贴为所有对象和连线重新分配文档 ID。
 */
import type {
  ConnectionDocument,
  ConnectionEndpoint,
  ScenarioDocument,
  SkillCastDocument,
  TrackIndex,
} from '../../../core/project/schema';
import {
  appendScenarioMarkers,
  hasOperatorOwner,
  markerSupportsPreparation,
} from '../../../core/project/scenarioMarkers';
import type { TimelineDocumentIdAllocator } from '../../../application/editor/projectDocumentIdAllocator';
import {
  clipboardSource,
  clipboardTrackDestinations,
  copyHitOverrides,
  pasteHitOverrides,
  type ClipboardSource,
} from './hitOverrideClipboard';
import {
  cloneTimelineDocument,
  instantiateTimelinePoint,
  minimumEditableTimelineInputFrame,
  type TimelineItem,
  type TimelineItemRef,
  type TimelinePointCopy,
} from './timelineItems';

interface ClipboardCast {
  readonly trackIndex: TrackIndex;
  readonly cast: SkillCastDocument;
}

export interface TimelineActionClipboard {
  readonly source: ClipboardSource;
  readonly hitOverrides?: ReturnType<typeof copyHitOverrides>;
  readonly originFrame: number;
  readonly casts: readonly ClipboardCast[];
  readonly connections: readonly ConnectionDocument[];
  readonly points?: readonly TimelinePointCopy[];
}

export interface PasteTimelineActionsResult {
  readonly skippedHitOverrides?: number;
  readonly rejection?: 'unmatchedTracks' | 'insufficientSpace';
  readonly scenario: ScenarioDocument;
  readonly skillCastIds: readonly string[];
  readonly itemRefs: readonly TimelineItemRef[];
}

export function canCopyTimelineItems(items: readonly TimelineItem[]): boolean {
  return (
    items.length > 0 && items.every(item => item.ref.kind === 'skill' || item.point !== undefined)
  );
}

/** 混合选区使用同一原点。技能内部连接仍由技能复制规则处理。 */
export function copyTimelineItems(
  scenario: ScenarioDocument,
  items: readonly TimelineItem[],
  starts: ReadonlyMap<string, number>,
): TimelineActionClipboard | null {
  if (!canCopyTimelineItems(items)) return null;
  const ids = new Set<string>();
  const points: TimelinePointCopy[] = [];
  let originFrame = Infinity;
  for (const { ref, point, trackIndex } of items) {
    if (point) {
      points.push({
        marker: cloneTimelineDocument(point),
        trackIndex,
      });
      originFrame = Math.min(originFrame, point.frame);
    } else ids.add(ref.id);
  }
  const skills = ids.size ? copyTimelineActions(scenario, ids, starts) : null;
  return {
    casts: skills?.casts ?? [],
    source: skills?.source ?? clipboardSource(scenario),
    hitOverrides: skills?.hitOverrides,
    connections: skills?.connections ?? [],
    points,
    originFrame: Math.min(skills?.originFrame ?? Infinity, originFrame),
  };
}

export function copyTimelineActions(
  scenario: ScenarioDocument,
  selectedIds: ReadonlySet<string>,
  resolvedStartFrames?: ReadonlyMap<string, number>,
): TimelineActionClipboard | null {
  const casts = scenario.tracks.flatMap((track, trackIndex) =>
    track === null
      ? []
      : track.skillCasts
          .filter(cast => selectedIds.has(cast.id))
          .map(cast => ({
            trackIndex: trackIndex as TrackIndex,
            cast: cloneTimelineDocument(cast),
          })),
  );
  if (casts.length === 0) return null;

  const copiedIds = new Set(casts.map(entry => entry.cast.id));

  let originFrame = Infinity;
  for (const { cast } of casts) {
    const previous = cast.placement.afterCastId;
    if (previous === undefined) {
      originFrame = Math.min(originFrame, cast.placement.startFrame);
      continue;
    }
    if (copiedIds.has(previous)) continue;
    const startFrame = resolvedStartFrames?.get(cast.id);
    if (startFrame === undefined || !Number.isInteger(startFrame))
      throw new Error(
        `resolved integer start frame is required to copy '${cast.id}' without its predecessor`,
      );
    // 只有显式复制的边界才物化；完整复制的链保持相对关系，也不修改原存档。
    cast.placement = { startFrame };
    originFrame = Math.min(originFrame, startFrame);
  }
  return {
    originFrame,
    casts,
    source: clipboardSource(scenario),
    hitOverrides: copyHitOverrides(scenario, copiedIds),
    connections: scenario.connections
      .filter(
        connection =>
          copiedIds.has(connection.from.skillCastId) && copiedIds.has(connection.to.skillCastId),
      )
      .map(cloneTimelineDocument),
  };
}

function remapEndpoint(
  endpoint: ConnectionEndpoint,
  castIds: ReadonlyMap<string, string>,
): ConnectionEndpoint | null {
  const skillCastId = castIds.get(endpoint.skillCastId);
  if (skillCastId === undefined) return null;
  return { ...endpoint, skillCastId };
}

export function pasteTimelineActions(
  scenario: ScenarioDocument,
  clipboard: TimelineActionClipboard,
  startFrame: number,
  ids: TimelineDocumentIdAllocator,
): PasteTimelineActionsResult {
  if (!Number.isInteger(startFrame) || startFrame < -scenario.battle.prepFrames) {
    throw new RangeError('startFrame must be an integer within the visible timeline');
  }
  if (clipboard.casts.length === 0 && !clipboard.points?.length)
    return { scenario, skillCastIds: [], itemRefs: [] };
  const destinations = clipboardTrackDestinations(scenario, clipboard.source);
  // 旧存档里的空槽位标记没有轨道 ID，只能粘回同一方案中仍为空的原槽位。
  if (scenario.id === clipboard.source.scenarioId) {
    for (const { marker } of clipboard.points ?? []) {
      if (!hasOperatorOwner(marker) || marker.owner.scope !== 'emptySlot') continue;
      const { trackIndex } = marker.owner;
      if (scenario.tracks[trackIndex] === null) destinations.set(trackIndex, trackIndex);
    }
  }
  if (
    clipboard.casts.some(entry => !destinations.has(entry.trackIndex)) ||
    clipboard.points?.some(
      point => point.trackIndex !== undefined && !destinations.has(point.trackIndex),
    )
  ) {
    return { scenario, skillCastIds: [], itemRefs: [], rejection: 'unmatchedTracks' };
  }
  let minimum = minimumEditableTimelineInputFrame(scenario);
  let lastFrame = clipboard.originFrame;
  for (const { cast } of clipboard.casts)
    lastFrame = Math.max(lastFrame, cast.placement.startFrame ?? lastFrame);
  for (const { marker } of clipboard.points ?? []) {
    if (!markerSupportsPreparation(marker.kind))
      minimum = Math.max(minimum, clipboard.originFrame - marker.frame);
    lastFrame = Math.max(lastFrame, marker.frame);
  }
  const maximum = scenario.battle.durationFrames - (lastFrame - clipboard.originFrame);
  if (maximum < minimum)
    return { scenario, skillCastIds: [], itemRefs: [], rejection: 'insufficientSpace' };
  startFrame = Math.max(minimum, Math.min(maximum, startFrame));

  const castIds = new Map<string, string>();
  for (const entry of clipboard.casts) {
    castIds.set(entry.cast.id, ids.allocate('skillCast'));
  }

  const tracks: ScenarioDocument['tracks'] = clipboard.casts.length
    ? [...scenario.tracks]
    : scenario.tracks;
  const createdIds: string[] = [];
  for (const entry of clipboard.casts) {
    const destination = destinations.get(entry.trackIndex)!;
    const track = tracks[destination];
    if (track === null) throw new Error(`track ${entry.trackIndex} is empty`);
    const skillCastId = castIds.get(entry.cast.id)!;
    let placement: SkillCastDocument['placement'];
    if (entry.cast.placement.afterCastId === undefined) {
      placement = {
        startFrame: startFrame + entry.cast.placement.startFrame - clipboard.originFrame,
      };
    } else {
      const previous = castIds.get(entry.cast.placement.afterCastId);
      if (previous === undefined)
        throw new Error('clipboard predecessor is outside the copied selection');
      placement = { afterCastId: previous };
    }
    const cast: SkillCastDocument = {
      ...cloneTimelineDocument(entry.cast),
      id: skillCastId,
      placement,
    };
    // 每个目标轨道只复制一次，原文档仍可用于撤销。
    if (track === scenario.tracks[destination])
      tracks[destination] = { ...track, skillCasts: [...track.skillCasts] };
    tracks[destination]!.skillCasts.push(cast);
    createdIds.push(skillCastId);
  }

  const connections = clipboard.connections.length
    ? [...scenario.connections]
    : scenario.connections;
  for (const connection of clipboard.connections) {
    const from = remapEndpoint(connection.from, castIds);
    const to = remapEndpoint(connection.to, castIds);
    if (from === null || to === null) continue;
    connections.push({ ...connection, id: ids.allocate('connection'), from, to });
  }
  const pasted = { ...scenario, tracks, connections };
  const itemRefs: TimelineItemRef[] = createdIds.map(id => ({ kind: 'skill', id }));
  const markers = (clipboard.points ?? []).map(point => {
    const id = ids.allocate(point.marker.kind);
    itemRefs.push({ kind: point.marker.kind, id });
    return instantiateTimelinePoint(
      pasted,
      point,
      id,
      startFrame + (point.marker.frame - clipboard.originFrame),
      point.trackIndex === undefined ? undefined : destinations.get(point.trackIndex),
    );
  });
  const next = appendScenarioMarkers(pasted, markers);
  const mapped =
    clipboard.hitOverrides &&
    pasteHitOverrides(next, clipboard.source, clipboard.hitOverrides, castIds, destinations);
  return {
    scenario: mapped?.scenario ?? next,
    skillCastIds: createdIds,
    itemRefs,
    ...(mapped?.skipped ? { skippedHitOverrides: mapped.skipped } : {}),
  };
}
