import { devices, type Page } from '@playwright/test';
import { createDefaultOperatorInstance } from '../../src/application/editor/loadoutBuildFactory';
import { setTrackOperator } from '../../src/application/editor/trackCommands';
import { arcane } from '../../src/data/operators/arcane.generated';
import {
  activeSkillEdge,
  box,
  expect,
  openProject,
  perlicaProject,
  test,
  touchDrag,
} from './helpers';

const { userAgent, viewport } = devices['iPad Pro 11 landscape'];
test.use({ userAgent, viewport, hasTouch: true, isMobile: true });

async function openLibrary(page: Page) {
  await openProject(page, perlicaProject());
  await page.locator('.mobile-avatar-btn').first().tap();
  await page.getByRole('dialog').getByRole('button', { name: '关闭' }).tap();
  await page.locator('.mobile-editbar__library').tap();
}

async function openArcaneLibrary(page: Page) {
  const project = perlicaProject();
  // 使用初始选中的第二条轨道，选段流程无需先打开再关闭配装抽屉。
  const trackIndex = 1;
  project.scenarios[0] = setTrackOperator(project.scenarios[0]!, trackIndex, {
    id: 'track-2',
    operator: createDefaultOperatorInstance(arcane),
  });
  await openProject(page, project);
  await page.locator('.mobile-editbar__library').tap();
  return page.locator('.mobile-track-col').nth(trackIndex);
}

test.describe('横屏触摸，从技能库拖出普攻', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', '通过 CDP 发送连续的浏览器触摸输入');
  for (const [name, trackIndex, offsetY, count] of [
    ['拖到其他轨道时不放置', 1, 140, 0],
    ['整组在松手处放置一次', 0, 140, 4],
    ['单段在松手处放置一次', 0, 420, 1],
  ] as const) {
    test(name, async ({ page }) => {
      await openLibrary(page);
      const source =
        count === 1
          ? page.locator('.skill-library-list').getByRole('button', { name: 'A2', exact: true })
          : page.locator('.skill-library-main').first();
      const column = page.locator('.mobile-track-col').nth(trackIndex);
      await expect(source).toBeVisible();
      await expect(page.locator('.el-drawer-fade-enter-active')).toHaveCount(0);
      const button = await box(source);
      const lane = await box(column);
      const start = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
      const end = { x: lane.x + lane.width / 2, y: lane.y + offsetY };
      await touchDrag(page, start, end);
      await expect(page.locator('.mobile-library-drag-preview')).toHaveCount(0);
      const blocks = page.locator('.mobile-action-block');
      await expect(blocks).toHaveCount(count);
      if (count === 0) {
        await expect(page.locator('.mobile-placement-banner')).not.toBeVisible();
        return;
      }
      const placed = column.locator('.mobile-action-block').first();
      if (count === 1) await expect(placed).toHaveAttribute('aria-label', 'A2');
      expect(Math.abs((await box(placed)).y - end.y)).toBeLessThan(5);
    });
  }
});

test('横屏触摸，轻点选择普攻分段后仍可点轨道放置该段', async ({ page }) => {
  await openLibrary(page);
  await page.getByRole('button', { name: 'A2', exact: true }).tap();
  const lane = page.locator('.mobile-track-col').first();
  await lane.tap({ position: { x: 100, y: 120 } });
  const blocks = page.locator('.mobile-action-block');
  await expect(blocks).toHaveCount(1);
  await expect(blocks).toHaveAttribute('aria-label', 'A2');
});

test('窄屏推荐诀的二段时保留整组名称和时长，手动选段后再开技能库显示当前选择', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
  const lane = await openArcaneLibrary(page);
  const card = page.locator('.skill-library-item').filter({ hasText: '破晦阵' });
  const main = card.locator('.skill-library-main');
  const meta = main.locator('.skill-library-meta');
  const groupTime = await meta.innerText();
  const first = card.locator('.skill-segment-button').first();
  const recommended = card.locator('.skill-segment-button.is-recommended');
  const open = page.locator('.mobile-editbar__library');
  await expect(recommended).toHaveCount(0);
  expect(await activeSkillEdge(card)).toBe(0);
  await first.tap();
  await lane.tap({ position: { x: 30, y: 60 } });
  await expect(lane.locator('.mobile-action-block')).toHaveCount(1);
  await open.tap();
  await expect(recommended).toContainText('破晦诀明');
  await expect(recommended).toHaveAttribute('aria-pressed', 'false');
  expect(await activeSkillEdge(card)).toBe(2);
  await expect(recommended).toHaveAccessibleDescription('推荐下一段');
  await expect(main.locator('strong')).toHaveText('破晦');
  await expect(meta).toHaveText(groupTime);
  await expect(main.locator('img')).toHaveAttribute('src', /\/arcane\/ultimate(?: |%20)03\.webp$/);
  await first.tap();
  await open.tap();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(main).toHaveAttribute('aria-pressed', 'false');
  expect(await activeSkillEdge(card)).toBe(1);
  await expect(recommended).toHaveCount(0);
  await expect(main.locator('strong')).toHaveText('破晦阵');
  await expect(meta).not.toHaveText(groupTime);
  await main.tap();
  await expect(page.locator('.mobile-placement-banner strong')).toHaveText('破晦');
  await lane.tap({ position: { x: 30, y: 290 } });
  await expect(lane.locator('.mobile-action-block')).toHaveCount(3);
});

test('窄屏点放诀的二段终结技，轨道保留段号，详情显示对应名称和图标', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.clock.install();
  const lane = await openArcaneLibrary(page);

  const icon = /\/operators\/arcane\/ultimate(?: |%20)03\.webp$/;
  const second = page.locator('.skill-segment-button').filter({ hasText: '破晦诀明' });
  await expect(second).toContainText('终结技 2');
  await expect(second.locator('img')).toHaveAttribute('src', icon);
  await second.tap();
  const title = '终结技 2 · 破晦诀明';
  await expect(page.locator('.mobile-placement-banner strong')).toHaveText(title);
  await lane.tap({ position: { x: 30, y: 100 } });
  const block = lane.locator('.mobile-action-block');
  await expect(block).toHaveCount(1);
  await expect(block).toHaveAttribute('aria-label', title);
  const text = block.locator('.mobile-action-text');
  await expect(text).toHaveText('U2', { useInnerText: true });
  expect(await text.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

  // 跳过放置后防止误触选中的时间窗。
  await page.clock.fastForward(400);
  await block.tap();
  await expect(page.locator('.actioninfo-hero__name')).toHaveText(title);
  await expect(page.locator('.actioninfo-hero__top > img')).toHaveAttribute('src', icon);
});
