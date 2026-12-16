import { inject, provide, watch, type InjectionKey, type ObjectDirective, type Ref } from 'vue';

type Layer = HTMLElement | SVGElement;
type ScrollDirective = ObjectDirective<Layer>;
const monitorScroll: InjectionKey<ScrollDirective> = Symbol('timeline-monitor-scroll');

/**
 * 每次滚动只移动监控区的时间图层，不重新渲染其内部的命中、状态和曲线。
 * 敌人轨道右端固定，向左延展后整条空白区域仍能接收右键事件。
 */
export function provideMonitorScroll(scrollLeft: Readonly<Ref<number>>): void {
  const layers = new Map<Layer, 'left' | 'translate'>();
  provide(monitorScroll, {
    mounted(element, { modifiers }) {
      const property = modifiers.left ? 'left' : 'translate';
      layers.set(element, property);
      element.style[property] = `${-scrollLeft.value}px`;
    },
    unmounted(element) {
      layers.delete(element);
    },
  });
  watch(scrollLeft, left => {
    const offset = `${-left}px`;
    for (const [layer, property] of layers) layer.style[property] = offset;
  });
}

export function useMonitorScroll(): ScrollDirective {
  return inject(monitorScroll, {});
}
