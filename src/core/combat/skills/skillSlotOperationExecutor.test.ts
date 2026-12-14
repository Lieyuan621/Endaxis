import { createOperationData } from '../actions/operationStepData';
import { describe, expect, it, vi } from 'vitest';
import type { ResolvedCombatOperationStep } from '../../compiler/combatProgram';
import { SkillSlotOperationExecutor } from './skillSlotOperationExecutor';
import { ActionBlackboard } from '../actions/actionBlackboard';

describe('SkillSlotOperationExecutor', () => {
  it('步态约束按动作宿主登记，恢复后的句柄只撤销一次', () => {
    const finish = vi.fn();
    const register = vi.fn(() => 7);
    const executor = new SkillSlotOperationExecutor({
      changeSkillSlot: vi.fn(),
      registerMovementGait: register,
      finishMovementGait: finish,
    });
    const step = {
      kind: 'limitMovementGait' as const,
      parameters: { min: 'Walk' as const, max: 'Run' as const },
    };
    const context = {
      blackboard: new ActionBlackboard(),
      actionOwnerId: 'buff-host',
    };
    const data = createOperationData(step);
    executor.execute(step, context, data);
    expect(register).toHaveBeenCalledWith('buff-host', { min: 'Walk', max: 'Run' });
    const restored = structuredClone(data);
    const restoredExecutor = new SkillSlotOperationExecutor({
      changeSkillSlot: vi.fn(),
      finishMovementGait: finish,
    });
    restoredExecutor.end(step, context, restored);
    restoredExecutor.end(step, context, restored);
    expect(finish.mock.calls).toEqual([['buff-host', 7]]);
  });
  it.each(['buff', 'skill'] as const)('%s 普攻映射只撤销自己的句柄，重复结束无副作用', priority => {
    const finish = vi.fn();
    const register = vi.fn().mockReturnValueOnce(3).mockReturnValueOnce(4);
    const clearOffsetTargetSkillId = vi.fn();
    const context = {
      blackboard: new ActionBlackboard(),

      ...(priority === 'skill'
        ? { registerSkillBasicAttackMapping: register, finishSkillBasicAttackMapping: finish }
        : {}),
    };
    const executor = new SkillSlotOperationExecutor({
      changeSkillSlot: vi.fn(),
      clearOffsetTargetSkillId,
      ...(priority === 'buff'
        ? { overrideBasicAttackMapping: register, finishBasicAttackMapping: finish }
        : {}),
    });
    const step: ResolvedCombatOperationStep = {
      kind: 'overrideBasicAttackMapping',
      parameters: {
        skillIds: ['native.heavy', 'native.heavy.next'],
        cacheTimeSeconds: { kind: 'constant', value: 0 },
        cacheEndByAction: false,
        clearOffsetTargetSkillIdOnEnd: true,
        ...(priority === 'skill' ? { priority } : {}),
      },
    };
    const data = createOperationData(step);
    executor.execute(step, context, data);
    expect(register.mock.calls).toEqual([
      [{ skillId: 'native.heavy', cacheTimeSeconds: 0, cacheEndByAction: false }],
      [{ skillId: 'native.heavy.next', cacheTimeSeconds: 0, cacheEndByAction: false }],
    ]);
    executor.end(step, context, data);
    executor.end(step, context, data);
    expect(finish.mock.calls).toEqual([[3], [4]]);
    expect(clearOffsetTargetSkillId).toHaveBeenCalledOnce();
  });
  it('changes future slot resolution without delegating the operation', () => {
    const changeSkillSlot = vi.fn();
    const executor = new SkillSlotOperationExecutor({ changeSkillSlot });
    const step: ResolvedCombatOperationStep = {
      kind: 'changeSkillSlot',
      parameters: { skillSlotKey: 'ultimate', targetSkillKey: 'arcana' },
    };

    expect(executor.execute(step)).toBe(true);
    expect(changeSkillSlot).toHaveBeenCalledWith('ultimate', 'arcana', false, undefined);
  });

  it('forwards native cooldown inheritance and the replacement input cache', () => {
    const changeSkillSlot = vi.fn();
    const executor = new SkillSlotOperationExecutor({
      changeSkillSlot,
    });

    executor.execute({
      kind: 'changeSkillSlot',
      parameters: {
        skillSlotKey: 'battleSkill',
        targetSkillKey: 'battleSkillEnd',
        inheritOriginSkillCooldownProgress: true,
        cacheTimeSeconds: 0.5,
      },
    });

    expect(changeSkillSlot).toHaveBeenCalledWith('battleSkill', 'battleSkillEnd', true, 0.5);
  });

  it('keeps an infinite native replacement handle alive when its action ends', () => {
    const finish = vi.fn();
    const replaceSkillSlot = vi.fn(() => 2);
    const context = {
      blackboard: new ActionBlackboard(),
    };
    const executor = new SkillSlotOperationExecutor({
      changeSkillSlot: vi.fn(),
      replaceSkillSlot,
      finishSkillSlotReplacement: finish,
    });
    const step: ResolvedCombatOperationStep = {
      kind: 'changeSkillSlot',
      parameters: {
        skillSlotKey: 'comboSkill',
        targetSkillKey: 'comboSkill3',
        lifetime: 'infinite',
      },
    };

    const data = createOperationData(step);
    expect(executor.execute(step, context, data)).toBe(true);
    executor.end(step, context, data);

    expect(replaceSkillSlot).toHaveBeenCalledWith({
      skillSlotKey: 'comboSkill',
      targetSkillKey: 'comboSkill3',
      inheritOriginSkillCooldownProgress: false,
    });
    expect(finish).not.toHaveBeenCalled();
  });

  it('reverts a FinishByAction replacement exactly when its action ends', () => {
    const finish = vi.fn();
    const context = {
      blackboard: new ActionBlackboard(),
    };
    const executor = new SkillSlotOperationExecutor({
      changeSkillSlot: vi.fn(),
      replaceSkillSlot: () => 3,
      finishSkillSlotReplacement: finish,
    });
    const step: ResolvedCombatOperationStep = {
      kind: 'changeSkillSlot',
      parameters: {
        skillSlotKey: 'battleSkill',
        targetSkillKey: 'battleSkillEnd',
        revertedSkillKey: 'battleSkill',
        inheritOriginSkillCooldownProgress: true,
        lifetime: 'finishByAction',
      },
    };

    const data = createOperationData(step);
    executor.execute(step, context, data);
    executor.end(step, context, data);
    executor.end(step, context, data);

    expect(finish).toHaveBeenCalledWith('battleSkill', 3);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('activates a player-action mode for the action lifetime and restores it once', () => {
    const finish = vi.fn();
    const activatePlayerActionMode = vi.fn(() => 7);
    const context = {
      blackboard: new ActionBlackboard(),
    };
    const executor = new SkillSlotOperationExecutor({
      changeSkillSlot: vi.fn(),
      activatePlayerActionMode,
      finishPlayerActionMode: finish,
    });
    const step: ResolvedCombatOperationStep = {
      kind: 'changePlayerActionMode',
      parameters: { modeId: 'ultimateMode', lifetime: 'finishByAction' },
    };

    const data = createOperationData(step);
    expect(executor.execute(step, context, data)).toBe(true);
    executor.end(step, context, data);
    executor.end(step, context, data);

    expect(activatePlayerActionMode).toHaveBeenCalledWith('ultimateMode');
    expect(finish).toHaveBeenCalledWith(7);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('applies a native SkillType mutation immediately without changing a slot', () => {
    const changeNativeSkillType = vi.fn();
    const changeSkillSlot = vi.fn();
    const executor = new SkillSlotOperationExecutor({
      changeSkillSlot,
      changeNativeSkillType,
    });

    expect(
      executor.execute({
        kind: 'changeNativeSkillType',
        parameters: { targetSkillKey: 'ultimateEnd', nativeSkillType: 'attachSkill' },
      }),
    ).toBe(true);
    expect(changeNativeSkillType).toHaveBeenCalledWith('ultimateEnd', 'attachSkill');
    expect(changeSkillSlot).not.toHaveBeenCalled();
  });

  it('把负的连续 Dash 上限转成原生无限值，并在动作结束时清除', () => {
    const setMultiDashLimit = vi.fn();
    const context = {
      blackboard: new ActionBlackboard(),
    };
    const executor = new SkillSlotOperationExecutor({
      changeSkillSlot: vi.fn(),
      setMultiDashLimit,
    });
    const step: ResolvedCombatOperationStep = {
      kind: 'overrideMultiDashLimit',
      parameters: { dashCount: { kind: 'constant', value: -1 } },
    };

    const data = createOperationData(step);
    expect(executor.execute(step, context, data)).toBe(true);
    expect(setMultiDashLimit).toHaveBeenLastCalledWith(0x7fffffff);
    executor.end(step, context, data);
    executor.end(step, context, data);
    expect(setMultiDashLimit).toHaveBeenLastCalledWith(null);
    expect(setMultiDashLimit).toHaveBeenCalledTimes(2);
  });
});
