import { resolveEnemySpawn } from '../../core/project/enemyBirthEffects';
import { firstScenarioEnemy, levelEnemies } from '../../core/project/level';
import { removeScenarioEnemy } from '../../core/project/enemyTargeting';
import { isMultiEnemyModeEnabled, requiresMultiEnemyMode } from '../../core/project/multiEnemyMode';
import { getEnemySourceDefinitionId } from '../../core/game-data/enemyDefinition';
import { computed, ref, watch, type Ref } from 'vue';
import {
  type StageEnemySelection,
  placeScenarioEnemy,
  updateEnemyInstance,
  createDefinitionEnemyDocument,
  createCustomEnemyDocument,
  replaceEnemyEditableValues,
  setScenarioEnemy,
} from '../../application/editor/enemyEditorCommands';
import type { ScenarioEditingSession } from '../../application/editor/scenarioEditorSession';
import type { GameDataBrowser, GameDataRepository } from '../../core/game-data/gameDataRepository';
import type { createProjectDocumentIdAllocator } from '../../application/editor/projectDocumentIdAllocator';
import {
  PROJECT_FPS,
  type EnemyLifecycleDocument,
  type EnemyEditableValues,
  type ScenarioDocument,
  type StageEnemyIdentity,
} from '../../core/project/schema';

type TimelineEnemyGameData = Pick<GameDataRepository, 'getEnemy' | 'getEnemyStage'> &
  Pick<GameDataBrowser, 'getEnemies'>;

export interface TimelineEnemyEditorOptions {
  readonly scenario: Readonly<Ref<ScenarioDocument>>;
  readonly commit: ScenarioEditingSession['commit'];
  readonly ids: ReturnType<typeof createProjectDocumentIdAllocator>;
  readonly gameData: TimelineEnemyGameData;
}

/** 设置面板和总览共享同一个敌人选择。仅在切换方案、切换模式或替换整关时重置。 */
export function useTimelineEnemyEditor({
  scenario,
  commit,
  ids,
  gameData,
}: TimelineEnemyEditorOptions) {
  const enemies = computed(() => gameData.getEnemies());
  const instances = computed(() => levelEnemies(scenario.value.level));
  const multiEnemyEnabled = computed(() => isMultiEnemyModeEnabled(scenario.value));
  const multiEnemyRequired = computed(() => requiresMultiEnemyMode(scenario.value));
  const enemyDetailOpen = ref(false);
  const showingEnemyOverview = computed(() => multiEnemyEnabled.value && !enemyDetailOpen.value);
  const monitoredEnemyId = ref(firstScenarioEnemy(scenario.value).id);
  const selectedIndex = computed(() =>
    instances.value.findIndex(item => item.id === monitoredEnemyId.value),
  );
  const selectedInstance = computed(
    () => instances.value[selectedIndex.value] ?? firstScenarioEnemy(scenario.value),
  );
  function resetSelection() {
    monitoredEnemyId.value = firstScenarioEnemy(scenario.value).id;
    enemyDetailOpen.value = false;
  }
  watch([() => scenario.value.id, multiEnemyEnabled], resetSelection);
  watch(
    instances,
    () => {
      if (selectedIndex.value < 0) monitoredEnemyId.value = selectedInstance.value.id;
    },
    { flush: 'sync' },
  );
  function openEnemyDetail(id: string) {
    monitoredEnemyId.value = id;
    enemyDetailOpen.value = true;
  }
  const selectedDefinition = computed(() => {
    const source = selectedInstance.value.enemy.source;
    const id = getEnemySourceDefinitionId(source);
    return id === null ? null : gameData.getEnemy(id);
  });

  function definitionEnemy(
    enemyId: string,
    level: number,
    stage?: StageEnemyIdentity,
    enabledBirthBuffs?: readonly string[],
  ) {
    const definition = gameData.getEnemy(enemyId);
    if (definition === null) throw new Error(`missing enemy definition '${enemyId}'`);
    return createDefinitionEnemyDocument(
      definition,
      level,
      PROJECT_FPS,
      stage,
      enabledBirthBuffs,
      stage
        ? resolveEnemySpawn(
            { kind: 'stage', ...stage, level },
            gameData.getEnemyStage?.(stage.stageId) ?? null,
          )
        : null,
    );
  }
  function selectDefinitionEnemy(
    enemyId: string,
    level: number,
    stage?: StageEnemyIdentity,
    enabledBirthBuffs?: readonly string[],
  ) {
    const enemy = definitionEnemy(enemyId, level, stage, enabledBirthBuffs);
    commit('setScenarioEnemy', scenario =>
      setScenarioEnemy(scenario, enemy, monitoredEnemyId.value),
    );
  }

  function selectStageEnemies(entries: readonly StageEnemySelection[]) {
    if (!entries.length) return;
    const documents = entries.flatMap(entry => {
      if (!Number.isSafeInteger(entry.count) || entry.count <= 0)
        throw new Error('invalid stage enemy count');
      const { definitionId, level, source, count } = entry;
      return Array.from({ length: count }, () => definitionEnemy(definitionId, level, source));
    });
    const batch = ids.batch();
    const enemies = documents.map(enemy => ({ id: batch.allocate('enemy'), enemy }));
    if (
      commit('setStageEnemies', current => ({
        ...current,
        level: { kind: 'multiEnemies', enemies },
        markers: current.markers.filter(m => m.kind !== 'enemyTargetSwitch'),
      }))
    )
      resetSelection();
  }

  function selectCustomEnemy(level = 90): void {
    const enemy = createCustomEnemyDocument(level);
    commit('setCustomEnemy', scenario => setScenarioEnemy(scenario, enemy, monitoredEnemyId.value));
  }

  function saveEnemyValues(
    values: EnemyEditableValues,
    enabledBirthBuffs?: readonly string[],
  ): void {
    commit('updateEnemyValues', scenario =>
      replaceEnemyEditableValues(scenario, values, monitoredEnemyId.value, enabledBirthBuffs),
    );
  }

  function toggleMultiEnemy(): void {
    if (multiEnemyRequired.value) return;
    commit('toggleMultiEnemy', current => ({
      ...current,
      ...(current.level.kind === 'singleEnemy'
        ? { level: { kind: 'multiEnemies', enemies: [current.level.enemy] } }
        : {
            level: { kind: 'singleEnemy', enemy: firstScenarioEnemy(current) },
            battle: { ...current.battle, enemyAutomaticDeath: false },
          }),
    }));
  }
  function updateEnemyLifecycle(id: string, lifecycle: EnemyLifecycleDocument): void {
    commit('updateEnemyLifecycle', current =>
      updateEnemyInstance(current, item => ({ ...item, enemy: { ...item.enemy, lifecycle } }), id),
    );
  }
  function renameEnemyInstance(id: string, name: string): void {
    const next = name.trim();
    commit('renameEnemy', current =>
      updateEnemyInstance(
        current,
        item => {
          if (next === (item.name ?? '')) return item;
          const { name: _name, ...unchanged } = item;
          return next ? { ...unchanged, name: next } : unchanged;
        },
        id,
      ),
    );
  }
  function removeEnemyInstance(id: string): void {
    commit('removeEnemy', current => removeScenarioEnemy(current, id));
  }
  function reorderEnemyInstance(id: string, beforeId?: string): void {
    commit('reorderEnemies', current => {
      const item = levelEnemies(current.level).find(enemy => enemy.id === id);
      return item ? placeScenarioEnemy(current, item, beforeId) : current;
    });
  }
  function setEnemyTarget(targetId: string, frame: number, id?: string): void {
    commit('setEnemyTarget', current => ({
      ...current,
      markers: [
        ...current.markers.filter(
          m => m.kind !== 'enemyTargetSwitch' || (m.id !== id && m.frame !== frame),
        ),
        {
          kind: 'enemyTargetSwitch',
          id: id ?? ids.allocate('enemyTarget'),
          frame,
          enemyId: targetId,
        },
      ],
    }));
  }
  function removeEnemyTarget(id: string): void {
    commit('removeEnemyTarget', current => ({
      ...current,
      markers: current.markers.filter(m => m.kind !== 'enemyTargetSwitch' || m.id !== id),
    }));
  }
  function addEnemyInstance(): void {
    const id = ids.allocate('enemy');
    if (
      commit('addEnemy', current => {
        const enemy = structuredClone(firstScenarioEnemy(current).enemy);
        delete enemy.lifecycle;
        return placeScenarioEnemy(current, { id, enemy });
      })
    )
      monitoredEnemyId.value = id;
  }

  return {
    enemyDetailOpen,
    showingEnemyOverview,
    monitoredEnemyId,
    multiEnemyEnabled,
    multiEnemyRequired,
    toggleMultiEnemy,
    openEnemyDetail,
    updateEnemyLifecycle,
    renameEnemyInstance,
    removeEnemyInstance,
    reorderEnemyInstance,
    setEnemyTarget,
    removeEnemyTarget,
    addEnemyInstance,
    enemies,
    instances,
    selectedIndex,
    selectedInstance,
    selectedDefinition,
    selectDefinitionEnemy,
    selectStageEnemies,
    selectCustomEnemy,
    saveEnemyValues,
  };
}
