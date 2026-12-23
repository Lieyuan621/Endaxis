import type { compareDefinitions, EventChange, FieldChange } from './compare.ts';
import type { compareReplays, ReplayComparison } from './replays.ts';

export interface UpdateReport extends Awaited<ReturnType<typeof compareReplays>> {
  base: string;
  target: '工作树' | '候选';
  definitions: Omit<ReturnType<typeof compareDefinitions>, 'failures'>;
}

function text(value: unknown, limit = 100) {
  const raw = typeof value === 'string' ? value : (JSON.stringify(value) ?? '—');
  return (raw.length > limit ? raw.slice(0, limit - 1) + '…' : raw)
    .replaceAll('|', '\\|')
    .replaceAll('<', '&lt;')
    .replaceAll(/[\r\n]+/gu, ' ');
}

function describe({ field, before, after }: FieldChange) {
  return field === '同帧顺序'
    ? field
    : `${text(field, 140)} ${text(before, 64)} → ${text(after, 64)}`;
}

function groupBy<T>(items: T[], key: (x: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = key(item);
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }
  return groups;
}

function combat(e: EventChange) {
  return e.beforeFrame !== e.afterFrame || e.fields.length > 0;
}

export function summarize(rows: ReplayComparison[]) {
  const changes = rows.flatMap(row => row.changes);
  return {
    scenarios: rows.length,
    compared: rows.filter(s => s.before && s.after && !s.before.failure && !s.after.failure).length,
    hits: rows.reduce((sum, s) => sum + (s.after?.hits ?? 0), 0),
    combat: changes.filter(combat).length,
    display: changes.filter(e => e.display).length,
  };
}

function example(row: ReplayComparison, e: EventChange) {
  const frame = (n: number | undefined) => (n === undefined ? '—' : `F${n}`);
  const when =
    e.beforeFrame === e.afterFrame
      ? frame(e.beforeFrame)
      : `${frame(e.beforeFrame)} → ${frame(e.afterFrame)}`;
  return `${text(row.input)} · ${text(row.name)} · ${when} · ${text(e.context ?? e.source ?? e.event)} ${text(e.target ?? '')}`;
}

export function markdown(report: UpdateReport) {
  const { base, target, failures, warnings, scenarios, definitions } = report;
  const lines = [
    '# 游戏版本更新验收',
    '',
    `基准 \`${base}\` → ${target}。${failures.length ? `**未通过**，发现 ${failures.length} 项问题。` : '**自动检查通过**。'} 见 [JSON 明细](./report.json)。`,
    '',
  ];
  for (const [title, items] of [
    ['阻塞项', failures],
    ['无法对照的输入', warnings],
  ] as const) {
    if (items.length)
      lines.push(
        `## ${title}`,
        '',
        ...items.slice(0, 20).map(s => ' - ' + text(s, 280)),
        items.length > 20 ? '其余项目见 JSON 明细。' : '',
        '',
      );
  }
  lines.push(
    '## 模拟结果',
    '',
    `外部项目 ${report.files} 份。内置组合在单目标和双目标场景中依次放置每名干员的技能卡片。只有两侧都运行成功的方案参与差异统计。`,
    '',
    '| 输入 | 方案 | 可对照 | 新版命中 | 战斗事件变化 | 归属变化 |',
    '|---|---:|---:|---:|---:|---:|',
  );
  const all = scenarios.flatMap(row => row.changes.map(e => ({ row, e })));
  for (const [title, rows] of groupBy(scenarios, s =>
    s.input === '内置技能库' ? '内置技能库' : '外部项目',
  )) {
    const s = summarize(rows);
    lines.push(
      `| ${title} | ${s.scenarios} | ${s.compared} | ${s.hits} | ${s.combat} | ${s.display} |`,
    );
  }
  const unpaired = scenarios.filter(s => !s.before && s.after);
  if (unpaired.length)
    lines.push(
      '',
      `仅新版运行的方案有 ${unpaired
        .map(s => text(s.name))
        .slice(0, 20)
        .join('、')}。`,
    );
  const facts = all.filter(({ e }) => combat(e));
  if (facts.length) {
    lines.push(
      '',
      '### 战斗差异',
      '',
      '| 事件 | 次数 | 首个位置 | 字段变化 |',
      '|---|---:|---|---|',
    );
    for (const [type, rows] of groupBy(facts, x => x.e.event)) {
      const { row, e } = rows[0]!;
      lines.push(
        `| ${type} | ${rows.length} | ${example(row, e)} | ${e.fields.slice(0, 3).map(describe).join('，') || '帧位'} |`,
      );
    }
  }
  const moves = new Map<string, { count: number; first: string }>();
  for (const { row, e } of all) {
    const change = e.display;
    if (!change) continue;
    for (const [key, label] of [
      ['detail', '详情'],
      ['overview', '总览'],
    ] as const) {
      const a = change.before[key].join('、') || '缺失',
        b = change.after[key].join('、') || '缺失';
      if (a === b) continue;
      const kind = (value: string) => value.split('/')[0]!;
      const id = `${label} | ${kind(a)} → ${kind(b)}`;
      const item = moves.get(id) ?? {
        count: 0,
        first: example(row, e) + (kind(a) === kind(b) ? ` · ${text(a)} → ${text(b)}` : ''),
      };
      item.count++;
      moves.set(id, item);
    }
  }
  if (moves.size) {
    lines.push(
      '',
      '### 命中显示',
      '',
      '每次伤害按详情和总览分别检查。上表的归属变化按命中计数，同一次命中只计一次。',
      '',
      '| 视图 | 变化 | 次数 | 首个位置 |',
      '|---|---|---:|---|',
    );
    for (const [key, item] of moves) lines.push(`| ${key} | ${item.count} | ${item.first} |`);
  }
  lines.push(
    '',
    '## 定义与规则',
    '',
    '| 类别 | 旧版 | 新版 | 新增 | 移除 | 修改 |',
    '|---|---:|---:|---:|---:|---:|',
  );
  const sections = groupBy(definitions.changes, x => x.section);
  for (const [name, count] of Object.entries(definitions.counts)) {
    const rows = sections.get(name) ?? [];
    if (!rows.length && (name.includes('/') || name === '图片')) continue;
    lines.push(
      `| ${text(name)} | ${count.before} | ${count.after} | ${['新增', '移除', '修改'].map(kind => rows.filter(row => row.change === kind).length).join(' | ')} |`,
    );
  }
  for (const [section, items] of sections) {
    lines.push('', `### ${text(section)}`, '');
    for (const item of items) {
      const detail = item.fields?.length
        ? ` · ${item.fields.length} 处，${describe(item.fields[0]!)}`
        : '';
      lines.push(
        `- ${item.change} ${item.name ? text(item.name) + ' ' : ''}\`${text(item.id, 180)}\`${detail}`,
      );
    }
  }
  return lines.join('\n') + '\n';
}
