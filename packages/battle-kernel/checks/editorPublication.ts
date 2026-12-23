import { effectScope, shallowRef } from 'vue';
import type { TimelineSimulationRun } from '../../../src/application/simulation/timelinePreview';
import { TimelinePreview } from '../../../src/application/simulation/timelinePreview';
import type {
  GameDataBrowser,
  GameDataRepository,
} from '../../../src/core/game-data/gameDataRepository';
import { resolveScenarioInitialFrame } from '../../../src/core/project/skillCastPlacement';
import type { ScenarioDocument } from '../../../src/core/project/schema';
import {
  projectCombatOriginGraph,
  type CombatOriginGraph,
} from '../../../src/core/projection/combatOriginGraph';
import { CombatObjectOrigins } from '../../../src/core/projection/combatObjectOrigins';
import { projectDamageTotals } from '../../../src/core/projection/damageTotals';
import { projectResourceCurvesFromReceipt } from '../../../src/core/projection/resourceCurves';
import { projectSkillCastTiming } from '../../../src/core/projection/timelineDisplayTime';
import { projectHudSpCosts } from '../../../src/ui/timeline/hud/hudCueProjection';
import { projectTimelineEditor } from '../../../src/ui/timeline/timelineEditorViewModel';
import { capturePublishedEquipment } from '../../../src/ui/timeline/results/publishedBuffSource';
import { projectSkillCastDiagnostics } from '../../../src/ui/timeline/results/skillCastDiagnostics';
import { projectTimelineHitOccurrences } from '../../../src/ui/timeline/results/timelineHitEffects';
import { usePublishedSimulationDisplay } from '../../../src/ui/timeline/results/usePublishedSimulationDisplay';

export type Verify = (left: unknown, right: unknown, label: string) => void;

/** 同一份发布分别用完整历史和时间轴摘要绘制，比较实际展示的状态、曲线与命中位置。 */
function display(
  repository: GameDataRepository & GameDataBrowser,
  scenario: ScenarioDocument,
  run: TimelineSimulationRun,
) {
  const scope = effectScope();
  try {
    const tracks = projectTimelineEditor(scenario, repository).tracks;
    const view = scope.run(() =>
      usePublishedSimulationDisplay(
        shallowRef({ scenario, run }),
        repository,
        shallowRef(capturePublishedEquipment(repository)),
        { skill: () => '', operator: () => '' },
        { scenario: shallowRef(scenario), tracks: shallowRef(tracks) },
      ),
    )!;
    const effects = view.timelineEffects.value;
    return {
      hits: projectTimelineHitOccurrences(view.hitReceipts.value),
      standalone: effects.standaloneDamages.map(e => e.sequence),
      enemies: [...effects.enemies].map(([id, { damageHits, ...statuses }]) => [
        id,
        statuses,
        damageHits?.map(e => e.sequence),
      ]),
      buffs: effects.buffs,
      physical: view.physicalStatusSegments.value,
      passives: view.operatorPassiveUiTimelineSegments.value,
      windows: view.comboWindowSegments.value,
      cooldowns: view.controlledComboCooldownBands.value,
      skills: view.cooldownsByCast.value,
      enhancements: view.enhancementsByCast.value,
      dilation: view.publishedTimeDilationBands.value,
      vitals: view.enemyTimelines.value,
      diagnostics: projectSkillCastDiagnostics(scenario, run),
      casts: projectSkillCastTiming(view.receiptGroups.value.actions),
      hudCosts: projectHudSpCosts(view.publishedReceiptEntries.value),
    };
  } finally {
    scope.stop();
  }
}

/** 预热时独立读取详情、贡献和原始日志；计时轮次不主动展开明细。 */
export async function verifyPublication(
  repository: GameDataRepository & GameDataBrowser,
  scenario: ScenarioDocument,
  run: TimelineSimulationRun,
  verify: Verify,
) {
  const timeline = run.receiptHistory;
  if (!(timeline instanceof TimelinePreview)) throw Error('Missing timeline preview');
  const hit = timeline.groups.effects.findLast(e => e.event === 'DamageApplied');
  const damage = hit && (await timeline.details.damage(hit.sequence));
  const graph = hit && (await timeline.details.originGraph(hit.sequence, 'all'));
  const start = scenario.battle.simulationRange?.startFrame ?? 0;
  const totals = await timeline.details.totals(start);
  const receiptHistory = await timeline.details.history();
  const receiptEntries = receiptHistory.toArray();
  const full = { ...run, receiptHistory };
  if (damage) verify(damage, receiptHistory.get(damage.sequence), 'selected damage');
  const origins = new CombatObjectOrigins(receiptEntries);
  if (hit && graph) {
    const data = ({ nodes, edges, limited, external }: CombatOriginGraph) => ({
      nodes: nodes.map(({ object, modifiers }) => [
        object.ref,
        object.fact?.sequence,
        modifiers.map(v => v.node.ref),
      ]),
      edges,
      limited,
      external,
    });
    verify(
      data(graph),
      data(projectCombatOriginGraph(origins, hit.sequence, 'all')),
      'origin graph',
    );
  }
  verify(totals, projectDamageTotals(origins, scenario, start), 'damage totals');
  verify(
    run.resourceCurves,
    projectResourceCurvesFromReceipt(
      run.initialResources,
      receiptEntries,
      resolveScenarioInitialFrame(scenario),
    ),
    'resource curves',
  );
  verify(
    display(repository, scenario, full),
    display(repository, scenario, run),
    'timeline preview',
  );
  return full;
}
