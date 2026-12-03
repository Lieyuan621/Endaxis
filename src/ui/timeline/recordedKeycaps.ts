import { useI18n } from 'vue-i18n';
import type { RecordedButtonPress } from '../../core/input-recording/recordedButtonPresses';
import { PROJECT_FPS } from '../../core/project/schema';

export function recordedPressFrame(startUs: number, offset: number) {
  return offset + Math.ceil((startUs * PROJECT_FPS) / 1e6);
}

export function useRecordedControlName() {
  const { t, te } = useI18n({ useScope: 'global' });
  return (press: RecordedButtonPress) => {
    const key = `battleInput.controls.${press.deviceKind}.${press.code}`;
    if (/^[a-zA-Z][a-zA-Z0-9]*$/.test(press.code) && te(key)) return t(key);
    return press.code.replace(/^(Key|Digit)([A-Z0-9])$/, '$2');
  };
}

export interface PlaybackRow {
  id: string;
  frame: number;
  label: string;
  device: string;
  durationSeconds: number;
  detail?: string;
  code?: string;
}
