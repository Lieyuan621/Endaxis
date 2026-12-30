<script setup lang="ts">
import type { StageEnemySelection } from '../../../application/editor/enemyEditorCommands';
import type { StageEnemyIdentity } from '../../../core/project/schema';
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Search } from '@element-plus/icons-vue';
import {
  EaButton,
  EaChevronIcon,
  EaCollapse,
  EaFilterChip,
  EaInput,
  EaSelect,
} from '@/design-system';
import { useRuntimeEnvironment } from '../../useRuntimeEnvironment';
import {
  generatedEnemyStages,
  generatedEnemyStageCategories,
  type EnemyStageCategory,
} from '../../../data/enemies/generated/stages.generated';
import { getEnemyHpAtLevel, type EnemyDefinition } from '../../../core/game-data/enemyDefinition';
import {
  getStageName as stageName,
  getStageTitleParts,
  getEnemyGameName,
} from '../../../data/gameText';

type Stage = (typeof generatedEnemyStages)[number];
interface StageGroup {
  id: string;
  name: string;
  subtitle: string;
  context: string;
  entries: Stage[];
}
interface StageSeries {
  id: string;
  label: string;
  groups: StageGroup[];
}
const props = defineProps<{
  enemies: readonly EnemyDefinition[];
  currentStage?: Stage;
}>();
const emit = defineEmits<{
  select: [id: string, level: number, source: StageEnemyIdentity];
  selectAll: [entries: StageEnemySelection[]];
}>();
const { t } = useI18n();
const environment = useRuntimeEnvironment();
const narrow = computed(() => environment.value.viewport.width <= 640);
const query = ref('');
const category = ref<EnemyStageCategory | 'all'>('all');
const listId = useId();
const selectedGroup = ref('');
const expandedSeries = ref<string>();
const searchGroup = ref('');
const collapsedMatches = ref(new Set<string>());
const searchTerm = computed(() => query.value.trim().toLocaleLowerCase());
const detailsOpen = ref(false);
const list = ref<HTMLElement>();
const details = ref<HTMLElement>();
const definitions = computed(() => new Map(props.enemies.map(enemy => [enemy.id, enemy])));

const categoryOrder: EnemyStageCategory[] = [
  'monument',
  'dangerRecurrence',
  'dangerFragments',
  'warEchoes',
  'contract',
  'protocolSpaces',
];
const categories = computed(() =>
  (['all', ...categoryOrder] as const).map(value => ({
    value,
    label: t(`resourceMonitor.enemy.stageCategories.${value}`),
  })),
);

// 每个难度单独匹配，不能把不同难度的敌人拼成一次命中。
const catalog = computed(() =>
  generatedEnemyStages.map(stage => {
    const mode = generatedEnemyStageCategories[stage.seriesId]!;
    const label = t(`resourceMonitor.enemy.stageCategories.${mode}`);
    const name = stageName(stage.groupNameKey);
    const series = stageName(stage.seriesNameKey).trim();
    const search = [
      label,
      name,
      series,
      stageName(stage.nameKey),
      stageName(stage.difficultyNameKey),
      ...stage.enemies.flatMap(enemy => [
        stageName(enemy.nameKey),
        getEnemyGameName(enemy.source.templateId),
      ]),
    ]
      .join(' ')
      .toLocaleLowerCase();
    return { stage, mode, name, series, search };
  }),
);

function withoutCategory(name: string, label: string) {
  return name.startsWith(label + '·') || name.startsWith(label + ': ')
    ? name.slice(label.length + 1).trim()
    : name;
}
const sections = computed(() => {
  const terms = searchTerm.value.split(/\s+/).filter(Boolean);
  return categories.value.flatMap(({ value, label }) => {
    if (value === 'all' || (category.value !== 'all' && category.value !== value)) return [];
    const groups = new Map<string, StageGroup>();
    const seriesGroups = new Map<string, StageSeries>();
    for (const { stage, mode, name, series, search } of catalog.value) {
      if (mode !== value || !terms.every(term => search.includes(term))) continue;
      const { groupId } = stage;
      let group = groups.get(groupId);
      if (!group) {
        group = {
          id: groupId,
          name: withoutCategory(name, label),
          subtitle:
            mode === 'protocolSpaces' && series !== name ? withoutCategory(series, label) : '',
          context: mode === 'monument' ? `${label} · ${series}` : label,
          entries: [],
        };
        groups.set(groupId, group);
        // 仅影拓丰碑多一层系列，其他玩法直接展示关卡。
        const id = mode === 'monument' ? stage.seriesId : '';
        const block: StageSeries = seriesGroups.get(id) ?? { id, label: series, groups: [] };
        // 合约目录按期号升序生成。高阶培养Ⅰ的原生编号是 ss02，排在Ⅱ（ss01）之后。
        const firstProgression = mode === 'protocolSpaces' && groupId === 'dung_ss02';
        if (mode === 'contract' || firstProgression) block.groups.unshift(group);
        else block.groups.push(group);
        seriesGroups.set(id, block);
      }
      group.entries.push(stage);
    }
    if (!groups.size) return [];
    for (const group of groups.values()) {
      group.entries.sort(
        (a, b) => a.difficultyOrder - b.difficultyOrder || a.id.localeCompare(b.id),
      );
    }
    const series = [...seriesGroups.values()];
    if (value === 'monument') series.reverse();
    return [{ value, label, count: groups.size, series }];
  });
});
const preferredGroupId = computed(
  () => (searchTerm.value ? searchGroup.value : selectedGroup.value) || props.currentStage?.groupId,
);
const activeGroup = computed(() => {
  const groups = sections.value.flatMap(section => section.series.flatMap(series => series.groups));
  return groups.find(group => group.id === preferredGroupId.value) ?? groups[0];
});

const openSeriesId = computed(() => {
  if (expandedSeries.value !== undefined) return expandedSeries.value;
  const current = props.currentStage?.seriesId;
  if (current && generatedEnemyStageCategories[current] === 'monument') return current;
  return sections.value.find(section => section.value === 'monument')?.series[0]?.id;
});
function isExpanded(id: string) {
  return !id || (searchTerm.value ? !collapsedMatches.value.has(id) : openSeriesId.value === id);
}
function selectGroup(id: string) {
  if (searchTerm.value) searchGroup.value = id;
  else selectedGroup.value = id;
}
function toggleSeries(series: StageSeries) {
  const opening = !isExpanded(series.id);
  if (searchTerm.value) {
    if (opening) collapsedMatches.value.delete(series.id);
    else collapsedMatches.value.add(series.id);
  } else expandedSeries.value = opening ? series.id : '';
  if (opening && !narrow.value) selectGroup(series.groups[0]!.id);
}
function revealSeries(event: TransitionEvent, id: string) {
  if (event.propertyName !== 'max-height' || searchTerm.value || !isExpanded(id)) return;
  (event.currentTarget as HTMLElement).scrollIntoView({ block: 'nearest' });
}
function preview(groupId: string) {
  selectGroup(groupId);
  detailsOpen.value = narrow.value;
}
function locateGroup() {
  const el = list.value;
  if (!el) return;
  el.scrollTop = 0;
  el.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
}
// 搜索中的预览和折叠不覆盖浏览状态，清空搜索即可回到原系列和关卡。
watch([searchTerm, category, () => props.currentStage], () => {
  searchGroup.value = '';
  collapsedMatches.value.clear();
});
watch([category, () => props.currentStage], () => {
  selectedGroup.value = '';
  expandedSeries.value = undefined;
});
watch([sections, list, () => props.currentStage], locateGroup, { flush: 'post' });
watch(
  [activeGroup, details, () => props.currentStage],
  () => {
    const el = details.value;
    if (!el) return;
    const current = el.querySelector<HTMLElement>('[aria-current="true"]');
    el.scrollTop = current ? current.offsetTop : 0;
  },
  { flush: 'post' },
);

function stageEnemy(entry: Stage['enemies'][number]) {
  const { definitionId, level, source, count } = entry;
  const definition = definitions.value.get(definitionId ?? source.templateId);
  const displayName = stageName(entry.nameKey) || getEnemyGameName(source.templateId);
  let selection: StageEnemySelection | undefined;
  let unavailable: string | undefined;
  if (!definitionId || !definition) unavailable = t('resourceMonitor.enemy.variantPending');
  else if (level === null || getEnemyHpAtLevel(definition, level) === null)
    unavailable = t('resourceMonitor.enemy.stageLevelPending');
  else selection = { count: count ?? 1, definitionId, level, source };
  return { definition, displayName, level, count, source, selection, unavailable };
}
const activeStages = computed(() =>
  activeGroup.value?.entries.map(stage => {
    const enemies = stage.enemies.map(stageEnemy);
    const unavailable = enemies.find(entry => entry.unavailable)?.unavailable;
    const selections = unavailable ? [] : enemies.flatMap(entry => entry.selection ?? []);
    return {
      id: stage.id,
      ...getStageTitleParts(stage),
      enemies,
      unavailable,
      selections,
    };
  }),
);
function select(entry?: StageEnemySelection) {
  if (entry) emit('select', entry.definitionId, entry.level, entry.source);
}
</script>

<template>
  <div class="stage-picker" :class="{ 'stage-picker--narrow': narrow }">
    <div v-if="narrow && detailsOpen && activeGroup" class="stage-navigation">
      <EaButton class="stage-back" @click="detailsOpen = false">
        <EaChevronIcon direction="left" :size="14" />{{ t('resourceMonitor.enemy.backToStages') }}
      </EaButton>
      <strong>{{ activeGroup.context }}</strong>
    </div>
    <div v-else class="stage-filters">
      <EaInput
        v-model="query"
        :prefix-icon="Search"
        :placeholder="t('resourceMonitor.enemy.searchStage')"
        :aria-label="t('resourceMonitor.enemy.searchStage')"
        clearable
      />
      <EaSelect
        v-if="narrow"
        v-model="category"
        :options="categories"
        :aria-label="t('resourceMonitor.enemy.stageCategory')"
      />
      <div
        v-else
        class="stage-modes"
        role="group"
        :aria-label="t('resourceMonitor.enemy.stageCategory')"
      >
        <EaFilterChip
          v-for="item in categories"
          :key="item.value"
          :selected="category === item.value"
          @click="category = item.value"
        >
          {{ item.label }}
        </EaFilterChip>
      </div>
    </div>
    <p class="stage-scope">{{ t('resourceMonitor.enemy.attributeOnly') }}</p>
    <div v-if="!activeGroup" class="stage-empty" role="status">
      {{ t('resourceMonitor.enemy.emptyStages') }}
    </div>
    <div v-else class="stage-columns">
      <div v-show="!narrow || !detailsOpen" ref="list" class="stage-list">
        <section v-for="section in sections" :key="section.value">
          <div class="group-header">
            {{ section.label }} <span>({{ section.count }})</span>
          </div>
          <template
            v-for="series in section.series"
            :key="searchTerm ? 'match-' + series.id : series.id"
          >
            <EaButton
              v-if="series.id"
              variant="ghost"
              class="stage-series"
              :aria-expanded="isExpanded(series.id)"
              :aria-controls="isExpanded(series.id) ? `${listId}-${series.id}` : undefined"
              @click="toggleSeries(series)"
            >
              <EaChevronIcon :direction="isExpanded(series.id) ? 'down' : 'right'" :size="14" />
              {{ series.label }}
              <span class="series-count">{{ series.groups.length }}</span>
            </EaButton>
            <EaCollapse
              :id="series.id ? `${listId}-${series.id}` : undefined"
              :class="{ 'series-entries': series.id }"
              :expanded="isExpanded(series.id)"
              @transitionend.self="revealSeries($event, series.id)"
            >
              <EaButton
                v-for="group in series.groups"
                :key="group.id"
                class="stage-entry"
                variant="ghost"
                :pressed="narrow ? group.id === preferredGroupId : group === activeGroup"
                @click="preview(group.id)"
              >
                <span
                  >{{ group.name }}<small v-if="group.subtitle">{{ group.subtitle }}</small></span
                >
                <EaChevronIcon v-if="narrow" :size="14" />
              </EaButton>
            </EaCollapse>
          </template>
        </section>
      </div>
      <div v-if="!narrow || detailsOpen" ref="details" class="stage-enemies">
        <section
          v-for="activeStage in activeStages"
          :key="activeStage.id"
          :aria-current="activeStage.id === currentStage?.id || undefined"
          class="stage-difficulty"
        >
          <div class="stage-difficulty-heading">
            <div>
              <strong>{{ activeStage.name }}</strong>
              <small v-if="activeStage.difficulty">{{ activeStage.difficulty }}</small>
            </div>
            <EaButton
              size="sm"
              :disabled="!activeStage.selections.length"
              :title="activeStage.unavailable || t('resourceMonitor.enemy.applyStageAllHelp')"
              @click="emit('selectAll', activeStage.selections)"
              >{{ t('resourceMonitor.enemy.applyStageAll') }}</EaButton
            >
          </div>
          <div
            v-for="(entry, index) in activeStage.enemies"
            :key="`${entry.source.enemyId}:${index}`"
            class="stage-enemy"
          >
            <slot
              name="enemy"
              :definition="entry.definition"
              :source="entry.source"
              :display-name="entry.displayName"
              :level="entry.level"
              :count="entry.count"
              :unavailable="entry.unavailable"
              :select="() => select(entry.selection)"
            />
            <small v-if="entry.unavailable" class="pending">{{ entry.unavailable }}</small>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.stage-picker {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  gap: 10px;
}
.stage-filters {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.stage-modes {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px;
  background: var(--ea-fill-input);
}
.stage-modes .ea-filter-chip {
  flex: 1 0 auto;
}
.stage-modes:lang(en) .ea-filter-chip {
  flex-basis: 21%;
}
.stage-scope,
.stage-empty,
.pending {
  margin: 0;
  color: var(--ea-fg-muted);
  font-size: 12px;
}
.stage-empty {
  text-align: center;
  padding: 40px 0;
}
.stage-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
  min-height: 0;
}
.stage-list,
.stage-enemies {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.stage-list {
  padding: 4px 10px 4px 0;
  border-right: 1px solid var(--ea-border-soft);
  scrollbar-gutter: stable;
}
.stage-list section + section {
  margin-top: 20px;
}
.stage-list button {
  width: 100%;
  height: auto;
  min-height: 34px;
  line-height: 1.4;
  justify-content: space-between;
  white-space: normal;
  text-align: left;
  padding: 6px 10px;
}
.stage-list .stage-series {
  min-height: 32px;
  justify-content: flex-start;
  padding: 5px 10px 5px 7px;
  margin-bottom: 4px;
  color: var(--ea-fg-secondary);
  background: var(--ea-fill-soft);
}
.stage-list .stage-series[aria-expanded='true'] {
  color: var(--ea-fg);
  background: color-mix(in srgb, var(--ea-fg) 7%, transparent);
}
.stage-series[aria-expanded='true'] .ea-chevron-icon {
  color: var(--ea-primary-fg);
}
.series-count {
  margin-left: auto;
  font-size: 11px;
  font-weight: 500;
  color: var(--ea-fg-muted);
}
.series-entries {
  margin-bottom: 4px;
  scroll-margin-top: 46px;
  scroll-margin-bottom: 4px;
}
.series-entries .stage-entry {
  min-height: 33px;
  padding-left: 27px;
}
.stage-enemies {
  position: relative;
  padding: 4px 6px 4px 14px;
}
.stage-difficulty + .stage-difficulty {
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--ea-border-soft);
}
.stage-difficulty-heading,
.stage-navigation {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.stage-difficulty-heading > div,
.stage-navigation strong {
  min-width: 0;
  overflow-wrap: anywhere;
}
.stage-difficulty-heading > button,
.stage-back {
  flex-shrink: 0;
}
small {
  display: block;
  color: var(--ea-fg-muted);
  margin-top: 4px;
}
.stage-enemy {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  margin-top: 10px;
}
.stage-picker--narrow .stage-filters:lang(zh) {
  grid-template-columns: minmax(0, 1fr) max(100px, 34%);
}
.stage-picker--narrow .stage-columns {
  grid-template-columns: minmax(0, 1fr);
}
.stage-picker--narrow .stage-list,
.stage-picker--narrow .stage-enemies {
  padding: 4px 0;
}
.stage-picker--narrow .stage-list {
  border: 0;
  scrollbar-gutter: auto;
}
.stage-picker--narrow .stage-list button {
  min-height: 42px;
}
.stage-picker--narrow .stage-entry + .stage-entry:not([aria-pressed='true']) {
  border-top-color: var(--ea-border-soft);
}
</style>
