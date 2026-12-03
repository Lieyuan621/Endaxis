import {
  parseBattleInputRecording,
  type BattleInputRecording,
} from '../../core/input-recording/battleInputRecording';
import {
  projectRecordedButtonPresses,
  type RecordedButtonPress,
} from '../../core/input-recording/recordedButtonPresses';

export type ImportedTimelineFile =
  | {
      kind: 'recording';
      recording: BattleInputRecording;
      buttonPresses: readonly RecordedButtonPress[];
    }
  | { kind: 'project' | 'presets'; content: string };

export type ImportWorkerResult =
  ImportedTimelineFile | { kind: 'buttonPresses'; buttonPresses: readonly RecordedButtonPress[] };
export type ImportWorkerResponse = ImportWorkerResult | { kind: 'error'; message: string };

self.onmessage = async ({ data: input }: MessageEvent<File | BattleInputRecording>) => {
  let response: ImportWorkerResponse;
  try {
    if (!(input instanceof File)) {
      response = { kind: 'buttonPresses', buttonPresses: projectRecordedButtonPresses(input) };
      self.postMessage(response);
      return;
    }
    const content = await input.text();
    const data: unknown = JSON.parse(content);
    const kind = data && typeof data === 'object' && 'kind' in data ? data.kind : undefined;
    if (kind === 'battleInputRecording') {
      const recording = parseBattleInputRecording(data);
      response = {
        kind: 'recording',
        recording,
        buttonPresses: projectRecordedButtonPresses(recording),
      };
    } else {
      response = { kind: kind === 'EndaxisPresets' ? 'presets' : 'project', content };
    }
  } catch (error) {
    response = { kind: 'error', message: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(response);
};
