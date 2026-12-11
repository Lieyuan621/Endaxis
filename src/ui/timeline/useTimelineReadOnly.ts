import { onMounted, onScopeDispose, reactive, watch } from 'vue';

import type { ProjectEditorAccess } from '../../application/editor/projectEditorSession';

declare global {
  interface Window {
    endaxisSetReadOnly?: (scope: 'project' | 'scenario', enabled: boolean) => void;
  }
}

export function useTimelineReadOnly(host: ProjectEditorAccess) {
  const access = reactive({ readOnly: false, readOnlyScenarioIds: [] as string[] });
  watch(
    () => host.readOnly === true,
    value => {
      access.readOnly = value;
    },
    { immediate: true, flush: 'sync' },
  );
  watch(
    () => [...new Set(host.readOnlyScenarioIds)],
    (ids, previous) => {
      if (previous && ids.length === previous.length && ids.every(id => previous.includes(id)))
        return;
      access.readOnlyScenarioIds = ids;
    },
    { immediate: true, flush: 'sync' },
  );

  function registerConsoleCommand(activeScenarioId: () => string) {
    if (!import.meta.env.DEV) return;
    const setReadOnly = (scope: 'project' | 'scenario', enabled: boolean) => {
      if ((scope !== 'project' && scope !== 'scenario') || typeof enabled !== 'boolean')
        throw new TypeError("endaxisSetReadOnly('project' | 'scenario', true | false)");
      if (scope === 'project') {
        access.readOnly = enabled;
        return;
      }
      const id = activeScenarioId();
      if (access.readOnlyScenarioIds.includes(id) === enabled) return;
      if (enabled) access.readOnlyScenarioIds.push(id);
      else access.readOnlyScenarioIds = access.readOnlyScenarioIds.filter(value => value !== id);
    };

    onMounted(() => {
      window.endaxisSetReadOnly = setReadOnly;
    });
    onScopeDispose(() => {
      if (window.endaxisSetReadOnly === setReadOnly) delete window.endaxisSetReadOnly;
    });
  }
  return { access, registerConsoleCommand };
}
