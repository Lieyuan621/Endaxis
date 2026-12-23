import { createTestTrack } from '../../../core/project/fixtures/track';
import { firstScenarioEnemy } from '../../../core/project/level';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { akekuri } from '../../../data/operators/akekuri.generated';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

it('秋栗在敌人跨过中间失衡节点时开窗，无需完全失衡', async () => {
  const scenario = createEmptyScenario('akekuri-knot', '秋栗节点连携');
  firstScenarioEnemy(scenario).enemy.editable.stagger.maximum = 20;
  firstScenarioEnemy(scenario).enemy.editable.stagger.knotThresholds = [0.25, 0.5];
  scenario.tracks[0] = createTestTrack('akekuri', akekuri.slug, {
    skillCasts: [
      {
        id: 'battle',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'battleSkill',
          skillKey: 'chr_0019_karin_normal_skill',
        },
        placement: { startFrame: 1 },
      },
    ],
  });
  const runReceipts = (
    await createEditorSimulationService().simulate(scenario, 120)
  ).receiptHistory.toArray();
  const knot = runReceipts.find(entry => entry.event === 'PoiseKnotBroken');
  expect(knot).toBeDefined();
  const windows = runReceipts.filter(entry => entry.event === 'ComboWindowOpened');
  expect(windows).toHaveLength(1);
  expect(windows[0]?.data?.nextSkillKey).toBe('chr_0019_karin_combo_skill');
  expect(windows[0]!.frame).toBeGreaterThanOrEqual(knot!.frame);
  expect(
    runReceipts
      .filter(entry => entry.event === 'PoiseApplied')
      .some(entry => entry.data?.brokePoise === true),
  ).toBe(false);
});
