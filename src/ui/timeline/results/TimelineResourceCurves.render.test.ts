import { createTimelineAxis } from '../timelineGeometry';
import { useTimelineViewport } from '../useTimelineViewport';
import { describe, expect, it } from 'vitest';
import { computed, createSSRApp, h, type Component } from 'vue';
import { createI18n } from 'vue-i18n';
import messages from '../../../i18n/locales/zh-CN/common.json';
import { renderToString } from 'vue/server-renderer';
import { provideTimelineEditorAccess } from '../timelineEditorAccess';
import TimelineResourceCurves from './TimelineResourceCurves.vue';

function createApp(component: Component) {
  return createSSRApp(component).use(
    createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': messages } }),
  );
}

describe('失衡资源曲线的节点显示', () => {
  it('按视口保留边缘圆点和同帧变更，滚动和导出不改变曲线或读数', async () => {
    const draw = (scrollLeft: number, renderAll = false) =>
      renderToString(
        createApp({
          setup() {
            const viewport = useTimelineViewport(
              computed(() => scrollLeft),
              computed(() => 400),
              180,
              computed(() => renderAll),
            );
            return () =>
              h(TimelineResourceCurves, {
                curve: {
                  resource: 'poise',
                  maxValue: 300,
                  points: [0, 254, 254, 914, 1200].map((frame, sequence) => ({
                    frame,
                    time: frame / 30,
                    sequence,
                    value: 300 - sequence * 10,
                  })),
                },
                viewport,
                timelineWidth: 1300,
                durationFrames: 1300,
                cursorFrame: 1200,
                axis: createTimelineAxis(0, 1, true),
                trackHeaderWidth: 180,
              });
          },
        }),
      );
    const first = await draw(0);
    const scrolled = await draw(180 + 256);
    const full = await draw(180 + 256, true);
    const circles = (html: string) => [...html.matchAll(/<circle[^>]* cx="(\d+)"/g)].map(m => m[1]);
    expect(circles(first)).toEqual(['180', '434', '434']);
    expect(circles(scrolled)).toEqual(['434', '434', '1094']);
    expect(circles(full)).toEqual(['180', '434', '434', '1094', '1380']);
    for (const html of [first, scrolled]) {
      expect(html.match(/<path [^>]+>/g)).toEqual(full.match(/<path [^>]+>/g));
      expect(html.match(/<small[^>]*><span[^>]*>([^<]+)/)?.[1]).toBe('40');
    }
  });

  it('显示节点位置和跨越节点后的条纹时段', async () => {
    const html = await renderToString(
      createApp({
        render: () =>
          h(TimelineResourceCurves, {
            curve: {
              resource: 'poise',
              maxValue: 300,
              points: [
                { frame: 0, time: 0, sequence: null, value: 300 },
                { frame: 20, time: 20 / 30, sequence: 1, value: 140 },
              ],
            },
            poiseKnotThresholds: [0.5],
            poiseKnotSegments: [{ startFrame: 20, endFrame: 80 }],
            timelineWidth: 600,
            durationFrames: 120,
            cursorFrame: 20,
            axis: createTimelineAxis(0, 2, true),
            trackHeaderWidth: 180,
          }),
      }),
    );
    expect(html).toContain('left:50%');
    expect(html).toContain('url(#poise-knot-pattern)');
  });

  it('将折叠的准备阶段资源节点压缩到 18px 区域', async () => {
    const html = await renderToString(
      createApp({
        render: () =>
          h(TimelineResourceCurves, {
            curve: {
              resource: 'sp',
              maxValue: 300,
              points: [
                { frame: -90, time: -3, sequence: null, value: 200 },
                { frame: -45, time: -1.5, sequence: 1, value: 150 },
                { frame: 0, time: 0, sequence: 2, value: 100 },
              ],
            },
            timelineWidth: 618,
            durationFrames: 600,
            cursorFrame: 0,
            axis: createTimelineAxis(90, 1, false),
            trackHeaderWidth: 180,
          }),
      }),
    );

    expect(html).toContain('cx="180"');
    expect(html).toContain('cx="189"');
    expect(html).toContain('cx="198"');
  });
});

it.each([false, true])('方案只读时仍显示三项技力设置并禁用输入（只读 %s）', async readOnly => {
  const html = await renderToString(
    createApp({
      setup() {
        const access = computed(() => readOnly);
        provideTimelineEditorAccess({ projectReadOnly: access, scenarioReadOnly: access });
        return () =>
          h(TimelineResourceCurves, {
            curve: {
              resource: 'sp',
              maxValue: 300,
              points: [{ frame: 0, time: 0, sequence: null, value: 120 }],
            },
            resourceRules: { maxSp: 300, initialSp: 120, spRecoveryPerSecond: 8 },
            timelineWidth: 300,
            durationFrames: 120,
            cursorFrame: 0,
            axis: createTimelineAxis(0, 1, true),
            trackHeaderWidth: 180,
          });
      },
    }),
  );
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  expect(inputs).toHaveLength(3);
  for (const label of ['技力上限', '初始技力', '回复 / 秒']) expect(html).toContain(label);
  expect(inputs.every(input => input.includes(' disabled') === readOnly)).toBe(true);
});

it.each([
  [-1, '100'],
  [1, '65'],
  [2, '65'],
  [3, '30'],
])('光标在第 %i 帧时以同帧最后一条资源变更为准', async (cursorFrame, expected) => {
  const points = [
    [0, 100],
    [1, 80],
    [1, 65],
    [3, 30],
  ] as const;
  const html = await renderToString(
    createApp({
      render: () =>
        h(TimelineResourceCurves, {
          curve: {
            resource: 'enemyHealth',
            maxValue: 100,
            points: points.map(([frame, value], sequence) => ({
              frame,
              value,
              sequence,
              time: frame / 30,
            })),
          },
          timelineWidth: 100,
          durationFrames: 50,
          cursorFrame,
          axis: createTimelineAxis(0, 2, true),
          trackHeaderWidth: 180,
        }),
    }),
  );
  expect(html.match(/<small[^>]*><span[^>]*>([^<]+)/)?.[1]).toBe(expected);
});
