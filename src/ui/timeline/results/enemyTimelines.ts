import {
  selectMainEnemyTarget,
  type EnemyTargetSelection,
} from '../../../core/combat/enemies/enemyTargetSelection';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';

import {
  projectPoiseBrokenSegments,
  type PoiseSegment,
} from '../../../core/projection/poiseCurves';

interface EnemySegment {
  start: number;
  end: number;
  present: boolean;
  mainTarget: boolean;
}

export interface EnemyTimeline {
  segments: EnemySegment[];
  death?: number;
  broken: readonly PoiseSegment[];
}

/** 在出生、进出场和手动切换目标的帧结算选敌。每个敌人只在自身状态变化时另起一段。 */
export function projectEnemyTimelines(
  entries: readonly CombatReceiptEntry[],
  selection: EnemyTargetSelection,
  startFrame: number,
  endFrame: number,
) {
  const rows = new Map<string, EnemyTimeline & { entries: CombatReceiptEntry[] }>();
  for (const id of selection.order) rows.set(id, { segments: [], entries: [], broken: [] });
  const events: CombatReceiptEntry[] = [];
  for (const entry of entries) {
    const row = entry.targetId !== undefined && rows.get(entry.targetId);
    if (!row) continue;
    row.entries.push(entry);
    if (entry.event === 'EnemyLifecycleChanged') events.push(entry);
  }
  for (const [id, row] of rows) row.broken = projectPoiseBrokenSegments(row.entries, endFrame, id);
  events.sort((a, b) => a.frame - b.frame || a.sequence - b.sequence);
  const boundaries = [
    ...new Set([
      startFrame,
      endFrame,
      ...events.map(entry => entry.frame),
      ...selection.switches.map(marker => marker.frame),
    ]),
  ]
    .filter(frame => frame >= startFrame && frame <= endFrame)
    .sort((a, b) => a - b);
  const alive = new Map<string, boolean>();
  let cursor = 0;
  for (const [index, start] of boundaries.entries()) {
    while (cursor < events.length && events[cursor]!.frame <= start) {
      const event = events[cursor++]!;
      const id = event.targetId!;
      const row = rows.get(id)!;
      if (event.data?.current === 'dead') {
        row.death = event.frame;
        alive.delete(id);
      } else if (row.death === undefined) alive.set(id, event.data?.current === 'present');
    }
    const end = boundaries[index + 1];
    if (end === undefined) break;
    const target = selectMainEnemyTarget(selection, start, id => alive.get(id) === true);
    for (const [id, present] of alive) {
      const { segments } = rows.get(id)!;
      const mainTarget = target === id;
      const previous = segments.at(-1);
      if (previous && previous.present === present && previous.mainTarget === mainTarget)
        previous.end = end;
      else segments.push({ start, end, present, mainTarget });
    }
  }
  return rows;
}
