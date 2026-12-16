import type { ScenarioDocument, SkillCastDocument } from '../../core/project/schema';
import { mapSkillCasts } from '../../core/project/scenarioTracks';

export function withSkillCastPlacement(
  cast: SkillCastDocument,
  placement: SkillCastDocument['placement'] | undefined,
) {
  if (
    !placement ||
    (placement.startFrame === cast.placement.startFrame &&
      placement.afterCastId === cast.placement.afterCastId)
  )
    return cast;
  return { ...cast, placement };
}

export function replaceSkillCastPlacements(
  scenario: ScenarioDocument,
  placements: ReadonlyMap<string, SkillCastDocument['placement']>,
): ScenarioDocument {
  return placements.size
    ? mapSkillCasts(scenario, cast => withSkillCastPlacement(cast, placements.get(cast.id)))
    : scenario;
}

/** 调用方确定同轨顺序和首段起点。只改后续成员的前驱，不重建技能或重写命中标记。 */
export function linkSkillCasts(scenario: ScenarioDocument, ordered: Iterable<string>) {
  const placements = new Map<string, SkillCastDocument['placement']>();
  let previous: string | undefined;
  for (const id of ordered) {
    if (previous !== undefined) placements.set(id, { afterCastId: previous });
    previous = id;
  }
  return replaceSkillCastPlacements(scenario, placements);
}
