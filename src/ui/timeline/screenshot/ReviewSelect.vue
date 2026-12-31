<script setup lang="ts" generic="T extends string | number">
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { EaFormField, EaSelect, type EaSelectValue } from '@/design-system';

const props = defineProps<{
  label: string;
  modelValue: T | null | undefined;
  options: { label: string; value: T; disabled?: boolean }[];
  hint?: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: T] }>();
const { t } = useI18n();
const id = useId();
const selected = computed(() => props.options.find(option => option.value === props.modelValue));
function select(value: EaSelectValue | EaSelectValue[]) {
  const option = props.options.find(option => option.value === value && !option.disabled);
  if (option) emit('update:modelValue', option.value);
}
</script>

<template>
  <EaFormField :control-id="id" :label="label" :hint="hint">
    <EaSelect
      :persistent="false"
      :filterable="options.length > 12"
      :model-value="selected?.value ?? ''"
      :options="options"
      :placeholder="t('teamScan.choose')"
      :disabled="disabled"
      :invalid="!selected"
      @update:model-value="select"
    />
  </EaFormField>
</template>
