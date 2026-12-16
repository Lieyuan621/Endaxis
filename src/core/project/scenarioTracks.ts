import {
  TRACK_INDICES,
  type ScenarioDocument,
  type SkillCastDocument,
  type TrackDocument,
  type TrackIndex,
} from './schema';

export function requireTrack(scenario: ScenarioDocument, index: TrackIndex) {
  const track = scenario.tracks[index];
  if (!track) throw new Error(`track ${index} is empty`);
  return track;
}

export function replaceTrack(
  scenario: ScenarioDocument,
  index: TrackIndex,
  track: TrackDocument | null,
): ScenarioDocument {
  if (scenario.tracks[index] === track) return scenario;
  const tracks: ScenarioDocument['tracks'] = [...scenario.tracks];
  tracks[index] = track;
  return { ...scenario, tracks };
}

/** 仅访问已占用的槽位，保持空槽顺序。没有变更时沿用原方案。 */
export function mapScenarioTracks(
  scenario: ScenarioDocument,
  update: (track: TrackDocument, index: TrackIndex) => TrackDocument,
): ScenarioDocument {
  let tracks: ScenarioDocument['tracks'] | undefined;
  for (const index of TRACK_INDICES) {
    const current = scenario.tracks[index];
    if (!current) continue;
    const next = update(current, index);
    if (next === current) continue;
    tracks ??= [...scenario.tracks];
    tracks[index] = next;
  }
  return tracks ? { ...scenario, tracks } : scenario;
}

/** 批量编辑时每条受影响的轨道只复制一次。其余轨道保持原引用。 */
export function mapSkillCasts(
  scenario: ScenarioDocument,
  update: (cast: SkillCastDocument) => SkillCastDocument,
): ScenarioDocument {
  return mapScenarioTracks(scenario, track => {
    let skillCasts: SkillCastDocument[] | undefined;
    track.skillCasts.forEach((cast, i) => {
      const next = update(cast);
      if (next === cast) return;
      skillCasts ??= track.skillCasts.slice();
      skillCasts[i] = next;
    });
    return skillCasts ? { ...track, skillCasts } : track;
  });
}

export function connectionsWithoutCasts(scenario: ScenarioDocument, removed: ReadonlySet<string>) {
  if (!removed.size) return scenario.connections;
  return scenario.connections.filter(
    ({ from, to }) => !removed.has(from.skillCastId) && !removed.has(to.skillCastId),
  );
}
