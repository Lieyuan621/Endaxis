/**
 * 用真实项目验证模拟保存点。
 *
 * 同一场景对照整轴执行、分段推进和保存切面后的续算。原始项目只读。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { createNodeBattle } from '../../src/application/simulation/nodeSimulation.ts';
import { withProjectSimulation } from '../withProjectSimulation.ts';

const input = process.argv[2];
if (input === undefined) {
  throw new Error(
    '用法：node --experimental-strip-types tools/performance/verify-real-timeline-checkpoints.ts <project.json> [scenario-index] [seed]',
  );
}
const scenarioIndex = Number(process.argv[3] ?? 0);
const seed = Number(process.argv[4] ?? 123);
if (!Number.isSafeInteger(scenarioIndex) || scenarioIndex < 0) {
  throw new Error('scenario-index 必须是从 0 开始的整数');
}
if (!Number.isSafeInteger(seed)) throw new Error('seed 必须是整数');

const digest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const digestText = (value: string): string => createHash('sha256').update(value).digest('hex');

function damageSummary(receipts: readonly { event: string; data?: { expectedDamage?: number } }[]) {
  const hits = receipts.filter(entry => entry.event === 'DamageApplied');
  return {
    hits: hits.length,
    expectedDamage: hits.reduce((sum, entry) => sum + (entry.data?.expectedDamage ?? 0), 0),
  };
}

function chooseCheckpointFrames(
  receipts: readonly { event: string; frame: number; data?: Record<string, unknown> }[],
  endFrame: number,
) {
  const selected = new Map<number, Set<string>>();
  const add = (frame: number, label: string) => {
    if (frame < 0 || frame >= endFrame) return;
    const labels = selected.get(frame) ?? new Set<string>();
    labels.add(label);
    selected.set(frame, labels);
  };
  const eventKinds = [
    'TimeDilationStarted',
    'TimeDilationEnded',
    'BuffDamageApplied',
    'AbilityEntitySpawned',
    'AbilityEntityChildSkillRequested',
    'AbilityEntityFinished',
  ];
  for (const event of eventKinds) {
    const entry = receipts.find(candidate => candidate.event === event && candidate.frame > 0);
    if (entry === undefined) continue;
    add(entry.frame - 1, `${event}:before`);
    add(entry.frame, `${event}:after`);
  }
  if (selected.size === 0) {
    for (const ratio of [1 / 3, 1 / 2, 2 / 3]) add(Math.floor(endFrame * ratio), 'fallback');
  }
  return [...selected.entries()]
    .sort(([left], [right]) => left - right)
    .map(([frame, labels]) => ({ frame, events: [...labels] }));
}

function assertSame(label: string, actual: unknown, expected: unknown): void {
  if (isDeepStrictEqual(actual, expected)) return;
  const actualArray = Array.isArray(actual) ? actual : [];
  const expectedArray = Array.isArray(expected) ? expected : [];
  const firstDifferentIndex = actualArray.findIndex(
    (entry, index) => !isDeepStrictEqual(entry, expectedArray[index]),
  );
  throw new Error(
    JSON.stringify({
      label,
      firstDifferentIndex,
      actualLength: actualArray.length || undefined,
      expectedLength: expectedArray.length || undefined,
      actualEntry: firstDifferentIndex < 0 ? undefined : actualArray[firstDifferentIndex],
      expectedEntry: firstDifferentIndex < 0 ? undefined : expectedArray[firstDifferentIndex],
    }),
  );
}

const projectPath = resolve(input);
const projectSource = readFileSync(projectPath, 'utf8');
await withProjectSimulation(projectSource, async (project, _service, server, repository) => {
  const { createNodeBattle: openBattle } = await server.ssrLoadModule(
    '/src/application/simulation/nodeSimulation.ts',
  );
  const createBattle: typeof createNodeBattle = openBattle;
  const sourceScenario = project.scenarios[scenarioIndex];
  if (sourceScenario === undefined) throw new Error(`项目不存在方案 ${scenarioIndex}`);

  for (const mode of ['expected', 'sampled'] as const) {
    const scenario = structuredClone(sourceScenario);
    scenario.battle.random = { mode, globalSeed: seed };
    const endFrame = scenario.battle.durationFrames;
    const casts = scenario.tracks.flatMap(
      track => track?.skillCasts.filter(cast => !cast.presentation?.disabled) ?? [],
    );

    const scheduled = createBattle(repository, scenario);
    const scheduledResult = scheduled.run();
    const scheduledReceipts = scheduledResult.receiptHistory.toArray();
    const draws = scheduled.sampleCounts();
    const checkpoints = chooseCheckpointFrames(scheduledReceipts, endFrame);
    const split = createBattle(repository, scenario);
    for (const { frame } of checkpoints) split.advance(frame);
    assertSame('分段推进结果', split.run(), scheduledResult);
    for (const checkpoint of checkpoints) {
      const battle = createBattle(repository, scenario);
      battle.advance(checkpoint.frame);
      const prefix = battle.collect();
      const saved = battle.save();
      assertSame('保存后续算', battle.run(), scheduledResult);
      battle.restore(saved);
      assertSame('恢复前缀', battle.collect(), prefix);
      const resumed = battle.run();
      assertSame('恢复后续算回执', resumed.receiptHistory.toArray(), scheduledReceipts);
      assertSame('恢复后续算结果', resumed, scheduledResult);
      assertSame('恢复后随机流取样次数', battle.sampleCounts(), draws);
      battle.release(saved);
    }

    console.log(
      JSON.stringify({
        projectPath,
        projectSha256: digestText(projectSource),
        scenarioIndex,
        scenarioName: scenario.name,
        mode,
        seed,
        endFrame,
        inputs: casts.length,
        chained: casts.filter(cast => cast.placement.afterCastId !== undefined).length,
        checkpoints,
        receipts: scheduledReceipts.length,
        receiptSha256: digest(scheduledReceipts),
        ...damageSummary(scheduledReceipts),
      }),
    );
  }
});
