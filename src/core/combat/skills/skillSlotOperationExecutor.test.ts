import { createOperationData } from '../actions/operationStepData';
import { describe, expect, it, vi } from 'vitest';
import type { ResolvedCombatOperationStep } from '../../compiler/combatProgram';
import { SkillSlotOperationExecutor } from './skillSlotOperationExecutor';
import { createAbilitySystemState } from '../state/abilityState';
import { createSkillSlotExecutor, slotOwner } from './skillSlotTestFixture';
import { ActionBlackboard } from '../actions/actionBlackboard';

describe('SkillSlotOperationExecutor', () => {
  it('步态约束按宿主累计，恢复后只移除本次动作的生效次数', () => {
    const step = {
      kind: 'limitMovementGait' as const,
      parameters: { min: 'Walk' as const, max: 'Run' as const },
    };
    const context = { blackboard: new ActionBlackboard(), actionOwnerId: 'buff-host' };
    const owner = {
      movementGaitActionCount: 0,
      skillMovementGaitLimit: null,
      comboOffsetTargetSkillKey: null,
      overrideMultiDashLimit: null,
    };
    const movementGaitState = vi.fn(() => slotOwner({ runtimeState: owner }));
    const executor = new SkillSlotOperationExecutor(movementGaitState);
    const first = createOperationData(step);
    const second = createOperationData(step);
    executor.execute(step, context, first);
    executor.execute(step, context, first);
    executor.execute(step, context, second);
    expect(movementGaitState).toHaveBeenCalledWith('buff-host');
    expect(owner).toMatchObject({
      movementGaitActionCount: 3,
      skillMovementGaitLimit: step.parameters,
    });
    const saved = structuredClone({ owner, first, second });
    const restored = new SkillSlotOperationExecutor(id => {
      expect(id).toBe('buff-host');
      return slotOwner({ runtimeState: saved.owner });
    });
    restored.end(step, context, saved.first);
    restored.end(step, context, saved.first);
    expect(saved.owner).toMatchObject({
      movementGaitActionCount: 1,
      skillMovementGaitLimit: step.parameters,
    });
    restored.end(step, context, saved.second);
    expect(saved.owner).toMatchObject({ movementGaitActionCount: 0, skillMovementGaitLimit: null });
    expect(owner.movementGaitActionCount).toBe(3);
  });

  it('模式重新登记时先释放旧编号，结束回调重入时不重复释放', () => {
    const step = {
      kind: 'changePlayerActionMode',
      parameters: { modeId: 'mode', lifetime: 'finishByAction' },
    } as const;
    const state = createOperationData(step);
    let next = 0;
    const ended: number[] = [];
    const executor = createSkillSlotExecutor({
      activatePlayerActionMode: () => next++,
      finishPlayerActionModeActivation: id => {
        ended.push(id);
        if (ended.length === 1) executor.end(step, undefined, state);
      },
    });
    executor.execute(step, undefined, state);
    executor.execute(step, undefined, state);
    expect(ended).toEqual([0]);
    executor.end(step, undefined, state);
    expect(ended).toEqual([0, 1]);
  });

  it.each(['buff', 'skill'] as const)('%s 普攻映射只撤销自己的句柄，重复结束无副作用', priority => {
    const finish = vi.fn();
    const register = vi.fn().mockReturnValueOnce(3).mockReturnValueOnce(4);
    const runtimeState = createAbilitySystemState();
    runtimeState.comboOffsetTargetSkillKey = 'old';
    const context = {
      blackboard: new ActionBlackboard(),

      ...(priority === 'skill'
        ? { registerSkillBasicAttackMapping: register, finishSkillBasicAttackMapping: finish }
        : {}),
    };
    const executor = createSkillSlotExecutor({
      runtimeState,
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
    expect(runtimeState.comboOffsetTargetSkillKey).toBe('old');
    executor.end(step, context, data);
    expect(runtimeState.comboOffsetTargetSkillKey).toBeNull();
    runtimeState.comboOffsetTargetSkillKey = 'new';
    executor.end(step, context, data);
    expect(finish.mock.calls).toEqual([[3], [4]]);
    expect(runtimeState.comboOffsetTargetSkillKey).toBe('new');
  });
  it('changes future slot resolution without delegating the operation', () => {
    const changeSkillSlot = vi.fn();
    const executor = createSkillSlotExecutor({ skillSlots: { change: changeSkillSlot } });
    const step: ResolvedCombatOperationStep = {
      kind: 'changeSkillSlot',
      parameters: { skillSlotKey: 'ultimate', targetSkillKey: 'arcana' },
    };

    expect(executor.execute(step)).toBe(true);
    expect(changeSkillSlot).toHaveBeenCalledWith('ultimate', 'arcana', false, undefined);
  });

  it('forwards native cooldown inheritance and the replacement input cache', () => {
    const changeSkillSlot = vi.fn();
    const executor = createSkillSlotExecutor({
      skillSlots: { change: changeSkillSlot },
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
    const executor = createSkillSlotExecutor({
      skillSlots: { replace: replaceSkillSlot, finish },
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
    const executor = createSkillSlotExecutor({
      skillSlots: { replace: () => 3, finish },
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
    const executor = createSkillSlotExecutor({
      activatePlayerActionMode,
      finishPlayerActionModeActivation: finish,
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
    const executor = createSkillSlotExecutor({
      skillSlots: { change: changeSkillSlot },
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
    const runtimeState = createAbilitySystemState();
    const context = {
      blackboard: new ActionBlackboard(),
    };
    const executor = createSkillSlotExecutor({
      runtimeState,
    });
    const step: ResolvedCombatOperationStep = {
      kind: 'overrideMultiDashLimit',
      parameters: { dashCount: { kind: 'constant', value: -1 } },
    };

    const data = createOperationData(step);
    expect(executor.execute(step, context, data)).toBe(true);
    expect(runtimeState.overrideMultiDashLimit).toBe(0x7fffffff);
    executor.end(step, context, data);
    expect(runtimeState.overrideMultiDashLimit).toBeNull();
    runtimeState.overrideMultiDashLimit = 2;
    executor.end(step, context, data);
    expect(runtimeState.overrideMultiDashLimit).toBe(2);
  });
});
