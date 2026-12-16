<script setup lang="ts">
import { computed, useAttrs, useTemplateRef } from 'vue';
import { ElTooltip } from 'element-plus';

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    popperClass?: string;
  }>(),
  {
    popperClass: '',
  },
);

const attrs = useAttrs();
const tooltip = useTemplateRef<InstanceType<typeof ElTooltip>>('tooltip');
defineExpose({ open: (event?: Event) => tooltip.value?.onOpen(event) });
const mergedPopperClass = computed(() =>
  ['ea-floating-surface', 'ea-tooltip-surface', props.popperClass].filter(Boolean).join(' '),
);
</script>

<template>
  <ElTooltip ref="tooltip" v-bind="attrs" :popper-class="mergedPopperClass">
    <template v-for="(_, slotName) in $slots" #[slotName]="slotProps">
      <slot :name="slotName" v-bind="slotProps ?? {}" />
    </template>
  </ElTooltip>
</template>
