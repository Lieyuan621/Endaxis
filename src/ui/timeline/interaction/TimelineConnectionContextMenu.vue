<script setup lang="ts">
/** 技能块连线的右键菜单。端口和删除命令交给编辑器提交。 */
import { computed } from 'vue';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { useI18n } from 'vue-i18n';
import { EaButton, EaChevronIcon } from '../../../design-system/index';
import {
  connectionDirections,
  connectionPorts,
  connectionPortI18nKey,
  type TimelineConnectionPort,
} from './timelineConnections';
import TimelineMenuButton from './TimelineMenuButton.vue';
import TimelineMenuAction from './TimelineMenuAction.vue';
import { resolveShortcut } from './timelineShortcutBindings';
import { useTimelineShortcuts } from './timelineShortcutContext';
import TimelineContextMenuPortal, { type MenuPosition } from './TimelineContextMenuPortal.vue';

const props = defineProps<{
  position: MenuPosition | null;
  fromPort: TimelineConnectionPort;
  toPort: TimelineConnectionPort;
}>();
const emit = defineEmits<{
  close: [];
  delete: [];
  changePort: [side: 'from' | 'to', port: TimelineConnectionPort];
}>();

const { t } = useI18n({ useScope: 'global' });
const { scenarioReadOnly } = useTimelineEditorAccess();
const shortcuts = useTimelineShortcuts();
const menuPosition = computed(() => (scenarioReadOnly.value ? null : props.position));
// 箭头默认指向上方。菜单按行排列，保留键盘遍历顺序。
const portOptions = connectionPorts
  .map(port => {
    const { x, y } = connectionDirections[port];
    return { port, row: y + 2, column: x + 2, angle: (Math.atan2(x, -y) * 180) / Math.PI };
  })
  .sort((a, b) => a.row - b.row || a.column - b.column);

function handleKey(event: KeyboardEvent) {
  if (event.repeat || resolveShortcut(event, shortcuts.value) !== 'delete')
    return event.key === 'Backspace';
  emit('delete');
  return true;
}
</script>

<template>
  <TimelineContextMenuPortal
    :position="menuPosition"
    :handle-key="handleKey"
    @close="emit('close')"
  >
    <div class="menu-header">{{ t('contextMenu.connectionSettings') }}</div>
    <div v-for="side in ['from', 'to'] as const" :key="side" class="menu-submenu">
      <TimelineMenuButton class="has-submenu" aria-haspopup="true">
        <span class="icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <template v-if="side === 'from'">
              <rect x="2.5" y="7.5" width="9" height="9" />
              <path d="M11.5 12H21m-3.5-3.5L21 12l-3.5 3.5" />
            </template>
            <template v-else>
              <rect x="12.5" y="7.5" width="9" height="9" />
              <path d="M3 12h9.5M9 8.5l3.5 3.5L9 15.5" />
            </template>
          </svg>
        </span>
        <span class="label">{{
          t(side === 'from' ? 'contextMenu.setSourcePort' : 'contextMenu.setTargetPort')
        }}</span>
        <EaChevronIcon class="arrow" :size="12" :stroke-width="3" />
      </TimelineMenuButton>
      <div class="submenu-grid timeline-context-submenu">
        <EaButton
          v-for="option in portOptions"
          :key="option.port"
          :style="{ gridColumn: option.column, gridRow: option.row }"
          class="grid-item"
          icon-only
          type="button"
          :pressed="(side === 'from' ? fromPort : toPort) === option.port"
          :title="t(connectionPortI18nKey(option.port))"
          @click="emit('changePort', side, option.port)"
        >
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            :style="{ transform: `rotate(${option.angle}deg)` }"
            aria-hidden="true"
          >
            <path d="M12 21 L12 3 M12 3 L5 10 M12 3 L19 10" />
          </svg>
        </EaButton>
      </div>
    </div>
    <div class="divider" />
    <TimelineMenuAction action="delete" @click="emit('delete')" />
  </TimelineContextMenuPortal>
</template>

<style scoped>
.menu-submenu {
  position: relative;
}
.submenu-grid {
  display: grid;
  grid-template-columns: repeat(3, 30px);
  grid-template-rows: repeat(3, 30px);
  gap: 2px;
  padding: 4px;
}
.grid-item {
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: #888;
}
.grid-item[aria-pressed='true'] {
  background: var(--ea-gold);
  color: #000;
}
@media (hover: hover) and (pointer: fine) {
  .grid-item:hover {
    background: var(--ea-hover-fill);
    color: var(--ea-fg);
  }
}
</style>
