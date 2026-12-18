import { devices, type Locator } from '@playwright/test';
import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import { createTestTrack } from '../../src/core/project/fixtures/track';
import { tangtang } from '../../src/data/operators/tangtang.generated';
import { expect, openProject, perlicaProject, test } from './helpers';

function mixedDamageProject() {
  const project = perlicaProject('battleSkill');
  const scenario = project.scenarios[0]!;
  scenario.battle.resourceRules.initialSp = 300;
  scenario.tracks[1] = createTestTrack('track-2', tangtang.slug);
  project.scenarios[0] = placeSkillGroup({
    scenario,
    trackIndex: 1,
    operator: tangtang,
    skillGroupKey: 'battleSkill',
    startFrame: 120,
    ids: { allocate: () => crypto.randomUUID() },
  }).scenario;
  return project;
}

// ECharts 在同一张画布上绘制引线标签和图例，检查 DOM 宽度无法发现文字相互覆盖。
type ChartCanvas = HTMLCanvasElement & {
  labels?: Array<{ text: string; left: number; right: number; y: number }>;
  outerRadius?: number;
};
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const { arc, fillText, clearRect } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      const canvas = this.canvas as ChartCanvas;
      canvas.labels = [];
      canvas.outerRadius = 0;
      clearRect.apply(this, args);
    };
    CanvasRenderingContext2D.prototype.arc = function (x, y, radius, ...args) {
      const canvas = this.canvas as ChartCanvas;
      canvas.outerRadius = Math.max(canvas.outerRadius ?? 0, radius);
      arc.call(this, x, y, radius, ...args);
    };
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      const transform = this.getTransform();
      const width = this.measureText(text).width * transform.a;
      const offset =
        this.textAlign === 'right' ? width : this.textAlign === 'center' ? width / 2 : 0;
      const left = transform.e + x * transform.a - offset;
      const labels = ((this.canvas as ChartCanvas).labels ??= []);
      labels.push({ text, left, right: left + width, y: transform.f + y * transform.d });
      fillText.call(this, text, x, y, maxWidth);
    };
  });
});

async function expectReadableCharts(content: Locator) {
  await expect(content.locator('canvas')).toHaveCount(3);
  await expect
    .poll(() =>
      content.evaluate(root => {
        for (let node: Element | null = root; node; node = node.parentElement) {
          if (node.clientWidth && node.scrollWidth > node.clientWidth + 1) return false;
          if (node.matches('.el-overlay-dialog, .analysis-view')) break;
        }
        // 单环图同时显示名称、占比和图例，双环图的内外圈都保留占比。
        const charts = Array.from(root.querySelectorAll<ChartCanvas>('canvas'));
        const radii = charts.map(canvas => canvas.outerRadius ?? 0);
        if (Math.min(...radii) === 0 || Math.max(...radii) - Math.min(...radii) > 0.5) return false;
        return charts.every((canvas, chartIndex) => {
          if (Math.abs(canvas.clientWidth - canvas.closest('.chart')!.clientWidth) > 1)
            return false;
          // 滚动图例会在裁剪区外绘制下一页。页码单独叠在裁剪区外，不属于饼图标注。
          const labels = (canvas.labels ?? []).filter(label => !/^\d+\/\d+$/.test(label.text));
          if (chartIndex !== 1) {
            const legend = labels.filter(
              label => label.y < canvas.height * 0.13 && label.right > canvas.width * 0.85,
            );
            if (legend.length !== 2 || Math.abs(legend[0]!.y - legend[1]!.y) < 10) return false;
          }
          return (
            labels.length >= 6 &&
            labels.filter(label => label.text.endsWith('%')).length >= (chartIndex === 1 ? 4 : 2) &&
            labels.every((label, index) =>
              labels
                .slice(index + 1)
                .every(
                  other =>
                    Math.abs(label.y - other.y) >= 9 ||
                    label.right <= other.left ||
                    label.left >= other.right,
                ),
            )
          );
        });
      }),
    )
    .toBe(true);
}

test('伤害分析宽窄切换时三图等大，右上角图例不与饼图标注重叠', async ({ page }) => {
  await openProject(page, mixedDamageProject());
  await page.locator('.command-button--analysis').click();
  const content = page.locator('.damage-analysis-dialog .analysis-content');
  for (const width of [1440, 1080, 901, 320, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    await expectReadableCharts(content);
  }
});

test.describe('手机上的伤害分析', () => {
  const { userAgent, viewport } = devices['iPhone SE'];
  test.use({ userAgent, viewport, hasTouch: true, isMobile: true });
  test('小屏幕的三张图都能直接读到名称和占比', async ({ page }) => {
    await openProject(page, mixedDamageProject());
    await page.locator('.mobile-bottom-nav').getByRole('button', { name: '分析' }).tap();
    const content = page.locator('.analysis-view .analysis-content');
    await expectReadableCharts(content);
  });
});
