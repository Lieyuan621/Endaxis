<script setup lang="ts">
import { nextTick, shallowRef, useTemplateRef } from 'vue';
import { EaTooltip } from '@/design-system';

defineProps<{ popperClass: string }>();

const target = shallowRef<HTMLElement>();
const preview = useTemplateRef<InstanceType<typeof EaTooltip>>('preview');

async function activate(event: MouseEvent): Promise<void> {
  // 首次进入时挂载浮层并补发这一次打开请求。之后由浮层处理延迟、离开和移入说明。
  target.value = event.currentTarget as HTMLElement;
  await nextTick();
  preview.value?.open(event);
}
</script>

<template>
  <div class="selection-card-tooltip-target" @mouseenter.once="activate">
    <slot />
  </div>
  <EaTooltip
    v-if="target"
    ref="preview"
    virtual-triggering
    :virtual-ref="target"
    placement="top-start"
    effect="dark"
    :show-after="160"
    :popper-class="popperClass"
  >
    <template #content><slot name="content" /></template>
  </EaTooltip>
</template>
