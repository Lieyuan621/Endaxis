import { levelEnemies } from '../../core/project/level';
import type { EndaxisProjectDocument } from '../../core/project/schema';
import type { ScenarioMarkerDocument } from '../../core/project/scenarioMarkers';

export type TimelineDocumentIdKind =
  | Exclude<ScenarioMarkerDocument['kind'], 'enemyTargetSwitch'>
  | 'enemyTarget'
  | 'enemy'
  | 'enemyPresence'
  | 'track'
  | 'skillCast'
  | 'connection';

export interface TimelineDocumentIdAllocator {
  allocate(kind: TimelineDocumentIdKind): string;
}

/** 只索引文档里的对象身份。按键采样、技能图节点和参数内容都不会在时间轴上分配 ID。 */
function persistedIds(project: EndaxisProjectDocument) {
  const used = new Set<string>();
  const reserve = ({ id }: { readonly id: string }) => used.add(id);
  for (const group of Object.values(project.definitionLibrary ?? {})) {
    if (group) Object.values<{ id: string }>(group).forEach(reserve);
  }
  for (const scenario of project.scenarios) {
    reserve(scenario);
    scenario.markers.forEach(reserve);
    scenario.connections.forEach(reserve);
    scenario.mechanics.selections.forEach(reserve);
    scenario.inputRecording?.recording.devices.forEach(reserve);
    for (const track of scenario.tracks) {
      if (!track) continue;
      reserve(track);
      track.skillCasts.forEach(reserve);
    }
    for (const instance of levelEnemies(scenario.level)) {
      reserve(instance);
      instance.enemy.lifecycle?.presenceChanges.forEach(reserve);
    }
  }
  return used;
}

function normalizedDocumentScope(activeScenarioId: string): string {
  const projectPrefix = activeScenarioId.replace(/:scenario:[^:]+$/, '');
  const normalized = projectPrefix.trim().replace(/[^A-Za-z0-9._-]+/g, '-');
  return normalized.length > 0 ? normalized : 'project';
}

/** 一次批量编辑共用同一份项目快照。下次编辑重新取项目，覆盖撤销、合并或打开存档后的变化。 */
export function createProjectDocumentIdAllocator(getProject: () => EndaxisProjectDocument) {
  const cursors = new Map<TimelineDocumentIdKind, number>();
  function batch(): TimelineDocumentIdAllocator {
    const project = getProject();
    const used = persistedIds(project);
    const scope = normalizedDocumentScope(project.activeScenarioId);
    return {
      allocate(kind) {
        const prefix = `${kind}:${scope}:`;
        let cursor = (cursors.get(kind) ?? 0) + 1;
        while (used.has(prefix + cursor)) cursor++;
        cursors.set(kind, cursor);
        return prefix + cursor;
      },
    };
  }
  return { batch, allocate: (kind: TimelineDocumentIdKind) => batch().allocate(kind) };
}
