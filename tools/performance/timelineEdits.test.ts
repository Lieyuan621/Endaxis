import { expect, it, vi } from 'vitest';
import * as inputs from '../../src/application/simulation/scenarioSimulationInputs';
import { createEmptyProject } from '../../src/core/project/createProject';
import { createTestTrack } from '../../src/core/project/fixtures/track';
import { firstScenarioEnemy } from '../../src/core/project/level';
import {
  parseProjectDocument,
  serializeProjectDocument,
} from '../../src/core/project/serialization';
import { commonBuffDefinitions } from '../../src/data/buffs/commonDefinitions';
import { createGameDataRepository } from '../../src/data/createGameDataRepository';
import { perlica } from '../../src/data/operators/perlica.generated';
import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import { checkTimelineEdits, reduceFailure, sameFailure } from './checkTimelineEdits';
import { generateEdits, removableGroups, type TimelineEdit } from './timelineEdits';

const repository = createGameDataRepository({
  revision: 'timeline-edits',
  operators: [perlica],
  commonDefinitionSources: [{ id: 'shared', buffDefinitions: commonBuffDefinitions }],
});

function fixture(mode: 'expected' | 'sampled' = 'expected') {
  const project = createEmptyProject({ createdWith: 'test' });
  let scenario = project.scenarios[0]!;
  scenario.tracks[0] = createTestTrack('track:0', perlica.slug);
  scenario.battle.durationFrames = 330;
  scenario.battle.random = { mode, globalSeed: 123 };
  for (const startFrame of [1, 100, 230]) {
    scenario = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'plungingAttack',
      startFrame,
      ids: { allocate: kind => kind + '-' + startFrame },
    }).scenario;
  }
  project.scenarios[0] = scenario;
  return project;
}

it.each(['expected', 'sampled'] as const)(
  '连续编辑与逐步从头计算一致，覆盖切面续算和纯展示修改 %s',
  async mode => {
    const project = fixture(mode);
    const baseline = structuredClone(project);
    const edits = generateEdits(project, repository, 123, 20);
    expect(edits).toHaveLength(20);
    expect(edits.slice(0, 4).map(e => e.kind)).toEqual(['move', 'place', 'undo', 'redo']);
    expect(edits).toEqual(generateEdits(project, repository, 123, 20));
    expect(edits.map(edit => edit.kind)).toEqual(
      expect.arrayContaining([
        'move',
        'remove',
        'color',
        'undo',
        'redo',
        'disable',
        'seed',
        'end',
        'initialSp',
        'control',
        'dodge',
      ]),
    );
    const { counts, failure } = await checkTimelineEdits({ project, edits }, repository);
    expect(failure).toBeUndefined();
    expect(counts.resumed).toBeGreaterThan(0);
    expect(counts.reused).toBeGreaterThan(0);
    expect(counts.full + counts.resumed + counts.reused).toBe(edits.length + 1);
    expect(project).toEqual(baseline);
  },
);

it('跨过敌人出生、切换目标和死亡帧编辑，截短再撤销时旧切面仍不能混入未来输入', async () => {
  const project = fixture('sampled');
  const scenario = project.scenarios[0]!;
  const first = firstScenarioEnemy(scenario);
  const second = structuredClone(first);
  second.id = 'enemy:second';
  second.enemy.lifecycle = { spawnFrame: 170, presenceChanges: [], deathFrame: 250 };
  scenario.level = { kind: 'multiEnemies', enemies: [first, second] };
  scenario.markers.push({
    kind: 'enemyTargetSwitch',
    id: 'target',
    enemyId: second.id,
    frame: 200,
  });
  const item = { kind: 'skill', id: scenario.tracks[0]!.skillCasts.at(-1)!.id } as const;
  const edits: TimelineEdit[] = [
    { kind: 'move', item, delta: 30 },
    { kind: 'move', item, delta: -60 },
    { kind: 'move', item, delta: -30 },
    { kind: 'end', frame: 160 },
    { kind: 'undo' },
    { kind: 'redo' },
    { kind: 'end', frame: 330 },
  ];
  const { failure, counts } = await checkTimelineEdits({ project, edits }, repository);
  expect(failure).toBeUndefined();
  expect(counts.resumed).toBeGreaterThan(0);
  expect(counts.full + counts.resumed + counts.reused).toBe(edits.length + 1);
});

it('精简项目时以连续组为单位，保留有锁定成员的整组', () => {
  const scenario = fixture().scenarios[0]!;
  const casts = scenario.tracks[0]!.skillCasts;
  casts[1]!.placement = { afterCastId: casts[0]!.id };
  const refs = casts.map(({ id }) => ({ kind: 'skill', id }));
  expect(removableGroups(scenario)).toEqual([refs.slice(0, 2), refs.slice(2)]);
  casts[1]!.presentation = { locked: true };
  expect(removableGroups(scenario)).toEqual([refs.slice(2)]);
});

it('错误复用时定位首个不同回执，删除无关操作和技能后可以序列化再重放', async () => {
  const project = fixture();
  const casts = project.scenarios[0]!.tracks[0]!.skillCasts;
  const id = casts.at(-1)!.id;
  const disable: TimelineEdit = { kind: 'disable', id, value: true };
  const edits: TimelineEdit[] = [
    { kind: 'color', id: casts[0]!.id, value: '#ffcc00' },
    { kind: 'undo' },
    { kind: 'redo' },
    disable,
    { kind: 'initialSp', value: 50 },
  ];
  // 模拟一次错误的缓存命中。对照端每一步都必须绕过编辑器的复用判据。
  const reuse = vi.spyOn(inputs, 'sameScenarioSimulationInputs').mockReturnValue(true);
  try {
    const { failure } = await checkTimelineEdits({ project, edits }, repository);
    expect(failure?.step).toBe(4);
    expect(failure?.difference.path).toMatch(/^receiptHistory\[/);
    const reduced = await reduceFailure({ project, edits }, repository, failure!);
    expect(reduced.edits).toEqual([disable]);
    const reopened = parseProjectDocument(serializeProjectDocument(reduced.project));
    if (!reopened.ok) throw new Error('无法重新载入精简项目');
    expect(reopened.value.scenarios[0]!.tracks[0]!.skillCasts.map(cast => cast.id)).toEqual([id]);
    const again = await checkTimelineEdits(
      { project: reopened.value, edits: reduced.edits },
      repository,
    );
    expect(sameFailure(failure!.difference, again.failure!.difference)).toBe(true);
  } finally {
    reuse.mockRestore();
  }
});

it('无效编辑不跳过，也不能冒充模拟差异', async () => {
  await expect(
    checkTimelineEdits({ project: fixture(), edits: [{ kind: 'undo' }] }, repository),
  ).rejects.toThrow('第 1 步编辑无效');
});
