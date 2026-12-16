import { createAbilitySystemState } from '../state/abilityState';
import { SkillSlotOperationExecutor, type SkillSlotOwner } from './skillSlotOperationExecutor';

function unexpected(): never {
  throw new Error('unexpected skill slot operation');
}

type SlotFixture = Partial<Omit<SkillSlotOwner, 'skillSlots'>> & {
  skillSlots?: Partial<SkillSlotOwner['skillSlots']>;
};

export function slotOwner({ skillSlots, ...options }: SlotFixture = {}): SkillSlotOwner {
  return {
    runtimeState: createAbilitySystemState(),
    skillSlots: { change: unexpected, replace: unexpected, finish: unexpected, ...skillSlots },
    activatePlayerActionMode: unexpected,
    finishPlayerActionModeActivation: unexpected,
    overrideBasicAttackMapping: unexpected,
    finishBasicAttackMapping: unexpected,
    changeNativeSkillType: unexpected,
    ...options,
  };
}

export function createSkillSlotExecutor(options: SlotFixture) {
  const owner = slotOwner(options);
  return new SkillSlotOperationExecutor(() => owner);
}
