import type { BuffDisplayName } from './buffDisplayName';
import type { PublishedScenarioSimulation } from '../useScenarioSimulation';
import type { TimelineBattleLogSnapshot } from './timelineBattleLogProjection';
import type { PublishedOperatorMetadata } from './publishedOperatorMetadata';
import type {
  TimelineTrackViewModel,
  TimelineSkillCastViewModel,
} from '../timelineEditorViewModel';

export interface PublishedOperatorName {
  readonly slug: string | null;
  readonly assetSlug: string | null;
  readonly displayName: string | undefined;
}

export interface PublishedBattleLogLabels {
  skill: (
    cast: Pick<TimelineSkillCastViewModel, 'operationType' | 'source'>,
    track: Pick<TimelineTrackViewModel, 'skillLibrary'>,
  ) => string;
  operator: (name: PublishedOperatorName) => string;
  color?: (cast: TimelineSkillCastViewModel, track: TimelineTrackViewModel) => string;
  buffNameKeys?: (
    scenario: PublishedScenarioSimulation['scenario'],
  ) => ReadonlyMap<string, BuffDisplayName>;
}

/** 捕获不随编辑漂移的事实；显示时允许使用当前语言，无需重跑模拟或刷新日志。 */
export function capturePublishedBattleLog(
  published: PublishedScenarioSimulation,
  tracks: readonly TimelineTrackViewModel[],
  operators: ReadonlyMap<string, PublishedOperatorMetadata>,
  labels: PublishedBattleLogLabels,
): TimelineBattleLogSnapshot {
  // 手动刷新的日志可以跨多次发布保留。只捕获标题所需的字段，避免持有技能图和命中预览。
  const owners = tracks.map(track => {
    const definition = track.operatorSlug === null ? null : operators.get(track.operatorSlug);
    return {
      skillLibrary: track.skillLibrary,
      casts: track.skillCasts.map(cast => {
        const color = cast.color ?? labels.color?.(cast, track);
        return {
          id: cast.id,
          source: { ...cast.source },
          operationType: cast.operationType,
          color,
        };
      }),
      sourceId: track.operatorInstanceId,
      name: {
        slug: track.operatorSlug,
        assetSlug: definition?.assetSlug ?? track.operatorSlug,
        displayName: definition?.displayName,
      },
    };
  });
  return {
    history: published.run.receiptHistory,
    buffDisplayNameKeys: new Map(
      labels.buffNameKeys?.(published.scenario) ??
        [...operators.values()].flatMap(operator =>
          Object.entries(operator.buffDisplayNameKeys ?? {}),
        ),
    ),
    resolveCastOwners: () =>
      owners.flatMap(track =>
        track.casts.map(cast => ({
          castId: cast.id,
          sourceId: track.sourceId,
          label: labels.skill(cast, track),
          operatorLabel: labels.operator(track.name),
          ...(cast.source.kind === 'operatorSkill' ? { skillId: cast.source.skillKey } : {}),
          ...(cast.color === undefined ? {} : { color: cast.color }),
        })),
      ),
  };
}
