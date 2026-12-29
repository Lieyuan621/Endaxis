import type { OperationType } from '../../../core/game-data/operatorDefinition';
import type { TrackGearSlot } from '../../../core/project/trackEquipment';
import type { TimelineSkillWindow } from '../timelineSkillWindows';
import { PROJECT_FPS, type TrackIndex } from '../../../core/project/schema';
import type { BuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import type { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';
import type { HitDamageReceipt } from '../../../core/projection/hitEffectProjection';
import type { TimelineHitOccurrence } from '../results/timelineHitEffects';
import { layoutEnemyStatusRows } from '../results/enemyStatusRows';
import { isRegularEnemyTimelineBuff } from '../../../core/projection/enemyStatusVisibility';

export const PX_PER_SECOND = 50;
export const PX_PER_FRAME = PX_PER_SECOND / PROJECT_FPS;

export function formatMobileSeconds(frame: number): string {
  const seconds = frame / PROJECT_FPS;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
}

export type MobileDurationBar = {
  id: string;
  startFrame: number;
  endFrame: number;
  lane: number;
} & ({ kind: 'effect'; color: string } | { kind: 'cooldown' });

export interface MobileCast {
  id: string;
  label: string;
  shortLabel?: string;
  segmentName?: string;
  icon?: string;
  startFrame: number;
  visualStartFrame: number;
  durationFrames: number;
  color: string;
  operationType: OperationType | null;
  disabled: boolean;
  locked: boolean;
  combatBadges: readonly { id: string; icon: string; title: string; layers: number }[];
  durationBars: readonly MobileDurationBar[];
}

export function mobileSkillLabel({
  label,
  segmentName,
}: Pick<MobileCast, 'label' | 'segmentName'>): string {
  return segmentName ? `${label} · ${segmentName}` : label;
}

export interface MobileTrack {
  index: TrackIndex;
  name: string;
  avatar: string | null;
  operatorLevel: number | null;
  operatorPotential: number | null;
  setBonus: string;
  weapon: { name: string; icon: string | null; level: number } | null;
  gears: readonly {
    slot: TrackGearSlot;
    name: string;
    icon: string | null;
  }[];
  casts: readonly MobileCast[];
}

export interface MobileCastDamage {
  hitMarkers: readonly { hitId: string; frame: number; executionFrame?: number; damage: number }[];
  effectHits: readonly { sequence: number; frame: number; damage: number }[];
}

interface MobileStatus {
  segment: BuffTimelineSegment;
  icon: string;
}

const MOBILE_STATUS_BAR_COLORS: Readonly<Record<string, string>> = {
  Fire: '#f5222d',
  Pulse: '#ffec3d',
  Cryst: '#1890ff',
  Natural: '#52c41a',
  Physical: '#d9d9d9',
};

function duration(segment: BuffTimelineSegment): number {
  return (segment.durationEndFrame ?? segment.endFrame) - segment.startFrame;
}

/** 没有明确施放身份的状态沿用两帧容差，取最后开始的同源技能。 */
function nearbyCast(casts: ReadonlyMap<string, TimelineSkillWindow>, segment: BuffTimelineSegment) {
  if (segment.sourceId === undefined) return;
  let found: TimelineSkillWindow | undefined;
  for (const cast of casts.values()) {
    if (
      cast.operatorId === segment.sourceId &&
      segment.startFrame >= cast.startFrame - 2 &&
      segment.startFrame <= cast.endFrame + 2 &&
      (!found || cast.startFrame > found.startFrame)
    )
      found = cast;
  }
  return found;
}

export function groupMobileStatuses(input: {
  casts: ReadonlyMap<string, TimelineSkillWindow>;
  enemyId: string;
  origins: CombatObjectOrigins;
  buffs: readonly BuffTimelineSegment[];
  physical: readonly BuffTimelineSegment[];
  attachments: ReadonlySet<string>;
  iconOf: (segment: BuffTimelineSegment) => string | null | undefined;
}) {
  const { casts, enemyId, origins, buffs, physical, attachments, iconOf } = input;
  const grouped = new Map<string, Map<string, MobileStatus>>();
  function collect(segment: BuffTimelineSegment) {
    const icon = iconOf(segment);
    if (icon == null) return;
    const castId =
      segment.startSequence === undefined
        ? undefined
        : origins.receipt(segment.startSequence)?.data?.castId;
    const cast =
      (typeof castId === 'string' ? casts.get(castId) : undefined) ??
      casts.get(segment.sourceActionId ?? '') ??
      nearbyCast(casts, segment);
    if (!cast) return;
    let badges = grouped.get(cast.id);
    if (!badges) {
      badges = new Map();
      grouped.set(cast.id, badges);
    }
    const previous = badges.get(segment.buffId);
    if (!previous || duration(segment) > duration(previous.segment))
      badges.set(segment.buffId, { segment, icon });
  }
  for (const buff of buffs) {
    if (
      buff.targetId === enemyId &&
      isRegularEnemyTimelineBuff(buff) &&
      (attachments.has(buff.buffId) || buff.iconStyleInSquad === 'SpellAbnormal')
    )
      collect(buff);
  }
  const selected = physical.filter(status => status.targetId === enemyId);
  const { hiddenIcons } = layoutEnemyStatusRows(selected, [], attachments);
  for (const status of selected) if (!hiddenIcons.has(status)) collect(status);
  return new Map(
    [...grouped].map(([id, badges]) => [
      id,
      [...badges.values()].sort((a, b) => a.segment.startFrame - b.segment.startFrame),
    ]),
  );
}

/** 附着只显示图标。冷却紧接最后一条实际可见的异常持续条。 */
export function mobileDurationBars(
  statuses: readonly MobileStatus[],
  attachments: ReadonlySet<string>,
  offset: number,
  cooldowns: readonly { startFrame: number; endFrame: number }[] = [],
): MobileCast['durationBars'] {
  const bars: MobileDurationBar[] = [];
  for (const { segment } of statuses) {
    if (attachments.has(segment.buffId) || duration(segment) <= 0) continue;
    bars.push({
      id: `effect-${segment.buffId}`,
      kind: 'effect',
      startFrame: segment.startFrame,
      endFrame: segment.durationEndFrame ?? segment.endFrame,
      lane: bars.length,
      color: MOBILE_STATUS_BAR_COLORS[segment.abnormalColorType ?? ''] ?? '#8c8c8c',
    });
  }
  const lane = bars.length;
  for (const [i, bar] of cooldowns.entries()) {
    bars.push({
      id: `cooldown-${i}`,
      kind: 'cooldown',
      startFrame: bar.startFrame + offset,
      endFrame: bar.endFrame + offset,
      lane,
    });
  }
  return bars;
}

/** 同一判定点可以同时触发独立伤害，单独保留其回执序号供详情定位。 */
export function mobileCastDamage(
  castId: string,
  targetId: string | undefined,
  hits: readonly TimelineHitOccurrence[],
  skillDamages: readonly HitDamageReceipt[],
  standalone: readonly HitDamageReceipt[],
): MobileCastDamage {
  const hitMarkers = hits.map(({ hitId, frame, label }) => ({
    hitId,
    frame,
    executionFrame: frame,
    damage: label.damage.reduce((sum, d) => sum + d.value, 0),
  }));
  const keys = new Set(hitMarkers.map(hit => `${hit.hitId}:${hit.frame}`));
  const selected = (hit: HitDamageReceipt) =>
    hit.castId === castId && (targetId === undefined || hit.targetId === targetId);
  const effectHits = [
    ...standalone.filter(selected),
    ...skillDamages.filter(hit => selected(hit) && !keys.has(`${hit.hitId}:${hit.frame}`)),
  ]
    .sort((a, b) => a.sequence - b.sequence)
    .map(({ sequence, frame, value }) => ({ sequence, frame, damage: value }));
  return { hitMarkers, effectHits };
}
