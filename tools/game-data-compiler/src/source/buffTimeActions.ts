import { defineActionParser } from './actionParser.ts';
import { requireBoolean } from './primitives.ts';

export type BuffTimePauseActionSource = ReturnType<typeof parseBuffTimePauseActionSource>;

/**
 * PauseBuffTime 只切换当前执行 Buff 实例的暂停状态；它没有目标选择或持续时间参数。
 * Buff 暂停计时的宿主约束由投影层验证。
 */
export const parseBuffTimePauseActionSource = defineActionParser('buffTimePause', {
  paused: ['isPaused', requireBoolean],
});
