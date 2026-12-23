import type { BuffDisplayName } from './buffDisplayName';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { enemyDamageValue, stringData } from '../../../core/projection/receiptFields';
import type { TimelineSimulationRun } from '../../../application/simulation/timelinePreview';

/** 手工刷新日志的完整单元：回执不能脱离它对应的技能/来源标签更新。 */
export interface TimelineBattleLogSnapshot {
  readonly history: TimelineSimulationRun['receiptHistory'];
  /** 只本地化已捕获的来源事实，不读取当前编辑文档或定义库。 */
  readonly resolveCastOwners: () => readonly TimelineBattleLogCastOwner[];
  /** 发布时捕获的 Buff 展示键；未配置的 Buff 在普通日志中回退到稳定 ID。 */
  readonly buffDisplayNameKeys?: ReadonlyMap<string, BuffDisplayName>;
}

export interface TimelineBattleLogCastOwner {
  readonly castId: string;
  readonly label: string;
  readonly operatorLabel: string;
  readonly sourceId: string | null;
  /** 仅来自已发布技能定义，供日志把同一技能的内部 ID 显示为名称。 */
  readonly skillId?: string;
  readonly color?: string;
}

export interface TimelineBattleLogGroup {
  readonly key: string;
  readonly kind: 'cast' | 'operator' | 'runtime';
  readonly label: string;
  readonly secondaryLabel: string;
  readonly entries: readonly CombatReceiptEntry[];
  readonly firstFrame: number;
  readonly lastFrame: number;
  readonly damage: number;
  /** 已发布技能块的颜色；无技能归属的事件保持中性色。 */
  readonly accentColor?: string;
  /** 仅显式归属到技能块时存在，用于日志定位；角色级和运行时分组保持 null。 */
  readonly castId: string | null;
}

function isAutoRecovery(entry: CombatReceiptEntry): boolean {
  return entry.event === 'SpChanged' && entry.data?.source === 'autoRecovery';
}

/** 只在面板打开或手动刷新快照时统计，输入关键词后才逐项生成搜索文本。 */
export function indexTimelineBattleLog(entries: readonly CombatReceiptEntry[]) {
  const events = new Set<string>();
  let hiddenAutoRecoveryCount = 0;
  for (const entry of entries) {
    events.add(entry.event);
    if (isAutoRecovery(entry)) hiddenAutoRecoveryCount++;
  }

  // 大型回执中可能包含完整的伤害计算过程。限制快照持有的文本量，超出部分照常搜索。
  const text: string[] = [];
  let remaining = 8 * 1024 * 1024;
  function searchable(index: number, entry: CombatReceiptEntry): string {
    const cached = text[index];
    if (cached !== undefined) return cached;
    const value = JSON.stringify(entry).toLocaleLowerCase();
    if (value.length <= remaining) {
      text[index] = value;
      remaining -= value.length;
    }
    return value;
  }

  function filter(
    allowed: ReadonlySet<string>,
    keyword: string,
    debug: boolean,
    limit: number | 'all',
  ) {
    const matched: CombatReceiptEntry[] = [];
    if (!allowed.size) return matched;
    const query = keyword.trim().toLocaleLowerCase();
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index]!;
      if (!allowed.has(entry.event) || (!debug && isAutoRecovery(entry))) continue;
      if (query && !searchable(index, entry).includes(query)) continue;
      matched.push(entry);
      if (matched.length === limit) break;
    }
    return matched.reverse();
  }

  return { availableEvents: [...events].sort(), hiddenAutoRecoveryCount, filter };
}

export function indexTimelineBattleLogSources(owners: readonly TimelineBattleLogCastOwner[]) {
  const ownerByCast = new Map<string, TimelineBattleLogCastOwner>();
  const ownerBySource = new Map<string, TimelineBattleLogCastOwner>();
  const skillLabels = new Map<string, Map<string | undefined, string | null>>();
  for (const owner of owners) {
    ownerByCast.set(owner.castId, owner);
    if (owner.sourceId !== null && !ownerBySource.has(owner.sourceId))
      ownerBySource.set(owner.sourceId, owner);
    if (owner.skillId === undefined) continue;
    let labels = skillLabels.get(owner.skillId);
    if (!labels) skillLabels.set(owner.skillId, (labels = new Map()));
    // 无来源时仅显示在所有干员间无歧义的名称。同一技能的不同施放也可能异名。
    for (const key of owner.sourceId === null ? [undefined] : [undefined, owner.sourceId]) {
      const previous = labels.get(key);
      labels.set(key, previous === undefined || previous === owner.label ? owner.label : null);
    }
  }

  function castOwner(entry: CombatReceiptEntry) {
    const castId = stringData(entry.data, 'castId');
    return castId === undefined ? undefined : ownerByCast.get(castId);
  }

  function skillLabel(id: string, entry: CombatReceiptEntry) {
    const owner = castOwner(entry);
    if (owner?.skillId === id) return owner.label;
    return skillLabels.get(id)?.get(entry.sourceId) ?? null;
  }

  return { ownerBySource, castOwner, skillLabel };
}

/**
 * 只用回执中明确冻结的 castId/sourceId 归属事件。没有身份的事件按类型独立成组，
 * 不采用“最近释放技能”启发式，以免能力实体、Buff 和延迟事件被错归给别的技能块。
 */
export function projectTimelineBattleLogGroups(
  entries: readonly CombatReceiptEntry[],
  { castOwner, ownerBySource }: ReturnType<typeof indexTimelineBattleLogSources>,
): readonly TimelineBattleLogGroup[] {
  const buckets = new Map<
    string,
    {
      cast?: TimelineBattleLogCastOwner;
      source?: TimelineBattleLogCastOwner;
      entries: CombatReceiptEntry[];
    }
  >();
  for (const entry of entries) {
    const cast = castOwner(entry);
    const source =
      !cast && entry.sourceId !== undefined ? ownerBySource.get(entry.sourceId) : undefined;
    const key = cast
      ? `cast:${cast.castId}`
      : source
        ? `operator:${source.sourceId}`
        : `runtime:${entry.event}`;
    const existing = buckets.get(key);
    if (existing) existing.entries.push(entry);
    else buckets.set(key, { cast, source, entries: [entry] });
  }
  return [...buckets]
    .map<TimelineBattleLogGroup>(([key, { cast, source, entries }]) => ({
      key,
      kind: cast ? 'cast' : source ? 'operator' : 'runtime',
      label: cast?.label ?? source?.operatorLabel ?? entries[0]!.event,
      secondaryLabel: cast?.operatorLabel ?? '',
      entries,
      firstFrame: entries[0]!.frame,
      lastFrame: entries.at(-1)!.frame,
      damage: entries.reduce((sum, entry) => sum + enemyDamageValue(entry), 0),
      ...(cast?.color === undefined ? {} : { accentColor: cast.color }),
      castId: cast?.castId ?? null,
    }))
    .sort((left, right) => left.firstFrame - right.firstFrame || left.key.localeCompare(right.key));
}
