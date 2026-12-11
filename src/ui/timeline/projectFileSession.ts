import { onScopeDispose, ref, toRaw } from 'vue';
import type { ProjectEditorSession } from '../../application/editor/projectEditorSession';
import { serializeProjectDocument } from '../../core/project/serialization';
import { saveBrowserProject } from '../../data/browserProjectStorage';
import { decompressProjectCode, downloadBlob, projectFilename } from './timelineExport';
import {
  selectProjectExportScope,
  type ExportScenarioScope,
} from '../../application/editor/projectTransfer';
export { selectProjectExportScope } from '../../application/editor/projectTransfer';
import { readProjectCodeFromPng } from './pngProjectData';
import type { BattleInputRecording } from '../../core/input-recording/battleInputRecording';
import type { RecordedButtonPress } from '../../core/input-recording/recordedButtonPresses';
import type {
  ImportedTimelineFile,
  ImportWorkerResponse,
  ImportWorkerResult,
} from './timelineImportFile.worker';

/** 项目会话负责浏览器自动保存、文件读取代次和保存未完成时的离页保护。 */
export function useProjectFileSession(
  projectSession: ProjectEditorSession,
  options: { persistToBrowser?: boolean } = {},
) {
  const browserSaveError = ref<string | null>(null);
  let pendingBrowserSaves = 0;
  const projectFileReader = createProjectFileReader(() => projectSession.snapshot.revision);
  const unsubscribe = projectSession.subscribe(snapshot => {
    if (options.persistToBrowser && !projectSession.readOnly) {
      pendingBrowserSaves += 1;
      void saveBrowserProject(snapshot.project).then(
        () => {
          browserSaveError.value = null;
          pendingBrowserSaves -= 1;
        },
        error => {
          browserSaveError.value =
            error instanceof Error ? error.message : '浏览器项目自动保存失败';
          pendingBrowserSaves -= 1;
        },
      );
    }
  });
  function exportProjectFile(filename?: string, scope: ExportScenarioScope = 'all') {
    const project = selectProjectExportScope(projectSession.viewedProject, scope);
    const content = serializeProjectDocument(project, true);
    const activeScenario = project.scenarios.find(value => value.id === project.activeScenarioId);
    const fileBase = (activeScenario?.name ?? project.activeScenarioId)
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    downloadProjectJson(
      content,
      filename === undefined ? `${fileBase || 'endaxis-project'}.json` : projectFilename(filename),
    );
  }
  function protectPendingBrowserSave(event: BeforeUnloadEvent) {
    if (!options.persistToBrowser || (pendingBrowserSaves === 0 && browserSaveError.value === null))
      return;
    event.preventDefault();
    event.returnValue = '';
  }
  window.addEventListener('beforeunload', protectPendingBrowserSave);
  onScopeDispose(() => {
    unsubscribe();
    projectFileReader.dispose();
    window.removeEventListener('beforeunload', protectPendingBrowserSave);
  });
  return {
    browserSaveError,
    projectFileReader,
    exportProjectFile,
  };
}

/** File selection is replaceable work: only the newest read may reach project parsing.
 * A revision protects intervening edits, including an undo back to the same document object. */
export function createProjectFileReader(getProjectRevision: () => number) {
  let active: AbortController | undefined;
  let disposed = false;
  async function read<T>(readContent: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    if (disposed) return null;
    active?.abort();
    const request = new AbortController();
    active = request;
    const revision = getProjectRevision();
    try {
      const content = await readContent(request.signal);
      if (request.signal.aborted) return null;
      if (revision !== getProjectRevision()) {
        throw new Error('读取文件期间当前项目已变化，请重新加载');
      }
      return content;
    } catch (error) {
      if (request.signal.aborted) return null;
      throw error;
    } finally {
      if (active === request) active = undefined;
    }
  }
  return {
    read,
    dispose(): void {
      disposed = true;
      active?.abort();
    },
  };
}

export async function readTimelineFile(
  file: File,
  signal: AbortSignal,
): Promise<ImportedTimelineFile> {
  if (/\.png$/i.test(file.name) || file.type === 'image/png') {
    const code = await readProjectCodeFromPng(file);
    if (code === null) throw new Error('这张 PNG 图片没有 Endaxis 项目数据');
    return { kind: 'project', content: await decompressProjectCode(code) };
  }
  const result = await readWithImportWorker(file, signal);
  if (result.kind === 'buttonPresses') throw new Error('Expected imported file contents');
  return result;
}

export async function readRecordedButtonPresses(
  recording: BattleInputRecording,
  signal?: AbortSignal,
): Promise<readonly RecordedButtonPress[]> {
  const result = await readWithImportWorker(toRaw(recording), signal);
  if (result.kind !== 'buttonPresses') throw new Error('Expected recorded button presses');
  return result.buttonPresses;
}

async function readWithImportWorker(
  request: File | BattleInputRecording,
  signal?: AbortSignal,
): Promise<ImportWorkerResult> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./timelineImportFile.worker.ts', import.meta.url), {
    type: 'module',
  });
  let abort: (() => void) | undefined;
  try {
    return await new Promise<ImportWorkerResult>((resolve, reject) => {
      abort = () => reject(signal?.reason);
      signal?.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<ImportWorkerResponse>) =>
        data.kind === 'error' ? reject(new Error(data.message)) : resolve(data);
      worker.onerror = event => reject(new Error(event.message));
      worker.onmessageerror = () => reject(new Error('Unable to read file from import worker'));
      worker.postMessage(request);
    });
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
  }
}

/** 触发浏览器下载，不把点击等同于持久化备份；对象 URL 保留到浏览器消费后再释放。 */
export function downloadProjectJson(content: string, filename: string): void {
  downloadBlob(new Blob([content], { type: 'application/json' }), filename);
}
