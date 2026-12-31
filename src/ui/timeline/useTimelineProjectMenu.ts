import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  activeScenario,
  type ProjectEditorSession,
  type ProjectEditorSnapshot,
} from '../../application/editor/projectEditorSession';
import { useTimelineEditorAccess } from './timelineEditorAccess';
import type { useAsyncModalBoundary } from '../interaction/useAsyncModalBoundary';
import {
  addProjectScenario,
  deleteActiveScenario,
  duplicateActiveScenario,
  MAX_PROJECT_SCENARIOS,
  renameActiveScenario,
} from './scenarioProjectCommands';

interface ProjectFileActions {
  open(): void;
  receive(): void;
  teamScreenshot(): void;
  export(): void;
  reset(): void;
}

export interface TimelineProjectMenu extends ProjectFileActions {
  readonly activeId: string;
  readonly name: string;
  readonly scenarios: readonly { readonly id: string; readonly name: string }[];
  select(id: string): void;
  rename(name: string): void;
  add(): void;
  duplicate(): void;
  remove(): void;
}

export function useTimelineProjectMenu(
  session: ProjectEditorSession,
  snapshot: () => ProjectEditorSnapshot,
  boundary: ReturnType<typeof useAsyncModalBoundary>,
  files: ProjectFileActions,
  notifySuccess: (message: string) => void,
) {
  const { t } = useI18n({ useScope: 'global' });
  function createScenario(mode: 'new' | 'duplicate'): void {
    const project = session.snapshot.project;
    if (project.scenarios.length >= MAX_PROJECT_SCENARIOS) {
      ElMessage.warning(t('timeline.scenario.limit', { max: MAX_PROJECT_SCENARIOS }));
      return;
    }
    if (mode === 'duplicate') {
      if (
        session.commit('duplicateScenario', current =>
          duplicateActiveScenario(current, t('timeline.scenario.copySuffix')),
        )
      )
        notifySuccess(t('timeline.scenario.duplicated'));
      return;
    }
    session.commit('addScenario', current =>
      addProjectScenario(
        current,
        t('timeline.scenario.defaultName', { index: current.scenarios.length + 1 }),
      ),
    );
  }

  async function removeScenario(): Promise<void> {
    const selected = session.snapshot;
    try {
      await boundary.run(() =>
        ElMessageBox.confirm(
          t('timeline.scenario.deleteConfirm'),
          t('timeline.scenario.deleteTitle'),
          {
            confirmButtonText: t('common.delete'),
            cancelButtonText: t('common.cancel'),
            type: 'warning',
          },
        ),
      );
    } catch {
      return;
    }
    if (selected !== session.snapshot) return;
    const changed = session.commit('deleteScenario', deleteActiveScenario);
    if (!changed) return;
    notifySuccess(t('timeline.scenario.deleted'));
  }

  return computed<TimelineProjectMenu>(() => {
    const { project, activeScenarioId: activeId } = snapshot();
    return {
      ...files,
      activeId,
      name: activeScenario(project, activeId).name,
      scenarios: project.scenarios,
      select: id => session.selectScenario(id),
      rename: name =>
        session.commit('renameScenario', project => renameActiveScenario(project, name)),
      add: () => createScenario('new'),
      duplicate: () => createScenario('duplicate'),
      remove: removeScenario,
    };
  });
}

export function useScenarioRename(menu: () => TimelineProjectMenu, before?: () => void) {
  const { scenarioReadOnly } = useTimelineEditorAccess();
  const renaming = ref(false);
  const renameDraft = ref('');
  const renameInput = useTemplateRef<{ focus: () => void; select: () => void }>('renameInput');
  function beginRename() {
    if (scenarioReadOnly.value) return;
    before?.();
    renameDraft.value = menu().name;
    renaming.value = true;
    void nextTick(() => {
      renameInput.value?.focus();
      renameInput.value?.select();
    });
  }
  function cancelRename() {
    renaming.value = false;
    renameDraft.value = '';
  }
  function finishRename() {
    if (!renaming.value) return;
    const name = renameDraft.value.trim();
    cancelRename();
    if (!scenarioReadOnly.value && name && name !== menu().name) menu().rename(name);
  }
  // 切换方案、外部改名或进入只读时，旧输入框的 blur 不能改写当前方案。
  watch([() => menu().activeId, () => menu().name, scenarioReadOnly], cancelRename, {
    flush: 'sync',
  });
  return { renaming, renameDraft, beginRename, cancelRename, finishRename };
}
