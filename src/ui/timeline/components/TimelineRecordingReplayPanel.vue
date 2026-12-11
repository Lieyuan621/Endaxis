<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { computed, nextTick, ref, watch } from 'vue';
import { ClickOutside as vClickOutside } from 'element-plus';
import TimelineContextMenuPortal from '../interaction/TimelineContextMenuPortal.vue';
import TimelineRecordingReplayMenuGroup from '../interaction/TimelineRecordingReplayMenuGroup.vue';
import { useInteractionSession } from '../../interaction/interactionSessionContext';
import { usePopoverInteractionBoundary } from '../../interaction/usePopoverInteractionBoundary';
import { useI18n } from 'vue-i18n';
import { EaButton, EaNumberInput } from '@/design-system';
import { MAX_BATTLE_DURATION_FRAMES } from '../../../core/project/schema';
import type { PlaybackRow } from '../recordedKeycaps';
import TimelinePanelHeader from './TimelinePanelHeader.vue';
import { formatTimelineFrame } from '../timeFormatting';

const { scenarioReadOnly } = useTimelineEditorAccess();

const props = defineProps<{
  imported: boolean;
  rows: readonly PlaybackRow[];
  offsetFrames: number;
  busy: boolean;
}>();
const emit = defineEmits<{
  offset: [value: number];
  infer: [fromFrame: number];
  remove: [];
  importFile: [file: File];
  locate: [frame: number, pressId: string];
}>();
const { t } = useI18n();
const fileInput = ref<HTMLInputElement>();
function selectFile(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) emit('importFile', file);
}
const scroll = ref<HTMLElement>();
const scrollTop = ref(0);
const rowHeight = 32;
const viewportHeight = ref(320);
watch(
  scroll,
  (el, _, onCleanup) => {
    if (!el) return;
    const observer = new ResizeObserver(() => {
      viewportHeight.value = el.clientHeight;
    });
    observer.observe(el);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);
watch(
  () => props.imported,
  () => {
    if (scroll.value) scroll.value.scrollTop = 0;
    scrollTop.value = 0;
  },
);
const firstRow = computed(() => Math.max(0, Math.floor(scrollTop.value / rowHeight) - 2));
const visibleRows = computed(() =>
  props.rows.slice(
    firstRow.value,
    firstRow.value + Math.ceil(viewportHeight.value / rowHeight) + 5,
  ),
);
const rowMenu = ref<{ frame: number; x: number; y: number }>();
const menuElement = ref<HTMLElement>();
function closeMenu() {
  rowMenu.value = undefined;
}
usePopoverInteractionBoundary(useInteractionSession(), () => !!rowMenu.value, closeMenu);
watch(() => [props.imported, props.offsetFrames, props.busy], closeMenu);
async function openMenu(event: MouseEvent, press: PlaybackRow) {
  if (scenarioReadOnly.value || !props.imported || props.busy) return;
  event.preventDefault();
  event.stopPropagation();
  rowMenu.value = {
    frame: press.id === props.rows[0]?.id ? 0 : Math.max(0, press.frame),
    x: event.clientX,
    y: event.clientY,
  };
  await nextTick();
  const menu = menuElement.value;
  if (!menu || !rowMenu.value) return;
  rowMenu.value.x = Math.max(6, Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 6));
  rowMenu.value.y = Math.max(
    6,
    Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 6),
  );
}
function inferFromRow() {
  if (rowMenu.value) emit('infer', rowMenu.value.frame);
  closeMenu();
}
</script>

<template>
  <section class="recording-panel" data-testid="recording-replay-panel">
    <TimelinePanelHeader>{{
      t(imported ? 'battleInput.importedTitle' : 'battleInput.replay')
    }}</TimelinePanelHeader>

    <div v-if="imported" class="recording-settings">
      <label for="recording-replay-offset">{{ t('battleInput.offset') }}</label>
      <EaNumberInput
        id="recording-replay-offset"
        compact
        controls-position="right"
        :precision="0"
        :min="-MAX_BATTLE_DURATION_FRAMES"
        :max="MAX_BATTLE_DURATION_FRAMES"
        :model-value="offsetFrames"
        :aria-label="t('battleInput.offset')"
        :disabled="scenarioReadOnly || busy"
        @update:model-value="
          value => {
            if (value !== undefined) emit('offset', value);
          }
        "
      />
    </div>
    <EaButton
      v-if="imported && !scenarioReadOnly"
      class="recording-file-action"
      size="sm"
      variant="danger"
      @click="emit('remove')"
      >{{ t('battleInput.remove') }}</EaButton
    >
    <template v-else-if="!scenarioReadOnly">
      <input ref="fileInput" type="file" accept=".json" hidden @change="selectFile" />
      <EaButton class="recording-file-action" size="sm" @click="fileInput?.click()">{{
        t('battleInput.import')
      }}</EaButton>
    </template>
    <div class="press-head">
      <span>{{ t('battleInput.time') }}</span>
      <span>{{ t('battleInput.physical') }}</span>
      <span>{{ t(imported ? 'battleInput.hold' : 'battleInput.minimumHold') }}</span>
    </div>
    <div
      v-if="rows.length"
      ref="scroll"
      class="press-scroll"
      @scroll="scrollTop = scroll!.scrollTop"
      @wheel="closeMenu"
    >
      <div :style="{ height: rows.length * rowHeight + 'px' }">
        <div :style="{ transform: 'translateY(' + firstRow * rowHeight + 'px)' }">
          <button
            v-for="press in visibleRows"
            :key="press.id"
            class="press-row"
            type="button"
            :data-recorded-control="press.code"
            :title="press.detail"
            @click="emit('locate', press.frame, press.id)"
            @contextmenu="openMenu($event, press)"
          >
            <time>{{ formatTimelineFrame(press.frame) }}</time>
            <span class="press-control"
              ><small>{{ press.device }}</small
              >{{ press.label }}</span
            >
            <span>{{ press.durationSeconds.toFixed(2) }}s</span>
          </button>
        </div>
      </div>
    </div>
    <p v-else class="press-empty">{{ t('battleInput.noPresses') }}</p>
    <TimelineContextMenuPortal>
      <div
        v-if="rowMenu"
        ref="menuElement"
        v-click-outside="closeMenu"
        role="menu"
        class="timeline-context-menu"
        :style="{ left: rowMenu.x + 'px', top: rowMenu.y + 'px' }"
        @contextmenu.prevent
        @pointerdown.stop
      >
        <TimelineRecordingReplayMenuGroup @infer="inferFromRow" />
      </div>
    </TimelineContextMenuPortal>
  </section>
</template>

<style scoped>
.recording-panel {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: var(--ea-space-4);
  min-width: 0;
}
.recording-file-action {
  align-self: flex-start;
}
.recording-settings {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
}
.recording-settings .ea-number-input {
  width: 5.5rem;
}
.press-head,
.press-row {
  display: grid;
  grid-template-columns: minmax(45px, auto) minmax(0, 1fr) 5rem;
  gap: 7px;
  align-items: center;
  text-align: left;
  font-variant-numeric: tabular-nums;
}
.press-head {
  overflow: hidden;
  scrollbar-gutter: stable;
  white-space: nowrap;
  color: var(--ea-fg-muted);
  border-bottom: 1px solid var(--ea-border);
  padding-bottom: 5px;
  font-size: 11px;
}
.press-head > :last-child,
.press-row > :last-child {
  text-align: right;
}
.press-scroll {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
}
.press-empty {
  margin: 0;
  color: var(--ea-fg-muted);
  font-size: 11px;
}
.press-row {
  width: 100%;
  height: 32px;
  border: 0;
  border-bottom: 1px solid var(--ea-border);
  padding: 0;
  color: var(--ea-fg);
  background: transparent;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
}
.press-row:hover,
.press-row:focus-visible {
  background: var(--ea-bg-hover);
}
.press-control {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.press-control small {
  color: var(--ea-fg-muted);
  margin-right: 5px;
}
</style>
