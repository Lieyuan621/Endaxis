import {
  createRouter,
  createWebHashHistory,
  createWebHistory,
  type RouteRecordRaw,
} from 'vue-router';
import { ALL_GAME_TEXT_FAMILIES, setLocale, i18n } from '../i18n';
import { loadBrowserProject } from '../data/browserProjectStorage';
import { openParsedProject } from '../application/openProject';
import { parseProjectDocument } from '../core/project/serialization';
import type { EndaxisProjectDocument } from '../core/project/schema';
import {
  createProjectGameDataRepository,
  type ProjectGameDataRepository,
} from '../data/projectGameDataRepository';

export const timelineRouteProps = (route: { meta: Record<PropertyKey, unknown> }) => {
  const gameDataRepository = route.meta.timelineGameDataRepository as
    ProjectGameDataRepository | undefined;
  if (gameDataRepository === undefined) throw new Error('timeline game data was not prepared');
  return {
    initialProject: route.meta.timelineInitialProject,
    gameDataRepository,
    browserPersistenceEnabled: route.meta.timelineBrowserPersistenceEnabled === true,
    browserRestoreError: route.meta.timelineBrowserRestoreError,
    browserRestoreRaw: route.meta.timelineBrowserRestoreRaw,
    // 热更新会重建编辑器而不重新进入路由，必须用最新提交的项目作为重建输入。
    onProjectChange: (project: EndaxisProjectDocument) => {
      route.meta.timelineInitialProject = project;
      delete route.meta.timelineBrowserRestoreError;
      delete route.meta.timelineBrowserRestoreRaw;
    },
  };
};

async function prepareTimelineRoute(
  to: { meta: Record<PropertyKey, unknown> },
  project: unknown,
): Promise<void> {
  to.meta.timelineInitialProject = project;
  to.meta.timelineGameDataRepository = await createProjectGameDataRepository(project);
}

async function prepareSavedTimelineRoute(to: {
  meta: Record<PropertyKey, unknown>;
}): Promise<void> {
  to.meta.timelineBrowserPersistenceEnabled = true;
  let saved: string | undefined;
  try {
    saved = await loadBrowserProject();
  } catch (error) {
    to.meta.timelineBrowserRestoreError =
      error instanceof Error ? error.message : '读取浏览器项目失败';
  }
  if (saved === undefined) {
    await prepareTimelineRoute(to, undefined);
    return;
  }
  try {
    const parsed = parseProjectDocument(saved);
    if (!parsed.ok)
      throw new Error(
        parsed.kind === 'invalid-json'
          ? '浏览器保存的项目不是有效的 JSON'
          : '浏览器保存的项目无法通过校验，请重新导入项目文件',
      );
    const gameDataRepository = await createProjectGameDataRepository(parsed.value);
    const result = openParsedProject(parsed, { gameDataRepository });
    if (!result.ok) throw new Error('浏览器保存的项目无法通过校验，请重新导入项目文件');
    to.meta.timelineInitialProject = result.project;
    to.meta.timelineGameDataRepository = gameDataRepository;
  } catch (error) {
    to.meta.timelineBrowserRestoreError =
      error instanceof Error ? error.message : '项目定义加载失败';
    to.meta.timelineBrowserRestoreRaw = saved;
    await prepareTimelineRoute(to, undefined);
  }
}

const loadTimeline = () => import('../ui/timeline/TimelineEditor.vue');

const routes: RouteRecordRaw[] = [
  {
    path: '/timeline',
    name: 'Timeline',
    component: loadTimeline,
    props: timelineRouteProps,
    async beforeEnter(to) {
      // 路由器默认在守卫完成后才解析页面模块。提前发起同一 import，避免首屏串行下载。
      await Promise.all([
        loadTimeline(),
        setLocale(i18n.global.locale.value, ALL_GAME_TEXT_FAMILIES),
        prepareSavedTimelineRoute(to),
      ]);
    },
  },
  // 旧书签也要进入能移除启动遮罩的页面。重定向会保留查询参数和锚点。
  { path: '/:pathMatch(.*)*', redirect: '/timeline' },
];

const router = createRouter({
  history:
    import.meta.env.BASE_URL !== '/' ||
    (typeof window !== 'undefined' && window.location.hostname === 'appassets.androidplatform.net')
      ? createWebHashHistory(import.meta.env.BASE_URL)
      : createWebHistory(import.meta.env.BASE_URL),
  routes,
});

export default router;
