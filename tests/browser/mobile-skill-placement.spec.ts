import { devices } from '@playwright/test';
import { box, expect, openProject, perlicaProject, test, touchDrag } from './helpers';

const { userAgent, viewport } = devices['iPad Pro 11 landscape'];
test.use({ userAgent, viewport, hasTouch: true, isMobile: true });

test.beforeEach(async ({ page }) => {
  await openProject(page, perlicaProject());
  await page.locator('.mobile-avatar-btn').first().tap();
  await page.getByRole('dialog').getByRole('button', { name: '关闭' }).tap();
  await page.locator('.mobile-editbar__library').tap();
});

test.describe('横屏触摸，从技能库拖出普攻', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', '通过 CDP 发送连续的浏览器触摸输入');
  for (const [name, trackIndex, offsetY, count] of [
    ['拖到其他轨道时不放置', 1, 140, 0],
    ['整组在松手处放置一次', 0, 140, 4],
    ['单段在松手处放置一次', 0, 420, 1],
  ] as const) {
    test(name, async ({ page }) => {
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
  await page.getByRole('button', { name: 'A2', exact: true }).tap();
  const lane = page.locator('.mobile-track-col').first();
  await lane.tap({ position: { x: 100, y: 120 } });
  const blocks = page.locator('.mobile-action-block');
  await expect(blocks).toHaveCount(1);
  await expect(blocks).toHaveAttribute('aria-label', 'A2');
});
