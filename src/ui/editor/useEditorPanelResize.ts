import { ref, type Ref } from 'vue';
import { createInteractionSession } from '../interaction/interactionSession';
import { usePointerDrag } from '../interaction/usePointerDrag';

type Side = 'left' | 'right';
interface PanelLayout {
  left: number;
  right: number;
  leftOpen: boolean;
  rightOpen: boolean;
}

export function useEditorPanelResize(
  container: Ref<HTMLElement | undefined>,
  current: () => PanelLayout,
  session = createInteractionSession(),
) {
  const drag = usePointerDrag('editor-panel', session);
  const resizingPanel = ref<Side | null>(null);
  function setPanelWidth(side: Side, requested: number, layout = current()) {
    const width = container.value?.clientWidth ?? 1200;
    const other =
      side === 'left' ? (layout.rightOpen ? layout.right : 0) : layout.leftOpen ? layout.left : 0;
    // 窄窗口优先保留侧栏最小可读宽度，空间足够时给画布至少留出 360px。
    layout[side] = Math.max(160, Math.min(360, width - other - 360, requested));
  }
  function resizePanel(side: Side, event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const layout = current();
    const width = layout[side];
    const move = (next: PointerEvent) => {
      if (current() !== layout) return drag.cancel();
      const delta = (next.clientX - event.clientX) * (side === 'left' ? 1 : -1);
      setPanelWidth(side, width + delta, layout);
    };
    if (
      drag.begin(event, move, () => {
        resizingPanel.value = null;
      })
    )
      resizingPanel.value = side;
  }

  return { resizingPanel, resizePanel, setPanelWidth };
}
