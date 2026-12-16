import { createOperationData } from '../actions/operationStepData';
/** 验证替换登记与真实冷却账本共同恢复，覆盖旧编号失效和分支独立推进。 */
import { describe, expect, it } from 'vitest';
import { createAbilitySystemState } from '../state/abilityState';
import { AbilitySkillSlots } from '../abilities/abilitySkillSlots';
import { SkillSlotOperationExecutor } from '../skills/skillSlotOperationExecutor';
import { SkillCooldown } from '../skills/skillCooldown';
import { slotOwner } from '../skills/skillSlotTestFixture';
import { ActionBlackboard } from '../actions/actionBlackboard';
import type { ResolvedCombatOperationStep } from '../../compiler/combatProgram';
import { numberInput } from '../../../test/compiledGraphInputs';

describe('技能槽替换恢复', () => {
  it('限时替换在执行时读取时长，动作结束后继续计时，切面分支独立撤销', () => {
    const state = createAbilitySystemState();
    const groups = [
      {
        key: 'battle',
        baseSkillKey: 'base',
        input: 'battleSkill' as const,
        replacementSkillKeys: ['second'],
      },
    ];
    state.nativeSkillTypeBySkillId.set('base', 'normalSkill');
    state.nativeSkillTypeBySkillId.set('second', 'attachSkill');
    const slots = new AbilitySkillSlots(state, groups, false);
    const executor = new SkillSlotOperationExecutor(() => ({
      ...slotOwner(),
      skillSlots: slots,
      runtimeState: state,
    }));
    const step: ResolvedCombatOperationStep = {
      kind: 'changeSkillSlot',
      parameters: {
        skillSlotKey: 'battle',
        targetSkillKey: 'second',
        lifetime: 'specificTime',
        durationSeconds: numberInput({ kind: 'blackboard', key: 'duration' }),
      },
    };
    const context = {
      blackboard: new ActionBlackboard({ duration: 1 }),
    };
    const data = createOperationData(step);
    executor.execute(step, context, data);
    executor.end(step, context, data);
    context.blackboard.assign({ duration: 99 });
    slots.advance(0.25);
    expect(slots.require('battle').currentSkillKey).toBe('second');
    const saved = structuredClone(state);
    slots.advance(0);
    slots.advance(0.75);
    expect(slots.require('battle').currentSkillKey).toBe('base');
    expect(state.skillSlotReplacements.size).toBe(0);
    expect(saved.skillSlotReplacements.get('battle')?.remainingSeconds).toBe(0.75);
    const restored = new AbilitySkillSlots(saved, groups, true);
    restored.advance(0.75);
    expect(restored.require('battle').currentSkillKey).toBe('base');
  });
  it('撤销使用当前分支的冷却进度，旧编号不能撤销后来安装的替换', () => {
    const state = createAbilitySystemState();
    const groups = [
      {
        key: 'battle',
        baseSkillKey: 'base',
        input: 'battleSkill' as const,
        replacementSkillKeys: ['first', 'second'],
      },
    ];
    const cooldowns = new Map(
      ['base', 'first', 'second'].map(key => [key, new SkillCooldown(100, 0)]),
    );
    cooldowns.get('base')!.setProgress(0.25);
    for (const key of cooldowns.keys()) state.nativeSkillTypeBySkillId.set(key, 'normalSkill');
    const bind = (data: typeof state, ledgers: typeof cooldowns) =>
      new AbilitySkillSlots(
        data,
        groups,
        data !== state,
        ({ targetSkillKey, previousSkillKey, inheritOriginSkillCooldownProgress }) => {
          if (inheritOriginSkillCooldownProgress)
            ledgers
              .get(targetSkillKey)!
              .setProgress(ledgers.get(previousSkillKey)!.snapshot.progress);
        },
      );
    const host = bind(state, cooldowns);
    const first = host.replace({
      skillSlotKey: 'battle',
      targetSkillKey: 'first',
      inheritOriginSkillCooldownProgress: true,
    });
    const saved = structuredClone({
      ability: state,
      cooldowns: new Map([...cooldowns].map(([key, value]) => [key, value.runtimeState])),
    });
    const restoredCooldowns = new Map(
      [...saved.cooldowns].map(([key, value]) => [
        key,
        new SkillCooldown(100, 0, undefined, value),
      ]),
    );
    const restoredHost = bind(saved.ability, restoredCooldowns);
    restoredCooldowns.get('first')!.setProgress(0.75);
    const second = restoredHost.replace({
      skillSlotKey: 'battle',
      targetSkillKey: 'second',
      inheritOriginSkillCooldownProgress: true,
    });
    expect(saved.ability.skillSlotReplacements.get('battle')!.revertedSkillKey).toBe('base');
    expect(restoredCooldowns.get('second')!.snapshot.progress).toBeCloseTo(0.75);
    restoredHost.finish('battle', first);
    expect(saved.ability.skillSlotGroups.get('battle')!.currentSkillKey).toBe('second');
    restoredCooldowns.get('second')!.setProgress(0.9);
    restoredHost.finish('battle', second);
    restoredHost.finish('battle', second);
    expect(saved.ability.skillSlotGroups.get('battle')!.currentSkillKey).toBe('base');
    expect(restoredCooldowns.get('base')!.snapshot.progress).toBeCloseTo(0.9);
    expect(state.skillSlotGroups.get('battle')!.currentSkillKey).toBe('first');
    expect(cooldowns.get('base')!.snapshot.progress).toBeCloseTo(0.25);
    expect(state.skillSlotReplacements.has('battle')).toBe(true);
  });

  it('冷却无法继承时，同时回滚当前槽位、预输入时间和目标技能类型', () => {
    const state = createAbilitySystemState();
    const groups = [
      {
        key: 'combo',
        baseSkillKey: 'a',
        input: 'comboSkill' as const,
        replacementSkillKeys: ['b'],
      },
    ];
    state.nativeSkillTypeBySkillId.set('a', 'comboSkill');
    state.nativeSkillTypeBySkillId.set('b', 'attachSkill');
    const slots = new AbilitySkillSlots(state, groups, false, () => {
      throw new Error('missing cooldown');
    });
    slots.require('combo').cacheTimeSeconds = 0.5;
    const snapshot = structuredClone(state);
    expect(() => slots.change('combo', 'b', true, 0.1)).toThrow('missing cooldown');
    expect(state).toEqual(snapshot);
  });
});
