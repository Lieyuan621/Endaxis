import { describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptyScenario } from '../../core/project/createProject';
import { writeProjectTemplate } from '../../core/project/projectDefinitionLibrary';
import { parseProjectDocument, serializeProjectDocument } from '../../core/project/serialization';
import { createGameDataRepository } from '../../data/createGameDataRepository';
import { GLOBAL_EFFECT_PRESETS } from '../../data/globalEffectPresets';
import {
  appendProjectScenarios,
  ProjectTemplateMismatch,
  selectProjectExportScope,
} from './projectTransfer';
import { ProjectEditorSession } from './projectEditorSession';

it('导出指定方案并修正活动方案，拒绝空选择或失效选择', () => {
  const project = createEmptyProject({ createdWith: 'source' });
  const second = createEmptyScenario('second', 'Second');
  const third = createEmptyScenario('third', 'Third');
  project.scenarios.push(second, third);
  const result = selectProjectExportScope(project, { scenarioIds: ['third', 'second'] });
  expect(result.scenarios).toEqual([second, third]);
  expect(result.activeScenarioId).toBe('second');
  expect(result.createdAt).toBe(project.createdAt);
  expect(() => selectProjectExportScope(project, { scenarioIds: [] })).toThrow();
  expect(() => selectProjectExportScope(project, { scenarioIds: ['missing'] })).toThrow();
});

it('导出单个方案时保留引用的全局效果，包括暂时关闭的效果', () => {
  const definition = GLOBAL_EFFECT_PRESETS[0]!;
  const effectId = 'project:globalEffect:custom';
  const project = writeProjectTemplate(
    createEmptyProject({ createdWith: 'test' }),
    { kind: 'globalEffect', definition: definition },
    { mode: 'derive', id: effectId, name: '自定义', baseTemplateId: definition.id },
  );
  project.scenarios[0]!.globalConfig.effects = [{ effectId, enabled: false }];
  project.scenarios.push(createEmptyScenario('other', 'Other'));
  const selected = selectProjectExportScope(project, 'current');
  expect(selected.definitionLibrary?.globalEffects?.[effectId]?.definition.id).toBe(effectId);
  const gameDataRepository = createGameDataRepository({
    revision: 'test',
    globalEffects: GLOBAL_EFFECT_PRESETS,
  });
  expect(parseProjectDocument(serializeProjectDocument(selected), { gameDataRepository }).ok).toBe(
    true,
  );
  const other = selectProjectExportScope(project, { scenarioIds: ['other'] });
  expect(other.definitionLibrary?.globalEffects?.[effectId]).toBeUndefined();

  const append = (target: typeof project) =>
    appendProjectScenarios(target, project, [project.activeScenarioId], () => 'new');
  expect(() => append(other)).toThrow(ProjectTemplateMismatch);
  const target = structuredClone(project);
  expect(append(target).definitionLibrary).toBe(target.definitionLibrary);
  target.definitionLibrary!.globalEffects![effectId]!.definition = {
    id: effectId,
    buff: { stackingType: 'unlimited' },
  };
  expect(() => append(target)).toThrow(ProjectTemplateMismatch);
  delete project.definitionLibrary!.globalEffects![effectId];
  expect(() => selectProjectExportScope(project, 'current')).toThrow(effectId);
});

describe('追加方案', () => {
  it('隔离身份并保留完整配置，公共信息不覆盖，整次导入可撤销', () => {
    const target = createEmptyProject({ createdWith: 'target' });
    const source = createEmptyProject({ createdWith: 'source' });
    source.createdAt = '2020-01-01T00:00:00.000Z';
    const first = source.scenarios[0]!;
    const second = createEmptyScenario('second', 'Second');
    second.battle.durationFrames = 999;
    source.scenarios.push(second);
    const session = new ProjectEditorSession(target);
    let next = 0;
    session.commit('importScenarios', current =>
      appendProjectScenarios(current, source, [first.id, second.id], () => `imported:${++next}`),
    );
    const result = session.snapshot.project;
    expect(result.createdAt).toBe(target.createdAt);
    expect(result.createdWith).toBe('target');
    expect(result.definitionLibrary).toBe(target.definitionLibrary);
    expect(result.scenarios[0]).toBe(target.scenarios[0]);
    expect(result.scenarios.map(scenario => scenario.id)).toEqual([
      target.activeScenarioId,
      'imported:1',
      'imported:2',
    ]);
    expect(result.activeScenarioId).toBe('imported:1');
    expect(result.scenarios[2]!.battle.durationFrames).toBe(999);
    expect(result.scenarios[2]!.battle).not.toBe(second.battle);
    session.undo();
    expect(session.snapshot.project).toBe(target);
  });
});
