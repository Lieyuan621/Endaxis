import { markersOfKind } from '../../core/project/scenarioMarkers';
import { describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptyScenario } from '../../core/project/createProject';
import { ProjectEditorSession } from '../../application/editor/projectEditorSession';
import { resetProjectScenarios } from './scenarioProjectCommands';

describe('scenario reset', () => {
  it('clears battle state without changing other scenarios and supports undo', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    const current = project.scenarios[0]!;
    current.markers = [
      ...current.markers.filter(marker => marker.kind !== 'cycleBoundary'),
      { kind: 'cycleBoundary' as const, id: 'boundary', frame: 30 },
    ];
    current.tracks[0] = {
      id: 'track',
      operator: null,
      weapon: null,
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
      initialState: { ultimateEnergy: 50 },
      skillCasts: [],
    };
    const other = createEmptyScenario('other', 'Dependent');
    project.scenarios.push(other);
    const session = new ProjectEditorSession(project);
    session.commit('reset', value => resetProjectScenarios(value, 'currentKeepLoadout'));
    const reset = session.snapshot.project;
    expect(reset.scenarios[0]!.tracks[0]!.id).toBe('track');
    expect(reset.scenarios[0]!.tracks[0]!.initialState.ultimateEnergy).toBe(0);
    expect(markersOfKind(reset.scenarios[0]!, 'cycleBoundary')).toEqual([]);
    expect(reset.scenarios[0]!.editor.prepExpanded).toBe(false);
    expect(reset.scenarios[1]).toBe(other);
    expect(markersOfKind(current, 'cycleBoundary')).toHaveLength(1);
    session.undo();
    expect(session.snapshot.project).toBe(project);
    session.redo();
    expect(session.snapshot.project).toBe(reset);
  });

  it('resets all scenarios without deleting the project template library', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    project.scenarios.push(createEmptyScenario('second', 'Second'));
    project.activeScenarioId = 'second';
    const reset = resetProjectScenarios(project, 'all', '方案1');
    expect(reset.scenarios).toHaveLength(1);
    expect(reset.scenarios[0]!.name).toBe('方案1');
    expect(reset.scenarios[0]!.tracks).toEqual([null, null, null, null]);
    expect(reset.scenarios[0]!.battle.resourceRules.spRecoveryPerSecond).toBe(8);
    expect(reset.definitionLibrary).toBe(project.definitionLibrary);
    expect(reset.activeScenarioId).toBe(project.activeScenarioId);
    expect(project.scenarios).toHaveLength(2);
  });
});
