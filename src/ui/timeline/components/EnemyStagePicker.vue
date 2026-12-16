<script setup lang="ts">
import type { StageEnemySelection } from '../../../application/editor/enemyEditorCommands';
import type { StageEnemyIdentity } from '../../../core/project/schema';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { EaButton, EaInput, EaSelect } from '@/design-system';
import { generatedEnemyStages } from '../../../data/enemies/generated/stages.generated';
import { getEnemyHpAtLevel, type EnemyDefinition } from '../../../core/game-data/enemyDefinition';
import { getStageName as stageName, getEnemyGameName } from '../../../data/gameText';

const props = defineProps<{
  enemies: readonly EnemyDefinition[];
}>();
const emit = defineEmits<{
  select: [id: string, level: number, source: StageEnemyIdentity];
  selectAll: [entries: StageEnemySelection[]];
}>();
const { t } = useI18n();
const query = ref('');
const seriesId = ref('__all__');
const stageId = ref('');
const definitions = computed(() => new Map(props.enemies.map(enemy => [enemy.id, enemy])));
const series = computed(() => [
  { value: '__all__', label: t('resourceMonitor.enemy.allStages') },
  ...new Map(
    generatedEnemyStages.map(stage => [
      stage.seriesId,
      {
        value: stage.seriesId,
        label: stageName(stage.seriesNameKey),
      },
    ]),
  ).values(),
]);
type Stage = (typeof generatedEnemyStages)[number];

const searchText = computed(
  () =>
    new Map(
      generatedEnemyStages.map(stage => [
        stage.id,
        [
          stageName(stage.nameKey),
          stageName(stage.seriesNameKey),
          stageName(stage.difficultyNameKey),
          ...stage.enemies.flatMap(enemy => [
            stageName(enemy.nameKey),
            getEnemyGameName(enemy.source.templateId),
          ]),
        ]
          .join(' ')
          .toLocaleLowerCase(),
      ]),
    ),
);
const stageGroups = computed(() => {
  const groups = new Map<string, Stage[]>();
  const term = query.value.trim().toLocaleLowerCase();
  for (const stage of generatedEnemyStages) {
    if (seriesId.value !== '__all__' && stage.seriesId !== seriesId.value) continue;
    if (term && !searchText.value.get(stage.id)?.includes(term)) continue;
    const entries = groups.get(stage.groupId) ?? [];
    entries.push(stage);
    groups.set(stage.groupId, entries);
  }
  return [...groups].map(([id, entries]) => ({
    id,
    entries: entries.sort(
      (a, b) => a.difficultyOrder - b.difficultyOrder || a.id.localeCompare(b.id),
    ),
    first: entries[0]!,
  }));
});
const activeGroup = computed(() => stageGroups.value.find(group => group.id === stageId.value));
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
    const name = stageName(stage.nameKey);
    const difficulty = stageName(stage.difficultyNameKey);
    const enemies = stage.enemies.map(stageEnemy);
    const unavailable = enemies.find(entry => entry.unavailable)?.unavailable;
    const selections = unavailable ? [] : enemies.flatMap(entry => entry.selection ?? []);
    return {
      id: stage.id,
      name,
      difficulty: difficulty !== name ? difficulty : '',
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
  <div class="stage-picker">
    <div class="stage-filters">
      <EaInput v-model="query" :placeholder="t('resourceMonitor.enemy.searchStage')" clearable />
      <EaSelect
        v-model="seriesId"
        :options="series"
        :aria-label="t('resourceMonitor.enemy.byStage')"
      />
    </div>
    <p class="stage-scope">{{ t('resourceMonitor.enemy.attributeOnly') }}</p>
    <div class="stage-columns">
      <div class="stage-list">
        <EaButton
          v-for="group in stageGroups"
          :key="group.id"
          variant="ghost"
          :pressed="group.id === activeGroup?.id"
          @click="stageId = group.id"
        >
          <strong>{{ stageName(group.first.groupNameKey) }}</strong>
          <small
            v-if="stageName(group.first.groupNameKey) !== stageName(group.first.seriesNameKey)"
            >{{ stageName(group.first.seriesNameKey) }}</small
          >
        </EaButton>
      </div>
      <div class="stage-enemies">
        <template v-if="activeStages">
          <section
            v-for="activeStage in activeStages"
            :key="activeStage.id"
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
                :display-name="entry.displayName"
                :level="entry.level"
                :count="entry.count"
                :unavailable="entry.unavailable"
                :select="() => select(entry.selection)"
              />
              <small v-if="entry.unavailable" class="pending">{{ entry.unavailable }}</small>
            </div>
          </section>
        </template>
        <span v-else class="stage-placeholder">{{ t('resourceMonitor.enemy.chooseStage') }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.stage-difficulty-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.stage-difficulty-heading > div {
  min-width: 0;
}
.stage-difficulty-heading > button {
  flex-shrink: 0;
}
.stage-picker {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  gap: 12px;
}
.stage-filters {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
}
.stage-filters > * {
  min-width: 0;
  width: 100%;
}
.stage-difficulty + .stage-difficulty {
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--el-border-color);
}
.stage-scope {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.stage-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
  min-height: 0;
}
.stage-list,
.stage-enemies {
  overflow-y: auto;
  min-height: 0;
  padding: 8px;
}
.stage-list {
  border-right: 1px solid var(--el-border-color);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.stage-list button {
  flex: none;
  height: auto;
  min-height: 58px;
  line-height: 1.4;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  white-space: normal;
  text-align: left;
  padding: 10px;
}
small {
  display: block;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}
.stage-enemy {
  display: grid;
  gap: 4px;
  margin-top: 12px;
}
.pending,
.stage-placeholder {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
</style>
