import type { TimelineSkillLibraryEntryViewModel } from './timelineEditorViewModel';

export interface TimelineSkillSegmentDisplay {
  readonly shortLabel?: string;
  readonly segmentName?: string;
  readonly icon?: string;
}

export interface LibraryCardSelection {
  readonly entryKey: string;
  readonly skillKey?: string;
}

export interface LibrarySegment {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly segmentName?: string;
  readonly selected: boolean;
}

export interface LibraryVariant {
  readonly entryKey: string;
  readonly label: string;
  readonly icon?: string;
  readonly recommended: boolean;
  readonly selected: boolean;
}

export interface TimelineSkillSegmentLabels {
  readonly heavyAttack: string;
  readonly battleSkill: string;
  readonly comboSkill: string;
  readonly ultimate: string;
  readonly formatName: (nameKey: string | undefined, baseName: string, short: boolean) => string;
}

/** 变种优先匹配同组的基础入口，独立成组时按操作类型匹配。 */
export function skillLibraryNameEntry(
  entry: TimelineSkillLibraryEntryViewModel,
  entries: readonly TimelineSkillLibraryEntryViewModel[],
): TimelineSkillLibraryEntryViewModel {
  if (entry.nameKey === undefined && entry.variantKey === undefined) {
    return entry;
  }
  const baseEntries = entries.filter(
    candidate =>
      candidate.operationType === entry.operationType &&
      candidate.nameKey === undefined &&
      candidate.variantKey === undefined,
  );
  return (
    baseEntries.find(candidate => candidate.skillGroupKey === entry.skillGroupKey) ??
    baseEntries[0] ??
    entry
  );
}

/** 技能库用操作键标段号，时间轴显示本地化的技能类型。 */
export function skillSegmentLabel(
  entry: TimelineSkillLibraryEntryViewModel,
  skillKey: string,
  labels: TimelineSkillSegmentLabels,
  mode: 'library' | 'timeline',
): string | null {
  if (entry.skills.length < 2) return null;
  const index = entry.skills.findIndex(skill => skill.skillKey === skillKey);
  if (index < 0) return null;
  const number = index + 1;
  const short = mode === 'library';
  switch (entry.operationType) {
    case 'basicAttack':
      return number === entry.skills.length ? labels.heavyAttack : `A${number}`;
    case 'battleSkill':
      return short ? `C${number}` : `${labels.battleSkill} ${number}`;
    case 'comboSkill':
      return short ? `E${number}` : `${labels.comboSkill} ${number}`;
    case 'ultimate':
      return short ? `U${number}` : `${labels.ultimate} ${number}`;
    default:
      return null;
  }
}

/** 段号先由操作序列确定，再套用入口的短名称模板。 */
export function timelineSkillBlockLabel(
  entry: TimelineSkillLibraryEntryViewModel,
  skillKey: string,
  labels: TimelineSkillSegmentLabels,
  fallbackLabel: string,
): string {
  const label = skillSegmentLabel(entry, skillKey, labels, 'timeline') ?? fallbackLabel;
  return labels.formatName(entry.nameKey, label, true);
}

/** 仅内存的显示反查：由已配置、可见的操作段构建，不能用于运行时路由。 */
export function indexSkillLibrarySegments(
  entries: readonly TimelineSkillLibraryEntryViewModel[],
): ReadonlyMap<string, readonly TimelineSkillLibraryEntryViewModel[]> {
  const index = new Map<string, TimelineSkillLibraryEntryViewModel[]>();
  for (const entry of entries) {
    for (const { skillKey } of entry.skills) {
      const matches = index.get(skillKey) ?? [];
      if (!matches.includes(entry)) matches.push(entry);
      index.set(skillKey, matches);
    }
  }
  return index;
}
