import { defineActionParser } from './actionParser.ts';
import { requireBoolean } from './primitives.ts';
import { parseScalarSource } from './scalar.ts';

export type ChannelingCastingActionSource = ReturnType<typeof parseChannelingCastingActionSource>;

/**
 * 1.4.4 ChannelingCastingAction 只在施术者上持有三类输入限制句柄，并创建同寿命的
 * ChannelingCasting 标记 Buff。它没有目标、子动作、黑板输出或伤害载荷。
 */
export const parseChannelingCastingActionSource = defineActionParser('channelingCasting', {
  cantSwitchPosition: requireBoolean,
  cantSwitchToCenter: requireBoolean,
  duration: parseScalarSource,
  cantCastSkill: requireBoolean,
});
