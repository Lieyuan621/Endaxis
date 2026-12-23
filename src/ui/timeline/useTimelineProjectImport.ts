import { h, onMounted, onScopeDispose, ref, shallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElLoading, ElMessage, ElMessageBox } from 'element-plus';
import { type OperatorBuildPreset } from '../../application/editor/operatorBuildPreset';
import { readOperatorPresetFile } from '../../application/editor/operatorBuildPresetFile';
import { ProjectTemplateMismatch } from '../../application/editor/projectTransfer';
import { openParsedProject } from '../../application/openProject';
import { inspectProjectInput, parseProjectDocument } from '../../core/project/serialization';
import type { EndaxisProjectDocument } from '../../core/project/schema';
import type { ProjectGameDataRepository } from '../../data/projectGameDataRepository';
import type { useAsyncModalBoundary } from '../interaction/useAsyncModalBoundary';
import {
  formatLegacyConversionReport,
  type LegacyConversionReportView,
} from './legacyConversionReport';
import {
  ProjectChangedDuringImport,
  readTimelineFile,
  type createProjectFileReader,
} from './projectFileSession';
import { projectOpenFailureMessage } from './projectOpenFailureMessage';
import { decompressProjectCode, downloadBlob } from './timelineExport';
import type { BattleInputRecording } from '../../core/input-recording/battleInputRecording';
import type { RecordedButtonPress } from '../../core/input-recording/recordedButtonPresses';

export type ProjectImportSelection = { mode: 'replace' | 'append'; scenarioIds: string[] };

type ModalBoundary = ReturnType<typeof useAsyncModalBoundary>;

/** 新的文件或分享码取代旧请求时，旧对话框也一起关闭。 */
function importPrompt<T, R>(boundary: ModalBoundary, cancelled: R) {
  const pending = shallowRef<T | null>(null);
  let resolve: ((choice: R) => void) | undefined;
  function finish(choice: R) {
    pending.value = null;
    resolve?.(choice);
    resolve = undefined;
  }
  async function ask(value: T, signal: AbortSignal) {
    const cancel = () => finish(cancelled);
    try {
      return await boundary.run(
        () =>
          new Promise<R>(accept => {
            signal.throwIfAborted();
            pending.value = value;
            resolve = accept;
            signal.addEventListener('abort', cancel, { once: true });
          }),
      );
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
  return { pending, ask, finish };
}

export function useTimelineProjectImport(options: {
  reader: ReturnType<typeof createProjectFileReader>;
  projectReadOnly: { readonly value: boolean };
  boundary: ModalBoundary;
  repository: ProjectGameDataRepository;
  ensureAllGameData(): Promise<void>;
  definitionsChanged(): void;
  acceptProject(
    project: EndaxisProjectDocument,
    legacy: boolean,
    selection: ProjectImportSelection,
  ): Promise<boolean>;
  importRecording(
    recording: BattleInputRecording,
    presses: readonly RecordedButtonPress[],
  ): Promise<void>;
}) {
  const { t } = useI18n();
  const showReceiveDialog = ref(false);
  const receivingProjectCode = ref(false);
  const incomingPresets = shallowRef<OperatorBuildPreset[] | null>(null);
  const legacy = importPrompt<string, boolean>(options.boundary, false);
  const selection = importPrompt<EndaxisProjectDocument, ProjectImportSelection | null>(
    options.boundary,
    null,
  );

  async function reportConversion(message: string, blocked: boolean) {
    try {
      await options.boundary.run(() =>
        ElMessageBox.alert(
          h(
            'div',
            {
              style: {
                maxHeight: '55vh',
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              },
            },
            message,
          ),
          t(blocked ? 'timeline.legacyConversion.failed' : 'timeline.legacyConversion.report'),
          { confirmButtonText: t('common.confirm'), type: blocked ? 'error' : 'warning' },
        ),
      );
    } catch {
      // 关闭报告不改变转换结果。
    }
  }

  async function convertLegacy(input: unknown, signal: AbortSignal) {
    const loading = ElLoading.service({
      lock: true,
      text: t('timeline.legacyConversion.converting'),
    });
    try {
      const [{ convertLegacyTimeline }, { default: mappings }, { createEditorSimulationService }] =
        await Promise.all([
          import('../../application/legacyTimeline/convert'),
          import('../../application/legacyTimeline/mappings.json'),
          import('../../application/simulation/editorSimulationService'),
          options.ensureAllGameData(),
        ]);
      signal.throwIfAborted();
      const service = await createEditorSimulationService(options.repository);
      signal.throwIfAborted();
      return convertLegacyTimeline(
        input,
        options.repository,
        service,
        mappings as Parameters<typeof convertLegacyTimeline>[3],
      );
    } finally {
      loading.close();
    }
  }

  async function prepareProject(content: string, signal: AbortSignal) {
    let input: unknown;
    try {
      input = JSON.parse(content);
    } catch {
      input = content;
    }
    let report: LegacyConversionReportView | undefined;
    if (inspectProjectInput(input).kind === 'legacy') {
      if (!(await legacy.ask(content, signal))) return;
      signal.throwIfAborted();
      try {
        const conversion = await convertLegacy(input, signal);
        report = conversion.report;
        if (!conversion.project) {
          await reportConversion(formatLegacyConversionReport(report), true);
          return;
        }
        input = conversion.project;
      } catch (error) {
        signal.throwIfAborted();
        await reportConversion(error instanceof Error ? error.message : String(error), true);
        return;
      }
    }
    const parsed = parseProjectDocument(input);
    if (parsed.ok && (await options.repository.ensureProjectDefinitions(parsed.value)))
      options.definitionsChanged();
    signal.throwIfAborted();
    const result = openParsedProject(parsed, { gameDataRepository: options.repository });
    if (!result.ok) throw new Error(projectOpenFailureMessage(result));
    const choice = await selection.ask(result.project, signal);
    if (!choice) return;
    return async () => {
      if (!(await options.acceptProject(result.project, !!report, choice))) return false;
      if (report && (report.issues.length || report.fatalIssues.length))
        await reportConversion(formatLegacyConversionReport(report), false);
      return true;
    };
  }

  async function preparePresets(content: string) {
    let presets: OperatorBuildPreset[];
    try {
      presets = readOperatorPresetFile(content);
    } catch {
      throw new Error(t('operatorPresets.importError'));
    }
    await options.ensureAllGameData();
    return () => {
      incomingPresets.value = presets;
      return true;
    };
  }

  async function openProjectFile(source: File | string, recordingOnly = false): Promise<boolean> {
    if (options.projectReadOnly.value) return false;
    try {
      // 校验、加载资源和选择范围都在同一次读取中完成，项目版本仍有效才提交。
      const apply = await options.reader.read(async signal => {
        const input =
          typeof source === 'string'
            ? { kind: 'project' as const, content: await decompressProjectCode(source) }
            : await readTimelineFile(source, signal);
        signal.throwIfAborted();
        if (input.kind === 'recording')
          return async () => {
            await options.importRecording(input.recording, input.buttonPresses);
            return true;
          };
        if (recordingOnly) throw new Error(t('battleInput.expectedRecording'));
        return input.kind === 'presets'
          ? preparePresets(input.content)
          : prepareProject(input.content, signal);
      });
      if (!apply || options.projectReadOnly.value) return false;
      return await apply();
    } catch (error) {
      if (error instanceof ProjectChangedDuringImport)
        ElMessage.error(t('projectTransfer.changed'));
      else if (error instanceof ProjectTemplateMismatch)
        ElMessage.error(t('projectTransfer.templateMismatch', { name: error.templateName }));
      else
        ElMessage.error(error instanceof Error ? error.message : t('timeline.share.importFailed'));
      return false;
    }
  }

  async function receiveProjectCode(code: string) {
    if (receivingProjectCode.value) return;
    receivingProjectCode.value = true;
    try {
      if (await openProjectFile(code)) showReceiveDialog.value = false;
    } finally {
      receivingProjectCode.value = false;
    }
  }

  async function handleProjectFileChange(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file !== undefined) await openProjectFile(file);
  }

  function isExternalFileDrag(event: DragEvent): boolean {
    return event.dataTransfer?.types.includes('Files') ?? false;
  }

  function handleExternalProjectDragOver(event: DragEvent): void {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer !== null)
      event.dataTransfer.dropEffect = options.projectReadOnly.value ? 'none' : 'copy';
  }

  function handleExternalProjectDrop(event: DragEvent): void {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (options.projectReadOnly.value) return;
    const file = event.dataTransfer?.files[0];
    if (file === undefined) return;
    if (
      !/\.(json|png)$/i.test(file.name) &&
      !['application/json', 'image/png'].includes(file.type)
    ) {
      ElMessage.warning(t('fileTransfer.unsupported'));
      return;
    }
    void openProjectFile(file);
  }

  onMounted(() => {
    window.addEventListener('dragover', handleExternalProjectDragOver, true);
    window.addEventListener('drop', handleExternalProjectDrop, true);
  });
  onScopeDispose(() => {
    window.removeEventListener('dragover', handleExternalProjectDragOver, true);
    window.removeEventListener('drop', handleExternalProjectDrop, true);
  });

  function downloadLegacyJson() {
    if (legacy.pending.value !== null)
      downloadBlob(
        new Blob([legacy.pending.value], { type: 'application/json;charset=utf-8' }),
        'Endaxis_Timeline_V2.json',
      );
  }

  return {
    requestReceiveProject: () => {
      if (!options.projectReadOnly.value) showReceiveDialog.value = true;
    },
    showReceiveDialog,
    receivingProjectCode,
    receiveProjectCode,
    incomingPresets,
    openProjectFile,
    handleProjectFileChange,
    legacyConversionConfirmation: legacy.pending,
    finishLegacyConversionConfirmation: legacy.finish,
    downloadLegacyJson,
    pendingProjectImport: selection.pending,
    finishProjectImport: selection.finish,
  };
}
