import { restoreAndAdvance, skillCast } from '../testSupport/battleFixture';
import { createNodeBattle } from '../nodeSimulation';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { describe, expect, it } from 'vitest';
import { perlica } from '../../../data/operators/perlica.generated';
import { rossi } from '../../../data/operators/rossi.generated';
import { createEmptyScenario } from '../../../core/project/createProject';
import type { ScenarioDocument } from '../../../core/project/schema';
import { swapTimelineTracks } from '../../editor/trackCommands';
import { compileScenarioMarkerInputs } from '../../../core/compiler/compileScenarioInputs';
import { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';
import { projectDodgeMarkerEffects } from '../../../core/projection/dodgeMarkerEffects';
import { projectDodgeMarkerDiagnostics } from '../../../core/projection/dodgeMarkerDiagnostics';

import { gameDataRepository } from '../../../data/gameDataRepository';
import { CONTINGENCY_CONTRACT_MECHANIC_PREFIX } from '../../../data/contingencyContract/contingencyContractAdapter';

function scenario(): ScenarioDocument {
  const result = createEmptyScenario('review', '闪避审查');
  result.battle.resourceRules.initialSp = 300;
  result.battle.resourceRules.spRecoveryPerSecond = 0;
  result.tracks[0] = createTestTrack('op', perlica.slug);
  return result;
}

function marker(id: string, frame: number, delay?: number) {
  return {
    id,
    frame,
    kind: 'dodge' as const,
    owner: { scope: 'operator' as const, trackId: 'op' },
    direction: 'forward' as const,
    mode:
      delay === undefined
        ? { kind: 'dodge' as const }
        : { kind: 'perfectDodge' as const, successDelayFrames: delay },
  };
}

function simulate(value: ScenarioDocument, frame: number) {
  return createNodeBattle(gameDataRepository, value, frame).run();
}

describe('闪避输入、恢复与连续组集成', () => {
  it.each([false, true])(
    '禁锢词条启用=%s：闪避仍执行，只有启用时通过角标诊断提示禁止闪避',
    enabled => {
      const value = scenario();
      value.markers = [
        ...value.markers.filter(marker => marker.kind !== 'dodge'),
        marker('contract-dash', 1),
      ];
      value.mechanics.selections = [
        {
          id: 'mute-evade',
          mechanicId: `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}101303`,
          enabled,
          parameters: {},
        },
      ];
      const session = createNodeBattle(gameDataRepository, value);
      session.advance(0);
      const uninterrupted = restoreAndAdvance(session, 10);
      const result = session.collectResult();
      const resultReceipts = result.receiptHistory.toArray();
      expect(uninterrupted).toEqual(result);
      expect(resultReceipts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'DashInputExecuted',
            data: expect.objectContaining({ dodgeId: 'contract-dash' }),
          }),
        ]),
      );
      const diagnostic = projectDodgeMarkerDiagnostics(resultReceipts).get('contract-dash');
      expect(diagnostic?.messages.some(message => message.code === 'inDisableDash')).toBe(enabled);
      if (enabled) expect(diagnostic?.status).toBe('warning');
    },
  );
  it.each([
    [perlica.slug, 'chr_0004_pelica', 1, 1],
    [perlica.slug, 'chr_0004_pelica', 9, 2],
    [rossi.slug, 'chr_0028_wulfa', 9, 2],
  ] as const)('%s 普攻 %s 起手后第 %i 帧闪避，接续 A%i', (slug, key, frame, next) => {
    const value = scenario();
    value.tracks[0] = createTestTrack('op', slug, {
      skillCasts: [
        skillCast('a1', 'basicAttack', key + '_attack1', 0),
        skillCast('next', 'basicAttack', key + '_attack' + next, frame + 12),
      ],
    });
    value.markers.push(marker('interrupt', frame));
    const receiptEntries = simulate(value, frame + 14).receiptHistory.toArray();
    expect(receiptEntries.find(e => e.event === 'DashInputExecuted')?.data).toMatchObject({
      interruptedCastId: 'a1',
    });
    expect(receiptEntries).toContainEqual(
      expect.objectContaining({
        event: 'SkillStarted',
        data: expect.objectContaining({ castId: 'next' }),
      }),
    );
    expect(
      receiptEntries.some(
        e => e.event === 'SkillInputResolvedToDifferentSkill' && e.data?.castId === 'next',
      ),
    ).toBe(false);
  });

  it('极限闪避原生收益保留输入动作的来源路径', () => {
    const value = scenario();
    value.markers = [
      ...value.markers.filter(marker => marker.kind !== 'dodge'),
      marker('origin', 1, 0),
    ];
    const runtimeReceipts = simulate(value, 3).receiptHistory.toArray();
    const origins = new CombatObjectOrigins(runtimeReceipts);
    const dodge = { kind: 'action', ownerId: 'op', actionId: 'dash:origin' } as const;
    for (const event of [
      'DashInputExecuted',
      'BuffApplied',
      'SpChanged',
      'DashEnergyChanged',
      'TimeDilationStarted',
      'PerfectDodgeSucceeded',
      'SkillStarted',
      'PerfectDodgeSkillStarted',
    ]) {
      const facts = runtimeReceipts.filter(entry => entry.event === event);
      expect(facts.length, event).toBeGreaterThan(0);
      for (const fact of facts) {
        const trace = origins.findAncestor(
          origins.get({ kind: 'receipt', sequence: fact.sequence }),
          node =>
            node.ref.kind === 'action' &&
            node.ref.ownerId === dodge.ownerId &&
            node.ref.actionId === dodge.actionId,
        );
        expect(trace.status, `${event} #${fact.sequence}`).toBe('found');
      }
    }
    const effects = projectDodgeMarkerEffects(runtimeReceipts, 'op', 'origin');
    expect(effects.some(entry => entry.event === 'SpChanged')).toBe(true);
    expect(effects.some(entry => entry.event === 'TimeDilationStarted')).toBe(true);
    expect(effects.some(entry => entry.event === 'BuffApplied')).toBe(true);
    expect(effects.some(entry => entry.event === 'SkillStarted')).toBe(true);
  });

  it('同帧先执行全部 Dash，旧标签的零延迟声明也不能借用新监听器', () => {
    const value = scenario();
    value.battle.resourceRules.initialSp = 0;
    value.markers = [
      ...value.markers.filter(marker => marker.kind !== 'dodge'),
      marker('old', 1, 0),
      marker('new', 1),
    ];
    const result = simulate(value, 2);
    const resultReceipts = result.receiptHistory.toArray();
    expect(result.finalResources.sp).toBe(0);
    expect(resultReceipts.some(e => e.event === 'PerfectDodgeSkillStarted')).toBe(false);
    expect(
      resultReceipts.find(e => e.event === 'PerfectDodgeDeclarationForced')?.data,
    ).toMatchObject({ dodgeId: 'old', dashNotActive: true });
  });

  it('声明后同帧显式技能接管，也不会丢失隐藏技能的来源标签', () => {
    const value = scenario();
    value.markers.push(marker('source', 1, 0));
    value.tracks[0]!.skillCasts = [
      skillCast('attack', 'basicAttack', 'chr_0004_pelica_attack1', 1),
    ];
    const receiptEntries = simulate(value, 2).receiptHistory.toArray();
    expect(receiptEntries.find(e => e.event === 'PerfectDodgeSkillStarted')?.data?.dodgeId).toBe(
      'source',
    );
  });

  it('对照：普通闪避无技力奖励，零延迟极限闪避有 7 点奖励', () => {
    for (const delay of [undefined, 0]) {
      const value = scenario();
      value.battle.resourceRules.initialSp = 0;
      value.markers = [
        ...value.markers.filter(marker => marker.kind !== 'dodge'),
        marker('baseline', 1, delay),
      ];
      const assembly = simulate(value, 3);
      expect(assembly.finalResources.sp).toBe(delay === undefined ? 0 : 7);
    }
  });

  it.each([0, 1, 4, 8])(
    '在第 %i 帧恢复，闪避起手、成功声明、后续时间膨胀和技能来源均与连续推进一致',
    frame => {
      const value = scenario();
      value.battle.resourceRules.initialSp = 0;
      value.markers.push(marker('test', 1, 3));
      value.tracks[0]!.skillCasts = [
        skillCast('attack', 'basicAttack', 'chr_0004_pelica_attack1', 12),
      ];
      const session = createNodeBattle(gameDataRepository, value, 30);
      session.advance(frame);
      const uninterrupted = restoreAndAdvance(session, 30);
      expect(session.collectResult()).toEqual(uninterrupted);
      expect(
        uninterrupted.receiptHistory.toArray().some(e => e.event === 'PerfectDodgeSkillStarted'),
      ).toBe(true);
    },
  );

  it('旧闪避延迟成功不能触发新一轮普通闪避', () => {
    const value = scenario();
    value.battle.resourceRules.initialSp = 0;
    value.markers = [
      ...value.markers.filter(marker => marker.kind !== 'dodge'),
      marker('old', 1, 10),
      marker('new', 10),
    ];
    const assembly = simulate(value, 12);
    const assemblyReceipts = assembly.receiptHistory.toArray();
    expect(assembly.finalResources.sp).toBe(0);
    expect(assemblyReceipts.some(e => e.event === 'PerfectDodgeSkillStarted')).toBe(false);
    expect(assemblyReceipts.find(e => e.event === 'PerfectDodgeDeclared')?.data?.dodgeId).toBe(
      'old',
    );
  });

  it('免疫监听窗口过期后，延迟成功必须有未成功的明确事实', () => {
    const value = scenario();
    value.markers = [
      ...value.markers.filter(marker => marker.kind !== 'dodge'),
      marker('expired', 1, 40),
    ];
    const assemblyReceipts = simulate(value, 45).receiptHistory.toArray();
    expect(
      assemblyReceipts.some(
        e =>
          (e.event === 'PerfectDodgeDeclarationForced' ||
            e.event === 'PerfectDodgeDeclarationRejected') &&
          e.data?.dodgeId === 'expired',
      ),
    ).toBe(true);
  });

  it('闪避执行回执可按 UI 所用的 dodgeId 找到', () => {
    const value = scenario();
    value.markers = [...value.markers.filter(marker => marker.kind !== 'dodge'), marker('ui', 1)];
    const assemblyReceipts = simulate(value, 2).receiptHistory.toArray();
    expect(assemblyReceipts.find(e => e.event === 'DashInputExecuted')?.data?.dodgeId).toBe('ui');
  });

  it('交换轨道后闪避仍绑定原干员', () => {
    const value = scenario();
    value.markers = [...value.markers.filter(marker => marker.kind !== 'dodge'), marker('swap', 1)];
    value.tracks[1] = { ...structuredClone(value.tracks[0]!), id: 'other' };
    const swapped = swapTimelineTracks(value, 0, 1);
    expect(compileScenarioMarkerInputs(swapped).dodges[0]!.operatorId).toBe('op');
  });

  it('Dash 后一帧提交普通攻击应记录输入窗口未开放', () => {
    const value = scenario();
    value.markers.push(marker('d1', 1));
    value.tracks[0]!.skillCasts = [skillCast('a1', 'basicAttack', 'chr_0004_pelica_attack1', 2)];
    const events = simulate(value, 2)
      .receiptHistory.toArray()
      .filter(e => e.frame === 2);
    expect(events.find(e => e.event === 'SkillInputBlockedByDashWindow')?.data).toMatchObject({
      attackInputBlocked: true,
      attackTransitionBlocked: true,
    });
    expect(events.some(e => e.event === 'SkillStarted')).toBe(true);
  });

  it('连续组前段刚到边界时，Dash 仍应阻止同帧抢放下一段', () => {
    const value = scenario();
    value.tracks[0]!.skillCasts = [
      {
        id: 'a1',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: 'chr_0004_pelica_attack1',
          action: 'basicAttack',
        },
        placement: { startFrame: 1 },
      },
      {
        id: 'a2',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: 'chr_0004_pelica_attack2',
          action: 'basicAttack',
        },
        placement: { afterCastId: 'a1' },
      },
    ];
    const baselineReceipts = simulate(value, 40).receiptHistory.toArray();
    const nextStart = baselineReceipts.find(
      e => e.event === 'SkillStarted' && e.data?.castId === 'a2',
    )!.frame;
    value.markers = [
      ...value.markers.filter(marker => marker.kind !== 'dodge'),
      marker('boundary-dash', nextStart),
    ];
    const withDashReceipts = simulate(value, 45).receiptHistory.toArray();
    const actual = withDashReceipts.find(
      e => e.event === 'SkillStarted' && e.data?.castId === 'a2',
    )!.frame;
    expect(actual - nextStart).toBeGreaterThanOrEqual(11);
  });
});
