import { describe, expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import { projectSkillDiagnostics } from './skillDiagnostics';

function receipt(
  sequence: number,
  event: string,
  overrides: Partial<CombatReceiptEntry> = {},
): CombatReceiptEntry {
  return {
    sequence,
    frame: 12,
    time: 0.4,
    event,
    sourceId: 'perlica',
    data: { skillId: 'battleSkill' },
    ...overrides,
  };
}

describe('技能开始', () => {
  it('同帧同技能的不同释放分别归并诊断和详情', () => {
    const first = { skillId: 'battleSkill', castId: 'first' };
    const second = { skillId: 'battleSkill', castId: 'second' };
    const diagnostics = projectSkillDiagnostics([
      receipt(0, 'SkillCostUnavailableAtStart', { data: first }),
      receipt(1, 'SkillInputResolvedToDifferentSkill', {
        data: { ...second, actualSkillId: 'replacement' },
      }),
      receipt(2, 'SkillCostUnavailableAtStart', { data: first }),
      receipt(3, 'SkillCostRejected', { data: second }),
      receipt(4, 'SkillCostRejected', { data: first }),
    ]);
    expect(diagnostics.availabilityDiagnostics).toMatchObject([
      { reasons: ['resourceUnavailable'], receiptSequences: [0, 2] },
      { reasons: ['skillInputMismatch'], receiptSequences: [1], actualSkillId: 'replacement' },
    ]);
    expect(diagnostics.availabilityDiagnostics[0]).not.toHaveProperty('actualSkillId');
    expect(diagnostics.executionDiagnostics.map(value => value.receiptSequences)).toEqual([
      [3],
      [4],
    ]);
  });

  it('关联重复及乱序序号时仍取输入中第一个事实，不跨过缺少详情的事实', () => {
    const diagnostics = projectSkillDiagnostics([
      receipt(9, 'SkillInputResolvedToDifferentSkill', {
        frame: 30,
        data: { skillId: 'other', actualSkillId: 'first' },
      }),
      receipt(2, 'SkillInputResolvedToDifferentSkill', {
        data: { skillId: 'battleSkill', actualSkillId: 'second' },
      }),
      receipt(9, 'SkillCostUnavailableAtStart'),
      receipt(2, 'SkillInputResolvedToDifferentSkill', {
        data: { skillId: 'battleSkill', actualSkillId: 'duplicate' },
      }),
      receipt(4, 'SkillInputResolutionUnknown'),
      receipt(4, 'SkillInputResolutionUnknown', {
        data: { skillId: 'battleSkill', reason: 'later detail' },
      }),
    ]).availabilityDiagnostics;
    expect(diagnostics[1]).toEqual({
      frame: 12,
      sourceId: 'perlica',
      skillId: 'battleSkill',
      reasons: ['skillInputMismatch', 'resourceUnavailable', 'skillInputUnknown'],
      receiptSequences: [2, 9, 2, 4, 4],
      actualSkillId: 'first',
    });
  });

  it('实际执行的技能仍显示闪避窗口未开放的原因', () => {
    expect(
      projectSkillDiagnostics([
        receipt(0, 'SkillInputBlockedByDashWindow'),
        receipt(1, 'SkillStarted'),
      ]).availabilityDiagnostics[0]?.reasons,
    ).toEqual(['attackDuringDashWindow']);
  });
  it('projects common tag blockers alongside other availability diagnostics', () => {
    expect(
      projectSkillDiagnostics([
        receipt(0, 'SkillInputBlockedByCommonTag', {
          data: {
            skillId: 'battleSkill',
            blocker: 'CantCastAnySkill',
            blockingTags: 'Status/Immobilized/Frozen',
          },
        }),
        receipt(1, 'SkillStarted'),
      ]).availabilityDiagnostics[0]?.tagBlockers,
    ).toEqual({ skillCommonTagUnavailable: ['Status/Immobilized/Frozen'] });
    expect(
      projectSkillDiagnostics([
        receipt(0, 'SkillInputBlockedByCommonTag'),
        receipt(1, 'SkillCostUnavailableAtStart'),
        receipt(2, 'SkillStarted'),
      ]).availabilityDiagnostics[0]?.reasons,
    ).toEqual(['skillCommonTagUnavailable', 'resourceUnavailable']);
    expect(
      projectSkillDiagnostics([receipt(0, 'SkillInputBlockedByTypeTag')]).availabilityDiagnostics[0]
        ?.reasons,
    ).toEqual(['skillTypeTagUnavailable']);
  });

  it('projects presentation input diagnostics without mistaking the presentation itself for a failure', () => {
    expect(
      projectSkillDiagnostics([
        receipt(0, 'UltimatePresentationChanged'),
        receipt(1, 'SkillInputBlockedByPresentation'),
        receipt(2, 'SkillStarted'),
      ]).availabilityDiagnostics,
    ).toEqual([
      {
        frame: 12,
        sourceId: 'perlica',
        skillId: 'battleSkill',
        reasons: ['skillInputDuringPresentation'],
        receiptSequences: [1],
      },
    ]);
  });

  it('归约同一技能开始位置上的资源与冷却事实', () => {
    const diagnostics = projectSkillDiagnostics([
      receipt(0, 'SkillCooldownUnavailableAtStart'),
      receipt(1, 'SkillCostUnavailableAtStart'),
      receipt(2, 'SkillStarted'),
    ]).availabilityDiagnostics;

    expect(diagnostics).toEqual([
      {
        frame: 12,
        sourceId: 'perlica',
        skillId: 'battleSkill',
        reasons: ['cooldownUnavailable', 'resourceUnavailable'],
        receiptSequences: [0, 1],
      },
    ]);
  });

  it('按帧、来源与技能分别定位，并保持首个事实顺序', () => {
    const diagnostics = projectSkillDiagnostics([
      receipt(4, 'SkillCostUnavailableAtStart', {
        frame: 20,
        sourceId: 'arcane',
        data: { skillId: 'ultimate' },
      }),
      receipt(5, 'SkillCooldownUnavailableAtStart'),
      receipt(6, 'SkillCostUnavailableAtStart'),
    ]).availabilityDiagnostics;

    expect(diagnostics).toEqual([
      {
        frame: 20,
        sourceId: 'arcane',
        skillId: 'ultimate',
        reasons: ['resourceUnavailable'],
        receiptSequences: [4],
      },
      {
        frame: 12,
        sourceId: 'perlica',
        skillId: 'battleSkill',
        reasons: ['cooldownUnavailable', 'resourceUnavailable'],
        receiptSequences: [5, 6],
      },
    ]);
  });

  it('重复事实只产生一个原因，同时保留全部回执序号', () => {
    const diagnostics = projectSkillDiagnostics([
      receipt(7, 'SkillCostUnavailableAtStart'),
      receipt(8, 'SkillCostUnavailableAtStart'),
    ]).availabilityDiagnostics;

    expect(diagnostics[0]).toMatchObject({
      reasons: ['resourceUnavailable'],
      receiptSequences: [7, 8],
    });
  });

  it('把玩家操作解析成其他技能记为当前技能块不可用', () => {
    expect(
      projectSkillDiagnostics([
        receipt(9, 'SkillInputResolvedToDifferentSkill', {
          data: { skillId: 'battleSkill', actualSkillId: 'battleSkillDuringUltimate' },
        }),
      ]).availabilityDiagnostics,
    ).toEqual([
      {
        frame: 12,
        sourceId: 'perlica',
        skillId: 'battleSkill',
        reasons: ['skillInputMismatch'],
        receiptSequences: [9],
        actualSkillId: 'battleSkillDuringUltimate',
      },
    ]);
  });

  it('保留操作路由与中断证据的具体解释', () => {
    expect(
      projectSkillDiagnostics([
        receipt(10, 'SkillInputResolutionUnknown', {
          data: { skillId: 'battleSkill', reason: 'conditional input route' },
        }),
        receipt(11, 'SkillInputCannotInterruptCurrentSkill', {
          data: {
            skillId: 'battleSkill',
            currentSkillId: 'basicAttack2',
            currentCastId: 'cast-a3',
          },
        }),
        receipt(12, 'SkillInputInterruptionUnknown', {
          data: { skillId: 'battleSkill', reason: 'missing interrupt boundary' },
        }),
      ]).availabilityDiagnostics,
    ).toEqual([
      {
        frame: 12,
        sourceId: 'perlica',
        skillId: 'battleSkill',
        reasons: ['skillInputUnknown', 'skillInterruptUnavailable', 'skillInterruptUnknown'],
        receiptSequences: [10, 11, 12],
        inputResolutionDetail: 'conditional input route',
        currentSkillId: 'basicAttack2',
        currentCastId: 'cast-a3',
        interruptionDetail: 'missing interrupt boundary',
      },
    ]);
  });

  it('拒绝无法定位到动作的可用性事实', () => {
    expect(
      () =>
        projectSkillDiagnostics([
          receipt(10, 'SkillCostUnavailableAtStart', { sourceId: undefined }),
        ]).availabilityDiagnostics,
    ).toThrow("receipt 10 'SkillCostUnavailableAtStart' has no sourceId");

    expect(
      () =>
        projectSkillDiagnostics([
          receipt(11, 'SkillCooldownUnavailableAtStart', { data: undefined }),
        ]).availabilityDiagnostics,
    ).toThrow("receipt 11 'SkillCooldownUnavailableAtStart' has no skillId");
  });
});

describe('技能扣费', () => {
  it.each(['SkillCostRejected', 'SkillCostUnavailableAtPayment'])(
    '费用帧资源不足投影为执行期原因：%s',
    event => {
      expect(
        projectSkillDiagnostics([
          receipt(0, 'SkillCostUnavailableAtStart', { frame: 12 }),
          receipt(1, 'SkillStarted', { frame: 12 }),
          receipt(2, event, { frame: 18 }),
        ]).executionDiagnostics,
      ).toEqual([
        {
          frame: 18,
          sourceId: 'perlica',
          skillId: 'battleSkill',
          reasons: ['costPaymentRejected'],
          receiptSequences: [2],
        },
      ]);
    },
  );

  it('按帧、来源和技能分别定位，并保持首个事实顺序', () => {
    expect(
      projectSkillDiagnostics([
        receipt(3, 'SkillCostRejected', {
          frame: 30,
          sourceId: 'arcane',
          data: { skillId: 'ultimate' },
        }),
        receipt(4, 'SkillCostRejected'),
      ]).executionDiagnostics,
    ).toEqual([
      {
        frame: 30,
        sourceId: 'arcane',
        skillId: 'ultimate',
        reasons: ['costPaymentRejected'],
        receiptSequences: [3],
      },
      {
        frame: 12,
        sourceId: 'perlica',
        skillId: 'battleSkill',
        reasons: ['costPaymentRejected'],
        receiptSequences: [4],
      },
    ]);
  });

  it('合并同一执行位置的重复事实并保留全部回执序号', () => {
    expect(
      projectSkillDiagnostics([receipt(5, 'SkillCostRejected'), receipt(6, 'SkillCostRejected')])
        .executionDiagnostics,
    ).toEqual([
      {
        frame: 12,
        sourceId: 'perlica',
        skillId: 'battleSkill',
        reasons: ['costPaymentRejected'],
        receiptSequences: [5, 6],
      },
    ]);
  });

  it('拒绝无法定位到动作的执行期事实', () => {
    expect(
      () =>
        projectSkillDiagnostics([receipt(7, 'SkillCostRejected', { sourceId: undefined })])
          .executionDiagnostics,
    ).toThrow("receipt 7 'SkillCostRejected' has no sourceId");

    expect(
      () =>
        projectSkillDiagnostics([receipt(8, 'SkillCostRejected', { data: undefined })])
          .executionDiagnostics,
    ).toThrow("receipt 8 'SkillCostRejected' has no skillId");
  });
});

describe('连携窗口', () => {
  it('只隐藏无法模拟触发来源的缺失窗口，不隐藏顺序和阶段错误', () => {
    for (const reason of ['windowMissing', 'releaseOrderMismatch', 'skillStageMismatch']) {
      const entries: CombatReceiptEntry[] = [
        {
          sequence: 1,
          frame: 0,
          time: 0,
          event: 'ComboWindowUnavailableAtStart',
          sourceId: 'operator',
          data: { skillId: 'combo', reason, triggerNotModeled: true },
        },
      ];
      expect(projectSkillDiagnostics(entries).comboWindowDiagnostics).toHaveLength(
        reason === 'windowMissing' ? 0 : 1,
      );
    }
  });
});
