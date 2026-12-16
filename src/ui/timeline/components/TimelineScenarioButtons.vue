<script setup lang="ts">
import { EaButton, EaCopyIcon, EaDeleteIcon } from '@/design-system';
import { useI18n } from 'vue-i18n';
import { useTimelineEditorAccess } from '../timelineEditorAccess';
import type { TimelineProjectMenu } from '../useTimelineProjectMenu';
defineProps<{ menu: TimelineProjectMenu; mobile?: boolean }>();
const emit = defineEmits<{ rename: [] }>();
const { projectReadOnly, scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n();
</script>
<template>
  <EaButton
    variant="ghost"
    size="sm"
    icon-only
    :class="mobile ? 'mobile-scenario-tool' : 'toolbar-no-shrink'"
    :title="mobile ? undefined : t('timeline.scenario.renameTooltip')"
    :aria-label="t('timeline.scenario.renameTooltip')"
    :disabled="scenarioReadOnly"
    @click="emit('rename')"
  >
    <svg
      class="ts-rename-icon"
      width="14"
      height="14"
      fill="currentColor"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
      />
    </svg>
  </EaButton>
  <EaButton
    variant="ghost"
    size="sm"
    icon-only
    :class="mobile ? 'mobile-scenario-tool' : 'toolbar-no-shrink'"
    :title="mobile ? undefined : t('timeline.scenario.duplicateTooltip')"
    :aria-label="t('timeline.scenario.duplicateTooltip')"
    :disabled="projectReadOnly"
    @click="menu.duplicate()"
  >
    <EaCopyIcon />
  </EaButton>

  <EaButton
    v-if="menu.scenarios.length > 1"
    variant="danger"
    size="sm"
    icon-only
    :class="mobile ? 'mobile-scenario-tool' : 'toolbar-no-shrink'"
    :title="mobile ? undefined : t('timeline.scenario.deleteTooltip')"
    :aria-label="t('timeline.scenario.deleteTooltip')"
    :disabled="projectReadOnly || scenarioReadOnly"
    @click="menu.remove()"
  >
    <EaDeleteIcon />
  </EaButton>
</template>
<style scoped>
.toolbar-no-shrink {
  flex-shrink: 0;
}
.ts-rename-icon {
  flex-shrink: 0;
  fill: currentColor;
  stroke: none;
}
.toolbar-no-shrink .ea-copy-icon {
  width: 16px;
  height: 16px;
}
.mobile-scenario-tool.ea-button {
  width: 28px;
  min-width: 28px;
  height: 26px;
  padding: 0;
}
</style>
