import { describe, expect, it, vi } from 'vitest';
import { createEmptyProject, createEmptyScenario } from '../../core/project/createProject';
import { ActiveScenarioEditorSession, ProjectEditorSession } from './projectEditorSession';

describe('ProjectEditorSession', () => {
  it('连续提交逐步发布，撤销和重做只经过起点与终点', () => {
    const initial = createEmptyProject({ createdWith: 'test' });
    const project = new ProjectEditorSession(initial, { historyLimit: 2 });
    const active = new ActiveScenarioEditorSession(project);
    const group = Symbol();
    active.commit('rename', s => ({ ...s, name: 'edited' }));
    const before = project.snapshot.project;
    const changes = vi.fn();
    active.subscribe(changes);
    for (let index = 1; index <= 60; index++) {
      active.commit('move', s => ({ ...s, name: String(index) }), group);
      expect(active.snapshot.scenario.name).toBe(String(index));
    }
    expect(active.snapshot.revision).toBe(61);
    expect(changes).toHaveBeenCalledTimes(60);
    const after = project.snapshot.project;
    expect(active.undo()).toBe(true);
    expect(project.snapshot.project).toBe(before);
    expect(active.redo()).toBe(true);
    expect(project.snapshot.project).toBe(after);
    expect(active.undo()).toBe(true);
    expect(active.undo()).toBe(true);
    expect(project.snapshot.project).toBe(initial);
  });

  it('回到起点不挤掉已满的历史，也不丢失先前的重做分支', () => {
    const initial = createEmptyProject({ createdWith: 'test' });
    const project = new ProjectEditorSession(initial, { historyLimit: 1 });
    const active = new ActiveScenarioEditorSession(project);
    const group = Symbol();
    const adjust = (name: string) => active.commit('move', s => ({ ...s, name }), group);
    active.commit('rename', s => ({ ...s, name: 'edited' }));
    const edited = project.snapshot.project;
    adjust('temporary');
    adjust('edited');
    expect(project.snapshot.project).toBe(edited);
    expect(active.undo()).toBe(true);
    expect(project.snapshot.project).toBe(initial);
    adjust('temporary');
    expect(active.redo()).toBe(false);
    adjust(initial.scenarios[0]!.name);
    expect(active.canUndo).toBe(false);
    expect(active.redo()).toBe(true);
    expect(project.snapshot.project).toBe(edited);
  });

  it('同名的独立编辑、新分组和重做都会隔开前后两次操作', () => {
    const project = new ProjectEditorSession(createEmptyProject({ createdWith: 'test' }));
    const active = new ActiveScenarioEditorSession(project);
    const group = Symbol();
    const move = (name: string, id?: symbol) => active.commit('move', s => ({ ...s, name }), id);
    move('A', group);
    move('B');
    move('C', group);
    move('D', Symbol());
    active.undo();
    expect(active.snapshot.scenario.name).toBe('C');
    active.undo();
    expect(active.snapshot.scenario.name).toBe('B');
    active.undo();
    expect(active.snapshot.scenario.name).toBe('A');
    active.redo();
    active.redo();
    move('E', group);
    active.undo();
    expect(active.snapshot.scenario.name).toBe('C');
    active.redo();
    expect(active.snapshot.scenario.name).toBe('E');
    expect(active.canRedo).toBe(false);
  });

  it('替换项目清空未结束的分组，锁定时不能提交或撤销', () => {
    const initial = createEmptyProject({ createdWith: 'test' });
    const access = { readOnly: false };
    const project = new ProjectEditorSession(initial, { access });
    const active = new ActiveScenarioEditorSession(project);
    const id = Symbol();
    active.commit('move', s => ({ ...s, name: 'A' }), id);
    access.readOnly = true;
    expect(active.undo()).toBe(false);
    expect(active.commit('move', s => ({ ...s, name: 'B' }), id)).toBe(false);
    expect(active.snapshot.scenario.name).toBe('A');
    access.readOnly = false;
    expect(project.replaceProject(initial)).toBe(true);
    expect(active.undo()).toBe(false);
    expect(active.redo()).toBe(false);
  });

  it('browses a read-only project without changing the document or its undo and redo stacks', () => {
    const initial = createEmptyProject({ createdWith: 'test' });
    const second = createEmptyScenario('second', '另一个方案');
    initial.scenarios.push(second);
    let readOnly = false;
    const session = new ProjectEditorSession(initial, {
      access: {
        get readOnly() {
          return readOnly;
        },
      },
    });
    const active = new ActiveScenarioEditorSession(session);
    active.commit('rename', s => ({ ...s, name: 'A' }));
    active.commit('rename', s => ({ ...s, name: 'B' }));
    active.undo();
    const document = session.snapshot.project;
    readOnly = true;
    const onNavigate = vi.fn();
    active.subscribe(onNavigate);
    expect(session.selectScenario('second')).toBe(true);
    expect(active.snapshot.scenario).toBe(second);
    expect(active.readOnly).toBe(true);
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(session.snapshot.project).toBe(document);
    expect(session.snapshot.project.activeScenarioId).toBe(initial.activeScenarioId);
    expect(session.viewedProject.activeScenarioId).toBe('second');
    expect(session.selectScenario('second')).toBe(false);
    expect(session.selectScenario('missing')).toBe(false);
    const overwrite = vi.fn(() => initial);
    expect(session.commit('overwrite', overwrite)).toBe(false);
    expect(session.commitScenarioReplacement('reset', overwrite)).toBe(false);
    expect(session.replaceProject(initial)).toBe(false);
    const rename = vi.fn(s => ({ ...s, name: '禁止写入' }));
    expect(active.commit('rename', rename)).toBe(false);
    expect(overwrite).not.toHaveBeenCalled();
    expect(rename).not.toHaveBeenCalled();
    expect([session.canUndo, session.canRedo, active.undo(), active.redo()]).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(onNavigate).toHaveBeenCalledOnce();
    readOnly = false;
    expect(session.canUndo && session.canRedo).toBe(true);
    expect(active.commit('rename', s => ({ ...s, name: 'C' }))).toBe(true);
    expect(active.snapshot.scenario.id).toBe('second');
    expect(session.snapshot.project.scenarios[0]!.name).toBe('A');
    expect(session.snapshot.project.scenarios[1]!.name).toBe('C');
    expect(active.undo()).toBe(true);
    expect(active.snapshot.scenario).toBe(second);
    expect(active.redo()).toBe(true);
    expect(active.snapshot.scenario.name).toBe('C');
  });

  it('protects a read-only scenario in project commands, replacement and history while siblings remain editable', () => {
    const initial = createEmptyProject({ createdWith: 'test' });
    const first = initial.scenarios[0]!;
    initial.scenarios.push(createEmptyScenario('second', '另一个方案'));
    const lockedIds: string[] = [];
    const session = new ProjectEditorSession(initial, {
      access: { readOnlyScenarioIds: lockedIds },
    });
    const active = new ActiveScenarioEditorSession(session);
    active.commit('rename', s => ({ ...s, name: 'A' }));
    lockedIds.push(first.id);
    expect(active.readOnly).toBe(true);
    expect(active.commit('rename', s => ({ ...s, name: 'B' }))).toBe(false);
    expect(session.undo()).toBe(false);
    expect(session.replaceProject(initial)).toBe(false);
    expect(session.commitScenarioReplacement('reset', () => initial)).toBe(false);
    expect(session.selectScenario('second')).toBe(true);
    expect(active.readOnly).toBe(false);
    expect(active.commit('rename', s => ({ ...s, name: 'C' }))).toBe(true);
    const before = session.snapshot.project;
    expect(session.commit('deleteOther', p => ({ ...p, scenarios: p.scenarios.slice(1) }))).toBe(
      false,
    );
    expect(session.commit('duplicateId', p => ({ ...p, scenarios: [...p.scenarios, first] }))).toBe(
      false,
    );
    expect(session.commitScenarioReplacement('resetAll', () => initial)).toBe(false);
    expect(session.snapshot.project).toBe(before);
    expect(active.undo()).toBe(true);
    lockedIds.push('second');
    expect(session.canRedo).toBe(false);
    expect(session.redo()).toBe(false);
  });

  it('提交非法方案身份时保留当前项目和撤销历史', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    const session = new ProjectEditorSession(project);
    const active = new ActiveScenarioEditorSession(session);
    expect(() => session.commit('delete', before => ({ ...before, scenarios: [] }))).toThrow();
    expect(session.snapshot.project).toBe(project);
    expect(() =>
      session.commit('duplicate', before => ({
        ...before,
        scenarios: [...before.scenarios, { ...active.snapshot.scenario }],
      })),
    ).toThrow();
    expect(session.canUndo).toBe(false);
    expect(active.snapshot.revision).toBe(0);
  });

  it('keeps project templates and active scenario edits in one undo history', () => {
    const initial = createEmptyProject({
      createdWith: 'test',
    });
    const projectSession = new ProjectEditorSession(initial);
    const scenarioSession = new ActiveScenarioEditorSession(projectSession);

    projectSession.commit('addTemplate', project => ({
      ...project,
      definitionLibrary: {
        operators: {},
        weapons: {},
        gears: {},
        gearSets: {},
      },
    }));
    scenarioSession.commit('renameScenario', scenario => ({ ...scenario, name: 'Changed' }));

    expect(scenarioSession.snapshot.scenario.name).toBe('Changed');
    expect(scenarioSession.undo()).toBe(true);
    expect(scenarioSession.snapshot.scenario.name).toBe('Scenario 1');
    expect(scenarioSession.undo()).toBe(true);
    expect(projectSession.snapshot.project).toBe(initial);
  });

  it('replaces an opened project and clears history from the previous document', () => {
    const initial = createEmptyProject({
      createdWith: 'test',
    });
    const opened = createEmptyProject({
      projectId: 'opened-project',
      createdWith: 'test',
    });
    const projectSession = new ProjectEditorSession(initial);

    projectSession.commit('rename', project => ({
      ...project,
      scenarios: project.scenarios.map(scenario => ({ ...scenario, name: 'Changed' })),
    }));
    expect(projectSession.canUndo).toBe(true);
    projectSession.replaceProject(opened);

    expect(projectSession.snapshot.project).toBe(opened);
    expect(projectSession.snapshot.lastCommand).toBe('openProject');
    expect(projectSession.canUndo).toBe(false);
    expect(projectSession.canRedo).toBe(false);
  });
});
