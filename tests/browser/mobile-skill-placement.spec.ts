import { devices, type Locator } from '@playwright/test';
import { box, expect, test, touchDrag } from './helpers';

const { userAgent, viewport } = devices['iPad Pro 11 landscape'];
test.use({ userAgent, viewport, hasTouch: true, isMobile: true });

test.beforeEach(async ({ page }) => {
  await page.goto('/timeline');
  await page.locator('.mobile-avatar-btn').first().tap();
  await page.locator('.loadout-header').tap();
  await page.getByText('佩丽卡', { exact: true }).tap();
  await page.locator('.mobile-editbar__library').tap();
});

test('横屏触摸，从技能库拖出整组或单段，松手时只在所属轨道放置一次', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', '通过 CDP 发送连续的浏览器触摸输入');
  const columns = page.locator('.mobile-track-col');
  const group = page.locator('.skill-library-main').first();
  const preview = page.locator('.mobile-library-drag-preview');
  async function dragTo(source: Locator, column: Locator, offsetY: number) {
    await expect(source).toBeVisible();
    await expect(page.locator('.el-drawer-fade-enter-active')).toHaveCount(0);
    const button = await box(source);
    const lane = await box(column);
    const start = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
    const end = { x: lane.x + lane.width / 2, y: lane.y + offsetY };
    await touchDrag(page, start, end);
    await expect(preview).toHaveCount(0);
    return end.y;
  }
  await dragTo(group, columns.nth(1), 140);
  await expect(page.locator('.mobile-placement-banner')).not.toBeVisible();
  await expect(page.locator('.mobile-action-block')).toHaveCount(0);
  await page.locator('.mobile-editbar__library').tap();
  const dropY = await dragTo(group, columns.first(), 140);
  const blocks = columns.first().locator('.mobile-action-block');
  await expect(blocks).toHaveCount(4);
  expect(Math.abs((await box(blocks.first())).y - dropY)).toBeLessThan(5);
  await page.locator('.mobile-editbar__library').tap();
  const singleY = await dragTo(
    page.locator('.skill-library-list').getByRole('button', { name: 'A2', exact: true }),
    columns.first(),
    420,
  );
  await expect(blocks).toHaveCount(5);
  const secondStage = blocks.filter({ hasText: 'A2' }).last();
  expect(Math.abs((await box(secondStage)).y - singleY)).toBeLessThan(5);
});

test('横屏触摸，轻点选择普攻分段后仍可点轨道放置该段', async ({ page }) => {
  await page.getByRole('button', { name: 'A2', exact: true }).tap();
  const lane = page.locator('.mobile-track-col').first();
  await lane.tap({ position: { x: 100, y: 120 } });
  const blocks = page.locator('.mobile-action-block');
  await expect(blocks).toHaveCount(1);
  await expect(blocks).toHaveAttribute('aria-label', 'A2');
});
