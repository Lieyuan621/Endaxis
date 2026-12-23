import { createTestTrack } from '../../../core/project/fixtures/track';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { perlica } from '../../../data/operators/perlica.generated';
import { tangtang } from '../../../data/operators/tangtang.generated';
import { placeSkillGroup } from '../../editor/skillGroupPlacement';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

it('汤汤法术脆弱与落草承伤按全局时钟到期，被队友终结技时间膨胀延长', async () => {
  async function simulate(withUltimate: boolean) {
    let scenario = createEmptyScenario('debuff-clock', '法术承伤时钟');
    scenario.battle.durationFrames = 1100;
    for (const [index, operator] of [tangtang, perlica].entries()) {
      scenario.tracks[index as 0 | 1] = createTestTrack(operator.slug, operator.slug, {
        weapon:
          index === 0
            ? {
                weaponSlug: 'wpn_pistol_0011',
                level: 90,
                tuned: true,
                potential: 5,
                traitLevels: [9, 9, 9],
              }
            : null,
        initialState: { ultimateEnergy: index === 0 ? 0 : 80 },
      });
    }
    let id = 0;
    for (const placement of [
      { trackIndex: 0 as const, operator: tangtang, skillGroupKey: 'comboSkill', startFrame: 1 },
      { trackIndex: 0 as const, operator: tangtang, skillGroupKey: 'battleSkill', startFrame: 120 },
      ...(withUltimate
        ? [
            {
              trackIndex: 1 as const,
              operator: perlica,
              skillGroupKey: 'ultimate',
              startFrame: 250,
            },
          ]
        : []),
    ]) {
      scenario = placeSkillGroup({
        scenario,
        ...placement,
        ids: { allocate: kind => `${kind}:${++id}` },
      }).scenario;
    }
    const runReceipts = (
      await createEditorSimulationService().simulate(scenario, 1100)
    ).receiptHistory.toArray();
    const entries = runReceipts;
    expect(entries.some(e => e.event === 'TimeDilationStarted' && e.frame >= 250)).toBe(
      withUltimate,
    );
    const spans = new Map<string, { start: number; end: number; durationFrames: number }>();
    for (const [buffId, durationFrames] of [
      ['buff_common_affixes_vulnerable_spell_default_child', 450],
      ['buff_wpn_pistol_0011_valid2', 600],
    ] as const) {
      const applied = entries.filter(e => e.event === 'BuffApplied' && e.data?.buffId === buffId);
      expect(applied).toHaveLength(1);
      const finished = entries.find(
        e =>
          e.event === 'BuffFinished' &&
          e.data?.buffId === buffId &&
          e.data?.instanceId === applied[0]!.data?.instanceId,
      );
      expect(finished?.data?.reason).toBe('lifetime');
      spans.set(buffId, { start: applied[0]!.frame, end: finished!.frame, durationFrames });
    }
    return spans;
  }

  const normal = await simulate(false);
  const slowed = await simulate(true);
  for (const [buffId, ordinary] of normal) {
    const expanded = slowed.get(buffId)!;
    expect(ordinary.end - ordinary.start).toBe(ordinary.durationFrames - 1);
    expect(expanded.start).toBe(ordinary.start);
    expect(expanded.end).toBeGreaterThan(ordinary.end);
  }
});
