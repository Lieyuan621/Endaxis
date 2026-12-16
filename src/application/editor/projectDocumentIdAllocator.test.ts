import { createTestTrack } from '../../core/project/fixtures/track';
import { firstScenarioEnemy } from '../../core/project/level';
import { describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptyScenario } from '../../core/project/createProject';
import { createProjectDocumentIdAllocator } from './projectDocumentIdAllocator';

function project(projectId: string, ids: readonly string[]) {
  const value = createEmptyProject({ createdWith: 'test' });
  value.activeScenarioId = `${projectId}:scenario:1`;
  value.scenarios = [value.activeScenarioId, ...ids].map(id => createEmptyScenario(id, id));
  return value;
}

describe('project document id allocator', () => {
  it('skips identities already persisted in the current document', () => {
    let current = project('my-project', ['skillCast:my-project:1', 'skillCast:my-project:3']);
    const allocator = createProjectDocumentIdAllocator(() => current);

    const first = allocator.batch();
    expect(first.allocate('skillCast')).toBe('skillCast:my-project:2');
    expect(first.allocate('skillCast')).toBe('skillCast:my-project:4');
    current = project('opened-project', ['skillCast:opened-project:5']);
    expect(allocator.allocate('skillCast')).toBe('skillCast:opened-project:6');
  });

  it('normalizes project ids before embedding them in document identities', () => {
    const current = project('  custom project / one  ', []);
    const allocator = createProjectDocumentIdAllocator(() => current);

    expect(allocator.allocate('track')).toBe('track:custom-project-one:1');
  });
});

it('重新打开存档后新增敌人跳过已保存的实例身份，包括旧的双前缀身份', () => {
  const current = project('saved', ['enemy:enemy:saved:1', 'enemy:saved:2']);
  const firstSession = createProjectDocumentIdAllocator(() => current);
  const addedId = firstSession.allocate('enemy');
  current.scenarios.push(createEmptyScenario(addedId, addedId));
  const reopened = structuredClone(current);
  const secondSession = createProjectDocumentIdAllocator(() => reopened);
  const nextId = secondSession.allocate('enemy');
  expect(addedId).toBe('enemy:saved:1');
  expect(nextId).toBe('enemy:saved:3');
});

it('同一次分配检查所有方案，包括敌人切入、轨道、标记和连线，跳过录制采样', () => {
  const doc = project('test', ['inactive']);
  const inactive = doc.scenarios[1]!;
  const target = firstScenarioEnemy(inactive);
  target.id = 'enemy:test:1';
  target.enemy.lifecycle = {
    spawnFrame: 0,
    presenceChanges: [{ id: 'enemyPresence:test:1', frame: 4, present: false }],
  };
  inactive.level = {
    kind: 'multiEnemies',
    enemies: [
      target,
      { ...target, id: 'enemy:test:2', enemy: { ...target.enemy, lifecycle: undefined } },
    ],
  };
  inactive.markers.push({
    id: 'enemyTarget:test:1',
    kind: 'enemyTargetSwitch',
    enemyId: target.id,
    frame: 2,
  });
  inactive.tracks[0] = createTestTrack('track:test:1', 'perlica', {
    skillCasts: [1, 2].map(n => ({
      id: `skillCast:test:${n}`,
      source: { kind: 'custom', name: 'test', actionType: 'custom' },
      placement: { startFrame: n },
    })),
  });
  inactive.connections.push({
    id: 'connection:test:1',
    consumption: false,
    from: { kind: 'skillCast', skillCastId: 'skillCast:test:1' },
    to: { kind: 'skillCast', skillCastId: 'skillCast:test:2' },
  });
  inactive.inputRecording = {
    startFrame: 0,
    recording: {
      kind: 'battleInputRecording',
      version: 1,
      durationUs: 1,
      devices: [{ id: 'mouse', kind: 'mouse' }],
      bindings: [],
      initial: [],
      get samples(): never {
        throw new Error('must not enumerate samples');
      },
    },
  };
  const ids = createProjectDocumentIdAllocator(() => doc);
  const batch = ids.batch();
  expect(batch.allocate('enemy')).toBe('enemy:test:3');
  expect(batch.allocate('skillCast')).toBe('skillCast:test:3');
  for (const kind of ['enemyPresence', 'enemyTarget', 'track', 'connection'] as const)
    expect(batch.allocate(kind)).toBe(`${kind}:test:2`);
  inactive.markers.push({
    id: 'enemyTarget:test:3',
    kind: 'enemyTargetSwitch',
    enemyId: target.id,
    frame: 3,
  });
  expect(ids.allocate('enemyTarget')).toBe('enemyTarget:test:4');
});
