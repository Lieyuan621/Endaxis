import type { Locator } from '@playwright/test';
import { expect, openPerlica, perlicaProject, test } from './helpers';

/** 用浏览器叠加实际背景色和半透明前景。仅用于无背景图的文字。 */
async function textContrast(label: Locator, foreground?: string) {
  await expect(label).toBeVisible();
  return label.evaluate((element, color) => {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    const backgrounds = [];
    let opacity = 1;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      backgrounds.push(style.backgroundColor);
      opacity *= Number(style.opacity);
    }
    for (const color of backgrounds.reverse()) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 2, 1);
    }
    ctx.fillStyle = color ?? getComputedStyle(element).color;
    ctx.globalAlpha = opacity;
    ctx.fillRect(1, 0, 1, 1);
    function linear(byte: number) {
      const c = byte / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }
    const luminance = (x: number) => {
      const [r, g, b] = ctx.getImageData(x, 0, 1, 1).data;
      return 0.2126 * linear(r!) + 0.7152 * linear(g!) + 0.0722 * linear(b!);
    };
    const bg = luminance(0);
    const fg = luminance(1);
    return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  }, foreground);
}

async function expectReadable(label: Locator) {
  await expect
    .poll(() => textContrast(label), { message: label.toString() })
    .toBeGreaterThanOrEqual(4.5);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
  await openPerlica(page, perlicaProject('battleSkill'));
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('亮色工作台的小字和战斗日志伤害标签与底色有足够对比度', async ({ page }) => {
  for (const selector of ['.zoom-value', '.click-hint', '.skill-card .skill-secondary']) {
    await expectReadable(page.locator(selector).first());
  }
  await page.locator('.activity-button--battle-log').click();
  await page.locator('.group__summary.is-jumpable').first().click();
  await expectReadable(page.locator('.event-pill--skill').first());
});

test('亮色伤害详情的次要数字和提示标记在弹窗底色上可读', async ({ page }) => {
  await page.locator('.hit-marker').first().click();
  const dialog = page.locator('.hit-damage-detail-dialog');
  for (const selector of ['.dim .label-cell', '.dim .value-cell', '.hint-icon']) {
    await expectReadable(dialog.locator(selector).first());
  }
});

test('状态图标的底色能衬出白色线稿，悬停时也保留对比度', async ({ page }) => {
  const icon = page.locator('.timeline-buff-bands.is-monitor .anomaly-icon-box').first();
  await expect(icon.locator('img')).toBeVisible();
  expect(await textContrast(icon, '#fff')).toBeGreaterThanOrEqual(4.5);
  await icon.hover();
  await expect(icon).toHaveCSS('filter', 'none');
  expect(await textContrast(icon, '#fff')).toBeGreaterThanOrEqual(4.5);
});
