import type { PhysicalInflictionType } from '../../../packages/game-data-contract/src/primitives';
import {
  PHYSICAL_INFLICTION_BUFFS,
  PHYSICAL_NO_GUARD_BUFF,
} from '../combat/status/physicalInfliction';
import type { BuffTimelineSegment } from './buffTimelineViz';

export const physicalActions: ReadonlyMap<string, PhysicalInflictionType> = new Map([
  [PHYSICAL_INFLICTION_BUFFS.airborne, 'airborne'],
  [PHYSICAL_INFLICTION_BUFFS.knockDown, 'knockDown'],
  [PHYSICAL_INFLICTION_BUFFS.crush, 'crush'],
  ['buff_physical_do_fracture', 'fracture'],
]);

/** 物理异常和破防使用独立的状态行。 */
export function isPhysicalStatusRowBuff(buff: Pick<BuffTimelineSegment, 'buffId'>): boolean {
  return buff.buffId === PHYSICAL_NO_GUARD_BUFF || physicalActions.has(buff.buffId);
}

function shownInHeadBar(buff: BuffTimelineSegment): boolean {
  return !(buff.showInHeadBarCommon === false && buff.showInHeadBarAttached === false);
}

/** 普通状态遵循头顶栏配置。物理异常行有自己的图标和时间段。 */
export function isRegularEnemyTimelineBuff(buff: BuffTimelineSegment): boolean {
  return !isPhysicalStatusRowBuff(buff) && shownInHeadBar(buff);
}

export function isEnemyTimelineBuffVisible(buff: BuffTimelineSegment): boolean {
  return isPhysicalStatusRowBuff(buff) || shownInHeadBar(buff);
}
