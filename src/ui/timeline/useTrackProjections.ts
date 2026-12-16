import { TRACK_INDICES } from '../../core/project/schema';
import { computed, type Ref } from 'vue';
import type { ScenarioDocument, TrackDocument, TrackIndex } from '../../core/project/schema';

/** 轨道由编辑命令整体替换。其他轨道和方案展示设置改变时，保留本轨已有的投影。 */
export function useTrackProjections<T>(
  scenario: Readonly<Ref<ScenarioDocument>>,
  project: (track: TrackDocument | null, index: TrackIndex) => T,
  sameInput: (a: TrackDocument, b: TrackDocument) => boolean = Object.is,
) {
  const projections = TRACK_INDICES.map(index => {
    const track = computed<TrackDocument | null>(previous => {
      const next = scenario.value.tracks[index];
      return previous && next && sameInput(previous, next) ? previous : next;
    });
    return computed(() => project(track.value, index));
  });
  return computed(() => projections.map(track => track.value));
}
