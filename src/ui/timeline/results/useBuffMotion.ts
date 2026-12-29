import { inject, nextTick, onScopeDispose, provide, watch, type InjectionKey, type Ref } from 'vue';
import type { ScenarioDocument } from '../../../core/project/schema';
import type { BuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import type { PublishedScenarioSimulation } from '../useScenarioSimulation';
import './buffMotion.css';

interface BuffRow {
  readonly segment: Pick<
    BuffTimelineSegment,
    'targetId' | 'buffId' | 'startFrame' | 'endFrame' | 'durationEndFrame'
  >;
  readonly count?: number;
  readonly width?: number;
  readonly attachment?: boolean;
}

const MAX_CHANGED_ROWS = 12;
type Display = 'bands' | 'summary';

/** 重算后实例号可能重排。比较同一目标、同种 Buff 在同一帧的展示段，忽略行号变化。 */
export function buffMotionChanges(
  before: readonly BuffRow[],
  after: readonly BuffRow[],
  display: Display = 'bands',
  limit = MAX_CHANGED_ROWS,
) {
  const key = ({ segment: s }: BuffRow) =>
    `${s.targetId}\0${s.buffId}\0${display === 'summary' ? '' : s.startFrame}`;
  const old = new Map<string, BuffRow | null>();
  for (const row of before) {
    const id = key(row);
    old.set(id, old.has(id) ? null : row);
  }
  const changes = [];
  for (const [index, row] of after.entries()) {
    const previous = old.get(key(row));
    if (previous === null) continue;
    const classes = [];
    if (!previous) classes.push('timeline-buff-enter');
    else {
      const { segment } = row;
      const prev = previous.segment;
      if (row.count !== undefined && row.count !== previous.count)
        classes.push('timeline-buff-layers');
      if (
        !row.attachment &&
        row.width &&
        row.width !== previous.width &&
        (segment.durationEndFrame ?? segment.endFrame) !== (prev.durationEndFrame ?? prev.endFrame)
      )
        classes.push('timeline-buff-end');
    }
    if (!classes.length) continue;
    if (changes.length >= limit) return null;
    changes.push({ index, classes });
  }
  return changes;
}

interface BuffList {
  host: Ref<HTMLElement | null>;
  rows: Readonly<Ref<readonly BuffRow[]>>;
  display: Display;
}
const motionKey: InjectionKey<Set<BuffList>> = Symbol('buffMotion');

/** 只收集一次正式编辑发布时的可见变化。所有轨道共用上限，批量更新整批跳过。 */
export function provideBuffMotion(published: Readonly<Ref<PublishedScenarioSimulation | null>>) {
  const lists = new Set<BuffList>();
  provide(motionKey, lists);
  let pending: ScenarioDocument | null = null;
  let stop: (() => void) | undefined;

  function cancel() {
    pending = null;
    stop?.();
    stop = undefined;
  }
  onScopeDispose(cancel);

  watch(published, async (current, previous) => {
    if (
      !pending ||
      !current ||
      !previous ||
      current.scenario !== pending ||
      current.scenario.id !== previous.scenario.id ||
      current.run === previous.run ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return cancel();

    // 编辑器更新前子组件仍持有上一批可见段。只在本次发布前后取样，不监听拖动或滚动中的列表。
    const snapshots = Array.from(lists, list => ({ list, before: list.rows.value }));
    await nextTick();
    if (current.scenario !== pending) return;
    pending = null;

    const edits: { element: Element; classes: string[] }[] = [];
    for (const { list, before } of snapshots) {
      const host = list.host.value;
      if (!host || before === list.rows.value) continue;
      const changes = buffMotionChanges(
        before,
        list.rows.value,
        list.display,
        MAX_CHANGED_ROWS - edits.length,
      );
      if (!changes) return;
      // 子节点顺序与 v-for 相同，只触碰发生变化的段，无需查询布局。
      for (const { index, classes } of changes) {
        const element = host.children[index];
        if (element) edits.push({ element, classes });
      }
    }
    if (!edits.length) return;
    for (const { element, classes } of edits) element.classList.add(...classes);
    const timer = setTimeout(cancel, 180);
    stop = () => {
      clearTimeout(timer);
      for (const { element, classes } of edits) element.classList.remove(...classes);
    };
  });
  return {
    cancel,
    prepare(scenario: ScenarioDocument | null) {
      cancel();
      pending = scenario;
    },
  };
}

export function useBuffMotion(
  host: BuffList['host'],
  rows: BuffList['rows'],
  display: Display = 'bands',
) {
  const lists = inject(motionKey, null);
  if (!lists) return;
  const list = { host, rows, display };
  lists.add(list);
  onScopeDispose(() => lists.delete(list));
}
