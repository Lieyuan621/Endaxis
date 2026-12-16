import { expect, it } from 'vitest';
import type { CompiledSkillProgram } from '../../../compiler/combatProgram';
import { CombatAttributeSet } from '../../attributes/combatAttributes';
import { CombatBuffContainer } from '../../buffs/combatBuffs';
import { CombatReceiptCollector } from '../../receipt/combatReceipt';
import { AbilitySystemRuntime } from '../../abilities/abilitySystemRuntime';
import { ActionBlackboard } from '../../actions/actionBlackboard';
import { BuffDefinitionOperationTarget } from '../../buffs/buffDefinitionOperationTarget';
import { CombatClock } from '../../time/combatClock';
import { bindOperatorHost, bindOperatorSkill } from '../operatorHost';
import { bindOperatorAbilitySystem } from '../operatorAbilitySystem';
import { SkillCooldown } from '../../skills/skillCooldown';
import { SkillRuntime, type CombatOperationExecutor } from '../../skills/skillRuntime';
import { TimedMarkerContainer } from '../../status/timedMarkers';
import { createOperatorCenterState } from '../../state/abilityState';

const program: CompiledSkillProgram = {
  operatorId: 'operator',
  skillGroupKey: 'battleSkill',
  skillId: 'skill',
  skillType: 'battleSkill',
  skillLevel: 1,
  timelineBlockFrames: 30,
  costs: [],
  initialBlackboard: {},
  timelineActions: [],
  cooldownFrames: 30,
  costFrame: 0,
};

function operations() {
  const executor: CombatOperationExecutor = {
    execute: () => true,
    evaluate: () => true,
  };
  return executor;
}

it('单个干员核心恢复保持黑板、标记、冷却、技能和能力系统的数据关系', () => {
  const clock = new CombatClock();
  const receipt = new CombatReceiptCollector();
  const blackboard = new ActionBlackboard({ phase: 2 });
  const buffs = new CombatBuffContainer('operator', new CombatAttributeSet<string>(), {
    entityBlackboard: blackboard,
  });
  const markers = new TimedMarkerContainer('operator', clock);
  markers.add('window', 1);
  const scaledClock = { time: 0 };
  markers.add('scaled-window', 1, scaledClock, 'globalScaled');
  const cooldown = new SkillCooldown(30, 0);

  const skill = new SkillRuntime(program, {
    clock,
    receipt,
    createOperations: operations,
    resources: null,
    allocateSkillCastId: () => 1,
    entityBlackboard: blackboard,
    cooldown,
    advancesCooldown: false,
  });
  const ability = new AbilitySystemRuntime({ skills: [skill] });
  const saved = structuredClone({
    blackboard: blackboard.runtimeState,
    ability: ability.runtimeState,
    center: createOperatorCenterState(),
    skills: new Map([['skill\u0000', skill.runtimeState]]),
    passives: new Map(),
    equipment: null,
    initializations: new Map(),
    upgradeEvents: null,
    comboConditions: new Map(),
    cooldowns: new Map([['skill', cooldown.runtimeState]]),
    timedMarkers: markers.runtimeState,
    buffs: buffs.runtimeState,
  });
  const restoredBuffs = new CombatBuffContainer(
    'operator',
    new CombatAttributeSet<string>(saved.buffs.attributes),
    {
      entityBlackboard: ActionBlackboard.bindRuntimeState(saved.blackboard),
      restoredState: saved.buffs,
    },
  );
  const operator = {
    operatorId: 'operator',
    skills: [program],
    skillCooldownPrograms: [{ ...program, nativeSkillType: 'attachSkill' as const }],
    buffRuntime: new BuffDefinitionOperationTarget(restoredBuffs, { get: () => undefined }),
  };
  const restoredClock = new CombatClock(structuredClone(clock.runtimeState));
  const restoredReceipt = new CombatReceiptCollector(receipt.history.snapshot());
  const restored = bindOperatorHost(operator, restoredClock, scaledClock, saved);
  const restoredSkill = bindOperatorSkill(
    restored,
    program,
    {
      clock: restoredClock,
      receipt: restoredReceipt,
      createOperations: operations,
      resources: null,
      allocateSkillCastId: () => 2,
    },
    { state: saved.skills.get('skill\u0000')!, resolveAttachedBuff: () => undefined },
  );
  const restoredAbility = bindOperatorAbilitySystem({
    operator: restored,
    state: saved.ability,
    skills: [restoredSkill],
    runtime: {},
  });

  expect(restored.timedMarkers.runtimeState).toBe(saved.timedMarkers);
  expect(restored.timedMarkers.has('scaled-window')).toBe(true);
  scaledClock.time = 2;
  expect(restored.timedMarkers.has('scaled-window')).toBe(false);
  expect(restored.timedMarkers.has('window')).toBe(true);
  expect(restored.cooldowns.get('skill')!.cooldown.runtimeState).toBe(saved.cooldowns.get('skill'));
  expect(restoredSkill.runtimeState).toBe(saved.skills.get('skill\u0000'));
  expect(restoredAbility.runtimeState).toBe(saved.ability);
  expect(restoredAbility.nativeSkillTypeForSkill('skill')).toBe('normalSkill');
  expect(restoredSkill.runtimeState.blackboard.entity).toBe(saved.blackboard);
});
