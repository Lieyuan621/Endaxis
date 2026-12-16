import { nextTick, onScopeDispose, ref, shallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElLoading, ElMessage } from 'element-plus';
import type { ProjectEditorSession } from '../../application/editor/projectEditorSession';
import type { OperatorBuildPreset } from '../../application/editor/operatorBuildPreset';
import {
  serializeOperatorPresets,
  operatorPresetFilename,
} from '../../application/editor/operatorBuildPresetFile';
import {
  selectProjectExportScope,
  type ExportScenarioScope,
} from '../../application/editor/projectTransfer';
import { serializeProjectDocument } from '../../core/project/serialization';
import type { HudPlanDraft } from './hud/hudPlan';
import {
  createHudPackage,
  HudPackageIdentityError,
  HudPackageSizeError,
  hudPackageFilename,
} from './hud/hudPackage';
import { embedProjectCodeInPng } from './pngProjectData';
import {
  compressProjectCode,
  downloadBlob,
  downloadProjectJson,
  exportFilename,
} from './timelineExport';

type ImageOptions = { filename: string; duration: number };
type ExportDialog =
  { kind: 'project' | 'presets'; operatorSlug?: string } | ({ kind: 'smallImage' } & ImageOptions);

/** 导出使用当前查看的方案。异步生成图片和 HUD 时，编辑或切换方案使这次导出失效。 */
export function useTimelineProjectExport(
  session: ProjectEditorSession,
  render: { hud: () => Promise<HudPlanDraft>; longImage: (duration: number) => Promise<Blob> },
) {
  const { t } = useI18n({ useScope: 'global' });
  const exportDialog = shallowRef<ExportDialog | null>(null);
  const exportingHud = ref(false);
  let disposed = false;
  onScopeDispose(() => {
    disposed = true;
  });

  function openFileExport(kind: 'project' | 'presets' = 'project', operatorSlug?: string) {
    exportDialog.value = { kind, operatorSlug };
  }

  function serialize(scope: ExportScenarioScope, pretty = false) {
    return serializeProjectDocument(selectProjectExportScope(session.viewedProject, scope), pretty);
  }

  function failed(error: unknown, key = 'timeline.export.failed') {
    const msg =
      error instanceof HudPackageSizeError
        ? t('timeline.export.hudSizeLimit')
        : error instanceof HudPackageIdentityError
          ? t('timeline.export.hudInvalidIdentity')
          : error instanceof Error
            ? error.message
            : String(error);
    ElMessage.error(t(key, { msg }));
  }

  function exportPresetFile(presets: OperatorBuildPreset[]) {
    try {
      downloadProjectJson(serializeOperatorPresets(presets), operatorPresetFilename());
      exportDialog.value = null;
    } catch {
      ElMessage.error(t('operatorPresets.exportError'));
    }
  }

  function exportProject({ filename, scope }: { filename: string; scope: ExportScenarioScope }) {
    try {
      downloadProjectJson(serialize(scope, true), exportFilename(filename, 'json'));
      ElMessage.success(t('timeline.export.exportJson'));
    } catch (error) {
      failed(error);
    }
  }

  async function copyProjectCode({ scope }: { scope: ExportScenarioScope }) {
    try {
      await navigator.clipboard.writeText(await compressProjectCode(serialize(scope)));
      ElMessage.success(t('timeline.share.copied'));
    } catch (error) {
      failed(error, 'timeline.share.copyFailed');
    }
  }

  // 只读预览可以在文档版本不变时切换方案，必须比较整个会话快照。
  function guardView(changedKey: string) {
    const start = session.snapshot;
    return () => {
      if (disposed) return false;
      if (session.snapshot === start) return true;
      ElMessage.warning(t(changedKey));
      return false;
    };
  }

  async function exportHud({ filename }: { filename: string }) {
    if (exportingHud.value) return;
    exportingHud.value = true;
    const current = guardView('timeline.export.hudChanged');
    try {
      const plan = await render.hud();
      if (!current()) return;
      const { blob, missingImages } = await createHudPackage(plan, document.baseURI);
      if (!current()) return;
      downloadBlob(blob, hudPackageFilename(filename));
      if (missingImages) ElMessage.warning(t('timeline.export.hudExportedWithMissingImages'));
      else ElMessage.success(t('timeline.export.hudExported'));
    } catch (error) {
      if (current()) failed(error);
    } finally {
      exportingHud.value = false;
    }
  }

  async function exportImage(options: ImageOptions, capture?: () => Promise<Blob>) {
    const { duration } = options;
    const current = guardView('timeline.export.imageChanged');
    if (!capture) exportDialog.value = null;
    const loading = ElLoading.service({
      lock: true,
      text: capture
        ? t('timeline.export.smallRendering')
        : t('timeline.export.rendering', { seconds: duration }),
      background: 'rgba(0, 0, 0, 0.9)',
    });
    try {
      const json = serialize('current');
      await nextTick();
      if (!current()) return;
      const image = await (capture ? capture() : render.longImage(duration));
      if (!current()) return;
      const blob = await embedProjectCodeInPng(image, await compressProjectCode(json));
      if (!current()) return;
      const filename = exportFilename(
        options.filename,
        'png',
        capture ? 'Endaxis_Card' : undefined,
      );
      downloadBlob(blob, filename);
      ElMessage.success(
        t(capture ? 'timeline.export.smallImageExported' : 'timeline.export.imageExported', {
          filename,
        }),
      );
      if (capture) exportDialog.value = null;
    } catch (error) {
      if (current()) failed(error);
    } finally {
      loading.close();
    }
  }

  return {
    exportDialog,
    openFileExport,
    exportPresetFile,
    exportProject,
    copyProjectCode,
    exportingHud,
    exportHud,
    exportImage,
  };
}
