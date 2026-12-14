import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import {
  applyRecordedInputInference,
  prepareRecordedInputInference,
} from '../../application/editor/recordedInputScenarioEditing';
import type { ProjectEditorSession } from '../../application/editor/projectEditorSession';
import type { WorkerScenarioSimulationService } from '../../application/simulation/workerScenarioSimulationService';
import type { BattleInputRecording } from '../../core/input-recording/battleInputRecording';
import type { RecordedButtonPress } from '../../core/input-recording/recordedButtonPresses';
import type { ScenarioDocument } from '../../core/project/schema';
import { readRecordedButtonPresses } from './projectFileSession';

export function useTimelineRecordingReplay(options: {
  project: ProjectEditorSession;
  scenario: Ref<ScenarioDocument>;
  service: Pick<WorkerScenarioSimulationService, 'inferRecordedActions'>;
  castFrames: () => ReadonlyMap<string, number>;
  createAuthoring: () => Parameters<typeof applyRecordedInputInference>[2];
  changed: () => void;
  failed: (message: string) => void;
  finished: (count: number) => void;
}) {
  const source = computed(() => options.scenario.value.inputRecording);
  const offset = computed(() => source.value?.startFrame ?? 0);
  const pressCache = new WeakMap<BattleInputRecording, readonly RecordedButtonPress[]>();
  const presses = shallowRef<readonly RecordedButtonPress[]>();
  watch(
    () => source.value?.recording,
    async (recording, _, onCleanup) => {
      presses.value = recording && pressCache.get(recording);
      if (!recording || presses.value) return;
      const request = new AbortController();
      onCleanup(() => request.abort());
      try {
        const result = await readRecordedButtonPresses(recording, request.signal);
        if (!request.signal.aborted) {
          pressCache.set(recording, result);
          presses.value = result;
        }
      } catch (error) {
        if (!request.signal.aborted)
          options.failed(error instanceof Error ? error.message : String(error));
      }
    },
    { immediate: true, flush: 'sync' },
  );

  const busy = ref(false);
  let request: AbortController | undefined;
  onScopeDispose(() => request?.abort());

  async function infer(recording: BattleInputRecording, offsetFrames: number, fromFrame: number) {
    if (options.project.isScenarioReadOnly(options.scenario.value.id)) return false;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    busy.value = true;
    const before = options.project.snapshot;
    const document = options.scenario.value;
    try {
      const prepared = prepareRecordedInputInference(document, recording, {
        offsetFrames,
        fromFrame,
        castStartFrames: options.castFrames(),
      });
      const result = await options.service.inferRecordedActions(
        prepared.scenario,
        recording,
        offsetFrames,
        prepared.replayOptions,
        controller.signal,
      );
      if (controller.signal.aborted) return false;
      if (options.project.snapshot !== before) {
        options.changed();
        return false;
      }
      const next = applyRecordedInputInference(prepared, result, options.createAuthoring());
      // 明确重新推演会替换所选区间的全部战斗输入，包括锁定的块。
      const committed = options.project.commitScenarioReplacement(
        'replayRecordedInput',
        project => ({
          ...project,
          scenarios: project.scenarios.map(s => (s.id === document.id ? next : s)),
        }),
      );
      if (!committed) return false;
      options.finished(result.skills.length + result.dodges.length + result.controlSwitches.length);
      return true;
    } catch (error) {
      if (!controller.signal.aborted)
        options.failed(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      if (request === controller) {
        busy.value = false;
        request = undefined;
      }
    }
  }
  function importRecording(
    recording: BattleInputRecording,
    buttonPresses: readonly RecordedButtonPress[],
  ) {
    pressCache.set(recording, buttonPresses);
    return infer(recording, 0, 0);
  }
  function setStartFrame(frame: number) {
    const current = source.value;
    if (current && frame !== current.startFrame) return infer(current.recording, frame, 0);
  }
  function rerun(fromFrame = 0) {
    const current = source.value;
    if (current) return infer(current.recording, offset.value, fromFrame);
  }
  function removeRecording() {
    if (!source.value) return;
    request?.abort();
    options.project.commit('removeInputRecording', project => ({
      ...project,
      scenarios: project.scenarios.map(scenario => {
        if (scenario.id !== project.activeScenarioId) return scenario;
        const { inputRecording: _removed, ...remaining } = scenario;
        return remaining;
      }),
    }));
  }
  return { source, offset, busy, presses, importRecording, setStartFrame, rerun, removeRecording };
}
