import { reserveTimelineLane } from '../../../core/projection/timelineLanes';
import { COUNT_SHIELD_DISPLAY_ID } from '../../../core/projection/countShieldTimeline';
import type { BuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import { groupBuffTimelineRuns } from '../../../core/projection/buffTimelineViz';
import type { EnemyEffectMarker } from '../../../core/projection/enemyEffectViz';
import { isPhysicalStatusRowBuff } from './physicalStatusDisplay';

const physicalIconPriority: Readonly<Record<string, number>> = {
  buff_physical_do_fracture: 500,
  buff_physical_airborne: 400,
  buff_physical_knockdown: 300,
  buff_physical_crushed: 200,
  buff_physical_no_guard: 100,
};

/** 原生明确排除头顶两栏的内部效果不画敌方持续条；无路由元数据的自定义段仍保留。 */
export function isEnemyTimelineBuffVisible(buff: BuffTimelineSegment): boolean {
  return !(buff.showInHeadBarCommon === false && buff.showInHeadBarAttached === false);
}

/** 展示分区，不推导战斗状态。四种物理异常和破防使用明确的系统身份，附着身份来自 role。
 * 分区顺序：物理异常与破防、附着、法术异常、普通状态。
 * 未识别的状态保留在普通区，不能按图标或名称猜测。
 */
export function layoutEnemyStatusRows<
  T extends BuffTimelineSegment,
  E extends { startFrame: number; endFrame: number },
>(
  buffs: readonly T[],
  markers: readonly EnemyEffectMarker[],
  attachmentIds: ReadonlySet<string>,
  entities: readonly E[] = [],
) {
  const lanes = new Map<T, number>();
  const entityLanes = new Map<E, number>();
  const attachmentRow = 1;
  const physical: T[] = [];
  const abnormal: number[] = [];
  const ordinary: ({ start: number; end: number } & ({ run: T[] } | { entity: E }))[] = [];
  const slots = new Map<number, number>();
  // 物理和附着各占一行。法术异常从第三行开始，连续数值段始终共用一行。
  for (const run of groupBuffTimelineRuns(buffs)) {
    const first = run[0]!;
    const start = first.startFrame;
    let row: number;
    if (attachmentIds.has(first.buffId)) {
      row = attachmentRow;
      for (const part of run) slots.set(part.startFrame, 1);
    } else if (isPhysicalStatusRowBuff(first)) {
      row = 0;
      physical.push(first);
    } else {
      const end = run.reduce((last, b) => Math.max(last, b.durationEndFrame ?? b.endFrame), start);
      if (first.iconStyleInSquad !== 'SpellAbnormal') {
        ordinary.push({ start, end, run });
        continue;
      }
      row = 2 + reserveTimelineLane(abnormal, start, end);
    }
    for (const part of run) lanes.set(part, row);
  }
  // 普通状态与能力实体合排，详情即使没有法术异常也保留一行。
  const offset = 2 + Math.max(1, abnormal.length);
  const ends: number[] = [];
  for (const entity of entities)
    ordinary.push({ start: entity.startFrame, end: entity.endFrame, entity });
  for (const item of ordinary.sort((a, b) => a.start - b.start)) {
    const row = offset + reserveTimelineLane(ends, item.start, item.end);
    if ('entity' in item) entityLanes.set(item.entity, row);
    else for (const part of item.run) lanes.set(part, row);
  }
  // 附着起点先占一个图标位，瞬时标记横向错开，保留实际帧坐标。
  const markerPositions = markers.map(({ frame }) => {
    const slot = slots.get(frame) ?? 0;
    slots.set(frame, slot + 1);
    return { row: attachmentRow, slot };
  });
  // 同一目标、同一帧的物理异常只放一个图标；其他状态保留持续条和伤害归属。
  const hiddenIcons = new Set<T>();
  const representatives = new Map<string, T>();
  for (const buff of physical) {
    const key = `${buff.targetId}:${buff.startFrame}`;
    const previous = representatives.get(key);
    if (
      previous &&
      (physicalIconPriority[previous.buffId] ?? 0) >= (physicalIconPriority[buff.buffId] ?? 0)
    ) {
      hiddenIcons.add(buff);
      continue;
    }
    if (previous) hiddenIcons.add(previous);
    representatives.set(key, buff);
  }
  return {
    lanes,
    entityLanes,
    hiddenIcons,
    markerPositions,
    attachmentRow,
    rowCount: offset + ends.length,
  };
}

/** 将行号写入显示段，隐藏图标也要引用同一个显示段。 */
export function positionEnemyStatuses<T extends BuffTimelineSegment>(
  selected: readonly T[],
  layout: { lanes: ReadonlyMap<T, number>; hiddenIcons: ReadonlySet<T> },
  row: (lane: number) => number = lane => lane,
) {
  const segments = selected.map(buff => ({ ...buff, lane: row(layout.lanes.get(buff)!) }));
  const hiddenIcons = new Set(segments.filter((_, i) => layout.hiddenIcons.has(selected[i]!)));
  return { segments, hiddenIcons };
}

/** 总览只显示关键状态，沿用详情分区并压掉空行；普通 Buff 留在实例详情。 */
export function layoutEnemyOverviewStatuses<T extends BuffTimelineSegment>(
  buffs: readonly T[],
  attachmentIds: ReadonlySet<string>,
  markers: readonly EnemyEffectMarker[] = [],
) {
  const selected = buffs.filter(
    buff =>
      isEnemyTimelineBuffVisible(buff) &&
      (buff.buffId === COUNT_SHIELD_DISPLAY_ID ||
        isPhysicalStatusRowBuff(buff) ||
        attachmentIds.has(buff.buffId) ||
        buff.iconStyleInSquad === 'SpellAbnormal'),
  );
  const layout = layoutEnemyStatusRows(selected, markers, attachmentIds);
  const occupied = [
    ...new Set([...layout.lanes.values(), ...layout.markerPositions.map(position => position.row)]),
  ].sort((a, b) => a - b);
  return {
    ...positionEnemyStatuses(selected, layout, lane => occupied.indexOf(lane)),
    laneCount: occupied.length,
    attachmentRow: occupied.indexOf(layout.attachmentRow),
    markerPositions: layout.markerPositions.map(position => ({
      ...position,
      row: occupied.indexOf(position.row),
    })),
  };
}
