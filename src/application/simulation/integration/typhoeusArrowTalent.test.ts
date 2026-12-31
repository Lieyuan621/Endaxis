import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { skillCast } from '../testSupport/battleFixture';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

it.each([
  { level: 0, shot: 65, lastShot: 100 },
  { level: 1, shot: 78, lastShot: 120 },
  { level: 2, shot: 91, lastShot: 140 },
  { level: 3, shot: 104, lastShot: 160 },
])('提弗洛斯「猎物清点」$level 级的空中射击与自然爆发倍率', async ({ level, shot, lastShot }) => {
  const scenario = createEmptyScenario('typhoeus-arrows', '猎物清点');
  scenario.tracks[0] = createTestTrack('typhoeus', 'typhoeus', {
    operator: { talentStates: { 0: level } },
    initialState: { ultimateEnergy: 200 },
    skillCasts: [
      skillCast('ult', 'ultimate', 'chr_0034_typhoea_ultimate_skillfloating', 0),
      ...[92, 111, 130, 149, 178].map((frame, i) =>
        skillCast(
          `a${i + 1}`,
          'enhancedBasicAttack',
          `chr_0034_typhoea_floating_attack${i + 1}`,
          frame,
        ),
      ),
    ],
  });

  const run = await createEditorSimulationService().simulate(scenario, 240);
  expect(run.executionDiagnostics).toEqual([]);
  const hits = run.receiptHistory.toArray().filter(e => e.event === 'DamageApplied');
  // 关闭天赋后，前两发耗尽终结技提供的猎矢，第三、四发普通射击不触发自然爆发。
  for (const [index, multiplier] of [shot, shot, shot, shot, lastShot].entries()) {
    const damage = hits.filter(e => e.data?.castId === `a${index + 1}`);
    const shots = damage.filter(e => !e.data?.spellBurstType);
    expect(shots.map(e => e.data?.skillMultiplierPercent)).toEqual([expect.closeTo(multiplier)]);
    const bursts = damage.filter(e => e.data?.spellBurstType === 'Natural');
    const triggersBurst = level > 0 || index < 2 || index === 4;
    expect(bursts.map(e => e.data?.skillMultiplierPercent)).toEqual(triggersBurst ? [160] : []);
  }
});
