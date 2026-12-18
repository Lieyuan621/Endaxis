import type { Locator, Page } from '@playwright/test';
import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import { createEmptyProject } from '../../src/core/project/createProject';
import { createTestTrack } from '../../src/core/project/fixtures/track';
import { endministrator } from '../../src/data/operators/endministrator.generated';
import { expect, openPerlica, perlicaProject, test } from './helpers';

/** 用浏览器叠加实际背景色和半透明前景。仅用于底色均匀的区域。 */
async function colorContrast(label: Locator, foreground?: string) {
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
    .poll(() => colorContrast(label), { message: label.toString() })
    .toBeGreaterThanOrEqual(4.5);
}

async function expectFreezeDuration(page: Page) {
  const duration = page.locator('.time-dilation-duration');
  await expect(duration).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expectReadable(duration);
}

async function openLightWorkbench(page: Page, project = perlicaProject('battleSkill')) {
  await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
  await openPerlica(page, project);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
}

test('物理技能的轮廓与默认持续条有明显反差，悬停时轮廓仍清晰', async ({ page }) => {
  const project = createEmptyProject({ createdWith: 'browser-test' });
  let scenario = project.scenarios[0]!;
  scenario.tracks[0] = createTestTrack('track-1', endministrator.slug);
  for (const [skillGroupKey, startFrame] of [
    ['comboSkill', 1],
    ['battleSkill', 80],
  ] as const) {
    scenario = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: endministrator,
      skillGroupKey,
      startFrame,
      ids: { allocate: () => crypto.randomUUID() },
    }).scenario;
  }
  project.scenarios[0] = scenario;
  await openLightWorkbench(page, project);
  const bar = page.locator('.timeline-status-segment__duration').first();
  const skill = page.locator('.timeline-action-block[data-operation-type="battleSkill"]');
  await expect(skill).toHaveCSS('border-top-style', 'dashed');
  const edge = await skill.evaluate(el => getComputedStyle(el).borderTopColor);
  expect(await colorContrast(bar, edge)).toBeGreaterThanOrEqual(3);
  await expect(bar).toHaveCSS('height', '16px');
  await expect(bar).toHaveCSS('border-top-width', '0px');
  await bar.hover();
  await expect(bar).toHaveCSS('filter', /brightness/);
  await expect(skill).toHaveCSS('background-image', 'none');
  await expectReadable(skill.locator('.action-label'));
  await skill.hover();
  await expect(skill).toHaveCSS('border-top-color', edge);
  await skill.click();
  await expect(skill).toHaveCSS('outline-style', 'solid');
});

test('亮色连携的冻屏区间在扫光静止时仍可辨认，悬停显示清晰的时长', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLightWorkbench(page, perlicaProject('comboSkill'));
  const skill = page.locator('.timeline-action-block[data-operation-type="comboSkill"]');
  const segment = skill.locator('.time-dilation-segment');
  await expect(segment).toBeVisible();
  const [fill, edge] = await segment.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.borderRightColor];
  });
  expect(await colorContrast(skill, fill)).toBeGreaterThanOrEqual(1.3);
  expect(await colorContrast(segment, edge)).toBeGreaterThanOrEqual(3);
  expect(await segment.evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('none');
  await skill.hover();
  await expectFreezeDuration(page);
  const band = page.locator('.time-dilation-band');
  const boundary = await band.evaluate(el => getComputedStyle(el, '::before').borderLeftColor);
  expect(await colorContrast(band, boundary)).toBeGreaterThanOrEqual(3);
});

test('深色主题选中连携后，冻屏秒数在轨道上清晰可读', async ({ page }) => {
  await openPerlica(page, perlicaProject('comboSkill'));
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('.timeline-action-block[data-operation-type="comboSkill"]').click();
  await page.mouse.move(0, 0);
  await expectFreezeDuration(page);
});

test('亮色保留满能量实线，切到深色后恢复发光和终结技渐变', async ({ page }) => {
  const project = perlicaProject('ultimate', 90);
  project.scenarios[0]!.tracks[0]!.initialState = {
    ultimateEnergy: 80,
    maxUltimateEnergyOverride: 80,
  };
  await openLightWorkbench(page, project);
  const gauge = page.locator('.full-gauge-line').first();
  const glow = page.locator('.full-gauge-glow').first();
  const ultimate = page.locator('.timeline-action-block[data-operation-type="ultimate"]').first();
  await expect(gauge).toHaveCSS('stroke-width', '2px');
  await expect(glow).toHaveCSS('display', 'none');
  await expect(ultimate).toHaveCSS('box-shadow', /inset/);
  await ultimate.hover();
  await expect(ultimate).toHaveCSS('background-image', 'none');

  await page.getByRole('button', { name: '更多', exact: true }).click();
  await page.locator('.header-tools-panel').getByRole('button', { name: '深色' }).click();
  await expect(glow).not.toHaveCSS('display', 'none');
  await expect(ultimate).toHaveCSS('background-image', /radial-gradient/);
});

test('亮色工作台的小字和战斗日志伤害标签与底色有足够对比度', async ({ page }) => {
  await openLightWorkbench(page);
  for (const selector of ['.zoom-value', '.click-hint', '.skill-card .skill-secondary']) {
    await expectReadable(page.locator(selector).first());
  }
  await page.locator('.activity-button--battle-log').click();
  await page.locator('.group__summary.is-jumpable').first().click();
  await expectReadable(page.locator('.event-pill--skill').first());
});

test('亮色伤害详情的次要数字和提示标记在弹窗底色上可读', async ({ page }) => {
  await openLightWorkbench(page);
  await page.locator('.hit-marker').first().click();
  const dialog = page.locator('.hit-damage-detail-dialog');
  for (const selector of ['.dim .label-cell', '.dim .value-cell', '.hint-icon']) {
    await expectReadable(dialog.locator(selector).first());
  }
});

test('状态图标的底色能衬出白色线稿，悬停时也保留对比度', async ({ page }) => {
  await openLightWorkbench(page);
  const icon = page.locator('.timeline-buff-bands.is-monitor .anomaly-icon-box').first();
  await expect(icon.locator('img')).toBeVisible();
  expect(await colorContrast(icon, '#fff')).toBeGreaterThanOrEqual(4.5);
  await icon.hover();
  await expect(icon).toHaveCSS('filter', 'none');
  expect(await colorContrast(icon, '#fff')).toBeGreaterThanOrEqual(4.5);
});
