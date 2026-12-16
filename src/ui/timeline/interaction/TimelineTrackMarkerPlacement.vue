<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { EaButton, EaChevronIcon } from '../../../design-system';
import OperatorAvatar from '../../components/OperatorAvatar.vue';
import TimelineMenuButton from './TimelineMenuButton.vue';
import TimelineMarkerMenuIcon from './TimelineMarkerMenuIcon.vue';
import TimelineReceiveHitIcon from './TimelineReceiveHitIcon.vue';
import TimelinePickupIcon from './TimelinePickupIcon.vue';
import type { TrackIndex } from '../../../core/project/schema';

defineProps<{
  canTargetTrack: boolean;
  canReceiveHit: boolean;
  pickups: readonly { label: string; icon?: string; group: string }[];
  switchTargets: readonly { trackIndex: TrackIndex; name: string; avatar?: string }[];
}>();
defineEmits<{
  receiveHit: [];
  pickup: [group: string];
  addSwitch: [trackIndex: TrackIndex];
  addDodge: [mode: 'dodge' | 'perfectDodge'];
  useConsumable: [];
}>();
const { t } = useI18n({ useScope: 'global' });
</script>
<template>
  <div class="menu-group" role="group" :aria-label="t('contextMenu.trackActions')">
    <small class="menu-label">{{ t('contextMenu.trackActions') }}</small>
    <div class="menu-item has-submenu" role="menuitem" aria-haspopup="menu" tabindex="0">
      <TimelineMarkerMenuIcon kind="switchOperator" />
      <span>{{ t('timeline.markerContext.switchOperator') }}</span>
      <EaChevronIcon class="arrow" :size="12" :stroke-width="3" />
      <div class="submenu-list timeline-context-submenu" role="menu">
        <EaButton
          v-for="target in switchTargets"
          :key="target.trackIndex"
          type="button"
          class="submenu-list-item"
          role="menuitem"
          @click="$emit('addSwitch', target.trackIndex)"
        >
          <OperatorAvatar v-if="target.avatar" class="submenu-avatar" :src="target.avatar" alt="" />
          <span>{{ target.name }}</span>
        </EaButton>
      </div>
    </div>
    <TimelineMenuButton role="menuitem" :disabled="!canTargetTrack" @click="$emit('useConsumable')">
      <TimelineMarkerMenuIcon kind="consumable" />
      <span>{{ t('consumable.useFromContext') }}</span>
    </TimelineMenuButton>
    <TimelineMenuButton role="menuitem" v-if="canReceiveHit" @click="$emit('receiveHit')">
      <TimelineReceiveHitIcon />
      <span>{{ t('timeline.markerContext.operatorHit') }}</span>
    </TimelineMenuButton>
    <TimelineMenuButton
      role="menuitem"
      v-for="drop in pickups"
      :key="drop.group"
      @click="$emit('pickup', drop.group)"
    >
      <TimelinePickupIcon :icon="drop.icon" />
      <span>{{ drop.label }}</span>
    </TimelineMenuButton>
    <TimelineMenuButton
      role="menuitem"
      v-for="mode in ['dodge', 'perfectDodge'] as const"
      :key="mode"
      :disabled="!canTargetTrack"
      @click="$emit('addDodge', mode)"
    >
      <TimelineMarkerMenuIcon :kind="mode" />
      <span>{{ t(`timeline.markerContext.${mode}`) }}</span>
    </TimelineMenuButton>
  </div>
</template>
<style scoped>
.submenu-list {
  min-width: 140px;
  padding: 4px 0;
  display: flex;
  flex-direction: column;
}
.submenu-list-item {
  width: 100%;
  height: 33px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: var(--ea-fg-secondary);
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.submenu-list-item:hover {
  background: var(--ea-menu-hover-bg);
  color: var(--ea-fg);
}
.submenu-avatar {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  border: 1px solid var(--ea-border-strong);
  border-radius: 50%;
}
</style>
