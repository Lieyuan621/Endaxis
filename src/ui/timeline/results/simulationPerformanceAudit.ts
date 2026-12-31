import type { ScenarioSimulationPerformanceSample } from '../../../application/simulation/editorSimulation';

export const SIMULATION_PERFORMANCE_HISTORY_LIMIT = 60;

export interface SimulationPerformanceSummary {
  readonly latestMs: number | null;
  readonly p95Ms: number | null;
}

export function appendSimulationPerformanceSample(
  samples: readonly ScenarioSimulationPerformanceSample[],
  sample: ScenarioSimulationPerformanceSample,
  limit: number = SIMULATION_PERFORMANCE_HISTORY_LIMIT,
): readonly ScenarioSimulationPerformanceSample[] {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('history limit must be positive');
  return Object.freeze([...samples.slice(-(limit - 1)), sample]);
}

export function summarizeSimulationPerformance(
  samples: readonly ScenarioSimulationPerformanceSample[],
): SimulationPerformanceSummary {
  if (samples.length === 0) {
    return Object.freeze({
      latestMs: null,
      p95Ms: null,
    });
  }
  const durations = samples.map(sample => sample.totalMs).sort((a, b) => a - b);
  const p95Index = Math.max(0, Math.ceil(durations.length * 0.95) - 1);
  return Object.freeze({
    latestMs: samples[samples.length - 1]!.totalMs,
    p95Ms: durations[p95Index]!,
  });
}
