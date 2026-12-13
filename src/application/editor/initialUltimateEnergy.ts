import { resolveOperatorMaxUltimateEnergy } from '../../core/compiler/resolveScenarioResourceRules';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';
import type { ScenarioDocument, TrackDocument, TrackIndex } from '../../core/project/schema';
import { sameDocumentValue } from './sameDocumentValue';

type ChargePreset = NonNullable<ScenarioDocument['editor']['initialUltimateEnergyPreset']>;
type Maximums = readonly (number | null)[];

export function resolveInitialUltimateEnergyPresetMode(
  scenario: ScenarioDocument,
): ChargePreset['mode'] {
  return (
    scenario.editor.initialUltimateEnergyPreset?.mode ??
    (scenario.tracks.some(track => track && track.initialState.ultimateEnergy !== 0)
      ? 'custom'
      : 'empty')
  );
}

function withEnergy(track: TrackDocument, ultimateEnergy: number): TrackDocument {
  return track.initialState.ultimateEnergy === ultimateEnergy
    ? track
    : { ...track, initialState: { ...track.initialState, ultimateEnergy } };
}

/** 满充能随养成上限变化。手动值只在超限时收紧，不随上限提高而自动补充。 */
export function reconcileBuildEnergy(
  scenario: ScenarioDocument,
  track: TrackDocument,
  definition?: OperatorDefinition,
): TrackDocument {
  const { initialState, operator } = track;
  const maximum =
    initialState.maxUltimateEnergyOverride ??
    (definition && operator ? resolveOperatorMaxUltimateEnergy(definition, operator) : undefined);
  if (maximum === undefined) return track;
  return withEnergy(
    track,
    scenario.editor.initialUltimateEnergyPreset?.mode === 'full'
      ? maximum
      : Math.min(maximum, initialState.ultimateEnergy),
  );
}

function currentValues(tracks: ScenarioDocument['tracks']): Record<string, number> {
  return Object.fromEntries(
    tracks.flatMap(track => (track ? [[track.id, track.initialState.ultimateEnergy]] : [])),
  );
}

function setEnergy(
  scenario: ScenarioDocument,
  mode: ChargePreset['mode'],
  value: (track: TrackDocument, index: number) => number,
  saved?: ChargePreset['customByTrackId'],
): ScenarioDocument {
  const tracks = scenario.tracks.map(
    (track, i) => track && withEnergy(track, value(track, i)),
  ) as ScenarioDocument['tracks'];
  const preset = { mode, customByTrackId: saved ?? currentValues(tracks) };
  if (
    tracks.every((t, i) => t === scenario.tracks[i]) &&
    sameDocumentValue(preset, scenario.editor.initialUltimateEnergyPreset)
  )
    return scenario;
  return {
    ...scenario,
    tracks,
    editor: { ...scenario.editor, initialUltimateEnergyPreset: preset },
  };
}

function maximumAt(maxima: Maximums, i: number): number {
  const n = maxima[i];
  if (n == null || !Number.isFinite(n) || n < 0)
    throw new RangeError(`track ${i} has no valid maximum ultimate energy`);
  return n;
}

export function updateTrackInitialUltimateEnergy(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  value: number,
  maximum: number,
): ScenarioDocument {
  if (!scenario.tracks[trackIndex]) throw new Error(`track ${trackIndex} is empty`);
  if (!Number.isFinite(value) || !Number.isFinite(maximum) || maximum < 0)
    throw new RangeError('initial ultimate energy and maximum must be finite non-negative values');
  return setEnergy(scenario, 'custom', (track, i) =>
    i === trackIndex ? Math.min(maximum, Math.max(0, value)) : track.initialState.ultimateEnergy,
  );
}

/** 在零、满和自定义之间切换时只读手动值，只有手动改值才能覆盖这组记录。 */
export function applyInitialUltimateEnergyPreset(
  scenario: ScenarioDocument,
  mode: ChargePreset['mode'],
  maxima: Maximums,
): ScenarioDocument {
  const saved =
    scenario.editor.initialUltimateEnergyPreset?.customByTrackId ?? currentValues(scenario.tracks);
  return setEnergy(
    scenario,
    mode,
    (track, i) => {
      const maximum = maximumAt(maxima, i);
      if (mode === 'empty') return 0;
      if (mode === 'full') return maximum;
      return Math.min(maximum, Math.max(0, Object.hasOwn(saved, track.id) ? saved[track.id]! : 0));
    },
    saved,
  );
}

export function setUnifiedInitialUltimateEnergy(
  scenario: ScenarioDocument,
  value: number,
  maxima: Maximums,
): ScenarioDocument {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError('unified initial ultimate energy must be a non-negative finite number');
  return setEnergy(scenario, 'custom', (_, i) => Math.min(maximumAt(maxima, i), value));
}
