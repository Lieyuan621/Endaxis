<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import type { SelectionCommand } from './timelineKeyboardShortcuts';
import TimelineMenuAction from './TimelineMenuAction.vue';
import TimelineContextMenuPortal, { type MenuPosition } from './TimelineContextMenuPortal.vue';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { EaButton } from '../../../design-system/index';
import type { SkillCastDocument } from '../../../core/project/schema';
import type { CompactSkillSelection } from '../library/compactSkillSelection';
import type { SkillCastGroupSelection } from './skillCastGroupInteraction';
import type { SkillCastPresentationChange } from './timelineDocumentCommands';
import TimelineMarkerMenuIcon from './TimelineMarkerMenuIcon.vue';
import TimelineMenuButton from './TimelineMenuButton.vue';

type DodgeMode = 'dodge' | 'perfectDodge';
const props = defineProps<{
  position: (MenuPosition & { kind: 'skill' | 'marker' }) | null;
  label: string;
  canCopy: boolean;
  deleteDisabled: boolean;
  dodgeMode?: DodgeMode;
  skills?: {
    presentation: SkillCastDocument['presentation'];
    group: SkillCastGroupSelection | undefined;
    compact: CompactSkillSelection | undefined;
    canDissolve: boolean;
  };
}>();
defineEmits<{
  close: [];
  command: [action: SelectionCommand];
  compact: [];
  createGroup: [];
  dissolveGroup: [];
  presentation: [change: SkillCastPresentationChange];
  setDodgeMode: [mode: DodgeMode];
}>();

const { scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n({ useScope: 'global' });
const presentation = computed(() => props.skills?.presentation);
const group = computed(() => props.skills?.group);
const compact = computed(() => props.skills?.compact);
const nextDodgeMode = computed(() => (props.dodgeMode === 'dodge' ? 'perfectDodge' : 'dodge'));
const colors = [
  { value: null, labelKey: 'common.default', swatch: '#555' },
  { value: '#e0e0e0', labelKey: 'timelineGrid.elementFilter.physical', swatch: '#e0e0e0' },
  { value: '#ff4d4f', labelKey: 'timelineGrid.elementFilter.blaze', swatch: '#ff4d4f' },
  { value: '#00e5ff', labelKey: 'timelineGrid.elementFilter.cold', swatch: '#00e5ff' },
  { value: '#ffbf00', labelKey: 'timelineGrid.elementFilter.emag', swatch: '#ffbf00' },
  { value: '#52c41a', labelKey: 'timelineGrid.elementFilter.nature', swatch: '#52c41a' },
] as const;
</script>

<template>
  <TimelineContextMenuPortal
    :class="position?.kind === 'marker' ? 'marker-context-menu' : 'timeline-action-context-menu'"
    role="menu"
    :aria-label="position?.kind === 'marker' ? t('timeline.markerContext.title') : undefined"
    :position="position"
    @close="$emit('close')"
  >
    <header class="menu-header" :title="label">{{ label }}</header>
    <slot />
    <TimelineMenuAction
      v-if="canCopy"
      action="copy"
      role="menuitem"
      @click="$emit('command', 'copy')"
    />
    <template v-if="!scenarioReadOnly">
      <TimelineMenuAction
        v-if="canCopy"
        action="cut"
        role="menuitem"
        :disabled="deleteDisabled"
        @click="$emit('command', 'cut')"
      />
      <TimelineMenuButton
        role="menuitem"
        v-if="dodgeMode"
        @click="$emit('setDodgeMode', nextDodgeMode)"
      >
        <TimelineMarkerMenuIcon :kind="nextDodgeMode" />
        <span>{{
          t(
            nextDodgeMode === 'perfectDodge'
              ? 'timeline.markerContext.switchToPerfectDodge'
              : 'timeline.markerContext.switchToDodge',
          )
        }}</span>
      </TimelineMenuButton>
      <TimelineMenuAction
        action="delete"
        role="menuitem"
        :disabled="deleteDisabled"
        @click="$emit('command', 'delete')"
      />
    </template>
    <template v-if="skills && !scenarioReadOnly">
      <div class="divider"></div>
      <TimelineMenuButton
        role="menuitem"
        v-if="group && !(group.ok && group.alreadyGrouped)"
        :disabled="!group.ok"
        :title="group.ok ? undefined : t(`timeline.continuousGroup.${group.reason}`)"
        @click="$emit('createGroup')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"
          ></path>
        </svg>
        <span>{{ t('timeline.continuousGroup.create') }}</span>
      </TimelineMenuButton>
      <TimelineMenuButton role="menuitem" v-if="skills.canDissolve" @click="$emit('dissolveGroup')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="m3 3 18 18M9 14l-1 1M15 9l1-1M7 8l-3 3a5 5 0 0 0 7 7l1-1M12 7l1-1a5 5 0 0 1 7 7l-3 3"
          ></path>
        </svg>
        <span>{{ t('timeline.continuousGroup.dissolve') }}</span>
      </TimelineMenuButton>
      <TimelineMenuButton
        role="menuitem"
        v-if="compact"
        :disabled="!compact.ok"
        :title="compact.ok ? undefined : t(`timeline.compactSelection.${compact.reason}`)"
        @click="$emit('compact')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 4v16M7 7h5v10H7zM15 7h6v10h-6z"></path>
        </svg>
        <span>{{ t('timeline.compactSelection.label') }}</span>
      </TimelineMenuButton>
      <TimelineMenuButton
        role="menuitem"
        @click="$emit('presentation', { field: 'locked', value: !presentation?.locked })"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path v-if="presentation?.locked" d="M7 11V7a5 5 0 0 1 9.9-1"></path>
          <path v-else d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
        <span>{{
          t(presentation?.locked ? 'contextMenu.unlockPosition' : 'contextMenu.lockPosition')
        }}</span>
      </TimelineMenuButton>
      <TimelineMenuButton
        role="menuitem"
        @click="$emit('presentation', { field: 'disabled', value: !presentation?.disabled })"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10"></circle>
          <path v-if="presentation?.disabled" d="M9 12l2 2 4-4"></path>
          <line v-else x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line>
        </svg>
        <span>{{
          t(presentation?.disabled ? 'contextMenu.enableCalc' : 'contextMenu.disableCalc')
        }}</span>
      </TimelineMenuButton>
      <div class="divider"></div>
      <div class="menu-label">{{ t('contextMenu.color') }}</div>
      <div class="color-grid">
        <EaButton
          variant="ghost"
          size="sm"
          icon-only
          v-for="option in colors"
          :key="option.value ?? 'default'"
          type="button"
          class="color-dot"
          :style="{ background: option.swatch }"
          :title="t(option.labelKey)"
          :aria-label="t(option.labelKey)"
          @click="$emit('presentation', { field: 'color', value: option.value })"
          :pressed="(presentation?.color ?? null) === option.value"
        ></EaButton>
      </div>
    </template>
  </TimelineContextMenuPortal>
</template>

<style scoped>
.color-grid {
  display: grid;
  grid-template-columns: repeat(6, 20px);
  gap: 7px;
  padding: 5px 12px 7px;
}

.color-dot {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 50%;
  cursor: pointer;
}

.color-dot:hover,
.color-dot[aria-pressed='true'] {
  border-color: #fff;
  box-shadow: 0 0 0 1px #777;
}
</style>
