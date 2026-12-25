<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { EaButton, EaCloseIcon, EaDialog, EaDialogActions, EaTabs } from '@/design-system';
import {
  useKeyboardInputRegion,
  useKeyboardShortcutScope,
} from '../../keyboard/keyboardShortcutRouter';
import {
  DEFAULT_SHORTCUTS,
  EDIT_SHORTCUTS,
  FIXED_SHORTCUT_IDS,
  SKILL_SHORTCUTS,
  TRACK_SHORTCUTS,
  canBindShortcut,
  formatShortcut,
  planShortcutChange,
  shortcutFromEvent,
  shortcutLabel,
  type ShortcutBindings,
  type ShortcutId,
  type ShortcutSlot,
} from './timelineShortcutBindings';

const props = defineProps<{ modelValue: ShortcutBindings }>();
const emit = defineEmits<{ 'update:modelValue': [value: ShortcutBindings]; close: [] }>();
const { t } = useI18n({ useScope: 'global' });
const tab = ref('tracks');
const tabs = computed(() =>
  ['tracks', 'edit', 'general'].map(value => ({
    value,
    label: t(`timeline.shortcuts.sections.${value}`),
  })),
);
const trackIds = Object.keys(TRACK_SHORTCUTS) as ShortcutId[];
const skillIds = Object.keys(SKILL_SHORTCUTS) as ShortcutId[];
const editIds = Object.keys(EDIT_SHORTCUTS) as ShortcutId[];
const gestures = ['multiSelect', 'panTimeline', 'snapToAction', 'alignToAction'];
const rows = computed(() => (tab.value === 'tracks' ? [...trackIds, ...skillIds] : editIds));
const slots = [0, 1] as const;

function actionLabel(id: ShortcutId) {
  if (id.startsWith('track'))
    return t('timeline.shortcuts.items.selectTrack', { number: id.slice(-1) });
  if (skillIds.includes(id))
    return t('timeline.shortcuts.items.placeSkill', {
      skill: t(`hitEditor.skillTypes.${id === 'plungingAttack' ? 'dive' : id}`),
    });
  return t(`timeline.shortcuts.items.${id}`);
}
function slotLabel(slot: ShortcutSlot) {
  return t(slot === 0 ? 'timeline.shortcuts.primary' : 'timeline.shortcuts.secondary');
}

// 整行替换，取消或关闭不会修改编辑器正在使用的绑定。
const draft = shallowRef(props.modelValue);
const recording = shallowRef<{ id: ShortcutId; slot: ShortcutSlot } | null>(null);
const pending = shallowRef<ReturnType<typeof planShortcutChange> | null>(null);
const invalid = ref(false);
function cancelRecording() {
  recording.value = null;
  pending.value = null;
  invalid.value = false;
}
function record(id: ShortcutId, slot: ShortcutSlot) {
  const active = isRecording(id, slot);
  cancelRecording();
  if (!active) recording.value = { id, slot };
}
function isRecording(id: ShortcutId, slot: ShortcutSlot) {
  return recording.value?.id === id && recording.value.slot === slot;
}
function change(id: ShortcutId, slot: ShortcutSlot | 'reset', key: string | null = null) {
  cancelRecording();
  const plan = planShortcutChange(draft.value, id, slot, key);
  if (plan.conflicts.length) pending.value = plan;
  else draft.value = plan.bindings;
}
function restoreAll() {
  cancelRecording();
  draft.value = DEFAULT_SHORTCUTS;
}
function save() {
  emit('update:modelValue', draft.value);
  emit('close');
}

const region = useKeyboardInputRegion({
  label: 'timeline-shortcuts',
  modal: true,
  active: () => true,
});
useKeyboardShortcutScope({
  id: 'timeline-shortcut-recorder',
  region,
  priority: 0,
  active: () => true,
  blockLowerScopes: true,
  handle(event) {
    if (event.key === 'Escape' && (recording.value || pending.value)) {
      cancelRecording();
      return true;
    }
    if (!recording.value) return event.key === 'Backspace';
    if (event.repeat) return true;
    const key = shortcutFromEvent(event);
    if (!key) return true;
    if (!canBindShortcut(key)) invalid.value = true;
    else change(recording.value.id, recording.value.slot, key);
    return true;
  },
});

const feedback = computed(() => {
  const plan = pending.value;
  if (plan)
    return plan.conflicts
      .map(({ id, slot, key }) => {
        const next = plan.bindings[id][slot];
        return t('timeline.shortcuts.occupied', {
          key: formatShortcut(key),
          action: actionLabel(id),
          next: next ? formatShortcut(next) : t('timeline.shortcuts.unbound'),
        });
      })
      .join(' · ');
  if (invalid.value) return t('timeline.shortcuts.reserved');
  if (recording.value)
    return t('timeline.shortcuts.recording', {
      action: actionLabel(recording.value.id),
      slot: slotLabel(recording.value.slot),
    });
  return t(tab.value === 'general' ? 'timeline.shortcuts.generalHint' : 'timeline.shortcuts.hint');
});
</script>

<template>
  <EaDialog
    :model-value="true"
    :title="t('timeline.shortcuts.dialogTitle')"
    class="timeline-shortcuts-dialog"
    width="700px"
    scroll-mode="body"
    :close-on-press-escape="!recording && !pending"
    @update:model-value="emit('close')"
  >
    <EaTabs
      :tabs="tabs"
      :model-value="tab"
      :label="t('timeline.shortcuts.dialogTitle')"
      size="sm"
      @update:model-value="
        tab = $event;
        cancelRecording();
      "
    />
    <div v-if="tab === 'general'" class="shortcut-list">
      <div v-for="id in FIXED_SHORTCUT_IDS" :key="id" class="fixed-row">
        <span>{{ t(`timeline.shortcuts.items.${id}`) }}</span>
        <kbd
          >{{ shortcutLabel(draft, id)
          }}<template v-if="id === 'cancelPlacement'">
            / {{ t('timeline.shortcuts.keys.rightClick') }}</template
          ></kbd
        >
      </div>
      <div v-for="id in gestures" :key="id" class="fixed-row">
        <span>{{ t(`timeline.shortcuts.items.${id}`) }}</span>
        <kbd>{{ t(`timeline.shortcuts.keys.${id}`) }}</kbd>
      </div>
    </div>
    <div v-else :key="tab" class="shortcut-list">
      <div class="shortcut-grid column-titles">
        <span class="action-label">{{ t('timeline.shortcuts.action') }}</span>
        <span v-for="slot in slots" :key="slot">{{ slotLabel(slot) }}</span>
      </div>
      <div
        v-for="id in rows"
        :key="id"
        class="shortcut-grid shortcut-row"
        :class="{ 'group-start': id === 'basicAttack' || id === 'toggleCursorGuide' }"
      >
        <span class="action-label">{{ actionLabel(id) }}</span>
        <div v-for="slot in slots" :key="slot" class="slot">
          <EaButton
            size="sm"
            class="binding"
            :class="{
              unbound: !draft[id][slot],
              changed: draft[id][slot] !== DEFAULT_SHORTCUTS[id][slot],
            }"
            :pressed="isRecording(id, slot)"
            :data-shortcut="id"
            :data-slot="slot"
            :aria-label="
              [
                actionLabel(id),
                slotLabel(slot),
                draft[id][slot] || t('timeline.shortcuts.unbound'),
              ].join(' ')
            "
            @click="record(id, slot)"
          >
            {{
              isRecording(id, slot)
                ? t('timeline.shortcuts.capture')
                : draft[id][slot]
                  ? formatShortcut(draft[id][slot])
                  : t('timeline.shortcuts.unbound')
            }}
          </EaButton>
          <EaButton
            v-if="draft[id][slot] && !isRecording(id, slot)"
            variant="ghost"
            size="sm"
            icon-only
            class="clear-binding"
            :data-clear-shortcut="id"
            :data-slot="slot"
            :aria-label="
              t('timeline.shortcuts.clear', { action: actionLabel(id), slot: slotLabel(slot) })
            "
            :title="
              t('timeline.shortcuts.clear', { action: actionLabel(id), slot: slotLabel(slot) })
            "
            @click="change(id, slot)"
            ><EaCloseIcon :size="12"
          /></EaButton>
        </div>
        <EaButton
          v-if="slots.some(slot => draft[id][slot] !== DEFAULT_SHORTCUTS[id][slot])"
          variant="ghost"
          size="sm"
          class="reset-binding"
          :data-reset-shortcut="id"
          :aria-label="t('timeline.shortcuts.reset', { action: actionLabel(id) })"
          @click="change(id, 'reset')"
          >{{ t('common.reset') }}</EaButton
        >
      </div>
    </div>
    <template #footer>
      <div class="shortcut-feedback" :class="{ warned: invalid || pending, listening: recording }">
        <span role="status">{{ feedback }}</span>
      </div>
      <EaDialogActions>
        <template v-if="pending">
          <EaButton size="sm" @click="cancelRecording">{{
            t('timeline.shortcuts.cancelSwap')
          }}</EaButton>
          <EaButton
            variant="primary"
            size="sm"
            @click="
              draft = pending.bindings;
              cancelRecording();
            "
            >{{ t('timeline.shortcuts.exchange') }}</EaButton
          >
        </template>
        <template v-else>
          <EaButton size="sm" class="reset-all" @click="restoreAll">{{
            t('timeline.shortcuts.resetAll')
          }}</EaButton>
          <EaButton size="sm" @click="emit('close')">{{ t('common.cancel') }}</EaButton>
          <EaButton variant="primary" size="sm" :disabled="!!recording" @click="save">{{
            t('timeline.shortcuts.save')
          }}</EaButton>
        </template>
      </EaDialogActions>
    </template>
  </EaDialog>
</template>

<style scoped>
:global(.timeline-shortcuts-dialog.ea-dialog .el-dialog__body) {
  display: flex;
  flex-direction: column;
  height: 560px;
  overflow: hidden;
  scrollbar-gutter: auto;
}
.ea-tabs {
  flex: none;
}
.shortcut-list {
  margin-top: 12px;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scroll-padding-top: 30px;
  font-size: 13px;
  color: var(--ea-fg);
}
.shortcut-grid {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(130px, 1.25fr) repeat(2, minmax(0, 1fr)) 48px;
  gap: 10px;
}
.column-titles {
  position: sticky;
  top: 0;
  z-index: 1;
  min-height: 28px;
  background: color-mix(in srgb, var(--ea-fg) 6%, var(--ea-dialog-bg));
  color: var(--ea-fg-secondary);
  font-size: 12px;
  text-align: center;
}
.action-label {
  padding-left: 8px;
  text-align: left;
}
.shortcut-row {
  padding: 4px 0;
  border-bottom: 1px solid var(--ea-border-soft);
}
.group-start {
  border-top: 1px solid var(--ea-border);
}
.slot {
  position: relative;
  min-width: 0;
}
.binding {
  width: 100%;
  padding: 4px 22px;
  height: auto;
  min-height: var(--ea-control-height-sm);
  font-variant-numeric: tabular-nums;
  white-space: normal;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.binding.unbound:not([aria-pressed='true']) {
  border-style: dashed;
  background: transparent;
  font-weight: 400;
  color: var(--ea-fg-muted);
}
.binding.changed,
.binding.changed.unbound {
  color: var(--ea-gold-ink, var(--ea-gold));
  border-color: color-mix(in srgb, var(--ea-gold-line, var(--ea-gold)) 66%, transparent);
  background: color-mix(in srgb, var(--ea-gold-fill, var(--ea-gold)) 10%, var(--ea-dialog-bg));
}
.clear-binding.ea-button {
  position: absolute;
  top: 50%;
  right: 1px;
  transform: translateY(-50%);
  width: 22px;
  height: 24px;
  color: var(--ea-fg-muted);
}
.clear-binding.ea-button:hover {
  color: var(--ea-danger);
}
.reset-binding {
  padding: 0;
}
.fixed-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 6px;
  border-bottom: 1px solid var(--ea-border-soft);
}
kbd {
  flex: none;
  max-width: 48%;
  font: 600 12px/1.5 var(--ea-font-mono, monospace);
  text-align: right;
  color: var(--ea-gold);
}
.shortcut-feedback {
  font-size: 12px;
  line-height: 1.5;
  color: var(--ea-fg-secondary);
  min-height: 40px;
  padding-top: 4px;
  display: flex;
  align-items: center;
  text-align: left;
}
.shortcut-feedback.listening {
  color: var(--ea-gold-ink, var(--ea-gold));
}
.shortcut-feedback.warned {
  color: var(--ea-orange);
}
.ea-dialog-actions {
  padding-top: 6px;
}
.reset-all {
  margin-right: auto;
}
@media (max-width: 580px) {
  :global(.ea-dialog.timeline-shortcuts-dialog) {
    --ea-dialog-padding-x: 12px;
    --ea-dialog-padding-y: 10px;
  }
  .shortcut-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 8px;
  }
  .column-titles .action-label {
    display: none;
  }
  .shortcut-row .action-label {
    grid-area: 1 / 1 / 2 / -1;
    padding: 0 54px 0 0;
    line-height: 24px;
  }
  .reset-binding {
    grid-area: 1 / 2;
    justify-self: end;
    height: 24px;
    min-width: 44px;
  }
  .slot {
    grid-row: 2;
  }
  .ea-dialog-actions {
    gap: 4px;
  }
}
</style>
