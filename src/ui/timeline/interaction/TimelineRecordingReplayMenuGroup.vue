<script setup lang="ts">
import { VideoPlay } from '@element-plus/icons-vue';
import TimelineMenuButton from './TimelineMenuButton.vue';
import { useI18n } from 'vue-i18n';
const { t } = useI18n();
defineEmits<{ infer: [] }>();
</script>

<template>
  <div class="menu-group" role="group" :aria-label="t('battleInput.replay')">
    <small class="menu-label">{{ t('battleInput.replay') }}</small>
    <TimelineMenuButton role="menuitem" @click="$emit('infer')">
      <VideoPlay aria-hidden="true" />
      <span>{{ t('battleInput.inferFromHere') }}</span>
    </TimelineMenuButton>
  </div>
</template>
