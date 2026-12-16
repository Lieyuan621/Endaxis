import { enemyDamageValue, stringData } from '../../../core/projection/receiptFields';
import type { DamageType } from '../../../core/game-data/operatorDefinition';
import { PROJECT_FPS, type ScenarioDocument, type TrackIndex } from '../../../core/project/schema';
import type { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';
import { projectHitDamageContribution } from '../../../core/projection/damageContribution';

/** 分析的归属、统计区间和回执必须来自同一次发布，不能混入正在编辑的场景。 */
export function projectPublishedTimelineDamageAnalysis(
  published: { scenario: ScenarioDocument; origins: CombatObjectOrigins } | null,
  operatorLabel: (slug: string | null) => string,
  damageTypeLabel: (damageType: DamageType) => string,
  operatorColor?: (slug: string | null) => string,
  damageTypeColor?: (damageType: DamageType) => string,
): TimelineDamageAnalysis {
  if (published === null)
    return {
      totalDamage: 0,
      rotationSeconds: 0,
      dps: 0,
      byOperator: [],
      byContribution: [],
      byDamageType: [],
      unattributedDamage: 0,
    };
  return projectTimelineDamageAnalysis(
    published.origins,
    published.scenario,
    index => operatorLabel(published.scenario.tracks[index]?.operator?.operatorSlug ?? null),
    damageTypeLabel,
    index => operatorColor?.(published.scenario.tracks[index]?.operator?.operatorSlug ?? null),
    damageTypeColor,
  );
}

export interface TimelineDamageAnalysisEntry {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly ratio: number;
  readonly color?: string;
}

export interface TimelineContribution extends TimelineDamageAnalysisEntry {
  readonly self: number;
  readonly external: number;
}

export interface TimelineDamageAnalysis {
  readonly totalDamage: number;
  readonly rotationSeconds: number;
  readonly dps: number;
  readonly byOperator: readonly TimelineDamageAnalysisEntry[];
  readonly byContribution: readonly TimelineContribution[];
  readonly byDamageType: readonly TimelineDamageAnalysisEntry[];
  readonly unattributedDamage: number;
}

function addDamage<K>(totals: Map<K, { value: number }>, key: K, value: number) {
  const item = totals.get(key);
  if (item) item.value += value;
  else totals.set(key, { value });
}

export function projectTimelineDamageAnalysis(
  origins: CombatObjectOrigins,
  scenario: ScenarioDocument,
  operatorLabel: (trackIndex: TrackIndex) => string,
  damageTypeLabel: (damageType: DamageType) => string,
  operatorColor?: (trackIndex: TrackIndex) => string | undefined,
  damageTypeColor?: (damageType: DamageType) => string | undefined,
): TimelineDamageAnalysis {
  const castToTrack = new Map<string, TrackIndex>();
  const sourceToTrack = new Map<string, TrackIndex>();
  scenario.tracks.forEach((track, index) => {
    if (track === null) return;
    const trackIndex = index as TrackIndex;
    sourceToTrack.set(track.id, trackIndex);
    for (const cast of track.skillCasts) castToTrack.set(cast.id, trackIndex);
  });

  // 准备阶段使用负帧，未指定模拟起点时从第 0 帧开始统计。
  const startFrame = scenario.battle.simulationRange?.startFrame ?? 0;
  const operatorTotals = new Map<TrackIndex, { value: number }>();
  const typeTotals = new Map<DamageType, { value: number }>();
  const contributionTotals = new Map<
    TrackIndex,
    { value: number; self: number; external: number }
  >();
  function addContribution(index: TrackIndex, kind: 'self' | 'external', amount: number) {
    let item = contributionTotals.get(index);
    if (!item) {
      item = { value: 0, self: 0, external: 0 };
      contributionTotals.set(index, item);
    }
    item.value += amount;
    item[kind] += amount;
  }
  let totalDamage = 0;
  let unattributedDamage = 0;
  let lastDamageFrame = startFrame;

  for (const receipt of origins.receipts()) {
    if (receipt.frame < startFrame) continue;
    const value = enemyDamageValue(receipt);
    if (!value) continue;
    const damageType = stringData(receipt.data, 'damageType');
    if (!damageType) continue;
    totalDamage += value;
    lastDamageFrame = Math.max(lastDamageFrame, receipt.frame);
    addDamage(typeTotals, damageType as DamageType, value);
    const castId = stringData(receipt.data, 'castId');
    const trackIndex =
      (castId === undefined ? undefined : castToTrack.get(castId)) ??
      (receipt.sourceId === undefined ? undefined : sourceToTrack.get(receipt.sourceId));
    if (trackIndex === undefined) unattributedDamage += value;
    else {
      addDamage(operatorTotals, trackIndex, value);
      const contribution = projectHitDamageContribution(
        origins,
        origins.get({ kind: 'receipt', sequence: receipt.sequence }),
        scenario.tracks[trackIndex]!.id,
      );
      let self = contribution.self;
      for (const item of contribution.external) {
        const providerTrack = sourceToTrack.get(item.providerOperatorId);
        if (providerTrack === undefined) self += item.value;
        else addContribution(providerTrack, 'external', item.value);
      }
      addContribution(trackIndex, 'self', self);
    }
  }

  function entries<K extends string | number, T extends { value: number }>(
    totals: ReadonlyMap<K, T>,
    label: (key: K) => string,
    color?: (key: K) => string | undefined,
  ) {
    return [...totals]
      .map(([key, item]) => {
        const entryColor = color?.(key);
        return {
          ...item,
          key: String(key),
          label: label(key),
          ratio: totalDamage > 0 ? item.value / totalDamage : 0,
          ...(entryColor === undefined ? {} : { color: entryColor }),
        };
      })
      .sort((a, b) => b.value - a.value);
  }
  const rotationSeconds = Math.max(0, lastDamageFrame - startFrame) / PROJECT_FPS;
  return {
    totalDamage,
    rotationSeconds,
    dps: rotationSeconds <= 0 ? 0 : totalDamage / rotationSeconds,
    byOperator: entries(operatorTotals, operatorLabel, operatorColor),
    byContribution: entries(contributionTotals, operatorLabel, operatorColor),
    byDamageType: entries(typeTotals, damageTypeLabel, damageTypeColor),
    unattributedDamage,
  };
}
