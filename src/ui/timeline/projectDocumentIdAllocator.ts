import type { EndaxisProjectDocument } from '../../core/project/schema';
import type {
  TimelineDocumentIdAllocator,
  TimelineDocumentIdKind,
} from './interaction/placeSkillGroup';

function collectPersistedIds(value: unknown, output: Set<string>): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach(item => collectPersistedIds(item, output));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === 'id' && typeof child === 'string') output.add(child);
    collectPersistedIds(child, output);
  }
}

function normalizedDocumentScope(activeScenarioId: string): string {
  const projectPrefix = activeScenarioId.replace(/:scenario:[^:]+$/, '');
  const normalized = projectPrefix.trim().replace(/[^A-Za-z0-9._-]+/g, '-');
  return normalized.length > 0 ? normalized : 'project';
}

/** 一次批量编辑共用同一份项目快照。下一次编辑重新取项目，避免打开存档后复用旧索引。 */
export function createProjectDocumentIdAllocator(getProject: () => EndaxisProjectDocument) {
  const cursors = new Map<TimelineDocumentIdKind, number>();
  function batch(): TimelineDocumentIdAllocator {
    const project = getProject();
    const used = new Set<string>();
    collectPersistedIds(project, used);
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
