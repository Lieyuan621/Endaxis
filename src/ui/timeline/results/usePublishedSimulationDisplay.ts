import { computed, shallowRef, watch, type Ref } from 'vue';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { levelEnemies } from '../../../core/project/level';
import { TimelinePreview } from '../../../application/simulation/timelinePreview';
import { movedSkillAnchors } from '../../../application/simulation/scenarioSimulationInputs';
import { timelineEntries, timelineReceiptGroups } from './timelineReceiptGroups';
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
import type {
  PublishedScenarioSimulation,
  UseScenarioSimulationResult,
} from '../useScenarioSimulation';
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
    dragPreview?: UseScenarioSimulationResult['dragPreview'];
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
    // 施放时刻不影响技能标签、强化状态和日志归属。仅移动技能时可复用工作台轨道。
    const committed = editor.scenario.value;
    const tracks =
      value.scenario === committed || movedSkillAnchors(committed, value.scenario) !== undefined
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
  const publishedReceiptEntries = computed(() => timelineEntries(display.value.log?.history));
  const receiptGroups = computed(() => timelineReceiptGroups(display.value.log?.history));
  const preview = computed(() => {
    const history = display.value.log?.history;
    return history instanceof TimelinePreview ? history.prepareDisplay() : undefined;
  });
  const publishedOrigins = computed(
    () => preview.value?.origins ?? new CombatObjectOrigins(publishedReceiptEntries.value),
  );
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
  function project<T>(
    group: keyof ReturnType<typeof timelineReceiptGroups>,
    select: (entries: readonly CombatReceiptEntry[], endFrame: number) => T,
  ) {
    return computed(() => select(receiptGroups.value[group], published.value?.run.frame ?? 0));
  }
  function projectStatus(
    entries: readonly CombatReceiptEntry[],
    end: number,
    origins: CombatObjectOrigins,
    buffs?: ReturnType<TimelinePreview['prepareDisplay']>['buffs'],
  ) {
    const physical = projectPhysicalStatusDisplay(
      entries,
      end,
      id => publishedEnemies.value.get(id)?.enemy.editable.superArmor,
      origins,
    );
    const effects = projectTimelineEffects(entries, end, {
      entityBuffs: operatorStatuses.value.damageBuffs,
      buffPresentation: buffs,
      physicalStatuses: physical,
      targetIds: [...publishedEnemies.value.keys()],
      origins,
      hasSkillCast: display.value.sources.hasSkillCast,
    });
    return { physical, effects, origins };
  }
  const publishedStatus = project('effects', (entries, end) =>
    projectStatus(entries, end, publishedOrigins.value, preview.value?.buffs),
  );
  // 实例号和回执序号会随位置重排，附着、转化、物理异常和敌人伤害标记必须同源。
  const timelineStatus = computed(() => {
    const history = editor.dragPreview?.value;
    if (!history) return publishedStatus.value;
    return projectStatus(history.groups.effects, history.frame, history.origins, history.buffs);
  });
  return {
    battleLogSnapshot: computed(() => display.value.log),
    publishedSources: computed(() => display.value.sources),
    operatorStatuses,
    publishedReceiptEntries,
    receiptGroups,
    publishedOrigins,
    publishedEnemies,
    enemyTimelines,
    timelineStatus,
    publishedStatus,
    // 总览隐藏实体行，需按同批次的实例编号把命中放回对应敌人。单敌人不触发这次投影。
    dragEnemyEntities: computed(() => {
      const history = editor.dragPreview?.value;
      if (!history) return;
      return projectOperatorPassiveUiTimelineViz(
        history.groups.operatorStates,
        history.frame,
        operatorStatuses.value.passives.filter(
          ({ definition }) =>
            definition.kind === 'abilityEntityCount' && definition.placement === 'enemy',
        ),
      );
    }),
    hitReceipts: computed(() =>
      projectTimelineHitReceipts(
        receiptGroups.value.inflictions,
        publishedOrigins.value,
        publishedStatus.value.effects.skillDamages,
      ),
    ),
    operatorPassiveUiTimelineSegments: project('operatorStates', (entries, end) =>
      projectOperatorPassiveUiTimelineViz(entries, end, operatorStatuses.value.passives),
    ),
    comboWindowSegments: project('actions', projectComboWindowTimelineViz),
    controlledComboCooldownBands: project('actions', projectTimelineComboCooldowns),
    cooldownsByCast: project('actions', (entries, end) =>
      indexDurationSegments(projectSkillCooldownTimelineViz(entries, end)),
    ),
    enhancementsByCast: project('operatorStates', (entries, end) =>
      indexDurationSegments(
        projectSkillEnhancementTimelineViz(entries, end, display.value.enhancements),
      ),
    ),
    ultimateTimeDilationCastIds: computed(() => display.value.ultimates),
    publishedTimeDilationBands: project('timeDilation', (entries, end) =>
      projectTimelineTimeDilationBands(entries, end, display.value.ultimates),
    ),
  };
}
