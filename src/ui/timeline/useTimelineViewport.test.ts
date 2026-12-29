import { ref } from 'vue';
import { describe, expect, it } from 'vitest';
import {
  projectDurationBars,
  visibleComboBands,
  visibleSkillBlockHits,
} from './results/timelineBlockDisplay';
import { useTimelineViewport } from './useTimelineViewport';

describe('时间轴横向可见范围', () => {
  it('边界跟随每个像素，滚动跨过一段才更新状态条、命中和刻度的可见范围', () => {
    const scroll = ref(0);
    const width = ref(800);
    const viewport = useTimelineViewport(scroll, width, 180, ref(false));
    const { tracks, enemy } = viewport;
    expect(tracks).toEqual({ left: 0, right: 1312 });
    expect(enemy).toEqual({ left: 0, right: 1056 });
    scroll.value = 435;
    expect(viewport.endPx).toBe(1235);
    expect(viewport.rulerLeftPx).toBe(0);
    expect(viewport.tracks).toBe(tracks);
    expect(viewport.enemy).toBe(enemy);
    scroll.value++;
    expect(viewport.rulerLeftPx).toBe(256);
    expect(viewport.tracks).toEqual({ left: 0, right: 1568 });
    expect(viewport.enemy).toEqual({ left: 256, right: 1312 });
    width.value = 1200;
    expect(viewport.tracks?.right).toBe(1968);
    expect(viewport.enemy?.right).toBe(1712);
  });

  it('导出整个时间轴时不裁剪，结束后恢复到当前滚动位置', () => {
    const scroll = ref(780);
    const renderAll = ref(false);
    const viewport = useTimelineViewport(scroll, ref(1024), 180, renderAll);
    expect(viewport.tracks?.left).toBe(256);
    renderAll.value = true;
    scroll.value = 0;
    expect(viewport.tracks).toBeUndefined();
    expect(viewport.enemy).toBeUndefined();
    renderAll.value = false;
    expect(viewport.tracks?.left).toBe(0);
    expect(viewport.enemy?.left).toBe(0);
  });

  it('按实际显示位置保留块外的延迟命中，跳过命中之间的空白', () => {
    const layout = { left: 20, width: 40 };
    const hits = [10, 300].map(leftPx => ({ hitId: String(leftPx), stepKey: 'hit', leftPx }));
    const visible = (left: number, right: number) =>
      visibleSkillBlockHits({ left, right }, layout, hits, undefined, 2);
    expect(visible(60, 160)).toEqual([]);
    expect(visible(100, 200)).toBeUndefined();
    expect(visible(220, 320)).toEqual([hits[1]]);
    expect(visible(321, 421)).toBeUndefined();
    expect(visibleSkillBlockHits(undefined, layout, hits, undefined, 2)).toBe(hits);
    expect(
      visibleSkillBlockHits({ left: 100, right: 200 }, layout, hits, undefined, 2, true),
    ).toEqual([]);
  });

  it('连携窗口和手动冷却保留横跨视口的长条、边沿标记和短条的时长文字', () => {
    const bands = [
      { startFrame: 0, endFrame: 10 },
      { startFrame: 0, endFrame: 200 },
      { startFrame: 90, endFrame: 91 },
      { startFrame: 150, endFrame: 151 },
      { startFrame: 151, endFrame: 152 },
    ];
    const x = (frame: number) => frame * 2;
    expect(visibleComboBands({ left: 200, right: 300 }, bands, x)).toEqual(bands.slice(1, 4));
    expect(visibleComboBands(undefined, bands, x)).toBe(bands);
  });

  it('冷却和强化持续条按各自偏移与缩放判断，包含向左延伸的区间', () => {
    const layout = { left: 200, width: 20 };
    const bars = projectDurationBars(
      false,
      [{ castId: 'a', startFrame: 110, endFrame: 200, completed: true }],
      100,
      [{ castId: 'a', startFrame: 40, endFrame: 60, completed: false }],
    );
    const visible = (left: number, right: number, scale: number) =>
      visibleSkillBlockHits({ left, right }, layout, [], bars, scale) !== undefined;
    expect(visible(340, 380, 2)).toBe(true);
    expect(visible(340, 380, 1)).toBe(false);
    expect(visible(10, 100, 2)).toBe(true);
    expect(visible(130, 160, 2)).toBe(false);
  });
});
