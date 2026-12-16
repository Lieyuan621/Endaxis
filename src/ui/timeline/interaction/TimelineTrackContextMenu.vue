<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { BattleDocument } from '../../../core/project/schema';
import { useTimelineEditorAccess } from '../timelineEditorAccess';
import TimelineContextMenuPortal, { type MenuPosition } from './TimelineContextMenuPortal.vue';
import TimelineMenuAction from './TimelineMenuAction.vue';
import TimelineMenuButton from './TimelineMenuButton.vue';
import TimelineMarkerMenuIcon from './TimelineMarkerMenuIcon.vue';
import TimelineRecordingReplayMenuGroup from './TimelineRecordingReplayMenuGroup.vue';

export type TrackMenuCommand =
  'cycleBoundary' | 'simulationStart' | 'simulationEnd' | 'comboReady' | 'comboCooldown';

defineProps<{
  position: MenuPosition | null;
  simulationRange?: BattleDocument['simulationRange'];
  canPaste: boolean;
  canReplay: boolean;
}>();
defineEmits<{
  close: [];
  add: [kind: TrackMenuCommand];
  paste: [];
  replay: [];
}>();

const { t } = useI18n({ useScope: 'global' });
const { scenarioReadOnly } = useTimelineEditorAccess();
</script>

<template>
  <TimelineContextMenuPortal
    class="marker-context-menu"
    role="menu"
    :aria-label="t('timeline.markerContext.title')"
    :position="scenarioReadOnly ? null : position"
    @close="$emit('close')"
  >
    <TimelineRecordingReplayMenuGroup v-if="canReplay" @infer="$emit('replay')" />
    <template v-if="canPaste">
      <TimelineMenuAction action="paste" role="menuitem" @click="$emit('paste')" />
      <div class="divider"></div>
    </template>
    <slot />
    <div class="menu-group" role="group" :aria-label="t('contextMenu.timelineMarkers')">
      <small class="menu-label">{{ t('contextMenu.timelineMarkers') }}</small>
      <TimelineMenuButton role="menuitem" @click="$emit('add', 'cycleBoundary')">
        <TimelineMarkerMenuIcon kind="cycleBoundary" />
        <span>{{ t('timeline.markerContext.addCycle') }}</span>
      </TimelineMenuButton>
      <TimelineMenuButton role="menuitem" @click="$emit('add', 'simulationStart')">
        <TimelineMarkerMenuIcon kind="simulationStart" />
        <span>{{
          t(
            simulationRange?.startFrame !== undefined
              ? 'timeline.markerContext.removeSimulationStart'
              : 'timeline.markerContext.addSimulationStart',
          )
        }}</span>
      </TimelineMenuButton>
      <TimelineMenuButton role="menuitem" @click="$emit('add', 'simulationEnd')">
        <TimelineMarkerMenuIcon kind="simulationEnd" />
        <span>{{
          t(
            simulationRange?.endFrame !== undefined
              ? 'timeline.markerContext.removeSimulationEnd'
              : 'timeline.markerContext.addSimulationEnd',
          )
        }}</span>
      </TimelineMenuButton>
    </div>
    <div class="menu-group" role="group" :aria-label="t('contextMenu.teamCombo')">
      <small class="menu-label">{{ t('contextMenu.teamCombo') }}</small>
      <TimelineMenuButton
        role="menuitem"
        :title="t('timeline.markerLabels.ready')"
        @click="$emit('add', 'comboReady')"
      >
        <TimelineMarkerMenuIcon kind="comboReady" />
        <span>{{ t('timeline.markerContext.readyMenu') }}</span>
      </TimelineMenuButton>
      <TimelineMenuButton
        role="menuitem"
        :title="t('timeline.markerLabels.cooldown')"
        @click="$emit('add', 'comboCooldown')"
      >
        <TimelineMarkerMenuIcon kind="comboCooldown" />
        <span>{{ t('timeline.markerContext.cooldownMenu') }}</span>
      </TimelineMenuButton>
    </div>
  </TimelineContextMenuPortal>
</template>
