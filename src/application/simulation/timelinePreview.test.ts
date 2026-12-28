import { createNodeSimulation } from './nodeSimulation';
import { beforeAll, expect, it, vi } from 'vitest';
import { projectCombatOriginGraph } from '../../core/projection/combatOriginGraph';
import { CombatObjectOrigins } from '../../core/projection/combatObjectOrigins';
import { projectDamageTotals } from '../../core/projection/damageTotals';
import { projectHitDamageReceipts } from '../../core/projection/hitEffectProjection';
import { groupTimelineReceipts, hasLinkBuff } from '../../core/projection/timelineReceipts';
import { createProjectGameDataRepository } from '../../data/projectGameDataRepository';
import type { ScenarioDocument } from '../../core/project/schema';

import type { ScenarioSimulationRun } from './editorSimulation';
import { mingheThunderScenario } from './testSupport/combatCallbackScenarios';
import { TimelinePreview, releaseTimeline, type TimelineSimulationRun } from './timelinePreview';
import {
  CombatReceiptHistory,
  restoreCombatReceiptView,
} from '../../core/combat/receipt/combatReceiptHistory';
import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import {
  appendTimelineChunk,
  packTimelinePreview,
  prepareTimeline,
  unpackTimelinePreview,
} from './timelinePreviewTransfer';
import { RECEIPT_BATCH_SIZE } from './scenarioSimulationInputs';
import {
  createLocalTimelinePreview,
  TimelineArchives,
  TimelineQueries,
  type TimelineCommand,
} from './timelineQueries';

let source: ScenarioDocument;
let full: ScenarioSimulationRun;

beforeAll(async () => {
  const repository = await createProjectGameDataRepository([{ operatorSlug: 'minghe' }]);
  source = mingheThunderScenario(repository);
  source.battle.durationFrames = 1200;
  full = await createNodeSimulation(repository).simulate(source, source.battle.durationFrames);
});

function bridge() {
  const archive = new TimelineArchives();
  const send = vi.fn((command: TimelineCommand) => {
    archive.handle(command, response => queries.receive(structuredClone(response)));
  });
  const queries = new TimelineQueries(send);
  function preview(id: number, prefix = 0, base?: TimelineSimulationRun) {
    const rows: CombatReceiptEntry[] = [];
    let timeline: TimelinePreview | undefined;
    const { payload, transfer } = packTimelinePreview(full, prefix, chunk => {
      appendTimelineChunk(rows, structuredClone(chunk));
      if (chunk.end)
        timeline = prepareTimeline(rows, chunk.end, queries.open(id, chunk.end.length), base);
    });
    const message = structuredClone(payload, { transfer });
    expect(transfer.every(buffer => buffer.byteLength === 0)).toBe(true);
    archive.retain(id, source, full.receiptHistory);
    return unpackTimelinePreview(message, timeline, base);
  }
  return { archive, send, queries, preview };
}

it('本地拖动与 Worker 返回一致的预览和查询结果，释放互不影响', async () => {
  const preview = createLocalTimelinePreview();
  const local = preview(full, source);
  const remote = bridge().preview(1);
  const a = local.receiptHistory,
    b = remote.receiptHistory;
  if (!(b instanceof TimelinePreview)) throw Error('missing timeline');
  expect(a.rows).toStrictEqual(b.rows);
  const hit = a.rows.find(row => row.event === 'DamageApplied')!;
  expect(Object.isFrozen(hit.data)).toBe(true);
  expect(await a.details.damage(hit.sequence)).toStrictEqual(await b.details.damage(hit.sequence));
  expect(await a.details.totals(0)).toStrictEqual(await b.details.totals(0));
  expect(await a.details.originGraph(hit.sequence, 'all')).toStrictEqual(
    await b.details.originGraph(hit.sequence, 'all'),
  );
  const saved = await a.details.history();
  releaseTimeline(local);
  await expect(a.details.damage(hit.sequence)).rejects.toThrow('released');
  expect(saved.toArray()).toStrictEqual((await b.details.history()).toArray());
  releaseTimeline(remote);
});

it('本地续算复用封存的预览行，丢弃同帧旧后缀，独立历史从头投影', async () => {
  const preview = createLocalTimelinePreview();
  const history = new CombatReceiptHistory();
  history.append(1, 1 / 30, { event: 'DamageApplied', data: { value: 1 } });
  const load = vi.fn(() => ({ event: 'CombatStepReached' }));
  history.defer(1, 1 / 30, 0, load);
  const prefix = history.snapshot();
  const branch = (value: number) => {
    const tail = new CombatReceiptHistory(prefix);
    tail.append(1, 1 / 30, { event: 'DamageApplied', data: { value } });
    return preview({ ...full, receiptHistory: tail.snapshot() }, source);
  };
  const first = branch(2);
  const original = first.receiptHistory;
  releaseTimeline(first);
  const current = branch(3).receiptHistory;
  expect(current.prefix).toBe(2);
  expect(current.get(0)).toBe(original.get(0));
  expect(current.get(1)).toBeUndefined();
  expect(current.get(2)?.data?.value).toBe(3);
  expect(current.groups.effects).toStrictEqual([original.get(0), current.get(2)]);
  expect(current.prepareDisplay()).toBe(current.prepareDisplay());
  expect(current.get(1)).toBeUndefined();
  expect(current.get(2)).toBe(current.rows[1]);
  expect((await current.details.damage(2)).data?.value).toBe(3);
  expect(load).not.toHaveBeenCalled();
  const independent = restoreCombatReceiptView((await current.details.history()).toArray());
  const fresh = preview({ ...full, receiptHistory: independent }, source).receiptHistory;
  expect(fresh.prefix).toBe(0);
  expect(fresh.rows).toStrictEqual(current.rows);
  expect(fresh.get(0)).not.toBe(current.get(0));
});

it('只传绘制需要的事实，保留原序号、闪避来源、仪表和命中归属', async () => {
  const { preview, send } = bridge();
  const run = preview(1);
  const history = run.receiptHistory;
  if (!(history instanceof TimelinePreview)) throw new Error('missing timeline preview');
  expect(send).not.toHaveBeenCalled();
  expect(run.resourceCurves).toStrictEqual(full.resourceCurves);
  expect(history.rows.length).toBeLessThan(history.length);
  const original = groupTimelineReceipts(full.receiptHistory.toArray());
  for (const key of Object.keys(original) as (keyof typeof original)[])
    expect(history.groups[key].map(e => e.sequence)).toEqual(original[key].map(e => e.sequence));
  for (const entry of full.receiptHistory) {
    const row = history.get(entry.sequence);
    if (entry.subject || entry.producedBy) expect(row?.producedBy).toEqual(entry.producedBy);
    if (entry.event !== 'DamageApplied') continue;
    expect(row).not.toHaveProperty('appliedDamageModifiers');
    expect(row).not.toHaveProperty('skillMultiplierCalculation');
    expect(row?.data?.hitIdentity).toBe(entry.data?.hitIdentity);
    expect(hasLinkBuff(row!)).toBe(hasLinkBuff(entry));
  }
  const hits = projectHitDamageReceipts(
    full.receiptHistory.toArray(),
    new CombatObjectOrigins(full.receiptHistory.toArray()),
  );
  expect(hits.length).toBeGreaterThan(1);
  expect(projectHitDamageReceipts(history.rows, new CombatObjectOrigins(history.rows))).toEqual(
    hits,
  );
  const hit = await history.details.damage(hits[0]!.sequence);
  expect(hit).toStrictEqual(full.receiptHistory.get(hit.sequence));
  expect(Object.isFrozen(hit.data)).toBe(true);
  expect(send).toHaveBeenCalledExactlyOnceWith({
    timelineId: 1,
    queryId: 1,
    query: { kind: 'damage', sequence: hit.sequence },
  });
  await expect(history.details.damage(-1)).rejects.toThrow('Missing damage receipt');
  const totals = await history.details.totals(hits[0]!.frame + 1);
  expect(totals).toStrictEqual(
    projectDamageTotals(
      new CombatObjectOrigins(full.receiptHistory.toArray()),
      source,
      hits[0]!.frame + 1,
    ),
  );
  releaseTimeline(run);
  releaseTimeline(run);
  expect(send.mock.calls.filter(([command]) => 'release' in command)).toHaveLength(1);
  await expect(history.details.history()).rejects.toThrow('released');
});

it('来源图仅按命中或状态查询所选关系，不下载完整日志', async () => {
  const { preview, send } = bridge();
  const timeline = preview(1).receiptHistory;
  if (!(timeline instanceof TimelinePreview)) throw Error('missing timeline');
  const origins = new CombatObjectOrigins(full.receiptHistory.toArray());
  const hit =
    full.receiptHistory
      .toArray()
      .find(row => row.event === 'DamageApplied' && row.appliedDamageModifiers?.length) ??
    full.receiptHistory.toArray().find(row => row.event === 'DamageApplied')!;
  const buff = full.receiptHistory.toArray().find(row => row.subject?.kind === 'buff')!;
  const moves = await timeline.details.originGraph(hit.sequence, 'all');
  expect(moves.nodes.length).toBeGreaterThan(1);
  expect(moves).toStrictEqual(projectCombatOriginGraph(origins, hit.sequence, 'all'));
  const root = buff.subject!;
  const state = await timeline.details.originGraph(buff.sequence, 'buffChanges', root);
  expect(state).toStrictEqual(
    projectCombatOriginGraph(origins, buff.sequence, 'buffChanges', root),
  );
  expect(send.mock.calls.map(([command]) => 'query' in command && command.query.kind)).toEqual([
    'originGraph',
    'originGraph',
  ]);
});

it('共享前缀跨过未传输的回执，同帧后缀仍按原始序号接续', () => {
  const { preview } = bridge();
  const first = preview(1);
  const original = first.receiptHistory;
  if (!(original instanceof TimelinePreview)) throw new Error('missing timeline preview');
  const boundary = full.receiptHistory
    .toArray()
    .find(e => e.event === 'DamageApplied' && e.frame > 0)!.sequence;
  const moved = preview(2, boundary, first);
  releaseTimeline(first);
  const current = moved.receiptHistory;
  if (!(current instanceof TimelinePreview)) throw new Error('missing timeline preview');
  expect(current.groups).toStrictEqual(original.groups);
  expect(current.rows).toStrictEqual(original.rows);
  expect(current.rows[0]).toBe(original.rows[0]);
  expect(current.get(boundary)).not.toBe(original.get(boundary));
  expect(current.get(boundary)).toBe(current.groups.effects.find(e => e.sequence === boundary));
  expect(current.prepareDisplay().buffs).toStrictEqual(original.prepareDisplay().buffs);
  expect(moved.resourceCurves).toStrictEqual(full.resourceCurves);
  expect(moved.resourceCurves.sp.points[0]).toBe(first.resourceCurves.sp.points[0]);
  expect(() => preview(3, boundary)).toThrow('Invalid timeline receipt prefix');
});

it('稀疏预览按批校验行数和原始序号，未收齐的发布不能交给编辑器', () => {
  const rows: CombatReceiptEntry[] = [];
  const entry = full.receiptHistory.toArray().find(e => e.event === 'DamageApplied')!;
  const receiptEntries = Array.from({ length: RECEIPT_BATCH_SIZE * 2 + 1 }, (_, sequence) => ({
    ...entry,
    sequence,
  }));
  const length = receiptEntries.length;
  const queries = new TimelineQueries(() => {});
  const details = queries.open(1, length);
  let timeline: TimelinePreview | undefined;
  const { payload } = packTimelinePreview(
    { ...full, receiptHistory: restoreCombatReceiptView(receiptEntries, 'take') },
    0,
    chunk => {
      expect(chunk.rows).toHaveLength(chunk.end ? 1 : RECEIPT_BATCH_SIZE);
      appendTimelineChunk(rows, structuredClone(chunk));
      expect(Object.isFrozen(rows.at(-1))).toBe(true);
      expect(() => appendTimelineChunk(rows, chunk)).toThrow('chunk offset');
      expect(() =>
        appendTimelineChunk(rows, { offset: rows.length, rows: rows.slice(-1) }),
      ).toThrow('receipt sequence');
      if (chunk.end) timeline = prepareTimeline(rows, chunk.end, details);
    },
  );
  expect(payload.rowCount).toBe(length);
  expect(() => unpackTimelinePreview(payload, undefined)).toThrow('Incomplete timeline');
  expect(() => unpackTimelinePreview({ ...payload, rowCount: length - 1 }, timeline)).toThrow(
    'Incomplete timeline',
  );
  expect(unpackTimelinePreview(payload, timeline).receiptHistory.get(length - 1)).toMatchObject({
    sequence: length - 1,
  });
});

it('日志按需分批读取，合并并发查询，释放发布后已读取的历史仍可用', async () => {
  const { preview, send, archive } = bridge();
  const run = preview(1);
  const history = run.receiptHistory;
  if (!(history instanceof TimelinePreview)) throw new Error('missing timeline preview');
  const first = history.details.history();
  const second = history.details.history();
  releaseTimeline(run);
  const saved = await first;
  expect(saved).toBe(await second);
  expect(saved.toArray()).toStrictEqual(full.receiptHistory.toArray());
  const hit = saved.toArray().find(entry => entry.event === 'DamageApplied')!;
  await expect(history.details.history()).rejects.toThrow('released');
  await expect(history.details.damage(hit.sequence)).rejects.toThrow('released');
  expect(send).toHaveBeenCalledTimes(2);
  const reply = vi.fn();
  archive.handle({ timelineId: 1, queryId: 30, query: { kind: 'history' } }, reply);
  expect(reply).toHaveBeenCalledWith({ queryId: 30, error: expect.stringContaining('released') });
});

it('拒绝截断、乱序的日志和已终止 Worker 的在途查询', async () => {
  const queries = new TimelineQueries(() => {});
  const details = queries.open(2, 3);
  const one = details.history();
  queries.receive({ queryId: 1, rows: [], done: true });
  await expect(one).rejects.toThrow('Incomplete');
  const two = details.history();
  queries.receive({ queryId: 2, rows: full.receiptHistory.toArray().slice(1, 2), done: false });
  await expect(two).rejects.toThrow('expected sequence');
  const hit = details.damage(15);
  const totals = details.totals(0);
  queries.close(new Error('closed'));
  await expect(hit).rejects.toThrow('closed');
  await expect(totals).rejects.toThrow('closed');
  await expect(details.history()).rejects.toThrow('closed');
});
