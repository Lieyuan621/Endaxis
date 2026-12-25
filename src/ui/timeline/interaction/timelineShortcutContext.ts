import { computed, inject, provide, type InjectionKey, type Ref } from 'vue';
import { useDisplayPreference } from '../../useDisplayPreference';
import {
  DEFAULT_SHORTCUTS,
  shortcutLabel,
  shortcutOverrides,
  type FixedShortcutId,
  type ShortcutBindings,
  type ShortcutId,
} from './timelineShortcutBindings';

const shortcutsKey: InjectionKey<Readonly<Ref<ShortcutBindings>>> = Symbol('timeline-shortcuts');

export function provideTimelineShortcuts() {
  const overrides = useDisplayPreference('endaxis:timeline-shortcuts:v1', shortcutOverrides);
  const bindings = computed<ShortcutBindings>({
    get: () => ({ ...DEFAULT_SHORTCUTS, ...overrides.value }),
    set: value => {
      overrides.value = shortcutOverrides(value);
    },
  });
  provide(shortcutsKey, bindings);
  return bindings;
}

export function useTimelineShortcuts() {
  return inject(shortcutsKey, () => computed(() => DEFAULT_SHORTCUTS), true);
}

export function useTimelineShortcutLabel() {
  const bindings = useTimelineShortcuts();
  return (id: ShortcutId | FixedShortcutId) => shortcutLabel(bindings.value, id);
}
