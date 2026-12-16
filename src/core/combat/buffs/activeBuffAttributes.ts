import type { BuffContainerState, BuffInstanceState } from '../state/instanceState';
import {
  ATTRIBUTE_MODIFIER_IDENTITY,
  ATTRIBUTE_MODIFIER_SLOTS,
  type AttributeModifierSlot,
} from '../attributes/combatAttributes';

/** 属性面板和伤害详情都按 Buff 的发布顺序读取，只列出当前仍登记在属性集中的修正。 */
export function mapActiveBuffAttributes<Key extends string, T>(
  state: BuffContainerState<Key>,
  project: (
    buff: BuffInstanceState<Key>,
    attribute: Key,
    slot: AttributeModifierSlot,
    value: number,
  ) => T,
): T[] {
  const active = state.attributes.modifiersByAttribute;
  if (!active.size) return [];
  const result: T[] = [];
  for (const id of state.memberIds) {
    const buff = state.instances.get(id)!;
    for (const modifier of buff.attributes.modifiers) {
      if (!active.get(modifier.attribute)?.includes(modifier)) continue;
      for (const slot of ATTRIBUTE_MODIFIER_SLOTS) {
        const value = modifier.values[slot];
        if (value !== ATTRIBUTE_MODIFIER_IDENTITY[slot])
          result.push(project(buff, modifier.attribute, slot, value));
      }
    }
  }
  return result;
}
