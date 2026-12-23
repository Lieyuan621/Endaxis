import { test, expect, box, openProject, perlicaProject } from './helpers';
import type { Page } from '@playwright/test';

async function geometry(page: Page) {
  return page.locator('.graph-canvas').evaluate(canvas => {
    const node = canvas.querySelector('.graph-node')!;
    const path = canvas.querySelector<SVGPathElement>('.graph-edge path')!;
    const rect = node.getBoundingClientRect();
    const point = path.getPointAtLength(0);
    const screen = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM()!);
    // 弹窗有自己的入场位移，平移和缩放都应以画布为坐标原点。
    const origin = canvas.getBoundingClientRect();
    return {
      x: rect.x - origin.x,
      y: rect.y - origin.y,
      width: rect.width,
      edgeX: screen.x - origin.x,
      edgeY: screen.y - origin.y,
    };
  });
}

test('来源图的节点、连线和箭头同步平移缩放', async ({ page }) => {
  await openProject(page, perlicaProject('basicAttack'));
  await page.locator('.hit-marker').first().click();
  await page.locator('.open-origin-graph').press('Enter');
  // 弹窗打开后，根节点应定位到画布左侧 32px，再读取实际屏幕坐标。
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.graph-canvas');
    const node = canvas?.querySelector('.graph-node');
    if (!canvas || !node) return false;
    return (
      Math.abs(node.getBoundingClientRect().left - canvas.getBoundingClientRect().left - 32) < 0.5
    );
  });
  await expect(page.locator('.graph-edge').first()).toBeVisible();
  const colorsMatch = await page.locator('.graph-canvas').evaluate(canvas =>
    [...canvas.querySelectorAll('.graph-edge .timeline-connector-stroke__line')].every(path => {
      const reference = path.getAttribute('marker-start')!;
      const id = reference.slice(reference.indexOf('#') + 1, -1);
      const arrow = document.getElementById(id)?.querySelector('path');
      return arrow && getComputedStyle(arrow).fill === getComputedStyle(path).stroke;
    }),
  );
  expect(colorsMatch).toBe(true);
  const before = await geometry(page);
  const canvas = await box(page.locator('.graph-canvas'));
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + 30);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width / 2 + 90, canvas.y + 90, { steps: 2 });
  await page.mouse.up();
  // 入场结束后，用户已经拖过的来源图应保留位置。
  await page.locator('.graph-canvas').hover({ trial: true });
  await expect.poll(async () => (await geometry(page)).x - before.x).toBeCloseTo(90, 0);
  const after = await geometry(page);
  expect(after.y - before.y).toBeCloseTo(60, 0);
  expect(after.edgeX - before.edgeX).toBeCloseTo(90, 0);
  expect(after.edgeY - before.edgeY).toBeCloseTo(60, 0);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await geometry(page)).width).toBeGreaterThan(after.width);
  const scaled = await geometry(page);
  const ratio = scaled.width / after.width;
  expect(scaled.edgeX - scaled.x).toBeCloseTo((after.edgeX - after.x) * ratio, 0);
  expect(scaled.edgeY - scaled.y).toBeCloseTo((after.edgeY - after.y) * ratio, 0);
});
