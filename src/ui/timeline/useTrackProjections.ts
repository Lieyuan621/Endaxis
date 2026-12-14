import { computed, type Ref } from 'vue';
import type { ScenarioDocument, TrackDocument, TrackIndex } from '../../core/project/schema';

/** 轨道由编辑命令整体替换。其他轨道和方案展示设置改变时，保留本轨已有的投影。 */
export function useTrackProjections<T>(
  scenario: Readonly<Ref<ScenarioDocument>>,
  project: (track: TrackDocument | null, index: TrackIndex) => T,
) {
  const projections = ([0, 1, 2, 3] as const).map(index => {
    const track = computed(() => scenario.value.tracks[index]);
    return computed(() => project(track.value, index));
  });
  return computed(() => projections.map(track => track.value));
}
