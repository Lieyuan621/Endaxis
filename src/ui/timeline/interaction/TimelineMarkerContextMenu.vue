<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import TimelineMenuActionIcon from './TimelineMenuActionIcon.vue';
import TimelineMarkerMenuIcon from './TimelineMarkerMenuIcon.vue';
import TimelineContextMenuPortal from './TimelineContextMenuPortal.vue';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { EaButton } from '../../../design-system/index';
import { useInteractionSession } from '../../interaction/interactionSessionContext';
import { usePopoverInteractionBoundary } from '../../interaction/usePopoverInteractionBoundary';
const { scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n({ useScope: 'global' });

const props = defineProps<{
  deleteDisabled?: boolean;
  canCopy?: boolean;
  canPaste?: boolean;
  visible: boolean;
  x: number;
  y: number;
  hasSimulationStart: boolean;
  hasSimulationEnd: boolean;
  existingLabel?: string;
  existingDodgeMode?: 'dodge' | 'perfectDodge';
  labels: {
    title: string;
    deleteMarker: string;
    copyMarker: string;
    addCycle: string;
    addSimulationStart: string;
    removeSimulationStart: string;
    addSimulationEnd: string;
    removeSimulationEnd: string;
    switchToDodge: string;
    switchToPerfectDodge: string;
  };
}>();
const emit = defineEmits<{
  close: [];
  addCycle: [];
  toggleSimulationStart: [];
  toggleSimulationEnd: [];
  setDodgeMode: [mode: 'dodge' | 'perfectDodge'];
  copyMarker: [];
  cut: [];
  paste: [];
  controlComboCooldown: [mode: 'cooldown' | 'ready'];
  delete: [];
}>();
const menuVisible = computed(
  () => props.visible && (!scenarioReadOnly.value || Boolean(props.existingLabel && props.canCopy)),
);
const menu = ref<HTMLElement | null>(null);
usePopoverInteractionBoundary(
  useInteractionSession(),
  () => menuVisible.value,
  () => emit('close'),
);
const left = ref(0);
const top = ref(0);

async function position(): Promise<void> {
  if (!menuVisible.value) return;
  await nextTick();
  const rect = menu.value?.getBoundingClientRect();
  if (rect === undefined) return;
  left.value = Math.max(6, Math.min(props.x, window.innerWidth - rect.width - 6));
  top.value = Math.max(6, Math.min(props.y, window.innerHeight - rect.height - 6));
}
function outside(event: PointerEvent): void {
  if (menuVisible.value && !menu.value?.contains(event.target as Node)) emit('close');
}
watch(() => [menuVisible.value, props.x, props.y], position, { immediate: true });
onMounted(() => {
  window.addEventListener('pointerdown', outside, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', outside, true);
});
</script>

<template>
  <TimelineContextMenuPortal>
    <div
      v-if="menuVisible"
      ref="menu"
      class="marker-context-menu timeline-context-menu"
      role="menu"
      :aria-label="labels.title"
      :style="{ left: `${left}px`, top: `${top}px` }"
      @pointerdown.stop
      @contextmenu.prevent
    >
      <slot v-if="!scenarioReadOnly && !existingLabel" name="recording-replay" />
      <header v-if="existingLabel" class="menu-header">
        {{ existingLabel }}
      </header>
      <EaButton
        v-if="existingLabel && canCopy"
        type="button"
        role="menuitem"
        class="menu-item"
        @click="$emit('copyMarker')"
      >
        <TimelineMenuActionIcon action="copy" />
        <span>{{ labels.copyMarker }}</span>
        <kbd>Ctrl+C</kbd>
      </EaButton>
      <EaButton
        v-if="!scenarioReadOnly && existingLabel && canCopy"
        class="menu-item"
        role="menuitem"
        :disabled="deleteDisabled"
        @click="$emit('cut')"
      >
        <TimelineMenuActionIcon action="cut" />
        <span>{{ t('common.cut') }}</span>
        <kbd>Ctrl+X</kbd>
      </EaButton>
      <EaButton
        v-if="!scenarioReadOnly && !existingLabel && canPaste"
        class="menu-item"
        role="menuitem"
        @click="$emit('paste')"
      >
        <TimelineMenuActionIcon action="paste" />
        <span>{{ t('common.paste') }}</span>
        <kbd>Ctrl+V</kbd>
      </EaButton>
      <div v-if="!scenarioReadOnly && !existingLabel && canPaste" class="divider"></div>
      <template v-if="!scenarioReadOnly && existingLabel">
        <EaButton
          v-if="existingDodgeMode"
          type="button"
          role="menuitem"
          class="menu-item"
          @click="$emit('setDodgeMode', existingDodgeMode === 'dodge' ? 'perfectDodge' : 'dodge')"
        >
          <TimelineMarkerMenuIcon
            :kind="existingDodgeMode === 'dodge' ? 'perfectDodge' : 'dodge'"
          />
          <span>{{
            existingDodgeMode === 'dodge' ? labels.switchToPerfectDodge : labels.switchToDodge
          }}</span>
        </EaButton>
        <EaButton
          type="button"
          role="menuitem"
          class="menu-item delete-item"
          :disabled="deleteDisabled"
          @click="$emit('delete')"
        >
          <TimelineMenuActionIcon action="delete" />
          <span>{{ labels.deleteMarker }}</span>
          <kbd>Delete</kbd>
        </EaButton>
      </template>
      <template v-else-if="!scenarioReadOnly">
        <slot name="track-placement" />
        <div class="menu-group" role="group" :aria-label="t('contextMenu.timelineMarkers')">
          <small class="menu-label">{{ t('contextMenu.timelineMarkers') }}</small>
          <EaButton type="button" class="menu-item" role="menuitem" @click="$emit('addCycle')">
            <TimelineMarkerMenuIcon kind="cycleBoundary" />
            <span>{{ labels.addCycle }}</span>
          </EaButton>
          <EaButton
            type="button"
            class="menu-item"
            role="menuitem"
            @click="$emit('toggleSimulationStart')"
          >
            <TimelineMarkerMenuIcon kind="simulationStart" />
            <span>{{
              hasSimulationStart ? labels.removeSimulationStart : labels.addSimulationStart
            }}</span>
          </EaButton>
          <EaButton
            type="button"
            class="menu-item"
            role="menuitem"
            @click="$emit('toggleSimulationEnd')"
          >
            <TimelineMarkerMenuIcon kind="simulationEnd" />
            <span>{{
              hasSimulationEnd ? labels.removeSimulationEnd : labels.addSimulationEnd
            }}</span>
          </EaButton>
        </div>
        <div class="menu-group" role="group" :aria-label="t('contextMenu.teamCombo')">
          <small class="menu-label">{{ t('contextMenu.teamCombo') }}</small>
          <EaButton
            type="button"
            class="menu-item"
            role="menuitem"
            :title="t('timeline.markerLabels.ready')"
            @click="$emit('controlComboCooldown', 'ready')"
          >
            <TimelineMarkerMenuIcon kind="comboReady" />
            <span>{{ t('timeline.markerContext.readyMenu') }}</span>
          </EaButton>
          <EaButton
            type="button"
            class="menu-item"
            role="menuitem"
            :title="t('timeline.markerLabels.cooldown')"
            @click="$emit('controlComboCooldown', 'cooldown')"
          >
            <TimelineMarkerMenuIcon kind="comboCooldown" />
            <span>{{ t('timeline.markerContext.cooldownMenu') }}</span>
          </EaButton>
        </div>
      </template>
    </div>
  </TimelineContextMenuPortal>
</template>

<style scoped>
.marker-context-menu {
  min-width: 212px;
}
</style>
