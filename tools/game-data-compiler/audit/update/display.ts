import { effectScope, shallowRef } from 'vue';
import type { CombatReceiptEntry } from '../../../../src/core/combat/receipt/combatReceipt';
import { indexBuffSegments } from '../../../../src/core/projection/buffTimelineViz';
import {
  projectTimelineEditor,
  type TimelineOperatorIndex,
} from '../../../../src/ui/timeline/timelineEditorViewModel';
import type { PublishedScenarioSimulation } from '../../../../src/ui/timeline/useScenarioSimulation';
import { createCombatObjectIconResolver } from '../../../../src/ui/timeline/results/combatObjectIcons';
import { findBuffDamageSegment } from '../../../../src/ui/timeline/results/enemyBuffDamageHits';
import type { capturePublishedEquipment } from '../../../../src/ui/timeline/results/publishedBuffSource';
import { projectTimelineHitOccurrences } from '../../../../src/ui/timeline/results/timelineHitEffects';
import { layoutTimelineHits } from '../../../../src/ui/timeline/results/timelineHitLayout';
import {
  layoutEnemyDetail,
  layoutEnemyOverview,
  layoutTimelineStatuses,
} from '../../../../src/ui/timeline/results/timelineStatusLayout';
import {
  attachmentBuffIds,
  useBuffPresentation,
} from '../../../../src/ui/timeline/results/useBuffPresentation';
import { usePublishedSimulationDisplay } from '../../../../src/ui/timeline/results/usePublishedSimulationDisplay';

function add<K>(index: Map<K, string[]>, key: K, value: string) {
  const values = index.get(key);
  if (values) values.push(value);
  else index.set(key, [value]);
}

function hitKey(castId: string, hitId: string, frame: number) {
  return JSON.stringify([castId, hitId, frame]);
}

type Display = ReturnType<typeof usePublishedSimulationDisplay>;
type PublishedStatus = Display['publishedStatus']['value'];

// 对照旧提交时，当前审计脚本会加载旧版工作台，效果和物理状态仍是两个独立的 ref。
interface LegacyDisplayStatus {
  timelineEffects: { value: PublishedStatus['effects'] };
  physicalStatusSegments: { value: PublishedStatus['physical'] };
}

function readPublishedStatus(display: Display | LegacyDisplayStatus) {
  if ('publishedStatus' in display) return display.publishedStatus.value;
  return { effects: display.timelineEffects.value, physical: display.physicalStatusSegments.value };
}

/** 先使用工作台的实际布局，再反查每条伤害回执分配到了哪些入口。同帧合并的图标可以覆盖多条回执。 */
function inspect(display: Display, casts: Set<string>) {
  const { effects, physical } = readPublishedStatus(display);
  const statuses = layoutTimelineStatuses(
    effects.buffs,
    physical,
    display.operatorPassiveUiTimelineSegments.value,
  );
  const receipts = display.hitReceipts.value;
  const overview = layoutEnemyOverview(
    effects.enemies,
    statuses,
    effects.skillDamages,
    attachmentBuffIds,
  );
  const detailOwners = new Map<number, string[]>();
  const overviewOwners = new Map<number, string[]>();
  const missingIcons = new Set<string>();
  const sources = display.publishedSources.value;
  const icon = createCombatObjectIconResolver(display.receiptGroups.value.operatorStates, sources);
  const presentationFor = (surface: 'enemy' | 'track') =>
    useBuffPresentation(
      {
        icon: segment => sources.buffIcon(sources.resolve(segment)),
        displayName: () => undefined,
        sourceName: () => undefined,
      },
      { t: key => key, te: () => false },
      surface,
    );
  const presentation = presentationFor('enemy');
  const trackPresentation = presentationFor('track');
  for (const id of sources.owners.keys()) {
    const { upper, lower } = statuses.forOperator(id);
    for (const segment of [...upper, ...lower])
      if (!trackPresentation.icon(segment)) missingIcons.add(`${id} ${segment.buffId} 状态`);
  }
  for (const id of display.publishedEnemies.value.keys()) {
    const viz = effects.enemies.get(id) ?? { markers: [] };
    const detail = layoutEnemyDetail(viz, id, statuses, attachmentBuffIds);
    const buffs = indexBuffSegments(viz.damageBuffs ?? []);
    function collectHits(target?: string) {
      const hits = layoutTimelineHits(
        projectTimelineHitOccurrences(receipts, target),
        casts,
        statuses.operatorPassives,
        detail.entityLanes,
        () => '',
      );
      const markers = new Map<string, string[]>();
      for (const castId of casts) {
        const cast = hits.forCast({ id: castId, hitMarkers: [] });
        if (cast?.kind === 'published')
          for (const hit of cast.hits)
            add(markers, hitKey(castId, hit.hitId, hit.frame), `技能/${castId}`);
      }
      for (const [operator, items] of hits.byOperator) {
        for (const hit of items)
          add(markers, hitKey(hit.castId, hit.hitId, hit.frame), `干员实体/${operator}`);
      }
      for (const hit of hits.onEnemy)
        add(markers, hitKey(hit.castId, hit.hitId, hit.frame), '敌人实体');
      for (const hit of receipts.damages) {
        if ((target !== undefined && hit.targetId !== target) || !hit.castId || !hit.hitId)
          continue;
        for (const owner of markers.get(hitKey(hit.castId, hit.hitId, hit.frame)) ?? []) {
          if (target !== undefined) add(detailOwners, hit.sequence, owner);
          // 总览没有敌方实体轨道，这些命中由 layoutEnemyOverview 重新分配。
          else if (owner !== '敌人实体') add(overviewOwners, hit.sequence, owner);
        }
      }
    }
    collectHits(id);
    // 总览使用全目标的合并命中，初始监控对象为第一轨。
    if (id === display.publishedEnemies.value.keys().next().value) collectHits();
    function standaloneHasIcon(entry: CombatReceiptEntry) {
      const buff = findBuffDamageSegment(entry, buffs.forDamage(entry));
      if (buff && presentation.icon(buff)) return true;
      const { sourceId, sequence, data } = entry;
      if (
        sourceId &&
        typeof data?.castId === 'string' &&
        icon(
          receipts.origins.get({ kind: 'action', ownerId: sourceId, actionId: data.castId }),
          sequence,
        )
      )
        return true;
      return !!icon(receipts.origins.get({ kind: 'receipt', sequence }), sequence);
    }
    for (const { group, standalone } of detail.damageHits) {
      if (standalone && !standaloneHasIcon(group[0]!))
        missingIcons.add(
          `F${group[0]!.frame} ${id} ${group[0]!.data?.buffId ?? group[0]!.sourceId} 独立命中`,
        );
      for (const entry of group) {
        const owner =
          viz.damageDisplayOwners?.[entry.sequence]?.buffId ??
          entry.data?.buffId ??
          entry.data?.spellBurstType ??
          '';
        add(detailOwners, entry.sequence, `${standalone ? '独立' : '状态'}/${owner}`);
      }
    }
    for (const row of overview.get(id)?.damageHits ?? [])
      for (const entry of row.group)
        add(overviewOwners, entry.sequence, row.standalone ? '敌人条' : '状态');
    for (const segment of statuses.enemies.get(id) ?? []) {
      if (!presentation.icon(segment)) missingIcons.add(`${id} ${segment.buffId} 状态`);
    }
  }
  return {
    detailOwners,
    overviewOwners,
    missingIcons: [...missingIcons],
    windows: display.comboWindowSegments.value,
  };
}

export function inspectDisplay(
  published: PublishedScenarioSimulation,
  index: TimelineOperatorIndex,
  equipment: ReturnType<typeof capturePublishedEquipment>,
) {
  const scope = effectScope();
  try {
    return scope.run(() => {
      const scenario = published.scenario;
      const { tracks } = projectTimelineEditor(scenario, index);
      const display = usePublishedSimulationDisplay(
        shallowRef(published),
        index,
        shallowRef(equipment),
        { skill: () => '', operator: () => '' },
        { scenario: shallowRef(scenario), tracks: shallowRef(tracks) },
      );
      // 触发工作台实际使用的生命与失衡曲线校验。
      void display.enemyTimelines.value;
      return inspect(display, new Set(tracks.flatMap(t => t.skillCasts.map(c => c.id))));
    })!;
  } finally {
    scope.stop();
  }
}
