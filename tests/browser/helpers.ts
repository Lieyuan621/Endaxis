import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { createDefaultOperatorInstance } from '../../src/application/editor/loadoutBuildFactory';
import { createEmptyProject } from '../../src/core/project/createProject';
import type { EndaxisProjectDocument } from '../../src/core/project/schema';
import { perlica } from '../../src/data/operators/perlica.generated';
import {
  groupPlacedSkillSequence,
  placeSkillGroup,
} from '../../src/application/editor/skillGroupPlacement';
import { setTrackOperator } from '../../src/application/editor/trackCommands';

export const test = base.extend<{ checkBrowserErrors: void }>({
  checkBrowserErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.stack ?? error.message));
      await use();
      expect(errors, '页面不应出现未捕获异常').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** 返回唯一高亮的按钮位置，0 为主卡，其余按分段顺序编号。 */
export async function activeSkillEdge(card: Locator) {
  const edges = await card.locator('.skill-main-edge, .skill-segment-edge').evaluateAll(buttons =>
    buttons.map(button => {
      const edge = getComputedStyle(button, '::before');
      return edge.content !== 'none' && edge.opacity === '1';
    }),
  );
  expect(edges.filter(Boolean)).toHaveLength(1);
  return edges.indexOf(true);
}

export async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error('元素没有可用位置');
  return bounds;
}

/** A real Chromium touch stream exercises scrolling, pointer capture and the finger-up hit test. */
export async function touchDrag(
  page: Page,
  start: { x: number; y: number },
  end: { x: number; y: number },
  gesture: 'pickup' | 'swipe' = 'pickup',
) {
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    if (gesture === 'pickup') {
      // 等待技能真正被拿起，避免把长按未生效误判为放置失败。
      await page.waitForFunction(() =>
        Boolean(document.querySelector('#custom-drag-ghost, .mobile-library-drag-preview')),
      );
    }
    const steps = 4;
    for (let step = 1; step <= steps; step++) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x: start.x + ((end.x - start.x) * step) / steps,
            y: start.y + ((end.y - start.y) * step) / steps,
          },
        ],
      });
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await client.detach();
  }
}

export function perlicaProject(skillGroupKey?: string, startFrame = 30) {
  const project = createEmptyProject({ createdWith: 'browser-test' });
  project.scenarios[0]!.battle.durationFrames = 900;
  let scenario = setTrackOperator(project.scenarios[0]!, 0, {
    operator: createDefaultOperatorInstance(perlica),
    id: 'track-1',
  });
  if (skillGroupKey) {
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey,
      startFrame,
      ids: { allocate: () => crypto.randomUUID() },
    });
    scenario = groupPlacedSkillSequence(placed.scenario, placed.skillCastIds);
  }
  project.scenarios[0] = scenario;
  return project;
}

/** 在独立上下文第一次创建项目库时写入初始存档，后续刷新正常读取编辑结果。 */
export async function openProject(page: Page, project: EndaxisProjectDocument) {
  await page.addInitScript(content => {
    if (window.top !== window || location.pathname !== '/timeline') return;
    const request = indexedDB.open('endaxis-timeline', 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore('projects').put(content, 'current');
    request.onsuccess = () => request.result.close();
  }, JSON.stringify(project));
  await page.goto('/timeline');
  // 首次模拟发布之前已有部分可见控件，启动遮罩仍会拦截点击。
  await page.waitForFunction(() => !document.getElementById('boot-loader'));
}

export async function openPerlica(page: Page, project = perlicaProject()) {
  await openProject(page, project);
  await page.locator('.track-header .operator-name').first().click();
  await expect(page.locator('.skill-card').first()).toBeVisible();
}

export async function startPlacement(page: Page, source = page.locator('.skill-card').first()) {
  const bounds = await box(source);
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 3 });
  await expect(page.locator('#custom-drag-ghost')).toBeVisible();
}

export async function placeBasicGroup(page: Page) {
  await startPlacement(page);
  const lane = await box(page.locator('.track-lane').first());
  await page.mouse.move(lane.x + 250, lane.y + 25, { steps: 3 });
  await expect
    .poll(async () => (await box(page.locator('#custom-drag-ghost'))).x)
    .toBeCloseTo(lane.x + 240, 0);
  await page.mouse.up();
  await expect(page.locator('.timeline-action-block')).toHaveCount(4);
  await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);
}
