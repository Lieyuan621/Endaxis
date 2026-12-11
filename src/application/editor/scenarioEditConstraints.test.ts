import { expect, it, vi } from 'vitest';
import { createEmptyProject } from '../../core/project/createProject';
import type { ScenarioDocument } from '../../core/project/schema';
import { createScenarioEditorSession } from '../../test/scenarioEditorSession';
import { ActiveScenarioEditorSession, ProjectEditorSession } from './projectEditorSession';
import { ScenarioEditConstraintError } from './scenarioEditConstraints';

function fixture() {
  const project = createEmptyProject({ createdWith: 'test' });
  project.scenarios[0]!.tracks[0] = {
    id: 'track',
    operator: null,
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy: 0 },
    skillCasts: [
      {
        id: 'anchor',
        source: { kind: 'custom', actionType: 'test', name: 'anchor' },
        placement: { startFrame: 10 },
      },
      {
        id: 'locked',
        source: { kind: 'custom', actionType: 'test', name: 'locked' },
        placement: { afterCastId: 'anchor' },
        presentation: { locked: true },
      },
    ],
  };
  return project;
}

function moving(scenario: ScenarioDocument): ScenarioDocument {
  const next = structuredClone(scenario);
  next.tracks[0]!.skillCasts[0]!.placement = { startFrame: 20 };
  return next;
}

it('拒绝间接移动锁定成员，失败不发布、不记历史，项目级批量命令也不能绕过', () => {
  const project = fixture();
  const single = createScenarioEditorSession(project.scenarios[0]!);
  const projectSession = new ProjectEditorSession(project);
  const active = new ActiveScenarioEditorSession(projectSession);
  for (const session of [single, active]) {
    const subscriber = vi.fn();
    session.subscribe(subscriber);
    expect(() => session.commit('move', moving)).toThrow(ScenarioEditConstraintError);
    expect(session.snapshot.revision).toBe(0);
    expect(session.canUndo).toBe(false);
    expect(subscriber).not.toHaveBeenCalled();
  }
  expect(() =>
    projectSession.commit('batch', before => ({
      ...before,
      scenarios: before.scenarios.map(scenario => ({ ...moving(scenario), name: 'changed' })),
    })),
  ).toThrow(ScenarioEditConstraintError);
  expect(projectSession.snapshot.project).toBe(project);
});

it('位置锁允许参数和外观修改；单独解锁后可移动，撤销重做恢复锁和位置', () => {
  const session = createScenarioEditorSession(fixture().scenarios[0]!);
  session.commit('appearance', before => {
    const next = structuredClone(before);
    next.tracks[0]!.skillCasts[1]!.presentation!.color = 'red';
    next.tracks[0]!.skillCasts[1]!.simulationInputs = { randomSeed: 42 };
    return next;
  });
  expect(() =>
    session.commit('unlock-and-move', before => {
      const next = moving(before);
      next.tracks[0]!.skillCasts[1]!.presentation!.locked = false;
      return next;
    }),
  ).toThrow(ScenarioEditConstraintError);
  session.commit('unlock', before => {
    const next = structuredClone(before);
    next.tracks[0]!.skillCasts[1]!.presentation!.locked = false;
    return next;
  });
  session.commit('move', moving);
  session.undo();
  session.undo();
  expect(session.snapshot.scenario.tracks[0]!.skillCasts[1]!.presentation!.locked).toBe(true);
  session.redo();
  session.redo();
  expect(session.snapshot.scenario.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(20);
});

it('禁止删除锁块或其前驱，但允许删除整个方案', () => {
  const project = fixture();
  for (const id of ['anchor', 'locked']) {
    const session = createScenarioEditorSession(project.scenarios[0]!);
    expect(() =>
      session.commit('delete', before => {
        const next = structuredClone(before);
        next.tracks[0]!.skillCasts = next.tracks[0]!.skillCasts.filter(cast => cast.id !== id);
        return next;
      }),
    ).toThrow(ScenarioEditConstraintError);
  }
  const other = structuredClone(project.scenarios[0]!);
  other.id = 'other';
  project.scenarios.push(other);
  const session = new ProjectEditorSession(project);
  expect(
    session.commit('deleteScenario', before => ({
      ...before,
      activeScenarioId: other.id,
      scenarios: [other],
    })),
  ).toBe(true);
});
