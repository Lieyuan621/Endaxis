import { ref } from 'vue';
import { describe, expect, it } from 'vitest';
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
});
