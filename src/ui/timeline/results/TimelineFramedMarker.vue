<script setup lang="ts">
import { EaButton } from '@/design-system';
import type { ScenarioMarkerDocument } from '@/core/project/scenarioMarkers';
import TimelineDodgeIcon from '../interaction/TimelineDodgeIcon.vue';
import TimelinePickupIcon from '../interaction/TimelinePickupIcon.vue';
import TimelineReceiveHitIcon from '../interaction/TimelineReceiveHitIcon.vue';

defineProps<{
  marker: Extract<
    ScenarioMarkerDocument,
    { kind: 'pickup' | 'operatorHit' | 'consumableUse' | 'dodge' }
  >;
  left: number;
  icon?: string;
  warning?: '!' | '?';
  successOffset?: number;
  selected: boolean;
  dragging: boolean;
}>();
</script>

<template>
  <component
    :is="marker.kind === 'consumableUse' ? EaButton : 'div'"
    v-bind="
      marker.kind === 'consumableUse' ? { variant: 'ghost', iconOnly: true, pressed: selected } : {}
    "
    class="timeline-marker framed-action-marker"
    :class="{
      'consumable-use-marker': marker.kind === 'consumableUse',
      'pickup-marker': marker.kind === 'pickup',
      'receive-hit-marker': marker.kind === 'operatorHit',
      'dodge-marker--perfect': marker.kind === 'dodge' && marker.mode.kind === 'perfectDodge',
      selected,
      dragging,
    }"
    :style="{ left: `${left}px` }"
  >
    <img v-if="marker.kind === 'consumableUse'" :src="icon" alt="" aria-hidden="true" />
    <TimelinePickupIcon v-else-if="marker.kind === 'pickup'" :icon="icon" />
    <TimelineReceiveHitIcon v-else-if="marker.kind === 'operatorHit'" />
    <TimelineDodgeIcon v-else class="dodge-marker__icon" :kind="marker.mode.kind" />
    <span v-if="warning" class="dodge-marker__warning">{{ warning }}</span>
    <span
      v-if="successOffset !== undefined"
      class="dodge-marker__success-point"
      :style="{ left: `calc(50% + ${successOffset}px)` }"
      aria-hidden="true"
    ></span>
    <i class="framed-action-marker__pointer" aria-hidden="true"></i>
  </component>
</template>

<style scoped>
.consumable-use-marker img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.framed-action-marker {
  top: calc(var(--timeline-action-top, 55px) - 34px);
  width: 24px;
  height: 24px;
  z-index: 31;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: 0;
  border: 1px solid #67e8f9;
  border-radius: 3px;
  background: rgb(9 35 43 / 94%);
  color: #a5f3fc;
  transform: translateX(-50%);
  cursor: grab;
}

.framed-action-marker.receive-hit-marker {
  border-color: #df8585;
  background: rgb(50 28 31 / 95%);
  color: #efaaaa;
}

.framed-action-marker.pickup-marker {
  border-color: #b99be8;
  background: rgb(41 29 55 / 95%);
  color: #d7bdf7;
}

.framed-action-marker.consumable-use-marker {
  border-color: #83c6a2;
  background: rgb(24 43 34 / 95%);
  color: #abe4c2;
}

.framed-action-marker.dragging {
  cursor: grabbing;
}

.dodge-marker--perfect {
  border-color: #f6d365;
  background: rgb(58 44 8 / 95%);
  color: #ffe69a;
}

.dodge-marker__icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
  pointer-events: none;
}

.framed-action-marker__pointer {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  width: 0;
  height: 0;
  border-top: 6px solid currentColor;
  border-right: 4px solid transparent;
  border-left: 4px solid transparent;
}

.dodge-marker__success-point {
  position: absolute;
  top: 26px;
  width: 7px;
  height: 7px;
  border: 1px solid #ffe69a;
  background: #3a2c08;
  box-shadow: 0 0 5px #f6d365;
  transform: translateX(-50%) rotate(45deg);
  pointer-events: none;
}

.dodge-marker__warning {
  position: absolute;
  top: -6px;
  right: -6px;
  display: grid;
  width: 12px;
  height: 12px;
  place-items: center;
  border: 1px solid #151515;
  border-radius: 50%;
  background: #f1c40f;
  color: #171717;
  font-size: 9px;
  font-weight: 800;
  line-height: 1;
}

.framed-action-marker.selected {
  border-color: #fff;
  box-shadow: 0 0 7px currentColor;
}
</style>
