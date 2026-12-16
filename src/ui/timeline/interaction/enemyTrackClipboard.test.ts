import { expect, it } from 'vitest';
import { createEmptyProject } from '../../../core/project/createProject';
import { firstScenarioEnemy, levelEnemies } from '../../../core/project/level';
import { enemyTargetInputs } from '../../../core/project/scenarioMarkers';
import {
  parseProjectDocument,
  serializeProjectDocument,
} from '../../../core/project/serialization';
import { createProjectDocumentIdAllocator } from '../../../application/editor/projectDocumentIdAllocator';
import { copyEnemyTrack, pasteEnemyTrack } from './enemyTrackClipboard';

it('跨方案粘贴保留绝对时间，重复粘贴不覆盖已有主目标，保存后能重新载入', () => {
  const project = createEmptyProject({ createdWith: 'test' });
  const scenario = project.scenarios[0]!;
  const enemy = firstScenarioEnemy(scenario);
  enemy.enemy.lifecycle = {
    spawnFrame: -10,
    presenceChanges: [{ id: 'presence:original', frame: 60, present: false }],
    deathFrame: 90,
  };
  scenario.battle.prepFrames = 10;
  scenario.markers = [-5, 45].map(frame => ({
    kind: 'enemyTargetSwitch',
    id: 'switch:' + frame,
    frame,
    enemyId: enemy.id,
  }));
  const clipboard = copyEnemyTrack(scenario, enemy);
  const ids = createProjectDocumentIdAllocator(() => project);
  const target = { ...scenario, markers: [], battle: { ...scenario.battle, prepFrames: 0 } };
  const first = pasteEnemyTrack(target, clipboard, ids.batch())!;
  expect(first.skipped).toBe(1);
  const second = pasteEnemyTrack(first.scenario, clipboard, ids.batch(), first.enemyId)!;
  expect(second.skipped).toBe(2);
  project.scenarios[0] = second.scenario;
  const restored = parseProjectDocument(serializeProjectDocument(project));
  if (!restored.ok) throw new Error('invalid project');
  const result = restored.value.scenarios[0]!;
  expect(enemyTargetInputs(result)).toEqual([
    { id: expect.any(String), frame: 45, targetId: first.enemyId },
  ]);
  const copies = levelEnemies(result.level);
  expect(copies.map(c => c.id)).toEqual([enemy.id, second.enemyId, first.enemyId]);
  expect(new Set(copies.map(c => c.enemy.lifecycle?.presenceChanges[0]?.id)).size).toBe(3);
  expect(copies[2]?.enemy.lifecycle?.spawnFrame).toBe(-10);
  expect(clipboard.enemy).toEqual(enemy);
  expect(clipboard.targetFrames).toEqual([-5, 45]);
});
