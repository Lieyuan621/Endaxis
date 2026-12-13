import { devices } from '@playwright/test';
import { test, expect, box, openPerlica, startPlacement, touchDrag } from './helpers';

// 合成浏览器声明覆盖选择逻辑；不把它当作真实 Android Chrome 菜单切换的验收。
const desktopUA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const androidUA =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

test('禁用本地偏好存储时仍可打开工作台并切换面板', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  });
  await page.goto('/timeline');
  const inspector = page.locator('.activity-button--inspector');
  await inspector.click();
  await expect(page.locator('.right-panel')).toBeHidden();
  await inspector.click();
  await expect(page.locator('.right-panel')).toBeVisible();
});

test.describe('touch browser declaring desktop identity', () => {
  test.use({ userAgent: desktopUA, hasTouch: true, viewport: { width: 980, height: 740 } });

  test('980px and 740px keep all desktop panels and toolbar actions reachable', async ({
    page,
  }) => {
    await page.goto('/timeline');
    const shell = page.locator('.workbench-layout');
    await expect(shell).toBeVisible();
    await expect(page.locator('.mobile-viewer-root')).toHaveCount(0);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    for (const width of [980, 740]) {
      await page.setViewportSize({ width, height: 740 });
      expect(await shell.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
      const inspector = page.locator('.activity-button--inspector');
      await inspector.scrollIntoViewIfNeeded();
      await expect(inspector).toBeInViewport({ ratio: 1 });
      await inspector.tap();
      await expect(page.locator('.right-panel')).toBeHidden();
      await inspector.tap();
      await expect(page.locator('.right-panel')).toBeVisible();
      const log = page.locator('.activity-button--battle-log');
      await log.tap();
      await expect(log).toHaveAttribute('aria-pressed', 'true');
      await inspector.tap();

      await page.getByRole('button', { name: '重命名当前方案', exact: true }).tap();
      const rename = page.locator('.ts-title-input input');
      await expect(rename).toBeVisible();
      await rename.fill(`桌面 ${width}`);
      await rename.press('Enter');
      await expect(page.locator('.ts-title-text')).toHaveText(`桌面 ${width}`);
      await page.getByRole('button', { name: '复制当前方案', exact: true }).tap();
      await expect(page.locator('.ts-tab-item')).toHaveCount(width === 980 ? 2 : 3);
      const analysis = page.locator('.command-button--analysis');
      await analysis.scrollIntoViewIfNeeded();
      await expect(analysis).toBeInViewport({ ratio: 1 });
      await analysis.tap();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(shell).toBeVisible();
    await expect(page.locator('.left-panel')).toBeVisible();
    await expect(page.locator('.right-panel')).toBeVisible();
    expect(await shell.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    for (let count = 3; count < 14; count++) {
      await page.getByRole('button', { name: '复制当前方案', exact: true }).tap();
      await expect(page.locator('.ts-tab-item')).toHaveCount(count + 1);
    }
    expect(
      await page
        .locator('.ts-tabs-group')
        .evaluate(element => element.scrollWidth > element.clientWidth),
    ).toBe(true);
    await expect(page.locator('.header-controls')).toBeInViewport({ ratio: 1 });
    await page.locator('.ts-tab-item').last().tap();
    await expect(page.locator('.ts-tab-item').last()).toHaveAttribute('aria-current', 'page');
  });

  test('native touch pans blank space but preserves editing gestures on blocks', async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'Chromium 的 CDP 用于派发原生触摸输入，不能用 DOM 事件替代',
    );
    await page.setViewportSize({ width: 1800, height: 1000 });
    await openPerlica(page);
    const lane = await box(page.locator('.track-lane').first());
    const group = await box(page.locator('.skill-card').first());
    await touchDrag(
      page,
      { x: group.x + 20, y: group.y + 20 },
      { x: lane.x + 250, y: lane.y + 25 },
    );
    await expect(page.locator('.timeline-action-block')).toHaveCount(4);
    const segment = await box(page.locator('.attack-segment-chip').first());
    await touchDrag(
      page,
      { x: segment.x + 5, y: segment.y + 8 },
      { x: lane.x + 550, y: lane.y + 25 },
    );
    await expect(page.locator('.timeline-action-block')).toHaveCount(5);
    await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);
    const swipe = (x: number, y: number, delta: number) =>
      touchDrag(page, { x, y }, { x: x + delta, y }, 0);
    const viewport = page.locator('.timeline-scroll');
    const block = page.locator('.timeline-action-block').last();
    const initialScrollLeft = await viewport.evaluate(element => element.scrollLeft);
    const original = await box(block);
    await swipe(original.x + 10, original.y + 25, 60);
    await expect.poll(async () => (await box(block)).x - original.x).toBeCloseTo(60, 0);
    await expect(page.locator('.timeline-action-block.is-moving')).toHaveCount(0);
    expect(await viewport.evaluate(element => element.scrollLeft)).toBe(initialScrollLeft);
    const blockPositions = () =>
      viewport.evaluate(scroll =>
        Array.from(scroll.querySelectorAll('.timeline-action-block'), block =>
          Math.round(block.getBoundingClientRect().x + scroll.scrollLeft),
        ),
      );
    const positions = await blockPositions();
    const bounds = await box(viewport);
    await swipe(bounds.x + bounds.width - 40, lane.y + lane.height - 20, -150);
    await expect.poll(() => viewport.evaluate(element => element.scrollLeft)).toBeGreaterThan(50);
    await expect(page.locator('.timeline-action-block')).toHaveCount(5);
    expect(await blockPositions()).toEqual(positions);
  });

  test('short viewport and saved wide panels can scroll, close, and reopen without losing state', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('endaxis:appearance:v1', 'light');
      localStorage.setItem(
        'endaxis:timeline-workbench-layout:v1',
        JSON.stringify({ leftPanelWidth: 480, rightPanelWidth: 480 }),
      );
    });
    await page.setViewportSize({ width: 740, height: 400 });
    await page.goto('/timeline');
    const shell = page.locator('.workbench-layout');
    await expect(shell).toBeVisible();
    expect(await shell.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    const global = page.locator('.activity-button--global');
    await global.scrollIntoViewIfNeeded();
    await global.tap();
    const bottom = page.locator('.bottom-panel');
    await bottom.scrollIntoViewIfNeeded();
    await expect(bottom).toBeInViewport();
    expect((await bottom.boundingBox())!.height).toBeGreaterThanOrEqual(138);
    const library = page.locator('.activity-button--library');
    await library.scrollIntoViewIfNeeded();
    await library.tap();
    await expect(page.locator('.left-panel')).toBeHidden();
    await library.tap();
    await expect(page.locator('.left-panel')).toBeVisible();
    expect((await page.locator('.left-panel').boundingBox())!.width).toBe(480);
    const viewport = page.locator('.timeline-scroll');
    await viewport.evaluate(element => {
      element.scrollLeft = 180;
    });
    await expect
      .poll(() =>
        page.locator('.timeline-horizontal-scrollbar').evaluate(element => element.scrollLeft),
      )
      .toBe(180);
  });
});

test.describe('landscape tablet with the persistent skill library', () => {
  test.use({
    userAgent: devices['iPad Pro 11 landscape'].userAgent,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 1440, height: 900 },
  });

  test('an immediate horizontal drag follows the finger and places a segment only on release', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', '使用 CDP 派发浏览器原生触摸序列');
    await page.goto('/timeline');
    const library = page.locator('.workbench-layout .skill-sidebar');
    await expect(library).toBeVisible();
    await expect(page.locator('.mobile-viewer-root')).toHaveCount(0);
    await page.getByText('未设置干员', { exact: true }).nth(1).tap();
    await page.getByText('提弗洛斯', { exact: true }).tap();
    const blocks = page.locator('.timeline-action-block');
    const card = await box(library.locator('.skill-card').nth(2));
    const swipe = { x: card.x + card.width / 2, y: card.y + card.height / 2 };
    await touchDrag(page, swipe, { x: swipe.x, y: swipe.y - 80 }, 0);
    await expect.poll(() => library.evaluate(element => element.scrollTop)).toBeGreaterThan(20);
    await expect(blocks).toHaveCount(0);

    const chip = await box(library.locator('.attack-segment-chip').first());
    const lane = await box(page.locator('.track-lane').first());
    const start = { x: chip.x + chip.width / 2, y: chip.y + chip.height / 2 };
    const first = { x: start.x + 35, y: start.y };
    const drop = { x: lane.x + 250, y: lane.y + 25 };
    const ghost = page.locator('#custom-drag-ghost');
    const client = await page.context().newCDPSession(page);
    try {
      for (const end of ['touchCancel', 'touchEnd'] as const) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [first] });
        const firstGhost = await box(ghost);
        await expect(blocks).toHaveCount(0);
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [drop] });
        await expect
          .poll(async () => {
            const current = await box(ghost);
            return Math.hypot(
              current.x - firstGhost.x - (drop.x - first.x),
              current.y - firstGhost.y - (drop.y - first.y),
            );
          })
          .toBeLessThan(2);
        await expect(blocks).toHaveCount(0);
        await client.send('Input.dispatchTouchEvent', { type: end, touchPoints: [] });
        await expect(ghost).toHaveCount(0);
        await expect(blocks).toHaveCount(end === 'touchEnd' ? 1 : 0);
      }
    } finally {
      await client.detach();
    }
  });
});

test.describe('mobile browser lifecycle', () => {
  test.use({ userAgent: androidUA, hasTouch: true, viewport: { width: 980, height: 740 } });

  test('第二根手指不能接管时间游标，取消时保留最后的读数', async ({ page }) => {
    await page.goto('/timeline');
    const rail = page.locator('.mobile-time-rail');
    const top = Math.ceil((await box(rail)).y);
    const send = (type: string, pointerId: number, clientY: number) =>
      rail.dispatchEvent(type, { pointerType: 'touch', pointerId, clientY, buttons: 1 });
    const guide = page.locator('.mobile-guide');
    await send('pointerdown', 1, top + 60);
    const start = (await box(guide)).y;
    await send('pointerdown', 2, top + 90);
    await send('pointermove', 1, top + 160);
    const moved = (await box(guide)).y;
    expect(Math.abs(moved - start - 100)).toBeLessThan(2);
    await send('pointercancel', 2, 0);
    await send('pointercancel', 1, 0);
    expect((await box(guide)).y).toBe(moved);
    await send('pointerdown', 3, top + 60);
    expect((await box(guide)).y).toBe(start);
    await send('pointerup', 3, top + 60);
  });

  test('resize and orientation preserve the mobile policy and restore the desktop shell', async ({
    page,
  }) => {
    await page.goto('/timeline');
    await expect(page.locator('.mobile-viewer-root')).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(page.locator('.workbench-layout')).toBeVisible();
    await expect(page.locator('.mobile-viewer-root')).toHaveCount(0);
    const expectTracksFillViewport = async () => {
      await expect
        .poll(() =>
          page.locator('.timeline-scroll').evaluate(element => {
            const rows = Array.from(element.querySelectorAll('.track-row'));
            const total = rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0);
            return Math.abs(total - (element.clientHeight - 60));
          }),
        )
        .toBeLessThanOrEqual(4);
    };
    await expectTracksFillViewport();
    await openPerlica(page);
    await startPlacement(page);
    await page.setViewportSize({ width: 740, height: 980 });
    await page.evaluate(() => dispatchEvent(new Event('orientationchange')));
    await expect(page.locator('.mobile-viewer-root')).toBeVisible();
    await expect(page.locator('.workbench-layout')).toHaveCount(0);
    await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);
    await page.mouse.up();
    await expect(page.locator('.mobile-action-block')).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator('.workbench-layout')).toBeVisible();
    await expectTracksFillViewport();
    await page.setViewportSize({ width: 1500, height: 1100 });
    await expectTracksFillViewport();
    await page.setViewportSize({ width: 740, height: 980 });
    await page.reload();
    await expect(page.locator('.mobile-viewer-root')).toBeVisible();
  });
});

test.describe('native wrapper', () => {
  test.use({ userAgent: `${desktopUA} EndaxisApp/1.0`, viewport: { width: 1920, height: 1080 } });
  test('native identity keeps the mobile workbench even in a wide viewport', async ({ page }) => {
    await page.goto('/timeline');
    await expect(page.locator('.mobile-viewer-root')).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/native-app/);
    await expect(page.locator('.workbench-layout')).toHaveCount(0);
  });
});
