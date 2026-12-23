import { createTestTrack } from '../../../core/project/fixtures/track';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

it('佩丽卡战技先扣费，再依次附着、造成伤害和失衡、回复终结技能量', async () => {
  const scenario = createEmptyScenario('perlica-order', 'perlica');
  scenario.tracks[0] = createTestTrack('perlica', 'perlica', {
    skillCasts: [
      {
        id: 'battle',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'battleSkill',
          skillKey: 'chr_0004_pelica_normal_skill',
        },
        placement: { startFrame: 0 },
      },
    ],
  });
  const runReceipts = (
    await createEditorSimulationService().simulate(scenario, 20)
  ).receiptHistory.toArray();
  expect(
    runReceipts.filter(
      entry =>
        entry.event === 'BuffApplied' && entry.data?.buffId === 'buff_common_obtain_ultimate_sp',
    ),
  ).toHaveLength(1);
  const events = runReceipts
    .filter(entry =>
      [
        'SkillCostApplied',
        'ElementalInflictionApplied',
        'DamageApplied',
        'PoiseApplied',
        'UltimateEnergyChanged',
      ].includes(entry.event),
    )
    .map(entry => entry.event);
  expect(events).toEqual([
    'SkillCostApplied',
    'ElementalInflictionApplied',
    'DamageApplied',
    'PoiseApplied',
    'UltimateEnergyChanged',
  ]);
});
