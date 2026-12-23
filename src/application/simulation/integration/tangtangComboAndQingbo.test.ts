import { restoreAndAdvance } from '../testSupport/battleFixture';
import { createNodeBattle } from '../nodeSimulation';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { operatorOwner } from '../../../core/project/scenarioMarkers';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { perlica } from '../../../data/operators/perlica.generated';
import { tangtang } from '../../../data/operators/tangtang.generated';
import { placeSkillGroup } from '../../editor/skillGroupPlacement';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';
import { projectSkillCastTiming } from '../../../core/projection/timelineDisplayTime';

it.each([
  [true, 75, false, 'comboSkill'],
  [false, 75, true, 'comboSkill'],
  [true, 350, true, 'comboSkill'],
  [true, 65, false, 'plungingAttack'],
  [true, 150, true, 'plungingAttack'],
  [true, 30, false, 'plungingAttack'],
  [true, 21, false, 'plungingAttack'],
] as const)(
  '插入技能保留主控普攻连段且缓存会到期：主控=%s，接续帧=%s，身份错配=%s，操作=%s',
  async (controlled, nextFrame, mismatch, insertedType) => {
    const scenario = createEmptyScenario('tangtang-offset', '连携插入普攻');
    scenario.battle.automaticControlSwitches = false;
    for (const [index, operator] of [tangtang, perlica].entries()) {
      scenario.tracks[index as 0 | 1] = createTestTrack(operator.slug, operator.slug);
    }
    if (!controlled)
      scenario.markers.push({
        kind: 'controlSwitch' as const,
        id: 'control',
        frame: 0,
        owner: operatorOwner(scenario, 1),
      });
    scenario.tracks[0]!.skillCasts = [
      {
        id: 'a1',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: 'chr_0027_tangtang_attack1',
        },
        placement: { startFrame: 0 },
      },
      {
        id: 'combo',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: insertedType,
          skillKey:
            insertedType === 'comboSkill'
              ? 'chr_0027_tangtang_combo_skill'
              : 'chr_0027_tangtang_plunging_attack_end',
        },
        placement: { startFrame: 20 },
      },
      {
        id: 'a2',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: 'chr_0027_tangtang_attack2',
        },
        placement: { startFrame: nextFrame },
      },
    ];
    const session = createNodeBattle(gameDataRepository, scenario);
    session.advance(Math.min(40, nextFrame + 1));
    const uninterrupted = restoreAndAdvance(session, nextFrame + 40);
    const result = session.collectResult();
    const resultReceipts = result.receiptHistory.toArray();
    expect(uninterrupted).toEqual(result);
    if (insertedType === 'plungingAttack') {
      const starts = resultReceipts.filter(
        e => e.event === 'SkillStarted' && e.data?.castId === 'combo',
      );
      const cancelled = nextFrame <= 30;
      expect(starts.map(e => e.data?.skillId)).toEqual(
        nextFrame === 21
          ? []
          : cancelled
            ? ['chr_0027_tangtang_plunging_attack_start']
            : ['chr_0027_tangtang_plunging_attack_start', 'chr_0027_tangtang_plunging_attack_end'],
      );
      if (starts.length) expect(starts[0]!.frame).toBeGreaterThan(20);
      const hits = resultReceipts.filter(
        e => e.event === 'DamageApplied' && e.data?.castId === 'combo',
      );
      if (cancelled) {
        expect(hits).toHaveLength(0);
        expect(projectSkillCastTiming(resultReceipts).interruptions.get('combo')).toBe(nextFrame);
      } else {
        expect(starts[1]!.frame).toBeGreaterThan(starts[0]!.frame + 18);
        expect(hits.length).toBeGreaterThan(0);
        expect(hits.every(e => e.frame >= starts[1]!.frame)).toBe(true);
      }
    }
    expect(
      resultReceipts.some(
        e => e.event === 'SkillInputResolvedToDifferentSkill' && e.data?.castId === 'a2',
      ),
    ).toBe(mismatch);
  },
);

it('汤汤连携造成寒冷伤害，清波独立按全局时钟到期', async () => {
  async function simulate(withUltimate: boolean) {
    let scenario = createEmptyScenario('tangtang-qingbo', '连携与清波');
    for (const [index, operator] of [tangtang, perlica].entries()) {
      scenario.tracks[index as 0 | 1] = createTestTrack(operator.slug, operator.slug, {
        initialState: { ultimateEnergy: index === 0 ? 0 : 80 },
      });
    }
    scenario.tracks[0]!.gears = {
      armor: { gearSlug: 'item_equip_t4_suit_combo_cd01_body_01', artificingLevels: [0, 0, 0] },
      gloves: { gearSlug: 'item_equip_t4_suit_combo_cd01_hand_01', artificingLevels: [0, 0, 0] },
      accessory1: {
        gearSlug: 'item_equip_t4_suit_combo_cd01_edc_01',
        artificingLevels: [0, 0, 0],
      },
      accessory2: null,
    };
    let id = 0;
    for (const startFrame of [1, 301, 801]) {
      scenario = placeSkillGroup({
        scenario,
        trackIndex: 0,
        operator: tangtang,
        skillGroupKey: 'comboSkill',
        startFrame,
        ids: { allocate: kind => `${kind}:${++id}` },
      }).scenario;
    }
    if (withUltimate) {
      scenario = placeSkillGroup({
        scenario,
        trackIndex: 1,
        operator: perlica,
        skillGroupKey: 'ultimate',
        startFrame: 400,
        ids: { allocate: kind => `${kind}:${++id}` },
      }).scenario;
    }
    const runReceipts = (
      await createEditorSimulationService().simulate(scenario, 1400)
    ).receiptHistory.toArray();
    const entries = runReceipts;
    const damage = entries.filter(
      e =>
        e.event === 'DamageApplied' &&
        e.sourceId === tangtang.slug &&
        e.data?.skillType === 'comboSkill' &&
        e.data?.skillMultiplierPercent === 240,
    );
    expect(damage).toHaveLength(3);
    expect(damage.every(e => e.data?.damageType === 'cryo')).toBe(true);
    expect(
      entries.some(e => e.event === 'TimeDilationStarted' && e.sourceId === perlica.slug),
    ).toBe(withUltimate);
    const applied = entries.filter(
      e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_equipsuit_combo_cd01_spellup',
    );
    expect(applied).toHaveLength(3);
    const finished = applied.map(start => {
      const end = entries.find(
        e =>
          e.event === 'BuffFinished' &&
          e.data?.buffId === start.data?.buffId &&
          e.data?.instanceId === start.data?.instanceId,
      );
      expect(end?.data?.reason).toBe('lifetime');
      return end!;
    });
    return { applied, finished };
  }

  const normal = await simulate(false);
  const slowed = await simulate(true);
  const normalDurations = normal.finished.map(
    (end, index) => end.frame - normal.applied[index]!.frame,
  );
  const slowedDurations = slowed.finished.map(
    (end, index) => end.frame - slowed.applied[index]!.frame,
  );
  // 汤汤连携自身也会产生全局膨胀，故无队友终结技时的墙钟寿命也会超过 449 帧。
  expect(normalDurations.every(duration => duration >= 449)).toBe(true);
  expect(slowedDurations.every((duration, index) => duration >= normalDurations[index]!)).toBe(
    true,
  );
  expect(slowedDurations.some((duration, index) => duration > normalDurations[index]!)).toBe(true);
  expect(slowed.finished[0]!.frame).toBeGreaterThan(slowed.applied[1]!.frame);
  expect(slowed.finished[1]!.frame).toBeGreaterThan(slowed.applied[2]!.frame);
  expect(slowed.finished[0]!.frame).toBeLessThan(slowed.finished[1]!.frame);
});
