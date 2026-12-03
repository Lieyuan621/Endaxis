import {
  battleInputValueKind,
  type BattleInputChange,
  type BattleInputDeviceKind,
  type BattleInputRecording,
} from './battleInputRecording';

export interface RecordedButtonPress {
  readonly id: string;
  readonly device: string;
  readonly deviceKind: BattleInputDeviceKind;
  readonly code: string;
  readonly startUs: number;
  readonly endUs: number;
  readonly startReason: 'pressed' | 'baseline' | 'wheel';
  readonly endReason: 'released' | 'focusLost' | 'disconnected' | 'recordingEnd' | 'wheel';
  readonly wheelDelta?: number;
}

interface ButtonDevice {
  kind: BattleInputDeviceKind;
  down: Map<string, number>;
  triggers: Map<string, { pressPoint: number; releasePoint: number; down: boolean }[]>;
}

/** Physical presses stay distinct even when several devices are bound to the same action. */
export function projectRecordedButtonPresses(
  recording: BattleInputRecording,
): RecordedButtonPress[] {
  const devices = new Map<string, ButtonDevice>(
    recording.devices.map(({ id, kind }) => [id, { kind, down: new Map(), triggers: new Map() }]),
  );
  for (const binding of recording.bindings) {
    for (const { device, code, pressPoint, releasePoint } of [
      ...binding.controls,
      ...(binding.unless ?? []),
    ]) {
      if (pressPoint === undefined || releasePoint === undefined) continue;
      const triggers = devices.get(device)!.triggers;
      const gates = triggers.get(code) ?? [];
      if (
        !gates.some(gate => gate.pressPoint === pressPoint && gate.releasePoint === releasePoint)
      ) {
        gates.push({ pressPoint, releasePoint, down: false });
        triggers.set(code, gates);
      }
    }
  }

  const presses: RecordedButtonPress[] = [];
  function end(index: number, endUs: number, endReason: RecordedButtonPress['endReason']) {
    presses[index] = { ...presses[index]!, endUs, endReason };
  }
  function interrupt(state: ButtonDevice, timeUs: number, reason: 'focusLost' | 'disconnected') {
    for (const index of state.down.values()) end(index, timeUs, reason);
    state.down.clear();
    for (const gates of state.triggers.values()) {
      for (const gate of gates) gate.down = false;
    }
  }
  function read(change: BattleInputChange, timeUs: number, sampleIndex: number, baseline: boolean) {
    const { device, code, value } = change;
    const state = devices.get(device)!;
    const kind = battleInputValueKind(state.kind, code);
    if (kind === 'stick' || (kind === 'delta' && !code.startsWith('Wheel'))) return;
    let down = value !== 0;
    const gates = kind === 'trigger' ? state.triggers.get(code) : undefined;
    if (gates) {
      // A trigger can serve several bindings with different thresholds; paint one physical hold.
      for (const gate of gates) {
        gate.down = value >= gate.pressPoint || (gate.down && value > gate.releasePoint);
      }
      down = gates.some(gate => gate.down);
    }
    const index = state.down.get(code);
    if (!down) {
      if (index !== undefined) {
        end(index, timeUs, 'released');
        state.down.delete(code);
      }
      return;
    }
    if (index !== undefined) return;
    const wheel = kind === 'delta';
    if (!wheel) state.down.set(code, presses.length);
    presses.push({
      id: JSON.stringify([sampleIndex, device, code]),
      device,
      deviceKind: state.kind,
      code,
      startUs: timeUs,
      endUs: wheel ? timeUs : recording.durationUs,
      startReason: wheel ? 'wheel' : baseline ? 'baseline' : 'pressed',
      endReason: wheel ? 'wheel' : 'recordingEnd',
      ...(wheel && { wheelDelta: value }),
    });
  }

  for (const change of recording.initial) read(change, 0, -1, true);
  for (const [index, sample] of recording.samples.entries()) {
    if (sample.focus === 'lost') {
      for (const state of devices.values()) interrupt(state, sample.timeUs, 'focusLost');
    }
    for (const id of sample.disconnected ?? []) {
      interrupt(devices.get(id)!, sample.timeUs, 'disconnected');
    }
    for (const change of sample.changes) {
      const baseline = sample.focus === 'gained' || !!sample.connected?.includes(change.device);
      read(change, sample.timeUs, index, baseline);
    }
  }
  return presses;
}
