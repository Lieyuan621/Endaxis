import { provide } from 'vue';
import type { TrackIndex } from '../../core/project/schema';
import { useDisplayPreference } from '../useDisplayPreference';
import { normalizeDurationBarColorPrefs } from './results/durationBarColor';
import { durationBarColorKey } from './results/durationBarColorContext';
import {
  TIMELINE_TRACK_BASE_HEIGHT,
  TIMELINE_TRACK_MIN_HEIGHT,
} from './results/timelineTrackEffectLayout';
import {
  normalizeTimelineOperatorEffectsVisibility,
  toggleTimelineOperatorEffectsVisibility,
  TIMELINE_OPERATOR_TRACK_COUNT,
} from './results/timelineOperatorEffectsVisibility';
import {
  normalizeTimelineViewLayers,
  toggleTimelineViewLayerState,
  type TimelineViewLayerId,
} from './results/timelineViewLayers';

function normalizeHeights(value: unknown): readonly number[] {
  const heights =
    Array.isArray(value) && value.length === TIMELINE_OPERATOR_TRACK_COUNT ? value : [];
  return Array.from({ length: TIMELINE_OPERATOR_TRACK_COUNT }, (_, index) => {
    const height: unknown = heights[index];
    return typeof height === 'number' && Number.isSafeInteger(Math.round(height))
      ? Math.max(TIMELINE_TRACK_MIN_HEIGHT, Math.round(height))
      : TIMELINE_TRACK_BASE_HEIGHT;
  });
}

export function useTimelinePreferences() {
  const showCursorGuide = useDisplayPreference(
    'endaxis:timeline-cursor-guide:v1',
    raw => raw === true,
  );
  const keycapMode = useDisplayPreference(
    'endaxis:timeline-keycap-mode:v1',
    raw => (raw === 'gamepad' || raw === 'xbox' ? 'gamepad' : 'keyboard'),
    'text',
  );
  const buffLayoutMode = useDisplayPreference(
    'endaxis:timeline-buff-layout:v1',
    raw => (raw === 'loose' ? 'loose' : 'compact'),
    'text',
  );
  const compactTrackHeights = useDisplayPreference(
    'endaxis:timeline-compact-track-heights:v1',
    normalizeHeights,
  );
  const timelineViewLayers = useDisplayPreference(
    'endaxis:timeline-view-layers:v1',
    normalizeTimelineViewLayers,
  );
  const visibility = useDisplayPreference(
    'endaxis:timeline-operator-effects:v1',
    normalizeTimelineOperatorEffectsVisibility,
  );
  provide(
    durationBarColorKey,
    useDisplayPreference('endaxis:timeline-duration-bar-color:v1', normalizeDurationBarColorPrefs),
  );

  function toggleTimelineViewLayer(id: TimelineViewLayerId) {
    timelineViewLayers.value = toggleTimelineViewLayerState(timelineViewLayers.value, id);
  }

  function toggleOperatorEffectsVisibility(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= TIMELINE_OPERATOR_TRACK_COUNT) return;
    visibility.value = toggleTimelineOperatorEffectsVisibility(
      visibility.value,
      index as TrackIndex,
    );
  }

  return {
    showCursorGuide,
    keycapMode,
    buffLayoutMode,
    compactTrackHeights,
    timelineViewLayers,
    toggleTimelineViewLayer,
    toggleOperatorEffectsVisibility,
    isOperatorEffectsVisible: (index: TrackIndex) => visibility.value[index] !== false,
  };
}
