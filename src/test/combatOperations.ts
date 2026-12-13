import {
  bindCombatOperations,
  type CombatOperationHandlers,
  type CombatEffectHandlers,
} from '../core/combat/actions/combatOperationDispatch';
import type { CombatOperationExecutor } from '../core/combat/skills/skillRuntime';

const unexpected: CombatOperationExecutor = {
  execute(step) {
    throw new Error(`Unexpected test action: ${step.kind}`);
  },
  evaluate(condition) {
    throw new Error(`Unexpected test condition: ${condition.kind}`);
  },
};

export function testCombatEffects(
  execute: CombatOperationExecutor['execute'],
): CombatEffectHandlers {
  const probe = { execute };
  return { damage: probe, recovery: probe, infliction: probe, knockDown: probe };
}

/** 局部集成测试仍走正式分发，只装配被测模块。其余调用默认报错，也可交给探针记录。 */
export function testCombatOperations(
  handlers: Partial<CombatOperationHandlers>,
  probe: CombatOperationExecutor = unexpected,
): CombatOperationExecutor {
  return bindCombatOperations({
    damage: probe,
    recovery: probe,
    infliction: probe,
    knockDown: probe,
    abilityEntities: probe,
    enemyRank: probe,
    enemySuperArmor: probe,
    targets: probe,
    archery: probe,
    blackboard: probe,
    buffs: probe,
    globalBuffs: probe,
    customEvents: probe,
    events: probe,
    vitals: probe,
    resources: probe,
    passiveUi: probe,
    comboWindows: probe,
    countShieldUi: probe,
    hideUi: probe,
    control: probe,
    skillCastInheritance: probe,
    skillCasts: probe,
    cooldowns: probe,
    skillSlots: probe,
    timedMarkers: probe,
    entityTags: probe,
    timeDilation: probe,
    ...handlers,
  });
}
