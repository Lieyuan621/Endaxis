import { isDeepStrictEqual } from 'node:util';
import type { AuditEvent, Catalog, Replay, HitLocation } from './contract.ts';

type Dictionary = Readonly<Record<string, unknown>>;

function record(value: unknown): value is Dictionary {
  return value !== null && typeof value === 'object';
}

/** 扫描生成定义中实际出现的动作和参数，排除同名的普通 kind 字段。 */
export function graphVocabulary(catalog: Catalog) {
  const actions = new Set<string>();
  const parameters = new Set<string>();
  const expressions = new Set<string>();
  const tags = new Set<string>();
  const seen = new Set<object>();
  function visit(value: unknown) {
    if (!record(value) || seen.has(value)) return;
    seen.add(value);
    const { action, expression } = value;
    if (record(action) && typeof action.kind === 'string') {
      actions.add(action.kind);
      if (record(action.parameters))
        for (const key of Object.keys(action.parameters)) parameters.add(`${action.kind}.${key}`);
    }
    if (record(expression) && typeof expression.kind === 'string') expressions.add(expression.kind);
    for (const [key, item] of Object.entries(value)) {
      if (/tags$/i.test(key) && Array.isArray(item))
        for (const tag of item) if (typeof tag === 'string') tags.add(tag);
      visit(item);
    }
  }
  for (const kind of ['干员', '武器', '装备', '套装', '公共状态', '敌人', '关卡', '战斗设置'])
    visit(catalog[kind]);
  const dict = (items: Set<string>) => Object.fromEntries(Array.from(items, key => [key, true]));
  return {
    动作类型: dict(actions),
    动作参数: dict(parameters),
    表达式: dict(expressions),
    使用的标签: dict(tags),
  };
}

export interface FieldChange {
  field: string;
  before?: unknown;
  after?: unknown;
}

function changedFields(left: unknown, right: unknown) {
  const result: FieldChange[] = [];
  function compare(a: unknown, b: unknown, field: string) {
    if (Object.is(a, b)) return;
    if (record(a) && record(b) && Array.isArray(a) === Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
        compare(
          a[key],
          b[key],
          Array.isArray(a) ? `${field}[${key}]` : field ? `${field}.${key}` : key,
        );
    } else result.push({ field: field || '值', before: a, after: b });
  }
  compare(left, right, '');
  return result;
}

export interface DefinitionChange {
  section: string;
  id: string;
  name?: string;
  change: '新增' | '移除' | '修改';
  fields?: FieldChange[];
}

// 这些身份会进入项目文件。出生配置和技能用完整引用检查，不用名称或数组下标代替。
const persisted = new Set([
  '干员',
  '技能引用',
  '武器',
  '装备',
  '套装',
  '消耗品',
  '敌人',
  '关卡',
  '出生配置',
  '出生选项',
  '合约指标',
  '机制',
]);

/** 父项已移除时保留子项差异，只在阻塞清单中报告一次。 */
function parentRemoved(before: Catalog, after: Catalog, section: string, id: string) {
  const [root, spawn, option] = id.split('/');
  function removed(type: string, key: string) {
    return Object.hasOwn(before[type] ?? {}, key) && !Object.hasOwn(after[type] ?? {}, key);
  }
  if (section === '技能引用') return removed('干员', root!);
  if (section === '出生配置') return removed('关卡', root!);
  if (section === '出生选项')
    return option === undefined ? removed('敌人', root!) : removed('出生配置', `${root}/${spawn}`);
  return false;
}

export function compareDefinitions(before: Catalog, after: Catalog) {
  const changes: DefinitionChange[] = [];
  const failures: string[] = [];
  const counts: Record<string, { before: number; after: number }> = {};
  for (const section of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[section] ?? {},
      b = after[section] ?? {};
    counts[section] = { before: Object.keys(a).length, after: Object.keys(b).length };
    for (const id of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const row = { section, id };
      if (!Object.hasOwn(b, id)) {
        changes.push({ ...row, change: '移除' });
        if (persisted.has(section) && !parentRemoved(before, after, section, id))
          failures.push(`已发布的${section}引用失效 ${id}`);
      } else if (!Object.hasOwn(a, id)) changes.push({ ...row, change: '新增' });
      else if (!isDeepStrictEqual(a[id], b[id])) {
        const fields = changedFields(a[id], b[id]);
        if (
          section === '出生配置' &&
          fields.some(
            change =>
              change.field.startsWith('spawn.source.') || change.field === 'spawn.definitionId',
          )
        )
          failures.push(`已发布的出生配置指向不同敌人 ${id}`);
        if (fields.length) changes.push({ ...row, change: '修改', fields });
      }
    }
  }
  return { changes, failures, counts };
}

function anchor(e: AuditEvent) {
  const d = e.data;
  return JSON.stringify([
    e.event,
    e.source,
    e.target,
    d.hitIdentity ?? d.castId,
    d.buffId,
    d.skillId,
    d.nextSkillKey,
    d.abilityEntityId,
  ]);
}

/** 每个语义来源单独计次。内部步骤重排或其他来源插入回执，不应让后续整条轴错位。 */
function indexEvents(events: AuditEvent[]) {
  const counts = new Map<string, number>();
  return events.map((fact, index) => {
    const key = anchor(fact);
    const nth = (counts.get(key) ?? 0) + 1;
    counts.set(key, nth);
    return { fact, index, key: `${key}/${nth}`, nth };
  });
}

export interface EventChange {
  event: string;
  source?: string;
  target?: string;
  nth: number;
  beforeFrame?: number;
  afterFrame?: number;
  context?: unknown;
  hitIdentity?: string;
  display?: { before: HitLocation; after: HitLocation };
  fields: FieldChange[];
}

export function compareEvents(before: AuditEvent[], after: AuditEvent[]) {
  const changes: EventChange[] = [];
  const prev = new Map(indexEvents(before).map(row => [row.key, row]));
  const lastByFrame = new Map<number, number>();
  function difference(nth: number, a?: AuditEvent, b?: AuditEvent, order = false) {
    const { event, source, target, data } = b ?? a!;
    const fields: FieldChange[] =
      a && b ? changedFields(a.data, b.data) : [{ field: '事件', before: a?.data, after: b?.data }];
    const display =
      a?.display && b?.display && !isDeepStrictEqual(a.display, b.display)
        ? { before: a.display, after: b.display }
        : undefined;
    if (order) fields.push({ field: '同帧顺序' });
    if (fields.length || display || a?.frame !== b?.frame)
      changes.push({
        event,
        source,
        target,
        nth,
        context: data.buffId ?? data.skillId ?? data.nextSkillKey ?? data.castId,
        hitIdentity: typeof data.hitIdentity === 'string' ? data.hitIdentity : undefined,
        beforeFrame: a?.frame,
        afterFrame: b?.frame,
        fields,
        display,
      });
  }
  for (const { fact, key, nth } of indexEvents(after)) {
    const old = prev.get(key);
    prev.delete(key);
    const last = lastByFrame.get(fact.frame) ?? -1;
    const aligned = old && old.fact.frame === fact.frame;
    if (aligned) lastByFrame.set(fact.frame, Math.max(last, old.index));
    if (!old || (aligned && old.index < last) || !isDeepStrictEqual(old.fact, fact))
      difference(nth, old?.fact, fact, !!aligned && old.index < last);
  }
  for (const { fact, nth } of prev.values()) difference(nth, fact);
  return changes;
}

export function replaySummary(row: Replay) {
  let damage = 0;
  let hits = 0;
  for (const e of row.events)
    if (e.event === 'DamageApplied') {
      damage += Number(e.data.value);
      hits++;
    }
  return { hits, damage, events: row.events.length, issues: row.issues, failure: row.failure };
}
