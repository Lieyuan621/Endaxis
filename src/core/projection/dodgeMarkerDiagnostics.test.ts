import { describe, expect, it } from 'vitest';
import { CombatReceiptCollector } from '../combat/receipt/combatReceipt';
import { projectDodgeMarkerDiagnostics } from './dodgeMarkerDiagnostics';

describe('闪避标签结果投影', () => {
  it('执行、作者声明和原生技能启动分别显示，未知事实不冒充违规', () => {
    const receipt = new CombatReceiptCollector();
    const clock = { frame: 1, time: 1 / 30 };
    receipt.record({
      ...clock,
      sourceId: 'op',
      event: 'DashInputExecuted',
      data: {
        dodgeId: 'one',
        direction: 'forward',
        timingKnown: true,
        interruptedSkillId: 'attack1',
        interruptedCastId: 'cast-a1',
      },
    });
    receipt.record({
      ...clock,
      sourceId: 'op',
      event: 'DodgeInputPartiallySimulated',
      data: { dodgeId: 'one', missingDashTiming: true },
    });
    receipt.record({
      ...clock,
      sourceId: 'op',
      event: 'PerfectDodgeDeclared',
      data: { dodgeId: 'one' },
    });
    receipt.record({
      ...clock,
      sourceId: 'op',
      event: 'PerfectDodgeSkillStarted',
      data: { dodgeId: 'one' },
    });
    expect(projectDodgeMarkerDiagnostics(receipt.entries).get('one')).toEqual({
      status: 'unverified',
      messages: [
        { code: 'interruptedSkill', castId: 'cast-a1' },
        { code: 'missingDashTiming' },
        { code: 'perfectDodgeDeclared' },
        { code: 'perfectDodgeSkillStarted' },
      ],
    });
  });
  it('没有产生原生成功时显示原因，不误显示为已启动', () => {
    const receipt = new CombatReceiptCollector();
    receipt.record({
      frame: 40,
      time: 40 / 30,
      sourceId: 'op',
      event: 'PerfectDodgeDeclarationRejected',
      data: { dodgeId: 'expired', reason: 'nativeSuccessNotTriggered' },
    });
    expect(projectDodgeMarkerDiagnostics(receipt.entries).get('expired')).toEqual({
      status: 'warning',
      messages: [{ code: 'nativeSuccessNotTriggered' }],
    });
  });
});
