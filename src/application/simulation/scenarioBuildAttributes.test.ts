import { createNodeSimulation, createNodeBattle } from './nodeSimulation';
import type { ScenarioDocument } from '../../core/project/schema';
import { resolveContingencyContractBuffPresentation } from '../../ui/timeline/contingencyContractBuffPresentation';
import { expect, it, vi } from 'vitest';
import { operatorOwner } from '../../core/project/scenarioMarkers';
import { resolveScenarioBuildAttributes } from './scenarioBuildAttributes';
import { gameDataRepository } from '../../data/gameDataRepository';
import { createTimelineSampleScenario } from '../../ui/timeline/timelineSampleScenario';
import { firstScenarioEnemy } from '../../core/project/level';
import { CONTINGENCY_CONTRACT_MECHANIC_PREFIX } from '../../data/contingencyContract/contingencyContractAdapter';
import { operatorDefinitions } from '../../data/operators';

import { capturePublishedOperatorMetadata } from '../../ui/timeline/results/publishedOperatorMetadata';
import { createCombatSources } from '../../ui/timeline/results/publishedBuffSource';
import { getOperatorTalentName } from '../../ui/gameText';

function attributesFor(scenario: ScenarioDocument) {
  return resolveScenarioBuildAttributes(scenario, createNodeSimulation(gameDataRepository));
}

it.each([false, true])('captures opening combo cooldown multiplier with gear set=%s', withGear => {
  const scenario = createTimelineSampleScenario();
  const track = scenario.tracks[0]!;
  if (withGear) {
    const gear = (suffix: string) => {
      const gearSlug = `item_equip_t4_suit_combo_cd01_${suffix}`;
      return {
        gearSlug,
        artificingLevels: gameDataRepository.getGear(gearSlug)!.traits.map(() => 0),
      };
    };
    track.gears.armor = gear('body_01');
    track.gears.gloves = gear('hand_01');
    track.gears.accessory1 = gear('edc_01');
  }
  const fixed = withGear ? 0.85 : 1;
  const before = attributesFor(scenario);
  expect(before.operators.get(track.id)?.comboSkillCooldownMultiplier).toBeCloseTo(fixed);
  scenario.globalConfig.customBuff = {
    stackingType: 'unlimited',
    attributeModifiers: [
      { attribute: 'ComboSkillCooldownScalar', slot: 'finalMultiplier', value: 0.75 },
    ],
  };
  const result = attributesFor(scenario);
  expect(result.operators.get(track.id)?.ComboSkillCooldownScalar).toBe(0.75);
  expect(result.operators.get(track.id)?.comboSkillCooldownMultiplier).toBeCloseTo(fixed * 0.75);
  expect(result.operatorModifiers.get(track.id)).toContainEqual(
    expect.objectContaining({
      attribute: 'ComboSkillCooldownScalar',
      slot: 'finalMultiplier',
      value: 0.75,
    }),
  );
});

it('uses normal initialization and leaves frame-zero skill inputs pending', () => {
  const scenario = createTimelineSampleScenario();
  const owner = scenario.tracks[0]!;
  owner.operator!.operatorSlug = 'gilberta';
  owner.operator!.talentStates = { '0': 2 };
  const cast = scenario.tracks[1]!.skillCasts[0]!;
  cast.placement.startFrame = 0;
  cast.presentation = { disabled: false };
  const battle = createNodeBattle(gameDataRepository, scenario);
  expect(battle.opening().operators).toEqual(attributesFor(scenario).operators);
  expect(battle.receiptCount).toBe(0);
  battle.advance(0);
  expect(
    battle
      .readHistory()
      .toArray()
      .some(entry => entry.event === 'SkillStarted'),
  ).toBe(true);
  const original = attributesFor(scenario);
  scenario.tracks[1]!.skillCasts = [];
  expect(attributesFor(scenario)).toEqual(original);
});

it.each([
  [0, 0, 1],
  [1, 0, 1.04],
  [2, 0, 1.07],
  [2, 3, 1.12],
])(
  'includes Gilberta talent %s potential %s in eligible teammates static charging efficiency',
  (talent, potential, expected) => {
    const scenario = createTimelineSampleScenario();
    const owner = scenario.tracks[0]!;
    owner.operator!.operatorSlug = 'gilberta';
    owner.operator!.talentStates = { '0': talent };
    owner.operator!.potential = potential;
    const caster = scenario.tracks[1]!;
    caster.operator!.operatorSlug = 'perlica';
    caster.initialState.ultimateEnergy = 0;
    caster.skillCasts = [];
    scenario.tracks[2] = {
      ...structuredClone(caster),
      id: 'track:ineligible',
      operator: { ...structuredClone(caster.operator!), operatorSlug: 'arclight' },
    };
    scenario.tracks[3] = {
      ...structuredClone(caster),
      id: 'track:guard',
      operator: { ...structuredClone(caster.operator!), operatorSlug: 'lifeng' },
    };
    const result = attributesFor(scenario);
    expect(result.operators.get(owner.id)?.UltimateSpGainScalar).toBeCloseTo(expected);
    expect(result.operators.get(caster.id)?.UltimateSpGainScalar).toBeCloseTo(expected);
    expect(result.operators.get('track:ineligible')?.UltimateSpGainScalar).toBe(1);
    expect(result.operators.get('track:guard')?.UltimateSpGainScalar).toBeCloseTo(expected);
  },
);

it('traces Gilberta teammate charging bonus back to the localized talent', () => {
  const scenario = createTimelineSampleScenario();
  const owner = scenario.tracks[0]!;
  owner.operator!.operatorSlug = 'gilberta';
  owner.operator!.talentStates = { '0': 2 };
  const teammate = scenario.tracks[1]!;
  teammate.operator!.operatorSlug = 'perlica';
  teammate.initialState.ultimateEnergy = 0;
  teammate.skillCasts = [];

  const modifier = attributesFor(scenario)
    .operatorModifiers.get(teammate.id)
    ?.find(entry => entry.buffId === 'buff_chr_0013_aglina_talent_0_effectbuff_Add');
  expect(modifier).toMatchObject({
    sourceId: owner.id,
    sourceActionId: 'passive:chr_0013_aglina_talent_0',
    attribute: 'UltimateSpGainScalar',
  });
  const source = createCombatSources(
    scenario,
    capturePublishedOperatorMetadata(scenario, gameDataRepository),
  ).resolve(modifier!);
  expect(source).toEqual({ kind: 'talent', slug: 'gilberta', index: 0 });
  if (source?.kind === 'talent') {
    expect(getOperatorTalentName(source.slug, source.index, 0, 'zh-CN')).toBe('信使的歌声');
  }
});

it.each(operatorDefinitions)(
  'initializes static passive attributes for $slug without skill inputs',
  definition => {
    const scenario = createTimelineSampleScenario();
    const track = scenario.tracks[0]!;
    scenario.tracks = [track, null, null, null];
    track.operator!.operatorSlug = definition.slug;
    track.operator!.talentStates = Object.fromEntries(
      definition.talents.map((talent, index) => [String(index), talent.levels]),
    );
    track.operator!.potential = definition.potentials.reduce(
      (sum, potential) => sum + potential.levels,
      0,
    );
    const attributes = attributesFor(scenario).operators.get(track.id)!;
    expect(attributes).toBeDefined();
    expect(Object.values(attributes).every(Number.isFinite)).toBe(true);
  },
);

it('开场构筑包含合约，忽略预备帧、切人和敌人出入场，正式战斗仍按轴执行', async () => {
  const scenario = createTimelineSampleScenario();
  const enemy = firstScenarioEnemy(scenario);
  const original = attributesFor(scenario);
  scenario.mechanics.selections.push({
    id: 'health',
    mechanicId: `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}900101`,
    enabled: true,
    parameters: {},
  });
  const result = attributesFor(scenario);
  expect(result.enemies.get(enemy.id)?.MaxHp).toBe(original.enemies.get(enemy.id)!.MaxHp! * 1.5);
  enemy.enemy.lifecycle = { spawnFrame: 100, deathFrame: 110, presenceChanges: [] };
  scenario.battle.enemyAutomaticDeath = true;
  scenario.battle.prepFrames = 30;
  scenario.markers = [
    { kind: 'controlSwitch', id: 'switch', frame: -30, owner: operatorOwner(scenario, 1) },
  ];
  const service = createNodeSimulation(gameDataRepository);
  const publish = vi.fn();
  const runReceipts = (
    await service.simulate(scenario, 120, undefined, { publishBuild: publish })
  ).receiptHistory.toArray();
  expect(publish).toHaveBeenCalledExactlyOnceWith(result);
  const changes = runReceipts.filter(e => e.event === 'EnemyLifecycleChanged');
  expect(changes.map(e => e.frame)).toEqual([100, 110]);
  service.clearCache();
});

it('技能块无法编译时仍发布构筑，并报告原错误', async () => {
  const scenario = createTimelineSampleScenario();
  const cast = scenario.tracks[1]!.skillCasts[0]!;
  cast.source = { kind: 'operatorSkill', skillGroupKey: 'ultimate', skillKey: 'missing' };
  cast.presentation = { disabled: false };
  const publish = vi.fn();
  const service = createNodeSimulation(gameDataRepository);
  await expect(
    service.simulate(scenario, 120, undefined, { publishBuild: publish }),
  ).rejects.toThrow("has no skill 'missing'");
  expect(publish).toHaveBeenCalledExactlyOnceWith(attributesFor(scenario));
});

it.each([110403, 111703])(
  'adds contract %s health bonus before final health multipliers',
  tagId => {
    const scenario = createTimelineSampleScenario();
    const enemyId = firstScenarioEnemy(scenario).id;
    const base = attributesFor(scenario).enemies.get(enemyId)!.MaxHp!;
    scenario.mechanics.selections = [
      {
        id: 'hardship',
        mechanicId: `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}${tagId}`,
        enabled: true,
        parameters: {},
      },
    ];
    expect(attributesFor(scenario).enemies.get(enemyId)?.MaxHp).toBeCloseTo(base * 2.2);
    scenario.mechanics.selections.push({
      id: 'health',
      mechanicId: `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}900101`,
      enabled: true,
      parameters: {},
    });
    expect(attributesFor(scenario).enemies.get(enemyId)?.MaxHp).toBeCloseTo(base * 2.2 * 1.5);
  },
);

it('uses native resistance overrides and global operator modifiers', () => {
  const scenario = createTimelineSampleScenario();
  scenario.mechanics.selections = [
    {
      id: 'resistance',
      mechanicId: `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}112901`,
      enabled: true,
      parameters: {},
    },
  ];
  const base = attributesFor(scenario);
  expect(base.enemies.get(firstScenarioEnemy(scenario).id)?.PhysicalResistance).toBe(25);
  scenario.globalConfig.customBuff = {
    stackingType: 'unlimited',
    attributeModifiers: [{ attribute: 'Def', slot: 'finalMultiplier', value: 0.5 }],
  };
  const modified = attributesFor(scenario);
  for (const [id, values] of base.operators)
    expect(modified.operators.get(id)?.Def).toBe(values.Def! * 0.5);
});

it('applies enemy contracts without a selected operator', () => {
  const scenario = createTimelineSampleScenario();
  scenario.tracks = [null, null, null, null];
  scenario.mechanics.selections = [
    {
      id: 'resistance',
      mechanicId: `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}112901`,
      enabled: true,
      parameters: {},
    },
  ];
  const enemyId = firstScenarioEnemy(scenario).id;
  const panel = attributesFor(scenario);
  expect(panel.enemies.get(enemyId)?.PhysicalResistance).toBe(25);
  const battle = createNodeBattle(gameDataRepository, scenario);
  expect(battle.opening().enemies.get(enemyId)?.PhysicalResistance).toBe(25);
  battle.advance(0);
  const cut = battle.save();
  const uninterrupted = battle.run();
  battle.restore(cut);
  expect(battle.run()).toEqual(uninterrupted);
  battle.release(cut);
});

it('retains the selected contract identity and native multiplier for panel details', () => {
  const scenario = createTimelineSampleScenario();
  scenario.mechanics.selections = [
    {
      id: 'shrink',
      mechanicId: `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}102803`,
      enabled: true,
      parameters: {},
    },
  ];
  const result = attributesFor(scenario);
  const modifiers = [...result.operatorModifiers.values()].flat();
  expect(modifiers.length).toBeGreaterThan(0);
  for (const modifier of modifiers) {
    expect(modifier.value).toBe(0.6);
    expect(modifier.slot).toBe('finalMultiplier');
    expect(
      resolveContingencyContractBuffPresentation(
        modifier.sourceActionId,
        scenario.mechanics.selections,
      )?.tag.tagId,
    ).toBe(102803);
  }
});
