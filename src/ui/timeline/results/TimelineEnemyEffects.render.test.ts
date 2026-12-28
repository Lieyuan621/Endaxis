import { expect, it } from 'vitest';
import { createSSRApp, h, ref } from 'vue';
import { createI18n } from 'vue-i18n';
import { renderToString } from 'vue/server-renderer';
import { createTimelineAxis } from '../timelineGeometry';
import { useTimelineViewport } from '../useTimelineViewport';
import type { EnemyEffectViz } from '../../../core/projection/enemyEffectViz';
import { layoutEnemyDetail, layoutTimelineStatuses } from './timelineStatusLayout';
import { useBuffPresentation } from './useBuffPresentation';
import TimelineEnemyEffects from './TimelineEnemyEffects.vue';

it('按错位后的图标和命中边缘筛选敌人状态，保留全轴高度，导出时显示全部', async () => {
  const viz: EnemyEffectViz = {
    markers: [230, 230, 910, 910].map(frame => ({ kind: 'burst', frame })),
    damageHits: [160, 240, 600, 940].map((frame, sequence) => ({
      event: 'DamageApplied',
      frame,
      sequence,
      time: frame / 30,
      targetId: 'enemy',
    })),
  };
  const statusRows = layoutEnemyDetail(viz, 'enemy', layoutTimelineStatuses([], [], []), new Set());
  const titles: number[] = [];
  const draw = async (all: boolean) => {
    const viewport = useTimelineViewport(ref(436), ref(400), 180, ref(all));
    const empty = () => undefined;
    const app = createSSRApp({
      render: () =>
        h(TimelineEnemyEffects, {
          viz,
          statusRows,
          viewport,
          presentation: useBuffPresentation(
            { sourceName: empty, displayName: empty, icon: empty },
            { t: key => key, te: () => false },
            'enemy',
          ),
          entityHits: [250, 1000].map((frame, index) => ({
            frame,
            castId: 'cast',
            hitId: 'hit',
            lane: 3,
            stackIndex: index,
            hasOverride: false,
            title: 'entity-' + frame,
          })),
          damageTitle: group => {
            titles.push(group[0]!.frame);
            return 'hit-' + group[0]!.frame;
          },
          damageIcon: empty,
          axis: createTimelineAxis(0, 1, true),
          trackHeaderWidth: 180,
          timelineWidth: 1200,
          durationFrames: 1200,
          snapshotFrame: null,
          enemyName: 'enemy',
          health: { current: 100, maximum: 100, ratio: 1 },
          enemyLevel: 1,
        }),
    });
    app.use(createI18n({ legacy: false, missingWarn: false, fallbackWarn: false }));
    return renderToString(app);
  };
  // 可见范围为 [256, 912]。同帧的第二个图标右移 16px。
  const clipped = await draw(false);
  expect(titles).toEqual([240, 600]);
  expect(clipped).toContain('entity-250');
  expect(clipped).not.toContain('entity-1000');
  expect(clipped.match(/effect-marker/g)).toHaveLength(2);
  expect(clipped).toContain('left:246px');
  const full = await draw(true);
  expect(full.match(/effect-marker/g)).toHaveLength(4);
  expect(full).toContain('entity-1000');
  const height = (html: string) => html.match(/enemy-timed-effects[^>]+height:(\d+)px/)?.[1];
  expect(height(full)).toBeDefined();
  expect(height(clipped)).toBe(height(full));
});
