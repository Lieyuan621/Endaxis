import { projectDamageTotals, type DamageTotals } from '../../../core/projection/damageTotals';
import type { DamageType } from '../../../core/game-data/operatorDefinition';
import type { ScenarioDocument, TrackIndex } from '../../../core/project/schema';
import type { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';

export type TimelineDamageSource = { scenario: ScenarioDocument } & (
  { origins: CombatObjectOrigins } | { totals: DamageTotals }
);

/** 分析的归属、统计区间和回执必须来自同一次发布，不能混入正在编辑的场景。 */
export function projectPublishedTimelineDamageAnalysis(
  published: TimelineDamageSource | null,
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
  return presentDamageTotals(
    'totals' in published
      ? published.totals
      : projectDamageTotals(published.origins, published.scenario),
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

export function projectTimelineDamageAnalysis(
  origins: CombatObjectOrigins,
  scenario: ScenarioDocument,
  operatorLabel: (trackIndex: TrackIndex) => string,
  damageTypeLabel: (damageType: DamageType) => string,
  operatorColor?: (trackIndex: TrackIndex) => string | undefined,
  damageTypeColor?: (damageType: DamageType) => string | undefined,
): TimelineDamageAnalysis {
  return presentDamageTotals(
    projectDamageTotals(origins, scenario),
    operatorLabel,
    damageTypeLabel,
    operatorColor,
    damageTypeColor,
  );
}

function presentDamageTotals(
  {
    operatorTotals,
    typeTotals,
    contributionTotals,
    totalDamage,
    rotationSeconds,
    unattributedDamage,
  }: DamageTotals,
  operatorLabel: (trackIndex: TrackIndex) => string,
  damageTypeLabel: (damageType: DamageType) => string,
  operatorColor?: (trackIndex: TrackIndex) => string | undefined,
  damageTypeColor?: (damageType: DamageType) => string | undefined,
): TimelineDamageAnalysis {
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
