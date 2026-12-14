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
  const runs = groupBuffTimelineRuns(buffs);
  const runByFirst = new Map(runs.map(run => [run[0]!, run]));
  const runEnd = (buff: T) =>
    Math.max(...runByFirst.get(buff)!.map(member => member.durationEndFrame ?? member.endFrame));
  const assignLane = (buff: T, lane: number) => {
    runByFirst.get(buff)!.forEach(member => {
      lanes.set(member, lane);
    });
  };
  const groups: T[][] = [[], [], [], []];
  for (const buff of runByFirst.keys()) {
    const group = attachmentIds.has(buff.buffId)
      ? 1
      : isPhysicalStatusRowBuff(buff)
        ? 0
        : buff.iconStyleInSquad === 'SpellAbnormal'
          ? 2
          : 3;
    groups[group]!.push(buff);
  }
  let offset = 0;
  let attachmentRow = 1;
  for (let group = 0; group < groups.length; group++) {
    if (group === 1) attachmentRow = offset;
    const ends: number[] = [];
    if (group === 3) {
      const items = [
        ...groups[group]!.map(buff => ({
          start: buff.startFrame,
          end: runEnd(buff),
          buff,
        })),
        ...entities.map(entity => ({ start: entity.startFrame, end: entity.endFrame, entity })),
      ].sort((a, b) => a.start - b.start);
      for (const item of items) {
        let lane = ends.findIndex(end => end <= item.start);
        if (lane < 0) lane = ends.length;
        ends[lane] = item.end;
        if ('buff' in item) assignLane(item.buff, offset + lane);
        else entityLanes.set(item.entity, offset + lane);
      }
      offset += ends.length;
      continue;
    }
    for (const buff of groups[group]!.sort((a, b) => a.startFrame - b.startFrame)) {
      // 物理异常与破防共用一行；单一附着槽也固定在同一行。
      let lane = group <= 1 ? 0 : ends.findIndex(end => end <= buff.startFrame);
      if (lane < 0) lane = ends.length;
      ends[lane] = runEnd(buff);
      assignLane(buff, offset + lane);
    }
    // 详情面板为物理、附着、异常分区各保留至少一行。
    offset += Math.max(group < 3 ? 1 : 0, ends.length);
  }
  // 同一分区同一时刻的瞬时图标横向错开，不增加垂直行。
  const slots = new Map<string, number>();
  // 持续段与瞬时回执是独立展示身份。先为同帧开始的段保留第一个图标位，
  // 只偏移瞬时图标；段起点、持续条终点和伤害入口仍使用真实帧坐标。
  for (const buff of buffs) {
    slots.set(`${lanes.get(buff)}:${buff.startFrame}`, 1);
  }
  const markerPositions = markers.map(marker => {
    const row = attachmentRow;
    const key = `${row}:${marker.frame}`;
    const slot = slots.get(key) ?? 0;
    slots.set(key, slot + 1);
    return { row, slot };
  });
  const iconSlots = new Map<T, number>();
  const hiddenIcons = new Set<T>();
  const physicalGroups = new Map<string, T[]>();
  for (const buff of groups[0]!) {
    const key = `${buff.targetId}:${buff.startFrame}`;
    const values = physicalGroups.get(key) ?? [];
    values.push(buff);
    physicalGroups.set(key, values);
  }
  // 同帧物理异常使用一个代表图标，隐藏同帧持续段的重复图标。
  // 回执投影保留全部真实 Buff 段，只在展示层选择代表图标；
  // 这样不会丢失伤害归属和详情数据，也不会把多个图标横向挤到时间轴末端之外。
  for (const values of physicalGroups.values()) {
    const representative = [...values].sort(
      (left, right) =>
        (physicalIconPriority[right.buffId] ?? 0) - (physicalIconPriority[left.buffId] ?? 0),
    )[0]!;
    for (const buff of values) {
      iconSlots.set(buff, 0);
      if (buff !== representative) hiddenIcons.add(buff);
    }
  }
  return {
    lanes,
    entityLanes,
    iconSlots,
    hiddenIcons,
    markerPositions,
    attachmentRow,
    rowCount: offset,
  };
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
  const segments = selected.map(buff => ({
    ...buff,
    lane: occupied.indexOf(layout.lanes.get(buff)!),
  }));
  const hiddenIcons = new Set(
    segments.filter((_, index) => layout.hiddenIcons.has(selected[index]!)),
  );
  return {
    segments,
    hiddenIcons,
    laneCount: occupied.length,
    attachmentRow: occupied.indexOf(layout.attachmentRow),
    markerPositions: layout.markerPositions.map(position => ({
      ...position,
      row: occupied.indexOf(position.row),
    })),
  };
}
