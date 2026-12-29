import { expect, it, vi } from 'vitest';
import { createSSRApp, h, ref } from 'vue';
import { createI18n } from 'vue-i18n';
import { renderToString } from 'vue/server-renderer';
import { useTimelineViewport } from '../useTimelineViewport';
import TimelineOperatorSkillOutcomes from './TimelineOperatorSkillOutcomes.vue';

// 只渲染轨道图标，不挂载详情弹窗和它的键盘作用域。
vi.mock('../../keyboard/InputRegionBoundary.vue', () => ({ default: () => null }));

it('保留延伸至视口的同组结果，裁掉完全遮住的行，导出时恢复全部', async () => {
  const all = ref(false);
  const viewport = useTimelineViewport(ref(780), ref(400), 180, all);
  const outcomes = [30, 100, 220, 500, 2100].map((frame, index) => ({
    frame,
    receiptSequence: index,
    badge: 1,
    operatorId: 'operator',
    castId: index === 2 ? '1' : String(index),
    iconPath: '/gift.webp',
    nameKey: 'gift',
    titleKey: 'title',
  }));
  const render = (lane: number) => {
    const app = createSSRApp({
      render: () =>
        h(TimelineOperatorSkillOutcomes, {
          outcomes,
          viewport,
          lane,
          actionTop: 45,
          framePx: x => x,
        }),
    });
    app.use(createI18n({ legacy: false, missingWarn: false, fallbackWarn: false }));
    return renderToString(app);
  };
  // 左边界 256px。同一次开奖按最后一条回执定位，第二个图标位于 242–260px。
  const visible = await render(0);
  expect(visible).toContain('left:242px');
  expect(visible.match(/gift-result/g)).toHaveLength(3);
  expect(await render(2)).not.toContain('gift-result');
  all.value = true;
  expect((await render(2)).match(/gift-result/g)).toHaveLength(5);
});
