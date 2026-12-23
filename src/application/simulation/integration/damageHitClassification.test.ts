import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { firstScenarioEnemy } from '../../../core/project/level';
import type { SkillCastDocument } from '../../../core/project/schema';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

function cast(skillGroupKey: string, skillKey: string, startFrame: number): SkillCastDocument {
  return {
    id: `${skillKey}:${startFrame}`,
    source: { kind: 'operatorSkill', skillGroupKey, skillKey },
    placement: { startFrame },
  };
}

async function detonateCrystal(trigger: SkillCastDocument) {
  const scenario = createEmptyScenario('crystal', '源石结晶');
  scenario.battle.resourceRules = { ...scenario.battle.resourceRules, initialSp: 200 };
  const track = createTestTrack('endministrator', 'endministrator', {
    operator: { talentStates: { 0: 2, 1: 2 } },
    initialState: { ultimateEnergy: 80 },
    skillCasts: [cast('comboSkill', 'chr_0003_endminf_combo_skill', 1), trigger],
  });
  // 纾难识别牌·壹型，连携技伤害 +56.16%。
  track.gears.accessory1 = {
    gearSlug: 'item_equip_t4_parts_wuling01_edc_02',
    artificingLevels: [3, 3],
  };
  scenario.tracks[0] = track;
  const runReceipts = (
    await createEditorSimulationService().simulate(scenario, 220)
  ).receiptHistory.toArray();
  const hits = runReceipts.filter(
    entry => entry.event === 'DamageApplied' && entry.data?.castId === trigger.id,
  );
  const crystal = hits.find(hit => hit.data?.buffId === 'buff_common_originum_frozen');
  expect(crystal?.data?.skillMultiplierPercent).toBe(400);
  return { crystal, hits };
}

it('战技触发的源石结晶保留连携标签和加成，同帧战技本体不受益', async () => {
  const { crystal, hits } = await detonateCrystal(
    cast('battleSkill', 'chr_0003_endminf_normal_skill', 80),
  );
  const direct = hits.find(hit => hit.frame === crystal?.frame && !hit.data?.buffId);
  expect(crystal?.data?.['damageScale:normal:attacker']).toBeCloseTo(1.5616, 4);
  expect(crystal?.data?.expectedDamage).toBeCloseTo(3089.36, 2);
  expect(direct?.data?.['damageScale:normal:attacker']).toBe(1);
  expect(crystal?.damageTags).toContain('comboSkill');
  expect(crystal?.damageTags).not.toContain('normalSkill');
  expect(direct?.damageTags).toContain('normalSkill');
});

it('终结技引爆同一结晶时按终结技结算，不获得连携加成', async () => {
  const { crystal } = await detonateCrystal(
    cast('ultimate', 'chr_0003_endminf_ultimate_skill', 80),
  );
  expect(crystal?.data?.['damageScale:normal:attacker']).toBe(1);
  expect(crystal?.data?.expectedDamage).toBeCloseTo(1978.33, 2);
  expect(crystal?.damageTags).toContain('ultimateSkill');
  expect(crystal?.damageTags).not.toContain('comboSkill');
});

it('击碎源石结晶致死时，首次增强回调中的破防实例尚未登记，不能被提前释放', async () => {
  const scenario = createEmptyScenario('crystal', '源石结晶');
  scenario.battle.enemyAutomaticDeath = true;
  firstScenarioEnemy(scenario).enemy.editable.hp = 1000;
  scenario.tracks[0] = createTestTrack('endministrator', 'endministrator', {
    skillCasts: [cast('comboSkill', 'chr_0003_endminf_combo_skill', 1)],
  });
  scenario.tracks[1] = createTestTrack('gilberta', 'gilberta', {
    skillCasts: [cast('comboSkill', 'chr_0013_aglina_combo_skill', 50)],
  });
  const { receiptHistory } = await createEditorSimulationService().simulate(scenario, 120);
  const events = receiptHistory
    .toArray()
    .filter(
      row =>
        row.data?.buffId === 'buff_physical_no_guard' ||
        (row.event === 'EnemyLifecycleChanged' && row.data?.current === 'dead') ||
        (row.event === 'DamageApplied' && row.data?.buffId === 'buff_common_originum_frozen'),
    );
  expect(events.map(row => row.event)).toEqual([
    'BuffCreated',
    'BuffEnabledChanged',
    'DamageApplied',
    'EnemyLifecycleChanged',
    'BuffEnhanceAttempted',
    'BuffApplied',
  ]);
});

it('寒冷爆发致死并释放宿主后，同一动作序列不再追加顿帧', async () => {
  const scenario = createEmptyScenario('burst', '寒冷爆发');
  scenario.battle.enemyAutomaticDeath = true;
  firstScenarioEnemy(scenario).enemy.editable.hp = 3200;
  scenario.battle.resourceRules.initialSp = 300;
  scenario.tracks[0] = createTestTrack('tangtang', 'tangtang', {
    skillCasts: [3, 79].map(frame => cast('battleSkill', 'chr_0027_tangtang_normal_skill', frame)),
  });
  const { receiptHistory } = await createEditorSimulationService().simulate(scenario, 150);
  const rows = receiptHistory.toArray();
  const hit = rows.find(
    row =>
      row.event === 'DamageApplied' && row.data?.buffId === 'buff_common_cryst_cryst_triggered',
  )!;
  const death = rows.find(
    row => row.event === 'EnemyLifecycleChanged' && row.data?.current === 'dead',
  )!;
  expect(death.frame).toBe(hit.frame);
  expect(
    rows
      .slice(death.sequence)
      .some(row => row.event === 'TimeDilationStarted' && row.targetId === death.targetId),
  ).toBe(false);
});

it('诀战技触发腐蚀时，异常伤害不继承战技本体的伤害标签', async () => {
  const scenario = createEmptyScenario('corrosion', '腐蚀');
  scenario.battle.resourceRules = { ...scenario.battle.resourceRules, initialSp: 300 };
  scenario.tracks[0] = createTestTrack('tangtang', 'tangtang', {
    skillCasts: [3, 79].map(frame => cast('battleSkill', 'chr_0027_tangtang_normal_skill', frame)),
  });
  const trigger = cast('battleSkill', 'chr_0032_lizhiyan_normal_skill', 228);
  scenario.tracks[1] = createTestTrack('arcane', 'arcane', { skillCasts: [trigger] });
  const runReceipts = (
    await createEditorSimulationService().simulate(scenario, 400)
  ).receiptHistory.toArray();
  const hits = runReceipts.filter(
    entry => entry.event === 'DamageApplied' && entry.data?.castId === trigger.id,
  );
  const corrosion = hits.find(
    hit => hit.data?.buffId === 'buff_common_natural_cryst_triggered_wrapper',
  );
  expect(corrosion?.data?.skillMultiplierPercent).toBeCloseTo(240);
  expect(corrosion?.data?.expectedDamage).toBeCloseTo(1352.08, 2);
  expect(corrosion?.damageTags).toContain('natureAbnormal');
  expect(corrosion?.damageTags).not.toContain('normalSkill');
  expect(hits.find(hit => !hit.data?.buffId)?.damageTags).toContain('normalSkill');
});
