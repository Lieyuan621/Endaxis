import { selectTimelineAction, type TimelineActionSelection } from './timelineActionSelection';
import { timelineItemKey, type TimelineItem } from './timelineItems';

// 活动轨道决定新动作的位置。选中整轨、连线、技能库条目或时间轴对象彼此互斥。
export type TimelineFocus =
  | { readonly kind: 'track' }
  | { readonly kind: 'connection'; readonly id: string }
  | { readonly kind: 'library'; readonly entryKey: string; readonly skillKey?: string }
  | { readonly kind: 'items'; readonly selection: TimelineActionSelection }
  | null;

export function selectedCastItems(castIds: readonly string[]): TimelineActionSelection {
  const keys = castIds.map(id => timelineItemKey({ kind: 'skill', id }));
  return { selectedIds: new Set(keys), primaryId: keys[0] ?? null };
}

export function selectTimelineItem(
  selection: TimelineActionSelection,
  item: TimelineItem,
  additive = false,
  preserve = false,
): TimelineActionSelection {
  if (preserve && selection.selectedIds.has(item.key)) return { ...selection, primaryId: item.key };
  return selectTimelineAction(selection, item.key, additive && item.multiple);
}
/** 范围选择只包含轨道上的可多选输入，不包含全局边界或模拟投影。 */
export function selectTimelineItemRange(
  items: ReadonlyMap<string, TimelineItem>,
  scope: 'group' | 'track' | 'all',
  anchor?: TimelineItem,
  trackIndex = anchor?.trackIndex,
): TimelineActionSelection {
  const selectedIds = new Set(
    [...items.values()]
      .filter(item => {
        if (!item.multiple || item.trackIndex === undefined) return false;
        if (scope === 'all') return true;
        if (item.trackIndex !== trackIndex) return false;
        return scope === 'track' || item.moveAnchor === anchor?.moveAnchor;
      })
      .map(item => item.key),
  );
  return {
    selectedIds,
    primaryId:
      anchor && selectedIds.has(anchor.key)
        ? anchor.key
        : (selectedIds.values().next().value ?? null),
  };
}

export function selectedTimelineSkills(
  selection: TimelineActionSelection,
  items: ReadonlyMap<string, TimelineItem>,
): TimelineActionSelection {
  const skills = [...selection.selectedIds].flatMap(key => {
    const item = items.get(key);
    return item?.ref.kind === 'skill' ? [item.ref.id] : [];
  });
  const primary = selection.primaryId === null ? undefined : items.get(selection.primaryId);
  return {
    selectedIds: new Set(skills),
    primaryId: primary?.ref.kind === 'skill' ? primary.ref.id : null,
  };
}
export function reconcileTimelineItems(
  selection: TimelineActionSelection,
  items: ReadonlyMap<string, TimelineItem>,
): TimelineActionSelection {
  const selectedIds = new Set([...selection.selectedIds].filter(key => items.has(key)));
  if (selectedIds.size === selection.selectedIds.size) return selection;
  return {
    selectedIds,
    primaryId:
      selection.primaryId !== null && selectedIds.has(selection.primaryId)
        ? selection.primaryId
        : (selectedIds.values().next().value ?? null),
  };
}
