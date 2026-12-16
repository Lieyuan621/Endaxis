import type {
  BuffDuration,
  BuffMaxStackCount,
  BuffTriggerCount,
} from '../../../../packages/game-data-contract/src/buffs';
import type { ActionBlackboard } from '../actions/actionBlackboard';
import type { CombatBuffDefinition } from './combatBuffs';

export function resolveOptionalBuffNumber(
  buffId: string,
  field: string,
  configured: BuffDuration | undefined,
  blackboard: ActionBlackboard,
): number | null {
  if (configured === undefined) return null;
  if (typeof configured === 'number') return configured;
  const value = blackboard.getNumber(configured.blackboardKey);
  if (value === undefined) {
    throw new Error(
      `buff '${buffId}' ${field} blackboard key '${configured.blackboardKey}' is missing or not numeric`,
    );
  }
  return value;
}

/** 生命周期与叠层只接受可精确表示的计数。负数含义由具体的计数器决定。 */
export function resolveBuffCount(
  buffId: string,
  field: 'max stack count' | 'trigger count',
  configured: BuffMaxStackCount | BuffTriggerCount | undefined,
  blackboard: ActionBlackboard,
): number {
  const count = resolveOptionalBuffNumber(buffId, field, configured, blackboard) ?? 0;
  if (!Number.isSafeInteger(count))
    throw new RangeError(`buff ${field} must resolve to a safe integer`);
  return count;
}

export function resolveBuffDuration<Key extends string>(
  definition: CombatBuffDefinition<Key>,
  blackboard: ActionBlackboard,
): number | null {
  const value = resolveOptionalBuffNumber(
    definition.id,
    'duration',
    definition.durationSeconds,
    blackboard,
  );
  if (value === null) return null;
  if (!Number.isFinite(value))
    throw new RangeError('buff duration must resolve to a finite number');
  // 原生 Buff.Reset 将求值后小于 -1e-5f 的寿命转为 Infinity；零与阈值本身仍有限。
  // 比较发生在 double→float 之后，不能把所有非正值一概当成无限。
  if (Math.fround(value) < Math.fround(-0.00001)) return null;
  return value;
}

export function resolveBuffPriority<Key extends string>(
  definition: CombatBuffDefinition<Key>,
  blackboard: ActionBlackboard,
): number {
  if (
    definition.stackingType !== 'highPriority' &&
    definition.stackingType !== 'highPriorityWithMaxStack'
  )
    return 0;
  const { priority, id } = definition;
  const value = resolveOptionalBuffNumber(id, 'priority', priority, blackboard) ?? 0;
  if (!Number.isFinite(value))
    throw new RangeError('buff priority must resolve to a finite number');
  return typeof priority === 'object' && priority.negate ? -value : value;
}
