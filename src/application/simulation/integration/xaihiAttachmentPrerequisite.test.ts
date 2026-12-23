import { createTestTrack } from '../../../core/project/fixtures/track';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { xaihi } from '../../../data/operators/xaihi.generated';
import { placeSkillGroup } from '../../editor/skillGroupPlacement';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

it('赛希连携先检查已有寒冷附着再施加本次附着；到期后不触发天赋或爆发', async () => {
  let scenario = createEmptyScenario('xaihi-prerequisite', '赛希附着前置');
  scenario.battle.durationFrames = 1300;
  scenario.tracks[0] = createTestTrack('xaihi', xaihi.slug, {
    operator: { talentStates: { 0: 2 } },
  });
  let id = 0;
  for (const startFrame of [1, 301, 1001])
    scenario = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: xaihi,
      skillGroupKey: 'comboSkill',
      startFrame,
      ids: { allocate: kind => `${kind}:${++id}` },
    }).scenario;
  const runReceipts = (
    await createEditorSimulationService().simulate(scenario, 1300)
  ).receiptHistory.toArray();
  const entries = runReceipts;
  const inflictions = entries.filter(e => e.event === 'ElementalInflictionApplied');
  expect(inflictions.map(e => e.data?.outcomeKind)).toEqual([
    'attachmentOnly',
    'burst',
    'attachmentOnly',
  ]);
  const talent = entries.filter(
    e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0011_seraph_talent_1_crystup',
  );
  expect(talent).toHaveLength(1);
  expect(talent[0]!.frame).toBe(inflictions[1]!.frame);
  expect(entries.indexOf(talent[0]!)).toBeLessThan(entries.indexOf(inflictions[1]!));
  const expiration = entries.find(
    e =>
      e.event === 'BuffFinished' &&
      e.data?.buffId === 'buff_common_energy_shard_attached_cryst' &&
      e.data?.reason === 'lifetime',
  );
  expect(expiration).toBeDefined();
  expect(expiration!.frame).toBeGreaterThan(inflictions[1]!.frame);
  expect(expiration!.frame).toBeLessThan(inflictions[2]!.frame);
});
