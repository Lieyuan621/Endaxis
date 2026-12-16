import { computed, type Ref } from 'vue';

const STEP = 256;

/** 把滚动位置交给各图层按需读取。只有边界标签需要逐像素调整剩余空间。 */
export function useTimelineViewport(
  scrollLeft: Readonly<Ref<number>>,
  width: Readonly<Ref<number>>,
  headerWidth: number,
  renderAll: Readonly<Ref<boolean>>,
) {
  const left = computed(
    () => Math.floor(Math.max(0, scrollLeft.value - headerWidth) / STEP) * STEP,
  );
  // 干员轨道与总览两侧各多画一段，详情区只需覆盖下次换段前的可见范围。
  function range(padding: number) {
    return computed(() =>
      renderAll.value
        ? undefined
        : {
            left: Math.max(0, left.value - padding),
            right: left.value + width.value + STEP + padding,
          },
    );
  }

  const tracks = range(STEP);
  const enemy = range(0);
  return {
    get endPx() {
      return scrollLeft.value + width.value;
    },
    get rulerLeftPx() {
      return left.value;
    },
    get widthPx() {
      return width.value;
    },
    get tracks() {
      return tracks.value;
    },
    get enemy() {
      return enemy.value;
    },
  };
}

export type TimelineViewport = ReturnType<typeof useTimelineViewport>;
