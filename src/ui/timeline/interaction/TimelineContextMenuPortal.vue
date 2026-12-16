<script setup lang="ts">
import { ref, watch } from 'vue';
import { useInteractionSession } from '../../interaction/interactionSessionContext';
import { usePopoverInteractionBoundary } from '../../interaction/usePopoverInteractionBoundary';

export interface MenuPosition {
  readonly x: number;
  readonly y: number;
}

defineOptions({ inheritAttrs: false });
const props = defineProps<{
  position: MenuPosition | null | undefined;
  handleKey?: (event: KeyboardEvent) => boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const menu = ref<HTMLElement>();
usePopoverInteractionBoundary(
  useInteractionSession(),
  () => !!props.position,
  () => emit('close'),
  { handle: event => props.handleKey?.(event) ?? false },
);

const margin = 6;

function place(element: HTMLElement, x: number, y: number) {
  const left = Math.max(margin, Math.min(x, window.innerWidth - element.offsetWidth - margin));
  const top = Math.max(margin, Math.min(y, window.innerHeight - element.offsetHeight - margin));
  element.style.left = left + 'px';
  element.style.top = top + 'px';
}

function positionSubmenus() {
  const root = menu.value;
  if (!root) return;
  // 子菜单独立定位，滚动主菜单时仍可跨过滚动容器边界。
  root.querySelectorAll<HTMLElement>('.timeline-context-submenu').forEach(panel => {
    const trigger = panel.parentElement;
    if (!trigger) return;
    const box = trigger.getBoundingClientRect();
    const flip = box.right + panel.offsetWidth + margin > window.innerWidth;
    trigger.classList.toggle('opens-left', flip);
    place(panel, flip ? box.left - panel.offsetWidth + 1 : box.right - 1, box.top - 5);
  });
}
function positionMenu() {
  const anchor = props.position;
  if (!anchor || !menu.value) return;
  place(menu.value, anchor.x, anchor.y);
  positionSubmenus();
}

watch(() => props.position, positionMenu, { flush: 'post' });
watch(
  menu,
  (element, _previous, cleanup) => {
    if (!element) return;
    const outside = (event: PointerEvent) => {
      if (!event.composedPath().includes(element)) emit('close');
    };
    positionMenu();
    // 切换同帧标记、改变视口都会改变菜单可用空间。关闭后不再保留窗口监听。
    const observer = new ResizeObserver(positionMenu);
    observer.observe(element);
    window.addEventListener('resize', positionMenu);
    window.addEventListener('pointerdown', outside, true);
    cleanup(() => {
      observer.disconnect();
      window.removeEventListener('resize', positionMenu);
      window.removeEventListener('pointerdown', outside, true);
    });
  },
  { flush: 'post' },
);

function activate(element: Element): void {
  const menu = element as HTMLElement;
  menu.inert = false;
  menu.removeAttribute('aria-hidden');
}

function deactivate(element: Element): void {
  const menu = element as HTMLElement;
  if (document.activeElement instanceof HTMLElement && menu.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  menu.inert = true;
  menu.setAttribute('aria-hidden', 'true');
}
</script>

<template>
  <Teleport to="body">
    <Transition
      name="timeline-context-menu-motion"
      @before-enter="activate"
      @after-enter="positionSubmenus"
      @before-leave="deactivate"
      @leave-cancelled="activate"
    >
      <div
        v-if="position"
        ref="menu"
        v-bind="$attrs"
        class="timeline-context-menu"
        @scroll="positionSubmenus"
        @contextmenu.prevent.stop
        @pointerdown.stop
        @pointermove.stop
        @wheel.stop
      >
        <slot />
      </div>
    </Transition>
  </Teleport>
</template>
