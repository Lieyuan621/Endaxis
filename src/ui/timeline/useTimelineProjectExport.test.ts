import { effectScope } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectEditorSession } from '../../application/editor/projectEditorSession';
import { createEmptyProject, createEmptyScenario } from '../../core/project/createProject';
import { readProjectCodeFromPng } from './pngProjectData';
import { decompressProjectCode, downloadBlob } from './timelineExport';
import { useTimelineProjectExport } from './useTimelineProjectExport';

const { warning, close } = vi.hoisted(() => ({ warning: vi.fn(), close: vi.fn() }));
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('element-plus', () => ({
  ElLoading: { service: () => ({ close }) },
  ElMessage: { warning, success: vi.fn(), error: vi.fn() },
}));
vi.mock('./timelineExport', async original => ({
  ...(await original<typeof import('./timelineExport')>()),
  downloadBlob: vi.fn(),
}));

afterEach(() => vi.clearAllMocks());

const options = { filename: '测试.json', duration: 30 };
const png = new Blob([
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  ),
]);

function preview() {
  const shared = createEmptyProject({ createdWith: 'test' });
  shared.scenarios.push(createEmptyScenario('second', 'Second'));
  const session = new ProjectEditorSession(shared, { access: { readOnly: true } });
  const scope = effectScope();
  const view = scope.run(() =>
    useTimelineProjectExport(session, {
      longImage: async () => png,
      hud: async () => {
        throw new Error('unused');
      },
    }),
  )!;
  return { session, scope, ...view };
}

it('长图和小图嵌入只读预览中正在查看的方案', async () => {
  const { session, scope, exportImage } = preview();
  try {
    session.selectScenario('second');
    await exportImage(options);
    await exportImage(options, async () => png);
    expect(downloadBlob).toHaveBeenCalledTimes(2);
    for (const [file, name] of vi.mocked(downloadBlob).mock.calls) {
      expect(name).toBe('测试.png');
      const code = await readProjectCodeFromPng(file);
      const data = JSON.parse(await decompressProjectCode(code!));
      expect(data.activeScenarioId).toBe('second');
      expect(data.scenarios).toHaveLength(1);
    }
  } finally {
    scope.stop();
  }
});

it('截图期间切换预览方案时取消下载，避免图片和内嵌存档错配', async () => {
  const { session, scope, exportImage } = preview();
  try {
    await exportImage(options, async () => {
      session.selectScenario('second');
      return png;
    });
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith('timeline.export.imageChanged');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    scope.stop();
  }
});
