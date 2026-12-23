import type { CombatReceiptEntry } from '@/core/combat/receipt/combatReceipt';
import type { ScenarioSimulationRun } from '@/application/simulation/editorSimulation';
import { PROJECT_FPS, type ScenarioDocument } from '@/core/project/schema';
import { markersOfKind } from '@/core/project/scenarioMarkers';
import {
  resolveSkillCastStartFrames,
  trackSkillCastChains,
} from '@/core/project/skillCastPlacement';
import { projectComboWindowTimelineViz } from '@/core/projection/comboWindowTimelineViz';
import type { ResourceCurvePoint } from '@/core/projection/resourceCurves';
import { projectSkillCastTiming } from '@/core/projection/timelineDisplayTime';
import type {
  TimelineSkillCastViewModel,
  TimelineTrackViewModel,
} from '../timelineEditorViewModel';
import { projectHudSpCosts } from './hudCueProjection';

type HudTrack = { id: string; slot: number; name: string; avatar?: string };
type HudAction = {
  id: string;
  trackId: string;
  type: string;
  name: string;
  startMs: number;
  endMs: number;
  icon?: string;
  heavyAttack?: boolean;
  spCost?: number;
  actionLabel?: string;
  element?: string;
};
type HudResourceCurve = { max: number; points: { timeMs: number; value: number }[] };
type HudComboWindow = { trackId: string; startMs: number; endMs: number };

/** 打包之前，avatar 和 icon 指向编辑器本地资源；打包时改写为 ZIP 条目名。 */
export interface HudPlanDraft {
  kind: 'EndaxisHudPlan';
  schemaVersion: 1;
  name: string;
  startMs: number;
  endMs: number;
  tracks: HudTrack[];
  actions: HudAction[];
  resources: {
    skillPoints?: HudResourceCurve;
    ultimateEnergy: (HudResourceCurve & { trackId: string })[];
    comboWindows: HudComboWindow[];
  };
}

interface HudPresentation {
  track: (track: TimelineTrackViewModel) => Pick<HudTrack, 'name' | 'avatar'>;
  action: (
    cast: TimelineSkillCastViewModel,
    track: TimelineTrackViewModel,
  ) => Pick<HudAction, 'name' | 'icon' | 'actionLabel' | 'element'>;
  switchName: string;
}

const toMs = (frame: number) => Math.round((frame * 1000) / PROJECT_FPS);

export const HUD_TEXT_LIMIT = 512;

function hudText(value: string, fallback: string): string {
  const text = value.trim().replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
  return text.slice(0, HUD_TEXT_LIMIT).replace(/[\uD800-\uDBFF]$/u, '') || fallback;
}

export function buildHudPlan(
  scenario: ScenarioDocument,
  viewTracks: readonly TimelineTrackViewModel[],
  run: Pick<ScenarioSimulationRun, 'frame' | 'resourceCurves'> & {
    readonly rows: readonly CombatReceiptEntry[];
  },
  presentation: HudPresentation,
): HudPlanDraft {
  const endFrame = run.frame;
  const tracks: HudTrack[] = [];
  const actions: HudAction[] = [];
  const { placements: starts, durations, interruptions } = projectSkillCastTiming(run.rows);
  const costs = projectHudSpCosts(run.rows);

  // 模拟在同帧先切人，并且只采用最后一条手动标记。
  const switches = new Map(
    markersOfKind(scenario, 'controlSwitch').map(marker => [marker.frame, marker]),
  );
  const occupiedTrackIds = new Set(
    viewTracks.flatMap(track =>
      track.operatorInstanceId && track.operatorSlug ? [track.operatorInstanceId] : [],
    ),
  );
  for (const { id, frame, owner } of switches.values()) {
    if (frame > endFrame || owner.scope !== 'operator' || !occupiedTrackIds.has(owner.trackId))
      continue;
    const timeMs = toMs(frame);
    actions.push({
      id: `switch:${id}`,
      trackId: owner.trackId,
      type: 'switch',
      name: hudText(presentation.switchName, 'Switch'),
      startMs: timeMs,
      endMs: timeMs,
    });
  }

  for (const track of viewTracks) {
    if (!track.operatorInstanceId || !track.operatorSlug) continue;
    const trackId = track.operatorInstanceId;
    const { name, avatar } = presentation.track(track);
    tracks.push({
      id: trackId,
      slot: track.trackIndex + 1,
      name: hudText(name, `#${track.trackIndex + 1}`),
      avatar,
    });
    const definitions = new Map(track.skillCasts.map(cast => [cast.id, cast.durationFrames]));
    const resolvedStarts = resolveSkillCastStartFrames(
      trackSkillCastChains(scenario.tracks[track.trackIndex]),
      cast => durations.get(cast.id) ?? definitions.get(cast.id) ?? 0,
      starts,
    );
    for (const cast of track.skillCasts) {
      if (cast.disabled) continue;
      const start = resolvedStarts.get(cast.id) ?? starts.get(cast.id) ?? cast.startFrame;
      if (start > endFrame) continue;
      const end = Math.max(
        start,
        Math.min(
          endFrame,
          start + (durations.get(cast.id) ?? cast.durationFrames),
          interruptions.get(cast.id) ?? endFrame,
        ),
      );
      const source = cast.source;
      const operation =
        cast.operationType ?? (source.kind === 'custom' ? source.actionType : 'other');
      const heavyAttack =
        operation === 'basicAttack' &&
        source.kind === 'operatorSkill' &&
        track.skillLibrary.some(
          entry =>
            entry.skillGroupKey === source.skillGroupKey &&
            entry.skills.length > 1 &&
            entry.skills.at(-1)?.skillKey === source.skillKey,
        );
      const type = operation === 'plungingAttack' ? 'dive' : hudText(operation, 'other');
      const { name, icon, actionLabel, element } = presentation.action(cast, track);
      actions.push({
        id: `cast:${cast.id}`,
        trackId,
        type,
        name: hudText(name, type),
        icon,
        startMs: toMs(start),
        endMs: toMs(end),
        ...(heavyAttack ? { heavyAttack } : {}),
        spCost: costs.get(cast.id),
        actionLabel: actionLabel === undefined ? undefined : hudText(actionLabel, type),
        element: element === undefined ? undefined : hudText(element, 'physical'),
      });
    }
  }
  actions.sort((left, right) => left.startMs - right.startMs);

  const { sp, ultimateEnergy } = run.resourceCurves;
  const startMs = Math.min(0, actions[0]?.startMs ?? 0, toMs(sp.points[0]?.frame ?? 0));
  const points = (items: readonly ResourceCurvePoint[]) =>
    items
      .filter(item => item.frame <= endFrame && toMs(item.frame) >= startMs)
      .map(item => ({ timeMs: toMs(item.frame), value: item.value }));
  const windows = new Map<number, HudComboWindow>();
  for (const segment of projectComboWindowTimelineViz(run.rows, endFrame)) {
    if (!occupiedTrackIds.has(segment.operatorId) || segment.startFrame > endFrame) continue;
    const start = Math.max(startMs, toMs(segment.startFrame));
    const end = Math.min(toMs(endFrame), toMs(segment.endFrame));
    if (end < start) continue;
    const window = windows.get(segment.sequence);
    if (window) {
      window.startMs = Math.min(window.startMs, start);
      window.endMs = Math.max(window.endMs, end);
    } else {
      windows.set(segment.sequence, { trackId: segment.operatorId, startMs: start, endMs: end });
    }
  }
  return {
    kind: 'EndaxisHudPlan',
    schemaVersion: 1,
    name: hudText(scenario.name, 'Endaxis HUD'),
    startMs,
    endMs: toMs(endFrame),
    tracks,
    actions,
    resources: {
      ...(sp.maxValue > 0 ? { skillPoints: { max: sp.maxValue, points: points(sp.points) } } : {}),
      ultimateEnergy: ultimateEnergy.flatMap(curve =>
        curve.maxValue > 0 && occupiedTrackIds.has(curve.operatorId)
          ? [{ trackId: curve.operatorId, max: curve.maxValue, points: points(curve.points) }]
          : [],
      ),
      comboWindows: [...windows.values()],
    },
  };
}
