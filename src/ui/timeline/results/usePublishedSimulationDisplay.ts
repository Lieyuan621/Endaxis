import { computed, shallowRef, watch, type Ref } from 'vue';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { levelEnemies } from '../../../core/project/level';
import { projectPublishedEnemies } from './publishedEnemyCurves';
import { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';
import { projectTimelineEffects } from '../../../core/projection/enemyEffectViz';
import { projectOperatorPassiveUiTimelineViz } from '../../../core/projection/operatorPassiveUiTimelineViz';
import { projectSkillCooldownTimelineViz } from '../../../core/projection/skillCooldownTimelineViz';
import {
  projectSkillEnhancementTimelineViz,
  type SkillEnhancementTimelineBinding,
} from '../../../core/projection/skillEnhancementTimelineViz';
import { projectTimelineTimeDilationBands } from '../../../core/projection/timelineDisplayTime';
import { projectTimelineComboCooldowns } from '../../../core/projection/timelineComboCooldowns';
import { projectComboWindowTimelineViz } from '../../../core/projection/comboWindowTimelineViz';
import { projectPhysicalStatusDisplay } from './physicalStatusDisplay';
import { projectTimelineHitReceipts } from './timelineHitEffects';
import type { SkillDurationSegment } from './timelineBlockDisplay';
import type { PublishedScenarioSimulation } from '../useScenarioSimulation';
import {
  projectTimelineEditor,
  type TimelineTrackViewModel,
  type TimelineOperatorIndex,
} from '../timelineEditorViewModel';
import { capturePublishedBattleLog, type PublishedBattleLogLabels } from './publishedBattleLog';
import { createCombatSources, type capturePublishedEquipment } from './publishedBuffSource';
import {
  capturePublishedOperatorMetadata,
  projectOperatorStatusSources,
} from './publishedOperatorMetadata';

function indexDurationSegments(segments: readonly SkillDurationSegment[]) {
  const byCast = new Map<string, SkillDurationSegment[]>();
  for (const segment of segments) {
    if (segment.endFrame <= segment.startFrame) continue;
    const list = byCast.get(segment.castId);
    if (list) list.push(segment);
    else byCast.set(segment.castId, [segment]);
  }
  return byCast;
}

/** 在回执发布时固定来源和技能定义，按需计算展示数据。编辑草稿只改变哪些结果可见。 */
export function usePublishedSimulationDisplay(
  published: Readonly<Ref<PublishedScenarioSimulation | null>>,
  index: TimelineOperatorIndex,
  equipment: Readonly<Ref<ReturnType<typeof capturePublishedEquipment>>>,
  labels: PublishedBattleLogLabels,
  editor: {
    scenario: Readonly<Ref<PublishedScenarioSimulation['scenario']>>;
    tracks: Readonly<Ref<readonly TimelineTrackViewModel[]>>;
  },
) {
  function capture(value: PublishedScenarioSimulation | null) {
    const ultimates = new Set<string>();
    const enhancements: SkillEnhancementTimelineBinding[] = [];
    if (!value)
      return {
        sources: createCombatSources(undefined, new Map()),
        log: null,
        ultimates,
        enhancements,
      };
    const operators = capturePublishedOperatorMetadata(
      value.scenario,
      index,
      value.run.operatorPanels,
    );
    // 拖动中可能发布较早的结果，只有同一份方案才能复用工作台的只读轨道。
    const tracks =
      value.scenario === editor.scenario.value
        ? editor.tracks.value
        : projectTimelineEditor(value.scenario, index).tracks;
    for (const { operatorInstanceId, skillCasts } of tracks) {
      for (const cast of skillCasts) {
        if (cast.operationType === 'ultimate') ultimates.add(cast.id);
        if (operatorInstanceId !== null && cast.enhancementStateBuffId !== undefined)
          enhancements.push({
            castId: cast.id,
            targetId: operatorInstanceId,
            buffId: cast.enhancementStateBuffId,
          });
      }
    }
    return {
      ultimates,
      enhancements,
      sources: createCombatSources(value.scenario, operators, equipment.value),
      log: capturePublishedBattleLog(value, tracks, operators, labels),
    };
  }
  const display = shallowRef(capture(published.value));
  watch(
    published,
    value => {
      display.value = capture(value);
    },
    { flush: 'sync' },
  );
  const publishedReceiptEntries = computed(() => display.value.log?.history.toArray() ?? []);
  const publishedOrigins = computed(() => new CombatObjectOrigins(publishedReceiptEntries.value));
  const operatorStatuses = computed(() =>
    projectOperatorStatusSources(display.value.sources.owners),
  );
  const publishedEnemies = computed(
    () =>
      new Map(
        published.value
          ? levelEnemies(published.value.scenario.level).map(enemy => [enemy.id, enemy])
          : [],
      ),
  );
  const enemyTimelines = computed(
    () => published.value && projectPublishedEnemies(published.value),
  );
  function project<T>(select: (entries: readonly CombatReceiptEntry[], endFrame: number) => T) {
    return computed(() => select(publishedReceiptEntries.value, published.value?.run.frame ?? 0));
  }
  const physicalStatusSegments = project((entries, end) =>
    projectPhysicalStatusDisplay(
      entries,
      end,
      id => publishedEnemies.value.get(id)?.enemy.editable.superArmor,
      publishedOrigins.value,
    ),
  );
  const timelineEffects = project((entries, end) =>
    projectTimelineEffects(entries, end, {
      entityBuffs: operatorStatuses.value.damageBuffs,
      physicalStatuses: physicalStatusSegments.value,
      targetIds: [...publishedEnemies.value.keys()],
      origins: publishedOrigins.value,
      hasSkillCast: display.value.sources.hasSkillCast,
    }),
  );
  return {
    battleLogSnapshot: computed(() => display.value.log),
    publishedSources: computed(() => display.value.sources),
    operatorStatuses,
    publishedReceiptEntries,
    publishedOrigins,
    publishedEnemies,
    enemyTimelines,
    timelineEffects,
    hitReceipts: computed(() =>
      projectTimelineHitReceipts(
        publishedReceiptEntries.value,
        publishedOrigins.value,
        timelineEffects.value.skillDamages,
      ),
    ),
    physicalStatusSegments,
    operatorPassiveUiTimelineSegments: project((entries, end) =>
      projectOperatorPassiveUiTimelineViz(entries, end, operatorStatuses.value.passives),
    ),
    comboWindowSegments: project(projectComboWindowTimelineViz),
    controlledComboCooldownBands: project(projectTimelineComboCooldowns),
    cooldownsByCast: project((entries, end) =>
      indexDurationSegments(projectSkillCooldownTimelineViz(entries, end)),
    ),
    enhancementsByCast: project((entries, end) =>
      indexDurationSegments(
        projectSkillEnhancementTimelineViz(entries, end, display.value.enhancements),
      ),
    ),
    ultimateTimeDilationCastIds: computed(() => display.value.ultimates),
    publishedTimeDilationBands: project((entries, end) =>
      projectTimelineTimeDilationBands(entries, end, display.value.ultimates),
    ),
  };
}
