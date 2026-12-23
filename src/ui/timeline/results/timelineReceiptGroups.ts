import type { CombatReceiptView } from '../../../core/combat/receipt/combatReceiptHistory';
import {
  TimelinePreview,
  type TimelineSimulationRun,
} from '../../../application/simulation/timelinePreview';
import {
  groupTimelineReceipts,
  type TimelineReceiptGroups,
} from '../../../core/projection/timelineReceipts';

type Source = TimelineSimulationRun['receiptHistory'];
const groupsByHistory = new WeakMap<CombatReceiptView, TimelineReceiptGroups>();
const empty = groupTimelineReceipts([]);

export function timelineEntries(history?: Source) {
  return history instanceof TimelinePreview ? history.rows : (history?.toArray() ?? []);
}

export function timelineReceiptGroups(history?: Source) {
  if (!history) return empty;
  if (history instanceof TimelinePreview) return history.groups;
  let groups = groupsByHistory.get(history);
  if (!groups) {
    groups = groupTimelineReceipts(history.toArray());
    groupsByHistory.set(history, groups);
  }
  return groups;
}
