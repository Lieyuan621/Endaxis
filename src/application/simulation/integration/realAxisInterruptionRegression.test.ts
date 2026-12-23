import { restoreAndAdvance } from '../testSupport/battleFixture';
import { createNodeBattle, createNodeSimulation } from '../nodeSimulation';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { operatorOwner } from '../../../core/project/scenarioMarkers';
import { firstScenarioEnemy } from '../../../core/project/level';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import type { TrackDocument } from '../../../core/project/schema';
import { gameDataRepository } from '../../../data/gameDataRepository';

import { createEditorSimulationService } from '../testSupport/editorSimulationService';
import { resourceDisplayPoints } from '../../../ui/timeline/results/resourceCurveDisplay';

it('汤汤第三段普攻在五米固定站位四发均命中，飞行切面不丢失或重复伤害', () => {
  const scenario = createEmptyScenario('tangtang-capsule', '散射与受击体');
  scenario.tracks[0] = track('tangtang', [['basicAttack', 'basicAttack3', 0]]);
  const session = createNodeBattle(gameDataRepository, scenario);
  session.advance(20);
  const uninterrupted = restoreAndAdvance(session, 150);
  const result = session.collectResult();
  const resultReceipts = result.receiptHistory.toArray();
  expect(uninterrupted).toEqual(result);
  expect(resultReceipts.filter(entry => entry.event === 'ProjectileLaunched')).toHaveLength(4);
  expect(
    resultReceipts.filter(
      entry =>
        entry.event === 'DamageApplied' &&
        String(entry.data?.stepKey).includes('chr_0027_tangtang_attack3_projhit'),
    ),
  ).toHaveLength(4);
});

it('莱万汀终结技清除提前中断连携留下的普通攻击缓存', async () => {
  const scenario = createEmptyScenario('laevatain-mode-offset', '强化普攻接续');
  scenario.tracks[0] = track('laevatain', [
    ['basicAttack', 'basicAttack5', 100],
    ['comboSkill', 'comboSkill', 146],
    ['ultimate', 'ultimate', 208],
    ['enhancedBasicAttack', 'basicAttack1', 300],
  ]);
  const resultReceipts = (
    await createEditorSimulationService().simulate(scenario, 400)
  ).receiptHistory.toArray();
  expect(resultReceipts).toContainEqual(
    expect.objectContaining({
      event: 'SkillStarted',
      frame: 300,
      data: expect.objectContaining({ skillId: 'chr_0016_laevat_ult_attack1' }),
    }),
  );
  expect(
    resultReceipts.filter(
      entry => entry.event === 'SkillInputResolvedToDifferentSkill' && entry.frame === 300,
    ),
  ).toEqual([]);
});

it('腐蚀重复施加在正式切面恢复后仍继承累计减抗', async () => {
  const scenario = createEmptyScenario('corrosion-reapplication', '腐蚀继承');
  scenario.tracks[0] = track('si', []);
  scenario.tracks[1] = track('arcane', [
    ['battleSkill', 'battleSkill', 191],
    ['battleSkill', 'battleSkill', 743],
  ]);
  scenario.tracks[1]!.operator!.talentStates = { '1': 2 };
  scenario.tracks[2] = track('tangtang', [
    ['battleSkill', 'battleSkill', 3],
    ['battleSkill', 'battleSkill', 79],
    ['battleSkill', 'battleSkill', 650],
    ['battleSkill', 'battleSkill', 802],
  ]);
  for (const item of scenario.tracks) {
    if (item === null) continue;
    item.skillCasts.forEach((cast, index) => {
      cast.id = `${item.id}:${index}`;
    });
  }
  const session = createNodeBattle(gameDataRepository, scenario);
  session.advance(700);
  expect(
    session
      .readHistory()
      .toArray()
      .some(
        entry =>
          entry.event === 'BuffApplied' &&
          entry.data?.buffId === 'buff_common_natural_cryst_triggered_wrapper',
      ),
  ).toBe(true);
  const uninterrupted = restoreAndAdvance(session, 1400);
  const result = session.collectResult();
  expect(uninterrupted).toEqual(result);
  const effects = result.receiptHistory
    .toArray()
    .filter(
      entry =>
        entry.data?.buffId === 'buff_common_natural_cryst_triggered_wrapper' &&
        entry.buffAttributeEffects?.some(effect => effect.attribute === 'PhysicalResistance'),
    );
  const value = (entry: (typeof effects)[number]) =>
    entry.buffAttributeEffects!.find(effect => effect.attribute === 'PhysicalResistance')!.value;
  const replacementIndex = effects.findIndex(
    entry => entry.event === 'BuffApplied' && entry.frame === 763,
  );
  expect(replacementIndex).toBeGreaterThan(0);
  expect(value(effects[replacementIndex]!)).toBe(value(effects[replacementIndex - 1]!));
  for (const entry of effects.filter(entry => entry.frame > 763)) {
    expect(value(entry)).toBeLessThanOrEqual(value(effects[replacementIndex]!));
  }
});

it('正式编辑器装配从导出SkillSetting读取技力恢复暂停', async () => {
  const scenario = createEmptyScenario('native-resource-settings', '导出恢复暂停');
  scenario.tracks[0] = track('xaihi', [['battleSkill', 'battleSkill', 3]]);
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 80);
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const firstRecovery = result.receiptHistory
    .toArray()
    .find(e => e.event === 'SpChanged' && e.frame > 3 && e.data?.source === 'autoRecovery');
  // Fifteen full paused ticks after the cast; the following frame resumes recovery.
  expect(firstRecovery?.frame).toBe(19);
  const facts = result.resourceCurves.sp.points;
  const originalFacts = JSON.stringify(facts);
  const drawing = resourceDisplayPoints(facts, -scenario.battle.prepFrames, 80);
  const deducted = facts.find(p => p.frame === 3 && p.source !== 'autoRecovery');
  expect(deducted).toBeDefined();
  expect(drawing).toContainEqual({ frame: 18, value: deducted!.value });
  expect(drawing.filter(p => p.frame > 3 && p.frame < 19)).toEqual([
    { frame: 18, value: deducted!.value },
  ]);
  expect(facts.find(p => p.frame === 19)).toMatchObject({ source: 'autoRecovery' });
  expect(JSON.stringify(facts)).toBe(originalFacts);
});

it('别礼非主控战技跳转到支援分支并在同帧通过Buff启动返还技力', async () => {
  const scenario = createEmptyScenario('last-rite-support-refund', '非主控支援分支返还');
  scenario.tracks[0] = track('arcane', []);
  scenario.tracks[1] = track('last-rite', [['battleSkill', 'battleSkill', 16]]);
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 100);
  const resultReceipts = result.receiptHistory.toArray();
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const refunds = resultReceipts.filter(
    e => e.event === 'SpChanged' && e.data?.gainKind === 'refund',
  );
  expect(refunds).toEqual([
    expect.objectContaining({
      frame: 16,
      sourceId: 'last-rite',
      data: expect.objectContaining({ baseValue: 30, actualValue: 30 }),
    }),
  ]);
  expect(resultReceipts).toContainEqual(
    expect.objectContaining({
      event: 'BuffApplied',
      frame: 16,
      data: expect.objectContaining({ buffId: 'buff_chr_0026_lastrite_normal_skill_self' }),
    }),
  );
});

it.each([
  ['basicAttack2', 2, 30],
  ['basicAttack3', 2, 37],
  ['basicAttack3', 12, 77],
] as const)(
  '别礼%s等级%i按实际单击黑板倍率而非显示总倍率均分',
  async (skillId, level, multiplier) => {
    const scenario = createEmptyScenario('last-rite-hit-scale', '实际倍率与显示倍率');
    const owner = track('last-rite', [['basicAttack', skillId, 10]]);
    owner.operator!.skillLevels.basicAttack = level;
    scenario.tracks[0] = owner;
    const before = JSON.stringify(scenario);
    const result = await createEditorSimulationService().simulate(scenario, 120);
    expect(JSON.stringify(scenario)).toBe(before);
    expect(result.executionDiagnostics).toEqual([]);
    const hits = result.receiptHistory
      .toArray()
      .filter(e => e.event === 'DamageApplied' && e.data?.castId === `last-rite:${skillId}`);
    expect(hits).toHaveLength(2);
    for (const hit of hits) expect(hit.data?.skillMultiplierPercent).toBeCloseTo(multiplier);
  },
);

it.each([true, false])('守墓人之赠重击增伤要求受益者为主控（主控=%s）', async controlled => {
  const scales: number[] = [];
  for (const potential of [0, 1]) {
    const scenario = createEmptyScenario('last-rite-potential-heavy', '潜能重击增伤主控条件');
    // 固定主控身份以对照原生前后台分支，不能由普攻自动切人。
    scenario.battle.automaticControlSwitches = false;
    scenario.tracks[0] = track('arcane', []);
    const owner = track('last-rite', [
      ['battleSkill', 'battleSkill', 1],
      ['basicAttack', 'basicAttack4', 100],
    ]);
    owner.operator!.potential = potential;
    scenario.tracks[1] = owner;
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'controlSwitch'),
      {
        kind: 'controlSwitch' as const,
        id: 'diagnostic-control',
        frame: 0,
        owner: operatorOwner(scenario, controlled ? 1 : 0),
      },
    ];
    const before = JSON.stringify(scenario);
    const result = await createEditorSimulationService().simulate(scenario, 200);
    const resultReceipts = result.receiptHistory.toArray();
    expect(JSON.stringify(scenario)).toBe(before);
    expect(result.executionDiagnostics).toEqual([]);
    expect(
      resultReceipts.some(
        e =>
          e.event === 'BuffApplied' &&
          e.targetId === 'last-rite' &&
          e.data?.buffId === 'buff_chr_0026_lastrite_normal_skill',
      ),
    ).toBe(true);
    const hits = resultReceipts.filter(
      e => e.event === 'DamageApplied' && e.data?.castId === 'last-rite:basicAttack4',
    );
    expect(hits).toHaveLength(1);
    scales.push(Number(hits[0]!.data?.damageScaleMultiplier));
  }
  expect(scales[1]! - scales[0]!).toBeCloseTo(controlled ? 0.2 : 0);
});

it('艾尔黛拉非主控连携的投射物命中仍回复终结技能量', async () => {
  const scenario = createEmptyScenario('ardelia-combo-energy', '非主控连携回能');
  scenario.tracks[0] = track('arcane', []);
  scenario.tracks[1] = track('ardelia', [['comboSkill', 'comboSkill', 10]]);
  const before = JSON.stringify(scenario);
  const result = await createNodeSimulation(gameDataRepository).simulate(scenario, 150);
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const gains = result.receiptHistory
    .toArray()
    .filter(e => e.event === 'UltimateEnergyChanged' && e.targetId === 'ardelia');
  expect(gains).toEqual([
    expect.objectContaining({
      sourceId: 'ardelia',
      data: expect.objectContaining({ baseValue: 10, actualValue: 10, applied: true }),
    }),
  ]);
});

it('卡缪基础被动在蝠翼实体结束时清理持续时间图标', async () => {
  const scenario = createEmptyScenario('camille-passive-finish', '蝠翼实体清理');
  scenario.tracks[0] = track('arcane', []);
  scenario.tracks[1] = track('camille', [['battleSkill', 'battleSkill', 16]]);
  const before = JSON.stringify(scenario);
  const result = await createNodeSimulation(gameDataRepository).simulate(scenario, 2000);
  expect(result.executionDiagnostics).toEqual([]);
  expect(JSON.stringify(scenario)).toBe(before);
  const entries = result.receiptHistory.toArray();
  const ended = entries.find(
    e =>
      e.event === 'AbilityEntityFinished' &&
      e.data?.abilityEntityId === 'abilityentity_chr_0033_camille_normal_skill',
  );
  expect(ended).toBeDefined();
  const icon = entries.filter(
    e => e.data?.buffId === 'buff_chr_0033_camille_normal_skill_bat_duration_icon',
  );
  expect(icon.find(e => e.event === 'BuffApplied')).toBeDefined();
  expect(icon.filter(e => e.event === 'BuffFinished')).toEqual([
    expect.objectContaining({
      frame: ended!.frame,
      targetId: 'camille',
      data: expect.objectContaining({ reason: 'other' }),
    }),
  ]);
});

it('别礼原生基础被动拒绝通用回能，保留专属回能与不足能量时的强制扣费', async () => {
  const scenario = createEmptyScenario('last-rite-recovery', '公开轴回能来源最小回归');
  scenario.tracks[0] = track('xaihi', [['battleSkill', 'battleSkill', 3]]);
  scenario.tracks[1] = track('last-rite', [
    ['battleSkill', 'battleSkill', 16],
    ['ultimate', 'ultimate', 100],
  ]);
  const before = JSON.stringify(scenario);
  const result = await createNodeSimulation(gameDataRepository).simulate(scenario, 110);
  const resultReceipts = result.receiptHistory.toArray();
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([
    expect.objectContaining({
      frame: 100,
      sourceId: 'last-rite',
      reasons: ['costPaymentRejected'],
    }),
  ]);
  expect(resultReceipts).toContainEqual(
    expect.objectContaining({
      event: 'BuffApplied',
      targetId: 'last-rite',
      data: expect.objectContaining({ buffId: 'buff_chr_0026_lastrite_passive' }),
    }),
  );
  const energy = resultReceipts.filter(
    e => e.event === 'UltimateEnergyChanged' && e.targetId === 'last-rite',
  );
  for (const sourceId of ['xaihi', 'last-rite']) {
    expect(energy).toContainEqual(
      expect.objectContaining({
        sourceId,
        data: expect.objectContaining({ baseValue: 6.5, applied: false, actualValue: 0 }),
      }),
    );
  }
  expect(energy).toContainEqual(
    expect.objectContaining({
      frame: 16,
      sourceId: 'last-rite',
      data: expect.objectContaining({ baseValue: 16, applied: true, actualValue: 16 }),
    }),
  );
  expect(energy).toContainEqual(
    expect.objectContaining({
      frame: 100,
      sourceId: 'last-rite',
      data: expect.objectContaining({ actualValue: -16, currentValue: 0 }),
    }),
  );
});

it.each([true, false])('赛希晶体仅被主控重击消费且正确保留来源（主控=%s）', async controlled => {
  const scenario = createEmptyScenario('xaihi-enhance-source', '晶体增幅来源');
  // 固定主控身份以对照原生前后台分支，不能由普攻自动切人。
  scenario.battle.automaticControlSwitches = false;
  const healer = track('xaihi', [['battleSkill', 'battleSkill', 1]]);
  healer.operator!.potential = 1;
  healer.gears = {
    armor: null,
    gloves: { gearSlug: 'item_equip_t4_suit_usp02_hand_02', artificingLevels: [3, 3, 3] },
    accessory1: { gearSlug: 'item_equip_t4_suit_usp02_edc_04', artificingLevels: [3, 3] },
    accessory2: { gearSlug: 'item_equip_t4_suit_usp02_edc_04', artificingLevels: [3, 3] },
  };
  scenario.tracks[0] = track('arcane', [['basicAttack', 'basicAttack5', 120]]);
  scenario.tracks[1] = healer;
  scenario.markers = [
    ...scenario.markers.filter(marker => marker.kind !== 'controlSwitch'),
    {
      kind: 'controlSwitch' as const,
      id: 'control:actor',
      frame: 0,
      owner: operatorOwner(scenario, controlled ? 0 : 1),
    },
  ];
  const before = JSON.stringify(scenario);
  const result = await createNodeSimulation(gameDataRepository).simulate(scenario, 300);
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const entries = result.receiptHistory.toArray();
  expect(entries.some(e => e.event === 'DamageApplied' && e.sourceId === 'arcane')).toBe(true);
  expect(entries).toContainEqual(
    expect.objectContaining({
      event: 'BuffApplied',
      targetId: 'arcane',
      data: expect.objectContaining({ buffId: 'buff_chr_0011_seraph_normal_skill_heal' }),
    }),
  );
  const carrier = entries.find(
    e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_common_affixes_enhance_spell',
  );
  const parent = entries.find(
    e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0011_seraph_potential_1_atkup',
  );
  if (!controlled) {
    expect(parent).toBeUndefined();
    expect(carrier).toBeUndefined();
    expect(
      entries.some(
        e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0011_seraph_mainchr_heal',
      ),
    ).toBe(false);
    expect(
      entries.some(
        e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0011_seraph_combo_count',
      ),
    ).toBe(false);
    return;
  }
  expect(parent).toBeDefined();
  expect(carrier).toBeDefined();
  expect(carrier!.sourceId).toBe('xaihi');
  expect(carrier!.sourceId).toBe(parent!.sourceId);
  expect(carrier!.targetId).toBe('arcane');
  expect(
    entries.find(
      e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0011_seraph_normal_skill_heal',
    )?.sourceId,
  ).toMatch(/^ability-entity:/);
  expect(
    entries.find(
      e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0011_seraph_mainchr_heal',
    )?.sourceId,
  ).toBe('xaihi');
  expect(
    entries.find(
      e =>
        e.event === 'BuffApplied' &&
        e.data?.buffId === 'buff_equipsuit_usp_02_AddAttack' &&
        e.targetId === 'arcane',
    ),
  ).toMatchObject({ sourceId: 'xaihi', frame: carrier!.frame });
});

it('诀腐蚀天赋按等级与潜能修改时长和减抗上限，切面恢复不重复收集', () => {
  let baseMaximum = 0;
  for (const [talent, potential, seconds, effectiveness] of [
    [0, 0, 15, 1],
    [1, 0, 20, 1.05],
    [2, 0, 25, 1.1],
    [0, 5, 15, 1],
    [2, 5, 30, 1.3],
  ] as const) {
    const scenario = createEmptyScenario('arcane-corrosion', '直接创建腐蚀');
    const operator = track('arcane', [['ultimate', 'ultimate', 1]]);
    operator.operator!.potential = potential;
    operator.operator!.talentStates = { '1': talent };
    scenario.tracks[0] = operator;
    const session = createNodeBattle(gameDataRepository, scenario);
    session.advance(150);
    const uninterrupted = restoreAndAdvance(session, 1500);
    expect(uninterrupted).toEqual(session.collectResult());
    const entries = session
      .collectResult()
      .receiptHistory.toArray()
      .filter(e => e.data?.buffId === 'buff_common_natural_natural_corrupt_do');
    const start = entries.find(e => e.event === 'BuffApplied');
    const end = entries.find(e => e.event === 'BuffFinished');
    expect(start).toBeDefined();
    expect(end).toBeDefined();
    expect(end!.frame - start!.frame).toBe(seconds * 30);
    // 每跳先累加，再截断到减抗上限。同帧可同时记录两次属性变化，取结算后的值。
    const resistance = uninterrupted.receiptHistory
      .toArray()
      .flatMap(entry =>
        (entry.buffAttributeEffects ?? []).filter(
          effect => effect.attribute === 'PhysicalResistance',
        ),
      )
      .at(-1);
    expect(resistance?.value).toBeLessThan(0);
    if (talent === 0) baseMaximum = resistance!.value;
    expect(resistance?.value).toBeCloseTo(baseMaximum * effectiveness);
  }
});

it('动火用十秒增伤按全局时钟推进，被另一干员的终结技膨胀延长', async () => {
  const scenario = createEmptyScenario('hot-work-clock', '套装默认时钟');
  const operator = track('arcane', [['ultimate', 'ultimate', 1]]);
  operator.gears = {
    accessory2: null,
    armor: { gearSlug: 'item_equip_t4_suit_fire_natr01_body_02', artificingLevels: [3, 3, 3] },
    gloves: { gearSlug: 'item_equip_t4_suit_fire_natr01_hand_04', artificingLevels: [3, 3, 3] },
    accessory1: { gearSlug: 'item_equip_t4_suit_fire_natr01_edc_04', artificingLevels: [3, 3, 3] },
  };
  scenario.tracks[0] = operator;
  scenario.tracks[1] = track('tangtang', [['ultimate', 'ultimate', 120]]);
  const resultReceipts = (
    await createNodeSimulation(gameDataRepository).simulate(scenario, 600)
  ).receiptHistory.toArray();
  const buffs = resultReceipts.filter(
    e => e.data?.buffId === 'buff_equipsuit_fninflict_01_poisedamageadd',
  );
  const start = buffs.find(e => e.event === 'BuffApplied');
  const end = buffs.find(e => e.event === 'BuffFinished');
  expect(start).toBeDefined();
  expect(end).toBeDefined();
  expect(
    resultReceipts.some(
      e =>
        e.event === 'TimeDilationStarted' &&
        e.sourceId === 'tangtang' &&
        e.frame > start!.frame &&
        e.frame < end!.frame,
    ),
  ).toBe(true);
  expect(end!.frame - start!.frame).toBeGreaterThan(300);
});

it('艾尔黛拉终结后续命中读取中途施加的赛希增幅，不冻结施法时增益', async () => {
  const scenario = createEmptyScenario('ardelia-live-enhance', '持续技能中途增幅');
  scenario.tracks[0] = track('ardelia', [['ultimate', 'ultimate', 1]]);
  scenario.tracks[1] = track('xaihi', [['ultimate', 'ultimate', 100]]);
  scenario.tracks[0]!.initialState.ultimateEnergy = 90;
  scenario.tracks[1]!.initialState.ultimateEnergy = 80;
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 450);
  const resultReceipts = result.receiptHistory.toArray();
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const applied = resultReceipts.find(
    e =>
      e.event === 'BuffApplied' &&
      e.targetId === 'ardelia' &&
      e.data?.buffId === 'buff_chr_0011_seraph_ultimate_effect_2',
  );
  expect(applied).toBeDefined();
  const hits = resultReceipts.filter(
    e => e.event === 'DamageApplied' && e.data?.castId === 'ardelia:ultimate',
  );
  const early = hits.filter(e => e.sequence < applied!.sequence);
  const late = hits.filter(e => e.sequence > applied!.sequence);
  expect(early.length).toBeGreaterThan(0);
  expect(late.length).toBeGreaterThan(0);
  for (const hit of early) expect(hit.data?.damageScaleMultiplier).toBeCloseTo(1);
  for (const hit of late) {
    expect(Number(hit.data?.damageScaleMultiplier)).toBeGreaterThan(1);
    expect(hit.data?.attack).toBe(early[0]!.data?.attack);
    expect(hit.data?.skillMultiplierPercent).toBe(165);
    expect(Number(hit.data?.expectedDamage)).toBeGreaterThan(
      Number(early[0]!.data?.expectedDamage),
    );
  }
});

it.each([true, false])('赛希连携天赋要求命中前已有寒冷（预附着=%s）', async prepared => {
  const scenario = createEmptyScenario('xaihi-existing-infliction', '天赋既有附着条件');
  scenario.tracks[0] = track(
    'xaihi',
    prepared
      ? [
          ['comboSkill', 'comboSkill', 1],
          ['comboSkill', 'comboSkill', 100],
        ]
      : [['comboSkill', 'comboSkill', 100]],
  );
  if (prepared) scenario.tracks[0]!.skillCasts[0]!.id = 'prepare-cryo';
  scenario.tracks[0]!.operator!.talentStates = { '0': 2 };
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 180);
  const resultReceipts = result.receiptHistory.toArray();
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const hits = resultReceipts.filter(
    e =>
      e.event === 'DamageApplied' &&
      e.data?.castId === 'xaihi:comboSkill' &&
      e.data?.skillType === 'comboSkill' &&
      String(e.data?.stepKey).includes('launchProjectile'),
  );
  expect(hits).toHaveLength(1);
  const buffs = resultReceipts.filter(
    e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0011_seraph_talent_1_crystup',
  );
  expect(buffs).toHaveLength(prepared ? 1 : 0);
  if (prepared) {
    expect(buffs[0]!.frame).toBe(hits[0]!.frame);
    expect(buffs[0]!.sequence).toBeLessThan(hits[0]!.sequence);
  }
  expect(hits[0]!.data?.damageScaleMultiplier).toBeCloseTo(prepared ? 1.1 : 1);
});

it.each([
  ['ardelia', 'buff_common_natural_natural_corrupt_do', 7],
  ['xaihi', 'buff_chr_0011_seraph_talent_1_crystup', 5],
] as const)('%s敌方增益使用全局时钟，随另一干员终结技顺延', async (slug, buffId, seconds) => {
  async function simulate(ultimateFrame?: number) {
    const scenario = createEmptyScenario('enemy-buff-clock', '敌方Buff时钟');
    scenario.tracks[0] = track(slug, [['comboSkill', 'comboSkill', 1]]);
    if (slug === 'xaihi') {
      // 原生天赋检查既有寒冷附着/冻结，不能用空木桩假装条件成立。
      scenario.tracks[0] = track(slug, [
        ['comboSkill', 'comboSkill', 1],
        ['comboSkill', 'comboSkill', 100],
      ]);
      scenario.tracks[0]!.skillCasts[0]!.id = 'prepare-cryo';
    }
    scenario.tracks[0]!.operator!.talentStates = { '0': 2 };
    scenario.tracks[1] = track(
      'tangtang',
      ultimateFrame === undefined ? [] : [['ultimate', 'ultimate', ultimateFrame]],
    );
    scenario.tracks[1]!.initialState.ultimateEnergy = 90;
    const result = await createNodeSimulation(gameDataRepository).simulate(scenario, 700);
    expect(result.executionDiagnostics).toEqual([]);
    const entries = result.receiptHistory.toArray();
    const start = entries.find(e => e.event === 'BuffApplied' && e.data?.buffId === buffId);
    const end = entries.find(e => e.event === 'BuffFinished' && e.data?.buffId === buffId);
    expect(start).toBeDefined();
    expect(end).toBeDefined();
    return { entries, start: start!.frame, end: end!.frame };
  }
  const normal = await simulate();
  const slowed = await simulate(normal.start + 2);
  expect(
    slowed.entries.some(
      e =>
        e.event === 'TimeDilationStarted' &&
        e.sourceId === 'tangtang' &&
        e.data?.kind === 'global' &&
        e.frame > slowed.start &&
        e.frame < slowed.end,
    ),
  ).toBe(true);
  expect(slowed.start).toBe(normal.start);
  expect(slowed.end).toBeGreaterThan(normal.end);
  // 来源技能本身也可能产生全局膨胀；这里只验证额外终结技继续延长寿命。
  expect(normal.end - normal.start).toBeGreaterThanOrEqual(seconds * 30 - 1);
});

it.each([true, false])('赫拉芬格连携增益要求目标已有寒冷附着（附着=%s）', async withCryo => {
  const scenario = createEmptyScenario('khravengger-cryo-gate', '连携目标附着条件');
  scenario.tracks[0] = track('xaihi', withCryo ? [['comboSkill', 'comboSkill', 10]] : []);
  const owner = track('last-rite', [['comboSkill', 'comboSkill', 100]]);
  owner.weapon = {
    weaponSlug: 'wpn_claym_0013',
    level: 90,
    tuned: true,
    potential: 0,
    traitLevels: [9, 9, 4],
  };
  scenario.tracks[1] = owner;
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 250);
  const resultReceipts = result.receiptHistory.toArray();
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  expect(resultReceipts.some(e => e.event === 'DamageApplied' && e.sourceId === 'last-rite')).toBe(
    true,
  );
  const applied = resultReceipts.filter(
    e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_wpn_claym_0013_combo_skill',
  );
  if (withCryo) {
    // The 0.1-second marker is a hit debounce, not a once-per-cast guard.
    expect(applied).toHaveLength(2);
    expect(applied[1]!.frame - applied[0]!.frame).toBeGreaterThanOrEqual(3);
    for (const entry of applied) expect(entry.targetId).toBe('last-rite');
  } else expect(applied).toEqual([]);
});

it.each([true, false])('爆破单元区分同元素爆发与异色反应（同元素=%s）', async sameElement => {
  const scenario = createEmptyScenario('detonation-burst-gate', '爆发与异色反应');
  scenario.tracks[0] = sameElement
    ? track('xaihi', [['comboSkill', 'comboSkill', 1]])
    : track('perlica', [['battleSkill', 'battleSkill', 1]]);
  scenario.tracks[0]!.id = 'primer';
  scenario.tracks[0]!.skillCasts[0]!.id = 'primer-combo';
  const owner = track('xaihi', [['comboSkill', 'comboSkill', 100]]);
  owner.weapon = {
    weaponSlug: 'wpn_funnel_0008',
    level: 90,
    tuned: true,
    potential: 0,
    traitLevels: [9, 9, 6],
  };
  scenario.tracks[1] = owner;
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 250);
  const resultReceipts = result.receiptHistory.toArray();
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const infliction = resultReceipts.find(
    e => e.event === 'ElementalInflictionApplied' && e.sourceId === 'xaihi',
  );
  expect(infliction?.data?.outcomeKind).toBe(sameElement ? 'burst' : 'compoundStatus');
  const buffs = resultReceipts.filter(
    e =>
      e.event === 'BuffApplied' && e.data?.buffId === 'buff_wpn_funnel_0008_magic_damage_taken_up',
  );
  if (sameElement) expect(buffs).toHaveLength(1);
  else expect(buffs).toEqual([]);
});

it.each([0, 1, 4])('别礼连携按实际消费的%i层寒冷拆分附加伤害与基础伤害', async layers => {
  const scenario = createEmptyScenario('last-rite-consumed-scales', '连携消费倍率');
  const primer = track(
    'xaihi',
    [1, 150, 300, 450].slice(4 - layers).map(frame => ['comboSkill', 'comboSkill', frame] as const),
  );
  primer.skillCasts.forEach((cast, index) => {
    cast.id = `primer:${index}`;
  });
  scenario.tracks[0] = primer;
  scenario.tracks[1] = track('last-rite', [['comboSkill', 'comboSkill', 600]]);
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 750);
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const hits = result.receiptHistory
    .toArray()
    .filter(e => e.event === 'DamageApplied' && e.data?.castId === 'last-rite:comboSkill');
  expect(hits).toHaveLength(3);
  for (const [index, expected] of [160, 240 * layers, 160].entries()) {
    expect(hits[index]!.data?.skillMultiplierPercent).toBeCloseTo(expected, 3);
  }
  expect(hits[1]!.frame).toBe(hits[2]!.frame);
  expect(hits[0]!.frame).toBeLessThan(hits[1]!.frame);
  expect(hits[1]!.skillMultiplierCalculation?.rightCalculation).toMatchObject({
    sourceKind: 'buffTagStackCount',
    rightKey: 'Skill/Character/Common/SpellInflict/CrystInflict',
    result: layers,
  });
});

it.each([true, false])('潮涌只由持有者输出的二层附着触发（本人=%s）', async ownInfliction => {
  const scenario = createEmptyScenario('tide-surge-owner', '套装附着来源');
  const caster = track('perlica', [
    ['battleSkill', 'battleSkill', 1],
    ['battleSkill', 'battleSkill', 100],
  ]);
  caster.skillCasts[0]!.id = 'first-electric';
  scenario.tracks[0] = caster;
  scenario.tracks[1] = track('last-rite', []);
  scenario.tracks[ownInfliction ? 0 : 1]!.gears = {
    armor: null,
    gloves: { gearSlug: 'item_equip_t4_suit_burst01_hand_01', artificingLevels: [3, 3, 3] },
    accessory1: { gearSlug: 'item_equip_t4_suit_burst01_edc_01', artificingLevels: [3, 3, 3] },
    accessory2: { gearSlug: 'item_equip_t4_suit_burst01_edc_01', artificingLevels: [3, 3, 3] },
  };
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 220);
  const resultReceipts = result.receiptHistory.toArray();
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  expect(
    resultReceipts.some(
      e => e.event === 'ElementalInflictionApplied' && e.data?.currentLayers === 2,
    ),
  ).toBe(true);
  const buffs = resultReceipts.filter(
    e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_equipsuit_burst_01_spelldmgup',
  );
  if (ownInfliction) {
    expect(buffs).toHaveLength(1);
    expect(buffs[0]?.targetId).toBe('perlica');
  } else expect(buffs).toEqual([]);
});

it('赫拉芬格战技附着增益使用全局时钟，被全屏终结技顺延', async () => {
  async function simulate(withUltimate: boolean) {
    const scenario = createEmptyScenario('khravengger-clock', '武器增益默认时钟');
    const owner = track('last-rite', [
      ['basicAttack', 'basicAttack1', 3],
      ['battleSkill', 'battleSkill', 16],
      ['basicAttack', 'basicAttack4', 100],
    ]);
    owner.weapon = {
      weaponSlug: 'wpn_claym_0013',
      level: 90,
      tuned: true,
      potential: 0,
      traitLevels: [9, 9, 4],
    };
    owner.operator!.talentStates = { '0': 2, '1': 2 };
    scenario.tracks[0] = owner;
    scenario.tracks[1] = track('tangtang', withUltimate ? [['ultimate', 'ultimate', 200]] : []);
    scenario.tracks[1]!.initialState.ultimateEnergy = 90;
    const before = JSON.stringify(scenario);
    const result = await createNodeSimulation(gameDataRepository).simulate(scenario, 700);
    const resultReceipts = result.receiptHistory.toArray();
    expect(result.executionDiagnostics).toEqual([]);
    expect(JSON.stringify(scenario)).toBe(before);
    const buffs = resultReceipts.filter(e => e.data?.buffId === 'buff_wpn_claym_0013_normal_skill');
    const starts = buffs.filter(e => e.event === 'BuffApplied');
    expect(starts).toHaveLength(1);
    const end = buffs.find(e => e.event === 'BuffFinished');
    expect(end?.data?.reason).toBe('lifetime');
    return { start: starts[0]!.frame, end: end!.frame, entries: resultReceipts };
  }
  const normal = await simulate(false);
  const slowed = await simulate(true);
  expect(
    slowed.entries.some(
      e =>
        e.event === 'TimeDilationStarted' &&
        e.sourceId === 'tangtang' &&
        e.data?.kind === 'global' &&
        e.frame > normal.start &&
        e.frame < normal.end,
    ),
  ).toBe(true);
  expect(slowed.start).toBe(normal.start);
  expect(slowed.end).toBeGreaterThan(normal.end);
  expect(normal.end - normal.start).toBeGreaterThanOrEqual(449);
  expect(normal.end - normal.start).toBeLessThanOrEqual(450);
});

it('别礼连携后的残留停帧可使连续A2第二击晚于后续A3输入', async () => {
  // 公开轴主控诊断的454/521/542/572帧整体减453，仅保留影响边界的技能。
  // 延后A3只用于证明第二击可达，绝不能据此移动原始轴输入或补发已中断的命中。
  async function simulate(withCombo: boolean, a3Frame: number) {
    const scenario = createEmptyScenario('last-rite-a2-boundary', '连携后普攻边界');
    scenario.tracks[0] = track('last-rite', [
      ...(withCombo ? [['comboSkill', 'comboSkill', 1] as const] : []),
      ['basicAttack', 'basicAttack1', 68],
      ['basicAttack', 'basicAttack2', 89],
      ['basicAttack', 'basicAttack3', a3Frame],
    ]);
    const before = JSON.stringify(scenario);
    const result = await createNodeSimulation(gameDataRepository).simulate(scenario, 180);
    expect(result.executionDiagnostics).toEqual([]);
    expect(JSON.stringify(scenario)).toBe(before);
    return result.receiptHistory.toArray();
  }
  const ordinary = await simulate(false, 119);
  const interrupted = await simulate(true, 119);
  const delayed = await simulate(true, 130);
  const a2Hits = (entries: typeof ordinary) =>
    entries.filter(e => e.event === 'DamageApplied' && e.data?.castId === 'last-rite:basicAttack2');
  expect(a2Hits(ordinary)).toHaveLength(2);
  expect(a2Hits(interrupted)).toHaveLength(1);
  expect(a2Hits(delayed)).toHaveLength(2);
  expect(a2Hits(delayed)[1]!.frame).toBeGreaterThanOrEqual(119);
  expect(
    interrupted.find(
      e => e.event === 'SkillInterrupted' && e.data?.castId === 'last-rite:basicAttack2',
    )?.frame,
  ).toBe(119);
  expect(
    interrupted.find(e => e.event === 'SkillStarted' && e.data?.castId === 'last-rite:basicAttack3')
      ?.frame,
  ).toBe(119);
});

it('艾尔黛拉连携半额溅射排除主目标，不重复命中唯一木桩', async () => {
  const scenario = createEmptyScenario('ardelia-splash-exclusion', '连携主目标与溅射');
  scenario.tracks[0] = track('ardelia', [['comboSkill', 'comboSkill', 1]]);
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 200);
  const resultReceipts = result.receiptHistory.toArray();
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const hits = resultReceipts.filter(e => e.event === 'DamageApplied');
  expect(hits.map(e => e.data?.skillMultiplierPercent)).toEqual([100, 250]);
  expect(
    resultReceipts.some(
      e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_common_natural_natural_corrupt_do',
    ),
  ).toBe(true);
});

it.each([true, false])('诀集束攻击仅由主控重击触发（主控=%s）', async controlled => {
  const scenario = createEmptyScenario('arcane-cluster-controller', '集束攻击来源');
  // 固定主控身份以对照原生前后台分支，不能由普攻自动切人。
  scenario.battle.automaticControlSwitches = false;
  scenario.tracks[0] = track('arcane', [['ultimate', 'ultimate', 1]]);
  scenario.tracks[1] = track('last-rite', [['basicAttack', 'basicAttack4', 100]]);
  scenario.tracks[0]!.initialState.ultimateEnergy = 100;
  scenario.markers = [
    ...scenario.markers.filter(marker => marker.kind !== 'controlSwitch'),
    {
      kind: 'controlSwitch' as const,
      id: 'diagnostic-control',
      frame: 0,
      owner: operatorOwner(scenario, controlled ? 1 : 0),
    },
  ];
  const before = JSON.stringify(scenario);
  const result = await createEditorSimulationService().simulate(scenario, 300);
  expect(JSON.stringify(scenario)).toBe(before);
  expect(result.executionDiagnostics).toEqual([]);
  const entries = result.receiptHistory.toArray();
  expect(
    entries.some(e => e.event === 'DamageApplied' && e.data?.castId === 'last-rite:basicAttack4'),
  ).toBe(true);
  expect(
    entries.some(
      e =>
        e.event === 'BuffApplied' &&
        e.data?.buffId === 'buff_chr_0032_lizhiyan_ultimate_skill_inaura',
    ),
  ).toBe(true);
  const layers = entries.filter(
    e =>
      e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0032_lizhiyan_ultimate_skill_layer',
  );
  const lasers = entries.filter(
    e => e.event === 'DamageApplied' && String(e.data?.stepKey).includes('laser'),
  );
  if (controlled) {
    expect(layers).toHaveLength(1);
    expect(lasers).toHaveLength(4);
    for (const laser of lasers) expect(laser.sourceId).toBe('arcane');
  } else {
    expect(layers).toEqual([]);
    expect(lasers).toEqual([]);
  }
});

it('秘仪在本地58帧命中，队友即时连携的全局膨胀仍可延后命中但不阻止输入', async () => {
  const frames: number[] = [];
  for (const withCombo of [false, true]) {
    const scenario = createEmptyScenario('arcana-global-clock', '秘仪与队友连携');
    scenario.tracks[0] = track('arcane', [['ultimate', 'arcana', 1]]);
    scenario.tracks[0]!.initialState.ultimateEnergy = 100;
    scenario.tracks[0]!.operator!.talentStates = { '0': 2, '1': 2 };
    // The public axis uses the will branch; an unequipped Arcane takes the intellect branch.
    scenario.tracks[0]!.gears = {
      armor: { gearSlug: 'item_equip_t4_suit_usp02_body_03', artificingLevels: [3, 3] },
      gloves: { gearSlug: 'item_equip_t4_suit_usp02_hand_03', artificingLevels: [3, 3, 3] },
      accessory1: { gearSlug: 'item_equip_t4_suit_usp02_edc_04', artificingLevels: [3, 3] },
      accessory2: { gearSlug: 'item_equip_t4_suit_usp02_edc_04', artificingLevels: [3, 3] },
    };
    if (withCombo) scenario.tracks[1] = track('last-rite', [['comboSkill', 'comboSkill', 50]]);
    const before = JSON.stringify(scenario);
    const run = await createNodeSimulation(gameDataRepository).simulate(scenario, 160);
    const runReceipts = run.receiptHistory.toArray();
    expect(run.executionDiagnostics).toEqual([]);
    expect(JSON.stringify(scenario)).toBe(before);
    const hits = runReceipts.filter(
      e => e.event === 'DamageApplied' && e.data?.castId === 'arcane:arcana',
    );
    expect(hits).toHaveLength(1);
    frames.push(hits[0]!.frame);
    const scheming = runReceipts.filter(
      e =>
        e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0032_lizhiyan_talent1_vulnerable',
    );
    expect(scheming).toHaveLength(1);
    // The on-hit effect follows the actual actor clock, not the placement time or legacy offset.
    expect(scheming[0]!.frame).toBe(hits[0]!.frame);
    expect(runReceipts.indexOf(scheming[0]!)).toBeLessThan(runReceipts.indexOf(hits[0]!));
    if (withCombo) {
      expect(run.comboWindowDiagnostics.some(e => e.frame === 50)).toBe(true);
      expect(
        runReceipts.find(
          e => e.event === 'SkillStarted' && e.data?.castId === 'last-rite:comboSkill',
        )?.frame,
      ).toBe(50);
    }
  }
  expect(frames[0]).toBe(59);
  expect(frames[1]).toBeGreaterThan(frames[0]!);
});

it('低温症的15秒寿命按全局时钟推进，被队友终结技全屏膨胀延长', async () => {
  const spans: number[][] = [];
  for (const withUltimate of [false, true]) {
    const scenario = createEmptyScenario('last-rite-talent-clock', '低温症默认时钟');
    scenario.tracks[0] = track('last-rite', [['comboSkill', 'comboSkill', 600]]);
    scenario.tracks[0]!.operator!.talentStates = { '0': 2 };
    scenario.tracks[1] = track(
      'xaihi',
      [1, 150, 300, 450].map(frame => ['comboSkill', 'comboSkill', frame] as const),
    );
    scenario.tracks[1]!.skillCasts.forEach((cast, index) => {
      cast.id = `attachment:${index}`;
    });
    if (withUltimate) {
      scenario.tracks[2] = track('tangtang', [['ultimate', 'ultimate', 850]]);
      scenario.tracks[2].initialState.ultimateEnergy = 90;
    }
    const before = JSON.stringify(scenario);
    const run = await createNodeSimulation(gameDataRepository).simulate(scenario, 1500);
    const runReceipts = run.receiptHistory.toArray();
    expect(JSON.stringify(scenario)).toBe(before);
    expect(run.executionDiagnostics).toEqual([]);
    const start = runReceipts.find(
      e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0026_lastrite_talent_1_vul',
    );
    expect(start).toBeDefined();
    const end = runReceipts.find(
      e => e.event === 'BuffFinished' && e.data?.instanceId === start!.data?.instanceId,
    );
    expect(end?.data?.reason).toBe('lifetime');
    if (!withUltimate) expect(end!.frame - start!.frame).toBe(450);
    expect(start!.frame).toBeLessThan(850);
    expect(end!.frame).toBeGreaterThan(850);
    spans.push([start!.frame, end!.frame]);
  }
  expect(spans[1]![0]).toBe(spans[0]![0]);
  expect(spans[1]![1]).toBeGreaterThan(spans[0]![1]!);
});

it('诀秘仪命中时，负时长的筹谋增幅仍然生效', async () => {
  const damage: number[] = [];
  for (const talentLevel of [1, 2]) {
    const scenario = createEmptyScenario('arcana-enhance', '筹谋');
    scenario.tracks[0] = track('arcane', [['ultimate', 'arcana', 1]]);
    scenario.tracks[0]!.operator!.talentStates = { '0': talentLevel };
    const resultReceipts = (
      await createNodeSimulation(gameDataRepository).simulate(scenario, 150)
    ).receiptHistory.toArray();
    const hit = resultReceipts.find(
      e => e.event === 'DamageApplied' && e.data?.skillType === 'ultimate',
    );
    expect(hit).toBeDefined();
    damage.push(hit!.data!.expectedDamage as number);
  }
  expect(damage[1]! / damage[0]!).toBeCloseTo(1.24);
});

it('洛茜在敌人破防但未失衡时仍执行战技后续并施加流血', async () => {
  async function simulate(withNoGuard: boolean) {
    const scenario = createEmptyScenario('rossi-no-guard', '破防不是失衡');
    // 失衡槽设得足够大，先用一次战技建立原生破防 Buff，再测第二次战技。
    firstScenarioEnemy(scenario).enemy.editable.stagger.maximum = 100000;
    firstScenarioEnemy(scenario).enemy.editable.hp = 10000000;
    scenario.tracks[0] = track(
      'rossi',
      withNoGuard
        ? [
            ['battleSkill', 'battleSkill', 1],
            ['battleSkill', 'battleSkill', 100],
          ]
        : [['battleSkill', 'battleSkill', 100]],
    );
    scenario.tracks[0]!.operator!.talentStates = { '0': 2, '1': 2 };
    if (withNoGuard) scenario.tracks[0]!.skillCasts[0]!.id = 'prepare-no-guard';
    return (
      await createNodeSimulation(gameDataRepository).simulate(scenario, 600)
    ).receiptHistory.toArray();
  }
  const ready = await simulate(true);
  const unprepared = await simulate(false);
  const applied = (entries: typeof ready, buffId: string) =>
    entries.some(entry => entry.event === 'BuffApplied' && entry.data?.buffId === buffId);
  expect(applied(ready, 'buff_physical_no_guard')).toBe(true);
  expect(applied(ready, 'buff_chr_0028_wulfa_normal_bleed')).toBe(true);
  expect(
    ready.some(
      entry =>
        entry.event === 'BuffApplied' &&
        entry.data?.buffId === 'buff_chr_0028_wulfa_tut_normalskill_failure' &&
        entry.data?.sourceActionId === 'rossi:battleSkill',
    ),
  ).toBe(false);
  expect(applied(unprepared, 'buff_chr_0028_wulfa_normal_bleed')).toBe(false);
  expect(applied(unprepared, 'buff_chr_0028_wulfa_tut_normalskill_failure')).toBe(true);
});

it('opens Xaihi window, not the controlled teammate window, when both crystal uses are consumed', async () => {
  const scenario = createEmptyScenario('crystal-teammate', '队友消耗支援晶体');
  scenario.battle.durationFrames = 240;
  scenario.tracks[0] = track('arcane', []);
  scenario.tracks[0].skillCasts = [50, 140].map((startFrame, index) => ({
    id: `heavy:${index}`,
    source: {
      kind: 'operatorSkill',
      skillGroupKey: 'basicAttack',
      skillKey: 'chr_0032_lizhiyan_attack5',
    },
    placement: { startFrame },
  }));
  scenario.tracks[1] = track('xaihi', [['battleSkill', 'battleSkill', 1]]);
  const resultReceipts = (
    await createNodeSimulation(gameDataRepository).simulate(scenario, 240)
  ).receiptHistory.toArray();
  const depleted = resultReceipts.find(
    entry =>
      entry.event === 'BuffFinished' &&
      entry.data?.buffId === 'buff_chr_0011_seraph_combo_count' &&
      entry.data?.layers === 2,
  );
  expect(depleted).toBeDefined();
  const windows = resultReceipts.filter(entry => entry.event === 'ComboWindowOpened');
  expect(windows.filter(entry => entry.sourceId === 'xaihi')).toHaveLength(1);
  expect(windows.some(entry => entry.sourceId === 'xaihi' && entry.frame === depleted?.frame)).toBe(
    true,
  );
  expect(windows.filter(entry => entry.sourceId === 'arcane')).toHaveLength(0);
});

it('keeps Tangtang Qingbo cooldown at 10.2 seconds through ordinary combo dilation', async () => {
  const scenario = createEmptyScenario('tangtang-cooldown', '清波冷却回归');
  scenario.battle.durationFrames = 400;
  const tangtang = track('tangtang', [['comboSkill', 'comboSkill', 10]]);
  tangtang.gears = {
    armor: { gearSlug: 'item_equip_t4_suit_combo_cd01_body_01', artificingLevels: [0, 0, 0] },
    gloves: { gearSlug: 'item_equip_t4_suit_combo_cd01_hand_01', artificingLevels: [0, 0, 0] },
    accessory1: { gearSlug: 'item_equip_t4_suit_combo_cd01_edc_01', artificingLevels: [0, 0, 0] },
    accessory2: null,
  };
  scenario.tracks[0] = tangtang;
  // 另一干员的连携与汤汤冷却重叠，不能把普通全局膨胀计入冷却时长。
  scenario.tracks[1] = track('perlica', [['comboSkill', 'comboSkill', 60]]);
  const resultReceipts = (
    await createNodeSimulation(gameDataRepository).simulate(scenario, 400)
  ).receiptHistory.toArray();
  const entries = resultReceipts.filter(
    entry =>
      entry.sourceId === 'tangtang' && entry.data?.skillId === 'chr_0027_tangtang_combo_skill',
  );
  const reserved = entries.find(entry => entry.event === 'SkillCooldownReserved');
  const ready = entries.find(entry => entry.event === 'SkillCooldownReady');
  expect(reserved?.data?.remainingFrames).toBe(306);
  expect(ready?.frame).toBe((reserved?.frame ?? -1) + 306);
});

/** 真实轴首轮 A4 缺伤害的最小对照；不携带私人存档或旧版伤害快照。 */
function track(slug: string, casts: readonly (readonly [string, string, number])[]): TrackDocument {
  const operator = gameDataRepository.getOperator(slug);
  if (!operator) throw new Error(`missing fixture operator '${slug}'`);
  const resolveSkillId = (groupKey: string, selection: string): string => {
    const group = operator.skillGroups.find(item => item.key === groupKey);
    if (!group) throw new Error(`missing fixture skill group '${slug}/${groupKey}'`);
    const skills = group.skillIds;
    if (selection === 'arcana') {
      const replacement = skills[1];
      if (!replacement) throw new Error(`missing fixture replacement '${slug}/${selection}'`);
      return replacement;
    }
    const ordinal = selection.match(/^basicAttack([1-9][0-9]*)$/);
    const skill = ordinal ? skills[Number(ordinal[1]) - 1] : skills[0];
    if (!skill) throw new Error(`missing fixture skill '${slug}/${selection}'`);
    return skill;
  };
  return createTestTrack(slug, slug, {
    skillCasts: casts.map(([skillGroupKey, skillKey, startFrame]) => ({
      id: `${slug}:${skillKey}`,
      source: {
        kind: 'operatorSkill',
        skillGroupKey,
        skillKey: resolveSkillId(skillGroupKey, skillKey),
      },
      placement: { startFrame },
    })),
  });
}

// 用一组真实资源验证接续窗口接入；其他段数不重复验证相同调度规则。
it('别礼A1接A2在窗口边界前告警但仍执行，边界后放行', async () => {
  const current = 'basicAttack1';
  const next = 'basicAttack2';
  const boundary = 20;
  for (const offset of [boundary, boundary + 1]) {
    const scenario = createEmptyScenario('last-rite-input-window', '非主控普攻接续边界');
    // 固定主控身份以对照原生前后台分支，不能由普攻自动切人。
    scenario.battle.automaticControlSwitches = false;
    scenario.tracks[0] = track('arcane', []);
    scenario.tracks[1] = track('last-rite', [
      ['basicAttack', current, 10],
      ['basicAttack', next, 10 + offset],
    ]);
    const before = JSON.stringify(scenario);
    const result = await createEditorSimulationService().simulate(scenario, 120);
    const resultReceipts = result.receiptHistory.toArray();
    expect(JSON.stringify(scenario)).toBe(before);
    expect(result.executionDiagnostics).toEqual([]);
    const warnings = resultReceipts.filter(
      e =>
        e.event === 'SkillInputCannotInterruptCurrentSkill' &&
        e.data?.castId === `last-rite:${next}`,
    );
    expect(warnings).toHaveLength(offset === boundary ? 1 : 0);
    if (offset === boundary)
      expect(warnings[0]!.data?.currentSkillTimelineFrame).toBe(boundary - 1);
    expect(
      resultReceipts.some(
        e =>
          e.event === 'SkillStarted' &&
          e.frame === 10 + offset &&
          e.data?.castId === `last-rite:${next}`,
      ),
    ).toBe(true);
  }
});

it('retains inputs but interrupts A4 before its first hit during another operator combo dilation', async () => {
  async function simulate(withCombo: boolean) {
    const scenario = createEmptyScenario('a4-dilation', '跨干员膨胀最小对照');
    scenario.battle.durationFrames = 100;
    scenario.tracks[0] = track('arcane', [
      ['basicAttack', 'basicAttack4', 10],
      ['basicAttack', 'basicAttack5', 31],
    ]);
    scenario.tracks[1] = track('tangtang', withCombo ? [['comboSkill', 'comboSkill', 12]] : []);
    const before = JSON.stringify(scenario);
    const resultReceipts = (
      await createNodeSimulation(gameDataRepository).simulate(scenario, 100)
    ).receiptHistory.toArray();
    expect(JSON.stringify(scenario)).toBe(before);
    return resultReceipts;
  }
  const normal = await simulate(false);
  const slowed = await simulate(true);
  const a4Hits = (entries: typeof normal) =>
    entries.filter(
      entry => entry.event === 'DamageApplied' && entry.data?.castId === 'arcane:basicAttack4',
    );
  expect(a4Hits(normal).length).toBeGreaterThan(0);
  expect(a4Hits(slowed)).toHaveLength(0);
  expect(
    slowed.some(
      entry =>
        entry.event === 'TimeDilationStarted' &&
        entry.sourceId === 'tangtang' &&
        entry.data?.kind === 'global',
    ),
  ).toBe(true);
  expect(
    slowed.some(
      entry =>
        entry.event === 'SkillInterrupted' &&
        entry.data?.castId === 'arcane:basicAttack4' &&
        entry.frame === 31,
    ),
  ).toBe(true);
  expect(
    slowed.some(
      entry =>
        entry.event === 'SkillStarted' &&
        entry.data?.castId === 'arcane:basicAttack5' &&
        entry.frame === 31,
    ),
  ).toBe(true);
});

it.each([true, false])('提弗洛斯强化重击的连携禁用标签遵守主控条件并支持恢复：%s', controlled => {
  const scenario = createEmptyScenario('typhoeus-heavy-combo-lock', '强化重击禁止连携');
  scenario.battle.automaticControlSwitches = false;
  const owner = track('typhoeus', [
    ['battleSkill', 'battleSkill', 0],
    ['enhancedBasicAttack', 'basicAttack1', 28],
    ['enhancedBasicAttack', 'basicAttack2', 47],
    ['enhancedBasicAttack', 'basicAttack3', 66],
    ['enhancedBasicAttack', 'basicAttack4', 85],
    ['enhancedBasicAttack', 'basicAttack5', 114],
    ['floatingComboSkill', 'comboSkill', 116],
  ]);
  owner.skillCasts.forEach((cast, index) => {
    cast.id = `typhoeus:${index}`;
  });
  scenario.tracks[0] = controlled ? owner : track('perlica', []);
  if (!controlled) scenario.tracks[1] = owner;
  const session = createNodeBattle(gameDataRepository, scenario);
  session.advance(115);
  const uninterrupted = restoreAndAdvance(session, 230);
  const run = session.collectResult();
  expect(uninterrupted).toEqual(run);
  const blocked = run.receiptHistory
    .toArray()
    .filter(
      entry => entry.event === 'SkillInputBlockedByTypeTag' && entry.data?.castId === 'typhoeus:6',
    );
  expect(blocked).toHaveLength(controlled ? 1 : 0);
  if (controlled) expect(blocked[0]?.data?.blocker).toBe('DisableCastComboSkill');
});

it('提弗洛斯强化末段退出浮空后接连携，不沿用浮空普攻缓存', () => {
  const scenario = createEmptyScenario('typhoeus-mode-combo-offset', '退出浮空后接普攻');
  scenario.tracks[0] = track('typhoeus', [
    ['battleSkill', 'battleSkill', 0],
    ['enhancedBasicAttack', 'basicAttack1', 28],
    ['enhancedBasicAttack', 'basicAttack2', 47],
    ['enhancedBasicAttack', 'basicAttack3', 66],
    ['enhancedBasicAttack', 'basicAttack4', 85],
    ['enhancedBasicAttack', 'basicAttack5', 114],
    ['comboSkill', 'comboSkill', 160],
    ['basicAttack', 'basicAttack1', 222],
  ]);
  scenario.tracks[0]!.skillCasts.forEach((cast, index) => {
    cast.id = `typhoeus:${index}`;
  });
  const session = createNodeBattle(gameDataRepository, scenario);
  session.advance(145);
  const uninterrupted = restoreAndAdvance(session, 250);
  const run = session.collectResult();
  const runReceipts = run.receiptHistory.toArray();
  expect(uninterrupted).toEqual(run);
  expect(
    runReceipts.some(
      entry =>
        entry.event === 'BuffFinished' &&
        entry.data?.buffId === 'buff_chr_0034_typhoea_floatingmode' &&
        entry.frame < 160,
    ),
  ).toBe(true);
  expect(
    runReceipts.some(
      entry => entry.event === 'SkillInputBlockedByTypeTag' && entry.data?.castId === 'typhoeus:6',
    ),
  ).toBe(false);
  expect(
    runReceipts.filter(
      entry =>
        entry.event === 'SkillInputResolvedToDifferentSkill' && entry.data?.castId === 'typhoeus:7',
    ),
  ).toEqual([]);
  expect(runReceipts).toContainEqual(
    expect.objectContaining({
      event: 'SkillInputProcessed',
      frame: 222,
      data: expect.objectContaining({ skillId: 'chr_0034_typhoea_attack1', accepted: true }),
    }),
  );
});

it.each([true, false])(
  '提弗洛斯浮空连携在单敌人模型中瞄准敌人并支持切面恢复：主控 %s',
  async controlled => {
    const scenario = createEmptyScenario('typhoeus-reach-target', '连携到达目标');
    const owner = track('typhoeus', [
      ['battleSkill', 'battleSkill', 10],
      ['comboSkill', 'comboSkill', 100],
    ]);
    owner.skillCasts[1]!.source = {
      kind: 'operatorSkill',
      skillGroupKey: 'floatingComboSkill',
      skillKey: 'chr_0034_typhoea_combo_skillfloating',
    };
    scenario.tracks[0] = controlled ? owner : track('arcane', []);
    if (!controlled) scenario.tracks[1] = owner;
    const session = createNodeBattle(gameDataRepository, scenario);
    session.advance(136);
    const uninterrupted = restoreAndAdvance(session, 230);
    const run = session.collectResult();
    const runReceipts = run.receiptHistory.toArray();
    expect(uninterrupted).toEqual(run);
    const hits = runReceipts.filter(
      e =>
        e.event === 'DamageApplied' &&
        String(e.data?.stepKey).includes('chr_0034_typhoea_combo_01_projhit'),
    );
    expect(
      runReceipts.some(
        e => e.event === 'ProjectileLaunched' && e.data?.castId === 'typhoeus:comboSkill',
      ),
    ).toBe(true);
    // 主控瞄准与非主控主目标均使用场景敌人。
    expect(hits.length).toBe(1);
    if (!controlled) {
      const firstShot = runReceipts.find(
        e =>
          e.event === 'BuffCreated' &&
          e.data?.buffId === 'buff_chr_0034_typhoea_floatingattack_damagetaken',
      );
      expect(firstShot?.data).toMatchObject({
        sourceActionId: 'chr_0034_typhoea_floating_attack1',
        castId: 'typhoeus:battleSkill',
      });
    }
  },
);

it('梨诺战技上射到达后继续攻击，飞行切面不重复发射', async () => {
  const scenario = createEmptyScenario('liino-ascent', '梨诺上射');
  scenario.tracks[0] = track('liino', [['battleSkill', 'battleSkill', 10]]);
  const session = createNodeBattle(gameDataRepository, scenario);
  session.advance(34);
  const uninterrupted = restoreAndAdvance(session, 300);
  const run = session.collectResult();
  expect(uninterrupted).toEqual(run);
  const hits = run.receiptHistory
    .toArray()
    .filter(
      e =>
        e.event === 'DamageApplied' &&
        /chr_0035_liino_normal_skill_projhit(?:_02)?(?:[^a-zA-Z0-9_]|$)/.test(
          String(e.data?.stepKey),
        ),
    );
  expect(hits).toHaveLength(6);
  expect(hits.every(e => e.frame > 34)).toBe(true);
});
