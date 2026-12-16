<script setup lang="ts">
import { EaNumberInput } from '../../../design-system';
import { useTimelineEditorAccess } from '../timelineEditorAccess';
import type { TimelineItem } from './timelineItems';

const props = defineProps<{ item: TimelineItem }>();
const emit = defineEmits<{ change: [frame: number] }>();
const { scenarioReadOnly } = useTimelineEditorAccess();

function commit(frame: number | undefined) {
  if (frame === undefined || !Number.isInteger(frame)) return;
  if (frame !== props.item.frame) emit('change', frame);
}
</script>
<template>
  <!-- 折叠准备区时保留负帧原值。编辑后的边界由时间轴移动命令统一处理。 -->
  <EaNumberInput
    size="sm"
    controls-position="right"
    :disabled="scenarioReadOnly || item.blocked"
    :min="Math.min(item.minimumFrame, item.frame ?? item.minimumFrame)"
    :max="item.maximumFrame"
    :model-value="item.frame"
    @change="commit"
  />
</template>
