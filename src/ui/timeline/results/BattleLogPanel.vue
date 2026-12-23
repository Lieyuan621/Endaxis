<script setup lang="ts">
import { PROJECT_FPS } from '../../../core/project/schema';
import TimelinePanelHeader from '../components/TimelinePanelHeader.vue';
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { TimelinePreview } from '../../../application/simulation/timelinePreview';
import { useI18n } from 'vue-i18n';
import {
  EaButton,
  EaChevronIcon,
  EaCollapse,
  EaFilterChip,
  EaInput,
  EaSelect,
  type EaSelectValue,
} from '@/design-system';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import {
  projectTimelineBattleLogGroups,
  indexTimelineBattleLog,
  indexTimelineBattleLogSources,
  type TimelineBattleLogGroup,
  type TimelineBattleLogSnapshot,
} from './timelineBattleLogProjection';
import {
  matchTimelineBattleLogPreset,
  resolveTimelineBattleLogPreset,
  TIMELINE_BATTLE_LOG_PRESETS,
  type TimelineBattleLogPresetId,
} from './timelineBattleLogFilterPresets';
import { numberData, stringData } from '../../../core/projection/receiptFields';
import { summarizeTimelineBattleLogEntry } from './timelineBattleLogEntrySummary';
import { createTimelineBattleLogNumberFormat } from './timelineBattleLogNumberFormat';
import { resolveBuffDisplayName } from './buffDisplayName';

const props = defineProps<{
  log: TimelineBattleLogSnapshot | null;
  eventLabel: (event: string) => string;
  damageTypeLabel: (damageType: string) => string;
  selectedCastId: string | null;
}>();

const emit = defineEmits<{
  locate: [frame: number, castId: string | null];
}>();
const { t, te, locale } = useI18n({ useScope: 'global' });
const numberFormat = computed(() => createTimelineBattleLogNumberFormat(locale.value));

const snapshot = shallowRef<TimelineBattleLogSnapshot | null>(null);
// 日志面板显式打开或刷新时才物化固定视图；模拟发布本身不再为本面板复制整份数组。
const entries = shallowRef<readonly CombatReceiptEntry[]>([]);
const pending = shallowRef<TimelineBattleLogSnapshot | null>(null);
const index = computed(() => indexTimelineBattleLog(entries.value));
const sources = computed(() =>
  indexTimelineBattleLogSources(snapshot.value?.resolveCastOwners() ?? []),
);
const buffDisplayNameKeys = computed(
  () => snapshot.value?.buffDisplayNameKeys ?? new Map<string, string>(),
);
const dirty = computed(() => props.log !== (pending.value ?? snapshot.value));
const keyword = ref('');
const selectedEvents = shallowRef<ReadonlySet<string>>(new Set());
const limit = ref<200 | 500 | 'all'>(200);
const showDebugEvents = ref(false);
const typesOpen = ref(false);
const expandedRawSequences = shallowRef<ReadonlySet<number>>(new Set());

function setLimit(value: EaSelectValue | EaSelectValue[]): void {
  if (value === 'all' || value === 200 || value === 500) limit.value = value;
}
const openGroupKey = ref<string | null>(null);
const groupElements = new Map<string, HTMLElement>();

const availableEvents = computed(() => index.value.availableEvents);
const hiddenAutoRecoveryCount = computed(() => index.value.hiddenAutoRecoveryCount);
const filteredEntries = computed(() =>
  index.value.filter(selectedEvents.value, keyword.value, showDebugEvents.value, limit.value),
);
const groupedEntries = computed(() =>
  projectTimelineBattleLogGroups(filteredEntries.value, sources.value),
);
const activePreset = computed(() =>
  matchTimelineBattleLogPreset(selectedEvents.value, availableEvents.value),
);

function setGroupElement(key: string, element: unknown): void {
  if (element instanceof HTMLElement) groupElements.set(key, element);
  else groupElements.delete(key);
}

function syncSelectedCastGroup(): void {
  const castId = props.selectedCastId;
  const group =
    castId === null
      ? undefined
      : groupedEntries.value.find(candidate => candidate.castId === castId);
  openGroupKey.value = group?.key ?? null;
  if (!group) return;
  void nextTick(() => {
    groupElements.get(group.key)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
}

watch(
  () => props.log,
  log => {
    if (log === null) {
      pending.value = null;
      snapshot.value = null;
      entries.value = [];
      expandedRawSequences.value = new Set();
      selectedEvents.value = new Set();
      return;
    }
    if (!snapshot.value && !pending.value) void refresh();
  },
  { immediate: true },
);

watch([() => props.selectedCastId, groupedEntries], syncSelectedCastGroup, {
  flush: 'post',
  immediate: true,
});

onScopeDispose(() => {
  pending.value = null;
});

async function refresh() {
  const log = props.log;
  if (!log || pending.value === log) return;
  pending.value = log;
  try {
    const history =
      log.history instanceof TimelinePreview ? await log.history.details.history() : log.history;
    if (pending.value !== log) return;
    const previous = selectedEvents.value;
    snapshot.value = log;
    entries.value = history.toArray();
    expandedRawSequences.value = new Set();
    const events = new Set(availableEvents.value);
    selectedEvents.value = new Set([...previous].filter(event => events.has(event)));
    if (selectedEvents.value.size === 0) selectedEvents.value = events;
  } catch (error) {
    if (pending.value === log)
      ElMessage.error(error instanceof Error ? error.message : String(error));
  } finally {
    if (pending.value === log) pending.value = null;
  }
}

function toggleEvent(event: string): void {
  const next = new Set(selectedEvents.value);
  if (next.has(event)) next.delete(event);
  else next.add(event);
  selectedEvents.value = next;
}

function applyPreset(presetId: TimelineBattleLogPresetId): void {
  selectedEvents.value = new Set(resolveTimelineBattleLogPreset(presetId, availableEvents.value));
}

function clearEvents(): void {
  selectedEvents.value = new Set();
}

watch(showDebugEvents, enabled => {
  if (!enabled) expandedRawSequences.value = new Set();
});

function toggleRawReceipt(sequence: number): void {
  const next = new Set(expandedRawSequences.value);
  if (next.has(sequence)) next.delete(sequence);
  else next.add(sequence);
  expandedRawSequences.value = next;
}

function formatTime(frame: number): string {
  const sign = frame < 0 ? '-' : '';
  const absolute = Math.abs(frame);
  return `${sign}${Math.floor(absolute / PROJECT_FPS)}.${String(absolute % PROJECT_FPS).padStart(2, '0')}`;
}

function presentEntry(entry: CombatReceiptEntry) {
  const { value: formatValue, damage: formatDamage } = numberFormat.value;
  if (entry.event === 'DamageApplied' || entry.event === 'BuffDamageApplied') {
    const amount = numberData(entry.data, 'value');
    const element = stringData(entry.data, 'damageType');
    const effect = entry.event === 'BuffDamageApplied' || entry.producedBy?.kind === 'buff';
    return {
      entry,
      damage: {
        effect,
        amount: amount === undefined ? null : formatDamage(amount),
        element: element === undefined ? null : props.damageTypeLabel(element),
      },
    };
  }
  const summary = summarizeTimelineBattleLogEntry(entry, {
    damageTypeLabel: props.damageTypeLabel,
    formatValue,
    formatDamage,
    overhealingLabel: value => t('battleLog.receiptDetails.overhealing', { value }),
    semanticLabel: (group, value) => {
      const key = `battleLog.receiptDetails.${group}.${value}`;
      const translated = t(key);
      return translated === key ? '' : translated;
    },
    identityLabel: (kind, id, receipt) =>
      kind === 'skill'
        ? sources.value.skillLabel(id, receipt)
        : (resolveBuffDisplayName(id, { t, te }, undefined, undefined, buffDisplayNameKeys.value) ??
          null),
  });
  return { entry, summary };
}

function groupActorLabel(group: TimelineBattleLogGroup): string {
  if (group.kind === 'runtime') return t('battleLog.ui.runtimeGroup');
  if (group.kind === 'operator') return t('battleLog.ui.operatorGroup');
  return group.secondaryLabel;
}

function groupActionLabel(group: TimelineBattleLogGroup): string {
  return group.kind === 'runtime' ? props.eventLabel(group.label) : group.label;
}

const SECTION_ORDER = ['damage', 'effects', 'sp', 'gauge', 'stagger', 'other'] as const;
type BattleLogSectionKind = (typeof SECTION_ORDER)[number];

function sectionKind(event: string): BattleLogSectionKind {
  if (event.includes('Damage') || event.includes('Healing')) return 'damage';
  if (event === 'SpChanged') return 'sp';
  if (event === 'UltimateEnergyChanged') return 'gauge';
  if (event.includes('Poise')) return 'stagger';
  if (/^(Buff|Status|Elemental|SpellBurst|AbilityEntity|TimeDilation|ComboWindow)/.test(event))
    return 'effects';
  return 'other';
}

// 每次只展开一组，按已发布的归属信息显示整体来源，明细只列事件本身。
function groupSections(entries: readonly CombatReceiptEntry[]) {
  const sections = new Map<BattleLogSectionKind, ReturnType<typeof presentEntry>[]>();
  for (const entry of entries) {
    const kind = sectionKind(entry.event);
    const bucket = sections.get(kind);
    const row = presentEntry(entry);
    if (bucket) bucket.push(row);
    else sections.set(kind, [row]);
  }
  return SECTION_ORDER.flatMap(kind => {
    const rows = sections.get(kind);
    return rows ? [{ kind, rows }] : [];
  });
}

function groupAccent(group: TimelineBattleLogGroup): string {
  return group.accentColor ?? '#94a3b8';
}

function toggleGroup(key: string, event: Event): void {
  event.preventDefault();
  openGroupKey.value = openGroupKey.value === key ? null : key;
}

function locateGroup(group: TimelineBattleLogGroup, event: MouseEvent): void {
  if (group.castId === null) {
    toggleGroup(group.key, event);
    return;
  }
  // 复刻旧版：点击可定位的技能卡会保持展开，并把时间轴焦点移到该技能。
  event.preventDefault();
  openGroupKey.value = group.key;
  emit('locate', group.firstFrame, group.castId);
}

function locateEntry(group: TimelineBattleLogGroup, entry: CombatReceiptEntry): void {
  if (group.castId !== null) emit('locate', entry.frame, group.castId);
}
</script>

<template>
  <section class="simlog-panel">
    <slot name="status" />
    <TimelinePanelHeader class="inset-header">
      {{ $t('timeline.activityBar.battleLog') }}
      <template #actions
        ><span v-if="dirty" class="simlog-dirty">{{ $t('battleLog.dirtyHint') }}</span>
        <EaButton size="sm" type="button" @click="refresh">
          {{ $t('battleLog.refresh') }}
        </EaButton></template
      >
    </TimelinePanelHeader>

    <div class="simlog-filters simlog-block">
      <div class="simlog-filter-top">
        <span class="simlog-filter-label">
          {{ $t('battleLog.ui.filtered') }} {{ filteredEntries.length }} /
          {{ $t('battleLog.ui.actionGroups') }} {{ groupedEntries.length }}
        </span>
        <EaButton size="sm" type="button" @click="clearEvents">
          {{ $t('battleLog.ui.clear') }}
        </EaButton>
      </div>

      <div class="simlog-presets">
        <span class="simlog-filter-label">{{ $t('battleLog.presets.label') }}</span>
        <div class="simlog-presets__list">
          <EaFilterChip
            v-for="preset in TIMELINE_BATTLE_LOG_PRESETS"
            :key="preset.id"
            accent="var(--log-preset-accent)"
            :selected="activePreset === preset.id"
            @click="applyPreset(preset.id)"
          >
            {{ $t(preset.i18nKey) }}
          </EaFilterChip>
        </div>
      </div>

      <div class="simlog-types-disclosure">
        <button
          type="button"
          class="simlog-types-toggle simlog-filter-label"
          :aria-expanded="typesOpen"
          @click="typesOpen = !typesOpen"
        >
          <EaChevronIcon :direction="typesOpen ? 'down' : 'right'" :size="12" />
          {{ $t('battleLog.ui.types') }} ({{ selectedEvents.size }}/{{ availableEvents.length }})
        </button>
        <EaCollapse :expanded="typesOpen">
          <div class="simlog-types">
            <EaFilterChip
              v-for="event in availableEvents"
              :key="event"
              :selected="selectedEvents.has(event)"
              :title="event"
              @click="toggleEvent(event)"
            >
              {{ eventLabel(event) }}
            </EaFilterChip>
          </div>
        </EaCollapse>
      </div>

      <div class="simlog-debug-row">
        <EaFilterChip :selected="showDebugEvents" @click="showDebugEvents = !showDebugEvents">
          {{ $t('battleLog.ui.debugEvents') }}
        </EaFilterChip>
        <span v-if="!showDebugEvents && hiddenAutoRecoveryCount > 0" class="simlog-debug-hint">
          {{ $t('battleLog.ui.hiddenAutoRecovery', { count: hiddenAutoRecoveryCount }) }}
        </span>
      </div>

      <div class="simlog-filter-bottom">
        <EaInput
          v-model="keyword"
          class="simlog-search"
          size="sm"
          :placeholder="$t('battleLog.searchPlaceholder')"
        />
        <label class="simlog-limit">
          <span class="simlog-limit__label">{{ $t('battleLog.limit') }}</span>
          <EaSelect
            class="simlog-limit-select"
            size="sm"
            :model-value="limit"
            :options="[
              { value: 'all', label: $t('battleLog.ui.allResults') },
              { value: 200, label: '200' },
              { value: 500, label: '500' },
            ]"
            @change="setLimit"
          />
        </label>
      </div>
    </div>

    <div class="simlog-body" :aria-busy="pending !== null">
      <div v-if="groupedEntries.length === 0" class="simlog-empty simlog-block">
        {{ pending ? '…' : $t('battleLog.ui.noResults') }}
      </div>
      <div v-else class="group-list">
        <div
          v-for="group in groupedEntries"
          :key="group.key"
          :ref="element => setGroupElement(group.key, element)"
          class="group simlog-block"
          :style="{ '--group-accent': groupAccent(group) }"
        >
          <button
            type="button"
            class="group__summary"
            :class="{ 'is-jumpable': group.castId !== null }"
            :aria-expanded="openGroupKey === group.key"
            :title="group.castId === null ? undefined : $t('battleLog.ui.jumpToTimeline')"
            @click="locateGroup(group, $event)"
          >
            <span class="group__summary-main">
              <span class="group__title-row">
                <span class="group__actor">{{ groupActorLabel(group) }}</span>
                <span class="group__title-sep">·</span>
                <span class="group__action">{{ groupActionLabel(group) }}</span>
              </span>
              <span class="group__timing">
                <span class="group__timing-item">
                  <span class="group__timing-label">{{ $t('battleLog.ui.start') }}</span>
                  <span class="group__timing-value">{{ formatTime(group.firstFrame) }}</span>
                </span>
                <span class="group__timing-item">
                  <span class="group__timing-label">{{ $t('battleLog.ui.end') }}</span>
                  <span class="group__timing-value">{{ formatTime(group.lastFrame) }}</span>
                </span>
              </span>
              <span class="group__stats">
                <span v-if="group.damage > 0" class="group__stat">
                  <span class="group__stat-label">{{ $t('battleLog.summary.damage') }}</span>
                  <span class="group__stat-sep">:</span>
                  <span class="group__stat-value">{{ numberFormat.damage(group.damage) }}</span>
                </span>
                <span class="group__stat">
                  <span class="group__stat-label">{{ $t('battleLog.ui.lines') }}</span>
                  <span class="group__stat-sep">:</span>
                  <span class="group__stat-value">{{ group.entries.length }}</span>
                </span>
              </span>
            </span>
          </button>

          <EaCollapse :expanded="openGroupKey === group.key">
            <div class="group__body">
              <section
                v-for="section in groupSections(group.entries)"
                :key="section.kind"
                class="group-section"
                :class="`group-section--${section.kind}`"
              >
                <div class="group-section__heading">
                  <span class="group-section__title">{{
                    $t(`battleLog.ui.sections.${section.kind}`)
                  }}</span>
                  <span class="group-section__count">{{ section.rows.length }}</span>
                </div>
                <div class="group-section__list">
                  <div
                    v-for="{ entry, damage, summary } in section.rows"
                    :key="entry.sequence"
                    class="event-item"
                  >
                    <EaButton
                      variant="ghost"
                      size="sm"
                      type="button"
                      class="event-row"
                      :class="{
                        'is-jumpable': group.castId !== null,
                        'event-row--damage': !!damage,
                      }"
                      :disabled="group.castId === null"
                      :title="
                        group.castId === null
                          ? eventLabel(entry.event)
                          : $t('battleLog.ui.jumpToTimeline')
                      "
                      @click="locateEntry(group, entry)"
                    >
                      <span v-if="damage" class="event-row__main">
                        <time class="event-row__time">{{ formatTime(entry.frame) }}</time>
                        <span
                          class="event-pill"
                          :class="damage.effect ? 'event-pill--effect' : 'event-pill--skill'"
                        >
                          {{
                            $t(
                              damage.effect
                                ? 'battleLog.ui.effectDamage'
                                : 'battleLog.ui.skillDamage',
                            )
                          }}
                        </span>
                        <span v-if="damage.amount !== null" class="event-value"
                          >{{ $t('battleLog.fields.damage') }}={{ damage.amount }}</span
                        >
                        <span v-if="damage.element !== null" class="event-value"
                          >{{ $t('battleLog.fields.element') }}={{ damage.element }}</span
                        >
                      </span>
                      <template v-else>
                        <time class="event-row__time">{{ formatTime(entry.frame) }}</time>
                        <span class="event-pill">{{ eventLabel(entry.event) }}</span>
                        <span v-if="summary" class="event-text">{{ summary }}</span>
                      </template>
                    </EaButton>
                    <div v-if="showDebugEvents" class="event-raw">
                      <button
                        type="button"
                        class="event-raw__toggle"
                        :aria-expanded="expandedRawSequences.has(entry.sequence)"
                        @click="toggleRawReceipt(entry.sequence)"
                      >
                        <EaChevronIcon
                          :direction="expandedRawSequences.has(entry.sequence) ? 'down' : 'right'"
                          :size="12"
                        />
                        {{ $t('battleLog.ui.rawReceipt') }}
                      </button>
                      <EaCollapse :expanded="expandedRawSequences.has(entry.sequence)">
                        <pre>{{ JSON.stringify(entry, null, 2) }}</pre>
                      </EaCollapse>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </EaCollapse>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.simlog-panel {
  --right-panel-container-radius: 0;
  --log-preset-accent: #7dd3fc;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--ea-workbench-panel, #252525);
  color: var(--ea-fg, #f0f0f0);
}
.inset-header {
  margin: var(--ea-space-4) var(--ea-space-4) 0;
}
.simlog-dirty {
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--ea-gold) 20%, transparent);
  background: color-mix(in srgb, var(--ea-gold) 8%, transparent);
  color: var(--ea-gold);
  font-size: 10px;
  font-weight: 700;
}
.simlog-block {
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-left: 3px solid rgba(255, 255, 255, 0.16);
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02));
  box-shadow: 0 4px 15px rgba(0, 0, 0, 0.18);
}
.simlog-filters {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 8px 14px 0;
  padding: 10px 12px;
}
.simlog-filter-top,
.simlog-filter-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.simlog-filter-label,
.simlog-limit__label {
  flex: none;
  color: var(--ea-fg-muted, #999);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.simlog-presets {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
.simlog-types-disclosure {
  min-width: 0;
}
.simlog-types-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ea-fg-muted, #999);
  cursor: pointer;
  font-family: inherit;
}
.simlog-types-toggle:hover {
  color: var(--ea-fg);
}
.simlog-types-toggle :deep(.ea-chevron-icon),
.event-raw__toggle :deep(.ea-chevron-icon) {
  transition: transform 180ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .simlog-types-toggle :deep(.ea-chevron-icon),
  .event-raw__toggle :deep(.ea-chevron-icon) {
    transition-duration: 0ms;
  }
}
.simlog-presets {
  padding: 8px 10px;
  border: 1px solid rgba(56, 189, 248, 0.12);
  background: rgba(56, 189, 248, 0.04);
}
.simlog-presets > .simlog-filter-label {
  margin-top: 5px;
  color: var(--log-preset-accent);
}
.simlog-presets__list,
.simlog-types {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}
.simlog-types {
  width: 100%;
  max-height: min(240px, 35vh);
  margin-top: 8px;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
}
.simlog-types :deep(.ea-filter-chip) {
  max-width: 100%;
  height: auto;
  min-height: var(--ea-control-height-sm);
  white-space: normal;
  overflow-wrap: anywhere;
}
.simlog-debug-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
}
.simlog-debug-hint {
  color: var(--ea-fg-muted, #999);
  font-size: 10px;
}
.simlog-search {
  flex: 1;
  min-width: 0;
}
.simlog-limit {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.simlog-limit-select {
  width: 88px;
}
.simlog-body {
  min-height: 0;
  flex: 1;
  overflow: auto;
  padding: 10px 14px 14px;
  scrollbar-width: none;
}
.group-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.group {
  overflow: hidden;
  border-left-color: color-mix(in srgb, var(--group-accent) 72%, rgba(255, 255, 255, 0.16));
}
.group__summary {
  display: flex;
  width: 100%;
  align-items: center;
  padding: 10px 12px 8px;
  border: 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: left;
}
.group__summary:focus-visible {
  outline: 1px solid var(--ea-gold);
  outline-offset: -1px;
}
.group__summary:hover {
  background: rgba(255, 255, 255, 0.025);
}
.group__summary.is-jumpable:hover .group__action {
  color: var(--ea-fg, #fff);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.group__summary-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.group__title-row,
.group__timing,
.group__stats {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}
.group__title-row {
  gap: 6px;
  min-width: 0;
}
.group__actor {
  color: var(--ea-fg, #fff);
  font-size: 13px;
  font-weight: 700;
}
.group__title-sep {
  color: var(--ea-fg-faint, #666);
}
.group__action {
  min-width: 0;
  color: color-mix(in srgb, var(--group-accent) 72%, var(--ea-fg, #fff));
  font-size: 14px;
  font-weight: 700;
  overflow-wrap: anywhere;
  text-shadow: 0 0 8px color-mix(in srgb, var(--group-accent) 32%, transparent);
}
.group__timing {
  gap: 12px;
  color: var(--ea-fg-muted, #777);
  font-size: 11px;
}
.group__timing-item,
.group__stat {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.group__timing-value,
.group__stat-value {
  color: var(--ea-fg-secondary, #bcbcbc);
  font-family: 'Roboto Mono', Consolas, monospace;
}
.group__stats {
  gap: 14px;
}
.group__stat {
  gap: 4px;
  color: var(--ea-fg-muted, #888);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
}
.group__body {
  padding: 10px 12px;
}
.group-section {
  --section-accent: rgba(255, 255, 255, 0.36);
  padding: 8px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
}
.group-section:first-child {
  padding-top: 0;
  border-top: 0;
}
.group-section--damage {
  --section-accent: var(--ea-danger-soft, #f87171);
}
.group-section--effects {
  --section-accent: var(--ea-info, #38bdf8);
}
.group-section--sp {
  --section-accent: var(--ea-gold-ink, var(--ea-gold));
}
.group-section--gauge {
  --section-accent: #f59e0b;
}
.group-section--stagger {
  --section-accent: #fb7185;
}
.group-section--other {
  --section-accent: #94a3b8;
}
.group-section__heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.group-section__title {
  color: var(--ea-fg-secondary, rgba(255, 255, 255, 0.72));
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.group-section__count {
  color: var(--ea-fg-faint, #666);
  font:
    10px 'Roboto Mono',
    Consolas,
    monospace;
}
.event-row {
  width: 100%;
  min-height: 28px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 5px 4px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--ea-fg-secondary, rgba(255, 255, 255, 0.84));
  text-align: left;
}
.event-row.ea-button {
  height: auto;
  justify-content: flex-start;
  line-height: 1.4;
  white-space: normal;
}
.event-row--damage.ea-button {
  flex-direction: column;
  align-items: stretch;
}
.event-row__main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
}
.event-item + .event-item {
  border-top: 1px dashed rgba(255, 255, 255, 0.04);
}
.event-row.is-jumpable {
  cursor: pointer;
}
.event-row.is-jumpable:hover {
  background: rgba(255, 255, 255, 0.04);
}
.event-row:disabled {
  opacity: 1;
}
.event-row__time {
  color: var(--ea-fg-muted, #777);
  font:
    11px 'Roboto Mono',
    Consolas,
    monospace;
}
.event-row__time {
  flex: none;
}
.event-pill {
  min-height: 18px;
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  border: 1px solid color-mix(in srgb, var(--section-accent) 28%, rgba(255, 255, 255, 0.08));
  border-radius: 2px;
  background: color-mix(in srgb, var(--section-accent) 10%, transparent);
  color: color-mix(in srgb, var(--section-accent) 62%, var(--ea-fg, #fff));
  font-size: 10px;
  font-weight: 700;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.event-pill--skill {
  border-color: rgba(248, 113, 113, 0.28);
  background: rgba(248, 113, 113, 0.08);
  color: #fca5a5;
}
.event-pill--effect {
  border-color: rgba(125, 211, 252, 0.28);
  background: rgba(125, 211, 252, 0.08);
  color: #7dd3fc;
}
.event-value {
  color: var(--ea-fg, rgba(255, 255, 255, 0.9));
  font:
    12px 'Roboto Mono',
    Consolas,
    monospace;
}
.event-text {
  flex-basis: 100%;
  min-width: 0;
  color: var(--ea-fg, rgba(255, 255, 255, 0.9));
  font-size: 12px;
  overflow-wrap: anywhere;
}
.event-raw {
  margin: 0 4px 6px;
  color: var(--ea-fg-muted, #999);
  font-size: 11px;
}
.event-raw__toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
}
.event-raw pre {
  max-height: 220px;
  overflow: auto;
  padding: 8px;
  background: rgba(0, 0, 0, 0.18);
  font-size: 10px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.simlog-empty {
  padding: 24px 12px;
  text-align: center;
  color: var(--ea-fg-muted, #777);
}

html[data-theme='light'] .simlog-panel {
  --log-preset-accent: var(--ea-primary-fg);
}
html[data-theme='light'] .simlog-block {
  border-color: var(--ea-border);
  background: var(--ea-workbench-main);
  box-shadow: 0 2px 6px var(--ea-shadow);
}
html[data-theme='light'] .simlog-presets {
  border-color: var(--ea-border);
  background: var(--ea-workbench-header);
}
html[data-theme='light'] .group {
  border-left-color: color-mix(in srgb, var(--group-accent) 62%, var(--ea-fg-muted));
}
html[data-theme='light'] .group__summary,
html[data-theme='light'] .group-section,
html[data-theme='light'] .event-item + .event-item {
  border-color: var(--ea-border-soft);
}
html[data-theme='light'] .group__summary:hover,
html[data-theme='light'] .event-row.is-jumpable:hover {
  background: var(--ea-hover-fill);
}
html[data-theme='light'] .group__action {
  color: color-mix(in srgb, var(--group-accent) 32%, var(--ea-fg));
  text-shadow: none;
}
html[data-theme='light'] .group-section--damage {
  --section-accent: var(--ea-danger);
}
html[data-theme='light'] .group-section--gauge {
  --section-accent: var(--ea-accent);
}
html[data-theme='light'] .group-section--stagger {
  --section-accent: var(--ea-orange);
}
html[data-theme='light'] .group-section--other {
  --section-accent: var(--ea-fg-muted);
}
html[data-theme='light'] .event-pill--skill {
  color: var(--ea-danger);
}
html[data-theme='light'] .event-pill--effect {
  color: var(--ea-info);
}
html[data-theme='light'] .event-pill--skill,
html[data-theme='light'] .event-pill--effect {
  border-color: color-mix(in srgb, currentColor 28%, transparent);
  background: color-mix(in srgb, currentColor 8%, transparent);
}
html[data-theme='light'] .event-raw pre {
  background: var(--ea-workbench-header);
}
</style>
