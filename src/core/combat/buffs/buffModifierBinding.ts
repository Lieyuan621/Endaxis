import type { ActionSequenceState } from '../state/actionState';
import type { BuffModifierDefinition, BuffModifierState } from '../state/foundationState';
import type { CombatBuff } from './combatBuffs';

export type CompiledModifier<
  Key extends string,
  D extends BuffModifierDefinition,
  Condition,
> = Pick<D, 'enabledSide' | 'processors'> & {
  readonly createCondition?: (buff: CombatBuff<Key>, state?: ActionSequenceState) => Condition;
};

export interface BoundModifier<D extends BuffModifierDefinition, Condition> {
  readonly runtimeState: BuffModifierState<D>;
  readonly condition: Condition | undefined;
}

/** 新建修正器时只保存数据字段。恢复时，计算和回执都读取原状态中的定义与黑板。 */
export function bindBuffModifiers<
  Key extends string,
  D extends BuffModifierDefinition,
  Condition extends { readonly runtimeState: ActionSequenceState },
>(
  buff: CombatBuff<Key>,
  definitions: readonly CompiledModifier<Key, D, Condition>[] | undefined,
  restored: readonly BuffModifierState<D>[] | undefined,
): BoundModifier<D, Condition>[] {
  if (!definitions?.length) return [];
  const ownerId = buff.owner.ownerId;
  const buffId = buff.definition.id;
  const blackboard = buff.blackboard.runtimeState;
  return definitions.map(({ enabledSide, processors, createCondition }, index) => {
    const saved = restored?.[index];
    if (
      saved &&
      (saved.ownerId !== ownerId ||
        saved.numberSource.buffId !== buffId ||
        saved.numberSource.blackboard !== blackboard)
    )
      throw new Error(`restored Buff '${buffId}' modifier does not match its owner or blackboard`);
    const condition = createCondition?.(buff, saved?.condition ?? undefined);
    const state = condition?.runtimeState ?? null;
    if (saved && saved.condition !== state)
      throw new Error(
        `restored Buff '${buffId}' modifier condition is not bound to its saved state`,
      );
    return {
      runtimeState: saved ?? {
        ownerId,
        definition: { enabledSide, processors },
        numberSource: { buffId, blackboard },
        condition: state,
      },
      condition,
    };
  });
}
