<script setup lang="ts">
import { VideoPlay } from '@element-plus/icons-vue';
import { EaButton } from '@/design-system';
import { useI18n } from 'vue-i18n';
const { t } = useI18n();
defineEmits<{ infer: [] }>();
</script>

<template>
  <div class="menu-group" role="group" :aria-label="t('battleInput.replay')">
    <small class="menu-label">{{ t('battleInput.replay') }}</small>
    <EaButton class="menu-item" role="menuitem" @click="$emit('infer')">
      <VideoPlay aria-hidden="true" />
      <span>{{ t('battleInput.inferFromHere') }}</span>
    </EaButton>
  </div>
</template>
