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
