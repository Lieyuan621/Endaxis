import { createTimelineAxis } from '../timelineGeometry';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { expect, it } from 'vitest';
import Gauge from './TimelineTrackGauge.vue';

function render(points: [frame: number, value: number][], prepExpanded = true) {
  return renderToString(
    createSSRApp({
      render: () =>
        h(Gauge, {
          curve: {
            resource: 'ultimateEnergy',
            operatorId: 'operator',
            maxValue: 100,
            points: points.map(([frame, value], index) => ({
              frame,
              time: frame / 30,
              sequence: index === 0 ? null : index,
              value,
            })),
          },
          color: '#fff',
          axis: createTimelineAxis(90, 2, prepExpanded),
          durationFrames: 60,
        }),
    }),
  );
}

it('draws the initial value through the whole preparation area before the first input', async () => {
  const html = await render([
    [0, 25],
    [30, 50],
  ]);
  expect(html).toContain('d="M 0 37.5 H 240 V 25 H 300"');
  expect(html).toContain('width="300"');
});

it('keeps negative-frame changes and full-energy highlighting aligned to the preparation start', async () => {
  const html = await render([
    [-30, 100],
    [30, 50],
  ]);
  expect(html).toContain('d="M 0 0 H 240 V 25 H 300"');
  expect(html).toContain('x1="0"');
  expect(html).toContain('x2="240"');
});

it('合并连续满能量的高亮和光晕，保留同帧跳变与消耗后的空档', async () => {
  const html = await render(
    [
      [-30, 100],
      [0, 100],
      [10, 50],
      [10, 100],
      [20, 50],
      [40, 100],
      [50, 100],
    ],
    false,
  );
  expect(html).toContain(
    'd="M -162 0 H 18 V 0 H 38 V 25 H 38 V 0 H 58 V 25 H 98 V 0 H 118 V 0 H 138"',
  );
  const lines = html.match(/<line [^>]+>/g) ?? [];
  for (const layer of ['full-gauge-line', 'full-gauge-glow']) {
    expect(lines.filter(tag => tag.includes(layer))).toEqual([
      expect.stringMatching(/x1="-162".*x2="58"/),
      expect.stringMatching(/x1="98".*x2="138"/),
    ]);
  }
});
