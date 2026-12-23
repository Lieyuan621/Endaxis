import { enemyDamageValue, stringData } from './receiptFields';
import type { DamageType } from '../game-data/operatorDefinition';
import { PROJECT_FPS, type ScenarioDocument, type TrackIndex } from '../project/schema';
import type { CombatObjectOrigins } from './combatObjectOrigins';
import { projectHitDamageContribution } from './damageContribution';

function addDamage<K>(totals: Map<K, { value: number }>, key: K, value: number) {
  const item = totals.get(key);
  if (item) item.value += value;
  else totals.set(key, { value });
}

export type DamageTotals = ReturnType<typeof projectDamageTotals>;

/** 只汇总伤害和贡献数值。轨道名称、语言和配色均由使用结果的界面决定。 */
export function projectDamageTotals(
  origins: CombatObjectOrigins,
  scenario: ScenarioDocument,
  startFrame = scenario.battle.simulationRange?.startFrame ?? 0,
) {
  const castToTrack = new Map<string, TrackIndex>();
  const sourceToTrack = new Map<string, TrackIndex>();
  scenario.tracks.forEach((track, index) => {
    if (track === null) return;
    const trackIndex = index as TrackIndex;
    sourceToTrack.set(track.id, trackIndex);
    for (const cast of track.skillCasts) castToTrack.set(cast.id, trackIndex);
  });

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

  const rotationSeconds = Math.max(0, lastDamageFrame - startFrame) / PROJECT_FPS;
  return {
    operatorTotals,
    typeTotals,
    contributionTotals,
    totalDamage,
    rotationSeconds,
    unattributedDamage,
  };
}
