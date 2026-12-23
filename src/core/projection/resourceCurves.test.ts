import { describe, expect, it } from 'vitest';
import type { CombatResourceSnapshot } from '../combat/resources/combatResources';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import { projectResourceCurvesFromReceipt as curvesOf } from './resourceCurves';

function snapshot(): CombatResourceSnapshot {
  return {
    sp: 100,
    maxSp: 300,
    returnedSp: 0,
    sharedSpGain: { baseGainEfficiency: 1 },
    spRecovery: { valuePerSecond: 10, pauseDuration: 1, pauseRemaining: 0 },
    ultimateEnergySystemUnlocked: true,
    squad: [
      {
        operatorId: 'perlica',
        ultimateEnergy: 20,
        maxUltimateEnergy: 100,
        ultimateEnergyGainMultiplier: 1,
        allowedUltimateEnergyRecoveryTags: null,
      },
    ],
    normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
  };
}

const sp: CombatReceiptEntry = {
  event: 'SpChanged',
  frame: 10,
  time: 1 / 3,
  sequence: 4,
  data: {
    recipient: 'team',
    baseValue: -30,
    requestedValue: -30,
    actualValue: -30,
    previousValue: 100,
    currentValue: 70,
  },
};
const energy: CombatReceiptEntry = {
  event: 'UltimateEnergyChanged',
  frame: 12,
  time: 0.4,
  sequence: 6,
  sourceId: 'other',
  targetId: 'perlica',
  data: {
    recipient: 'operator',
    applied: false,
    baseValue: 10,
    requestedValue: 10,
    actualValue: 0,
    previousValue: 20,
    currentValue: 20,
  },
};

describe('projectResourceCurvesFromReceipt', () => {
  it('保留同帧技力扣费和回复、自动回复来源及未生效的终结技能量记录', () => {
    const curves = curvesOf(snapshot(), [
      sp,
      {
        ...sp,
        sequence: 5,
        data: {
          recipient: 'team',
          source: 'autoRecovery',
          baseValue: 10,
          requestedValue: 10,
          actualValue: 10,
          previousValue: 70,
          currentValue: 80,
        },
      },
      energy,
      { ...energy, sequence: 7, event: 'EnergyRecoveryRejected' },
    ]);
    expect(curves.sp.points).toEqual([
      { frame: 0, time: 0, sequence: null, value: 100 },
      { frame: 10, time: 1 / 3, sequence: 4, value: 70 },
      { frame: 10, time: 1 / 3, sequence: 5, value: 80, source: 'autoRecovery' },
    ]);
    expect(curves.ultimateEnergy[0]!.points).toEqual([
      { frame: 0, time: 0, sequence: null, value: 20 },
      { frame: 12, time: 0.4, sequence: 6, value: 20 },
    ]);
  });

  it('拒绝与初始快照不连续、接收者未知或顺序倒置的资源变化', () => {
    expect(() =>
      curvesOf(snapshot(), [{ ...energy, data: { ...energy.data, previousValue: 0 } }]),
    ).toThrow('is discontinuous');
    expect(() => curvesOf(snapshot(), [{ ...energy, targetId: 'unknown' }])).toThrow(
      "targets unknown operator 'unknown'",
    );
    expect(() => curvesOf(snapshot(), [sp, { ...energy, frame: 9 }])).toThrow('precedes frame');
    expect(() => curvesOf(snapshot(), [sp, { ...energy, sequence: sp.sequence }])).toThrow(
      'not strictly increasing',
    );
  });
});
