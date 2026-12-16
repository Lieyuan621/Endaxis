<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  BUILD_LEVELS,
  type BuildLevel,
  buildProgression,
} from '../../../core/game-data/buildProgression';
import { EaButton, EaFilterChip } from '../../../design-system/index';
import { getRarityColor } from '../../appearance/loadout';
import { useTimelineEditorAccess } from '../timelineEditorAccess';

const props = defineProps<{
  name: string;
  rarity: number;
  level: number;
  advanced: boolean;
  advanceLabel: string;
}>();
const emit = defineEmits<{ change: [level: BuildLevel, advanced: boolean] }>();
const { t } = useI18n({ useScope: 'global' });
const { scenarioReadOnly } = useTimelineEditorAccess();
const accent = computed(() => getRarityColor(props.rarity, 'build'));
const progression = computed(() => buildProgression(props.level, props.advanced));

function toggle() {
  const level = BUILD_LEVELS[progression.value.index];
  if (level !== undefined && progression.value.canAdvance) emit('change', level, !props.advanced);
}
</script>

<template>
  <div class="header">
    <div
      class="portrait-frame"
      :class="`rarity-${rarity}-style`"
      :style="rarity === 6 ? undefined : { borderColor: accent }"
    >
      <slot name="portrait" />
    </div>
    <div class="header-info">
      <div class="name-row">
        <span class="name">{{ name }}</span>
        <span class="stars" :class="`header-rarity-${rarity}`" :style="{ color: accent }">{{
          '★'.repeat(rarity)
        }}</span>
      </div>
      <div class="tags"><slot name="tags" /></div>
      <slot />
      <div v-if="$slots.potential" class="row potential-row">
        <span class="section-label">{{ t('armory.common.potential') }}</span>
        <div class="diamonds"><slot name="potential" /></div>
      </div>
    </div>
  </div>
  <div class="build-progression-bar">
    <div class="level-display">
      <span class="level-num">{{ level }}</span>
      <span class="level-text">{{ t('armory.common.level') }}</span>
    </div>
    <div class="level-selector">
      <EaFilterChip
        size="sm"
        v-for="node in BUILD_LEVELS"
        :key="node"
        class="level-btn"
        :accent="accent"
        :selected="level === node"
        :disabled="scenarioReadOnly"
        @click="emit('change', node, advanced)"
      >
        Lv{{ node }}
      </EaFilterChip>
    </div>
    <EaButton
      size="sm"
      type="button"
      class="build-progression-bar__action"
      :disabled="scenarioReadOnly || !progression.canAdvance"
      :style="advanced ? { borderColor: accent, color: accent } : undefined"
      @click="toggle"
    >
      {{ advanceLabel }}
    </EaButton>
  </div>
</template>
