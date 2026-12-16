import { placeScenarioEnemy } from '../../../application/editor/enemyEditorCommands';
import { appendScenarioMarkers, markersOfKind } from '../../../core/project/scenarioMarkers';
import type { EnemyInstanceDocument, ScenarioDocument } from '../../../core/project/schema';
import type { TimelineDocumentIdAllocator } from '../../../application/editor/projectDocumentIdAllocator';

export interface EnemyTrackClipboard {
  enemy: EnemyInstanceDocument;
  targetFrames: number[];
}

export function copyEnemyTrack(
  scenario: ScenarioDocument,
  enemy: EnemyInstanceDocument,
): EnemyTrackClipboard {
  return {
    enemy: structuredClone(enemy),
    targetFrames: markersOfKind(scenario, 'enemyTargetSwitch')
      .filter(marker => marker.enemyId === enemy.id)
      .map(marker => marker.frame),
  };
}

/** 主目标每帧只有一个，粘贴保留目标方案已安排的切换。 */
export function pasteEnemyTrack(
  scenario: ScenarioDocument,
  clipboard: EnemyTrackClipboard,
  ids: TimelineDocumentIdAllocator,
  beforeId?: string,
) {
  const enemy = structuredClone(clipboard.enemy);
  enemy.id = ids.allocate('enemy');
  for (const change of enemy.enemy.lifecycle?.presenceChanges ?? [])
    change.id = ids.allocate('enemyPresence');
  const next = placeScenarioEnemy(scenario, enemy, beforeId);
  if (next === scenario) return null;
  const occupied = new Set(
    markersOfKind(scenario, 'enemyTargetSwitch').map(marker => marker.frame),
  );
  const { prepFrames, durationFrames } = scenario.battle;
  const targets = clipboard.targetFrames
    .filter(frame => frame >= -prepFrames && frame <= durationFrames && !occupied.has(frame))
    .map(frame => ({
      kind: 'enemyTargetSwitch' as const,
      id: ids.allocate('enemyTarget'),
      frame,
      enemyId: enemy.id,
    }));
  return {
    scenario: appendScenarioMarkers(next, targets),
    enemyId: enemy.id,
    skipped: clipboard.targetFrames.length - targets.length,
  };
}
