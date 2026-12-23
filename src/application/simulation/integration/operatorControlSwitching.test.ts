import { restoreAndAdvance, skillCast } from '../testSupport/battleFixture';
import { createNodeBattle } from '../nodeSimulation';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { operatorOwner } from '../../../core/project/scenarioMarkers';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { gameDataRepository } from '../../../data/gameDataRepository';

import { projectSkillDiagnostics } from '../../../core/projection/skillDiagnostics';

it.each([
  ['laevatain', 'chr_0016_laevat_ultimate_skill'],
  ['yvonne', 'chr_0017_yvonne_ultimate_skill'],
])('终结技按原生配置切换主控，即使关闭自动切人：%s', (slug, skillKey) => {
  const scenario = createControlSwitchScenario(slug);
  scenario.tracks[1]!.skillCasts = [skillCast('ultimate:1', 'ultimate', skillKey, 1)];
  const receiptEntries = createNodeBattle(gameDataRepository, scenario, 4)
    .run()
    .receiptHistory.toArray();
  expect(receiptEntries).toContainEqual(
    expect.objectContaining({
      event: 'SkillControlSwitched',
      sourceId: 'track:1',
      data: expect.objectContaining({ castId: 'ultimate:1' }),
    }),
  );
});

function createControlSwitchScenario(slug: string) {
  const scenario = createEmptyScenario('control-switch', 'control-switch');
  scenario.battle.automaticControlSwitches = false;
  for (let i = 0; i < 2; i++)
    scenario.tracks[i] = createTestTrack(`track:${i}`, i === 0 ? 'perlica' : slug, {
      initialState: { ultimateEnergy: 1000, maxUltimateEnergyOverride: 1000 },
    });
  return scenario;
}

it.each(['manual', 'automatic', 'skill'] as const)(
  '洛茜禁止切出时，按 %s 切换主控按原生规则诊断',
  kind => {
    const scenario = createControlSwitchScenario('laevatain');
    scenario.tracks[0] = createTestTrack('track:0', 'rossi', {
      initialState: { ultimateEnergy: 1000, maxUltimateEnergyOverride: 1000 },
      skillCasts: [skillCast('rossi:ultimate', 'ultimate', 'chr_0028_wulfa_ultimate_skill', 0)],
    });
    scenario.battle.automaticControlSwitches = kind === 'automatic';
    if (kind === 'manual') {
      scenario.markers.push({
        kind: 'controlSwitch',
        id: 'manual',
        frame: 2,
        owner: operatorOwner(scenario, 1),
      });
    } else {
      scenario.tracks[1]!.skillCasts = [
        kind === 'skill'
          ? skillCast('switch', 'ultimate', 'chr_0016_laevat_ultimate_skill', 2)
          : skillCast('switch', 'basicAttack', 'chr_0016_laevat_attack1', 2),
      ];
    }
    const receiptEntries = createNodeBattle(gameDataRepository, scenario, 4)
      .run()
      .receiptHistory.toArray();
    const warnings = receiptEntries.filter(e => e.event === 'ControlSwitchBlockedByTag');
    if (kind === 'skill') {
      expect(warnings).toHaveLength(0);
      expect(receiptEntries.some(e => e.event === 'SkillControlSwitched')).toBe(true);
    } else {
      expect(warnings).toMatchObject([
        {
          sourceId: 'track:1',
          targetId: 'track:0',
          data: { blocker: 'CantMainCharSwitched', switchKind: kind },
        },
      ]);
      if (kind === 'automatic') {
        expect(projectSkillDiagnostics(warnings).availabilityDiagnostics[0]?.reasons).toEqual([
          'controlSwitchOutUnavailable',
        ]);
        expect(receiptEntries.some(e => e.event === 'AutomaticControlSwitched')).toBe(true);
      }
    }
  },
);

it('切面恢复后仍诊断卡缪终结技禁止切入，保持事件和主控一致', () => {
  const scenario = createControlSwitchScenario('camille');
  scenario.markers = [
    ...scenario.markers.filter(marker => marker.kind !== 'controlSwitch'),
    {
      kind: 'controlSwitch' as const,
      id: 'switch:camille',
      frame: 2,
      owner: operatorOwner(scenario, 1),
    },
  ];
  scenario.tracks[1]!.skillCasts = [
    {
      id: 'camille:ultimate',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'ultimate',
        skillKey: 'chr_0033_camille_ultimate_skill',
      },
      placement: { startFrame: 0 },
    },
  ];
  const session = createNodeBattle(gameDataRepository, scenario);
  session.advance(1);
  const uninterrupted = restoreAndAdvance(session, 3);
  const restored = session.collectResult();
  expect(restored).toEqual(uninterrupted);
  expect(
    restored.receiptHistory.toArray().filter(entry => entry.event === 'ControlSwitchBlockedByTag'),
  ).toEqual([
    expect.objectContaining({
      sourceId: 'track:1',
      targetId: 'track:1',
      data: { blocker: 'CantSwitchToCenter', switchKind: 'manual' },
    }),
  ]);
});

it.each(['manual', 'automatic', 'unchanged'] as const)('切换主控对普攻链的影响 %s', mode => {
  const scenario = createControlSwitchScenario('laevatain');
  scenario.battle.automaticControlSwitches = mode === 'automatic';
  scenario.tracks[0]!.skillCasts = [
    skillCast('a1', 'basicAttack', 'chr_0004_pelica_attack1', 0),
    skillCast('a2', 'basicAttack', 'chr_0004_pelica_attack2', 12),
  ];
  if (mode === 'manual') {
    scenario.markers.push(
      { kind: 'controlSwitch', id: 'out', frame: 11, owner: operatorOwner(scenario, 1) },
      { kind: 'controlSwitch', id: 'back', frame: 12, owner: operatorOwner(scenario, 0) },
    );
  } else if (mode === 'automatic') {
    scenario.tracks[1]!.skillCasts = [
      skillCast('out', 'basicAttack', 'chr_0016_laevat_attack1', 11),
    ];
  }
  const receiptEntries = createNodeBattle(gameDataRepository, scenario, 15)
    .run()
    .receiptHistory.toArray();
  const mismatch = receiptEntries.find(
    e => e.event === 'SkillInputResolvedToDifferentSkill' && e.data?.castId === 'a2',
  );
  if (mode === 'unchanged') expect(mismatch).toBeUndefined();
  else
    expect(mismatch).toMatchObject({
      sourceId: 'track:0',
      data: { skillId: 'chr_0004_pelica_attack2', actualSkillId: 'chr_0004_pelica_attack1' },
    });
  expect(
    receiptEntries.some(
      e =>
        e.event === 'SkillInterrupted' &&
        e.data?.castId === 'a1' &&
        e.data?.reason === 'enterFreeState',
    ),
  ).toBe(mode !== 'unchanged');
});
