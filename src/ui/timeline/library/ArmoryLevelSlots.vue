<script setup lang="ts">
import { computed } from 'vue';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { EaButton, EaCloseIcon } from '../../../design-system/index';

const { scenarioReadOnly } = useTimelineEditorAccess();

const props = defineProps<{
  label: string;
  level: number;
  max: number;
  min?: number;
  count?: number;
}>();
const emit = defineEmits<{ change: [level: number] }>();

function stateAt(level: number) {
  if (level <= (props.min ?? 0)) return 'base';
  if (level > props.max) return 'locked';
  return level <= props.level ? 'active' : 'empty';
}
const slots = computed(() =>
  Array.from({ length: props.count ?? props.max }, (_, index) => ({
    level: index + 1,
    state: stateAt(index + 1),
  })),
);
</script>

<template>
  <div class="level-bar">
    <div class="level-slots">
      <EaButton
        v-for="{ level, state } in slots"
        :key="level"
        size="sm"
        icon-only
        class="armory-level-slot"
        :class="`armory-level-slot--${state}`"
        :aria-label="`${label} ${level}`"
        :pressed="state === 'active' ? true : state === 'empty' ? false : undefined"
        :disabled="scenarioReadOnly || state === 'base' || state === 'locked'"
        @click="emit('change', level === props.level ? level - 1 : level)"
      >
        <svg
          v-if="state === 'base' || state === 'active'"
          class="armory-level-slot__icon"
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <path d="M4.5 12.5 11.5 3.5" />
        </svg>
        <EaCloseIcon v-else-if="state === 'locked'" :size="12" />
      </EaButton>
    </div>
    <span class="level-counter">{{ level }}/{{ max }}</span>
  </div>
</template>

<style scoped>
.level-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.level-slots {
  display: flex;
  flex-shrink: 0;
  gap: 3px;
}
.level-counter {
  min-width: var(--level-counter-width, 24px);
  color: var(--ea-fg-secondary);
  font-family: 'Roboto Mono', monospace;
  font-size: 13px;
  font-weight: 700;
  text-align: right;
}

.armory-level-slot.ea-button {
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 0;
  box-shadow: none;
}

.armory-level-slot__icon {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.2;
  stroke-linecap: square;
}

.armory-level-slot--base.ea-button {
  background: var(--ea-fill-muted, rgba(255, 255, 255, 0.12));
  color: var(--ea-fg-secondary, #bbb);
}

.armory-level-slot--active.ea-button {
  border-color: var(--ea-selection-border);
}

.armory-level-slot--empty.ea-button {
  border-color: var(--ea-border, rgba(255, 255, 255, 0.1));
  background: var(--ea-fill-soft, rgba(255, 255, 255, 0.04));
  color: transparent;
}

.armory-level-slot--locked.ea-button {
  background: var(--ea-fill-soft, rgba(255, 255, 255, 0.03));
  color: var(--ea-fg-faint, rgba(255, 255, 255, 0.2));
}

.armory-level-slot--base.ea-button,
.armory-level-slot--locked.ea-button {
  opacity: 1;
  cursor: default;
}

@media (hover: hover) and (pointer: fine) {
  .armory-level-slot--empty.ea-button:hover:not(:disabled) {
    border-color: var(--ea-gold-hover, var(--ea-gold));
    background: color-mix(in srgb, var(--ea-gold-hover, var(--ea-gold)) 12%, transparent);
    color: transparent;
    box-shadow: none;
  }
}
</style>
