import { expect, it, vi } from 'vitest';
import { reactive, effectScope, nextTick } from 'vue';
import { createI18n } from 'vue-i18n';
import { DAMAGE_TYPES } from '../../../core/game-data/operatorDefinition';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';
import en from '../../../i18n/locales/en/common.json';
import zh from '../../../i18n/locales/zh-CN/common.json';
import {
  projectHitDamageDetail,
  skillMultiplierCalculationRows,
  type HitDamageSources,
} from './hitDamageDetail';
import { hitDetailLabels } from './hitDetailLabels';
import { useHitDetailSelection } from './useHitDetailSelection';

const sources: HitDamageSources = {
  randomMode: 'expected',
  contributionSourceLabel: () => '',
  damageTypeLabel: String,
};
const labels = {
  ...hitDetailLabels(
    key => key,
    () => false,
  ),
  damageZoneLabel: String,
};

const { t, te } = createI18n({ legacy: false, locale: 'zh', messages: { zh } }).global;
const zhLabels = hitDetailLabels(t, te);
const hit: CombatReceiptEntry = {
  sequence: 1,
  frame: 91,
  time: 91 / 30,
  event: 'DamageApplied',
  sourceId: 'owner',
  producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 1 },
  data: { castId: 'cast', skillType: 'battleSkill' },
};

it.each<[NonNullable<CombatReceiptEntry['damageTags']>, string]>([
  [['normalAttack', 'powerAttack'], '普通攻击'],
  [['normalSkill', 'canBreakWeakness'], '战技'],
  [['ultimateSkill'], '终结技'],
  [['natureAbnormal'], '法术异常'],
  [['fireAbnormal', 'dot'], '法术异常'],
  [['crush'], '物理异常'],
  [['natureBurst'], '法术爆发'],
  [['shatter'], '碎冰'],
  [['dot', 'remainArea'], '持续伤害'],
  [['talentDamage'], '天赋伤害'],
  [['normalSkill', 'comboSkill'], '战技 / 连携技'],
])('根据命中标签 %j 展示伤害分类，不套用触发技能类型', (damageTags, value) => {
  const detail = projectHitDamageDetail({ ...hit, damageTags }, sources, zhLabels);
  expect(detail.contextRows).toEqual([{ label: '伤害分类', value }]);
});

it('从实际施放记录区分引爆者与结晶归属，直接命中不重复显示触发来源', () => {
  const cast: CombatReceiptEntry = {
    sequence: 0,
    frame: 80,
    time: 80 / 30,
    event: 'SkillStarted',
    sourceId: 'trigger',
    data: { castId: 'cast' },
  };
  const crystal: CombatReceiptEntry = {
    ...hit,
    damageTags: ['comboSkill'],
    data: {
      ...hit.data,
      damageType: '物理',
      standardCalculation: true,
      baseDamage: 3200,
      skillMultiplierPercent: 400,
    },
  };
  const direct: CombatReceiptEntry = {
    ...hit,
    sequence: 2,
    sourceId: 'trigger',
    damageTags: ['normalSkill'],
    producedBy: { kind: 'action', ownerId: 'trigger', actionId: 'cast' },
  };
  const objects = {
    origins: new CombatObjectOrigins([cast, crystal, direct]),
    operatorLabel: String,
    actionPresentation: (id: string, action: string) =>
      id === 'trigger' && action === 'cast' ? { name: '引爆者 · 战技名', kind: '技能' } : undefined,
  };
  const detail = projectHitDamageDetail(
    crystal,
    {
      ...sources,
      objects,
      sourceDescription: () => '管理员 · 源石结晶',
    },
    zhLabels,
  );
  expect(detail.contextRows).toEqual([
    { label: '来源', value: '管理员 · 源石结晶' },
    { label: '伤害分类', value: '连携技' },
    { label: '触发来源', value: '引爆者 · 战技名' },
    { label: '伤害属性', value: '物理' },
  ]);
  expect(detail.baseRows[0]).toMatchObject({ label: '伤害倍率', value: '400%' });
  expect(detail.formulaTooltip).toContain('× 伤害倍率（4）');
  expect(projectHitDamageDetail(direct, { ...sources, objects }, zhLabels).contextRows).toEqual([
    { label: '伤害分类', value: '战技' },
  ]);
});

it('缺少伤害分类和施放事实时，不能用技能类型或推测的技能名补齐', () => {
  const objects = {
    origins: new CombatObjectOrigins([hit]),
    operatorLabel: String,
    actionPresentation: () => ({ name: '未证实', kind: '技能' }),
  };
  expect(projectHitDamageDetail(hit, { ...sources, objects }, zhLabels).contextRows).toEqual([]);
});

it('所有伤害属性都能从中英文共用的伤害类型表取名', () => {
  for (const type of DAMAGE_TYPES) {
    expect(zh.timeline.skillEditing.damageTypes[type]).toBeTruthy();
    expect(en.timeline.skillEditing.damageTypes[type]).toBeTruthy();
  }
});

it('固定伤害只展示有效信息，基础伤害与飘字按相同规则取整，公式保留精度', () => {
  const data = {
    damageType: 'fixed',
    canCritical: false,
    standardCalculation: false,
    value: 76.9325,
    baseDamage: 76.9325,
    defenseMultiplier: 1,
    enemyDefense: 100,
  };
  const detail = projectHitDamageDetail({ ...hit, data }, sources, zhLabels);
  expect(detail.headline).toBe(76.9325);
  expect(detail.baseRows).toEqual([{ kind: 'baseDamage', label: '基础伤害', value: '77' }]);
  expect(detail.resultRows).toEqual([]);
  expect(detail.attackValue).toBeUndefined();
  expect(detail.multiplierRows).toEqual([]);
  expect(detail.formulaTooltip).toContain('基础伤害（76.933）');
  const absorbed = projectHitDamageDetail(
    { ...hit, data: { ...data, value: 50, expectedDamage: data.value } },
    { ...sources, randomMode: 'sampled' },
    zhLabels,
  );
  expect(absorbed.resultRows).toEqual([{ label: '期望伤害', value: '77' }]);
});

it('真实伤害保留暴击，普通不可暴击伤害保留有效攻击与防御', () => {
  const data = { damageType: 'true', attack: 100, canCritical: true, defenseMultiplier: 1 };
  const direct = projectHitDamageDetail({ ...hit, data }, sources, zhLabels);
  expect(direct.multiplierRows.map(row => row.label)).toEqual(['暴击期望']);
  const normal = projectHitDamageDetail(
    {
      ...hit,
      data: { ...data, damageType: 'physical', canCritical: false, defenseMultiplier: 0.5 },
    },
    sources,
    zhLabels,
  );
  expect(normal.attackValue).toBe('100');
  expect(normal.multiplierRows.map(row => row.label)).toEqual(['防御修正']);
});

it('仅单一系统连击省略悬浮提示，层数和自定义来源保留', () => {
  const combo = (buffId: string) =>
    projectHitDamageDetail(
      {
        ...hit,
        data: { 'damageScale:combo': 1.3 },
        appliedDamageModifiers: [
          {
            kind: 'damageScale',
            side: 'attacker',
            zone: 'combo',
            sourceId: 'a',
            buffId,
            addition: 0.3,
            consumedStacks: 1,
          },
        ],
      },
      sources,
      zhLabels,
    ).multiplierRows.find(row => row.label === '连击加成')!;
  const system = combo('buff_common_affixes_skillimbue_atk');
  expect(system).toMatchObject({ detail: '1 层', value: 'x1.3' });
  expect(system.tooltip).toBeUndefined();
  expect(combo('自定义连击').tooltip).toBe('自定义连击 +30%');
});

it('按旧版顺序展示独立乘区，失衡只从独立增伤中拆出一次', () => {
  const entry: CombatReceiptEntry = {
    sequence: 1,
    frame: 0,
    time: 0,
    event: 'DamageApplied',
    targetId: 'enemy:second',
    data: {
      standardCalculation: true,
      attack: 100,
      skillMultiplierPercent: 200,
      baseDamage: 200,
      'damageScale:normal': 1.452,
      'damageScale:normal:attacker': 1.32,
      'damageScale:normal:defender': 1.1,
      'damageScale:product': 1.56,
      'damageScale:enhanced': 1.2,
      'damageScale:vulnerable': 1.1,
      'damageScale:combo': 1.3,
      directDamageMultiplier: 1.05,
      defenseMultiplier: 0.5,
      resistancePercentMultiplier: 0.8,
      enemyBaseResistancePercent: 40,
      enemyResistancePercent: 20,
      finisherMultiplier: 1.5,
      levelCoefficient: 1.454,
      artsIntensityMultiplier: 1.72,
      additionalScaleMultiplier: 1.1,
      criticalExpectationMultiplier: 1.025,
      criticalRate: 0.05,
      criticalDamageIncrease: 0.5,
    },
    appliedDamageModifiers: [
      {
        kind: 'damageScale',
        side: 'defender',
        zone: 'product',
        addition: 0.3,
        sourceId: 'enemy',
        buffId: 'buff_common_poise_break_damage_taken_scale',
      },
      {
        kind: 'damageScale',
        side: 'attacker',
        zone: 'combo',
        addition: 0.3,
        sourceId: 'a',
        consumedStacks: 1,
        buff: { ownerId: 'a', instanceId: 1 },
      },
      {
        kind: 'damageScale',
        side: 'attacker',
        zone: 'combo',
        addition: 0.3,
        sourceId: 'a',
        consumedStacks: 1,
        buff: { ownerId: 'a', instanceId: 2 },
      },
      {
        kind: 'damageScale',
        side: 'attacker',
        zone: 'combo',
        addition: 0.3,
        sourceId: 'a',
        consumedStacks: 1,
        buff: { ownerId: 'a', instanceId: 3 },
      },
    ],
  };
  const detail = projectHitDamageDetail(
    entry,
    {
      ...sources,
      objects: {
        origins: new CombatObjectOrigins([entry]),
        operatorLabel: id => (id === 'enemy:second' ? '第二目标' : id),
      },
    },
    {
      ...labels,
      targetLabel: '伤害对象',
      damageBonus: 'bonus',
      criticalExpectation: 'critical',
      directMultiplier: 'direct',
      damageTaken: 'taken',
      defenseMultiplier: 'defense',
      resistanceMultiplier: 'resistance',
      staggerMultiplier: 'stagger',
      finisherMultiplier: 'finisher',
      levelCoefficient: 'level',
      artsIntensity: 'arts',
      additionalScale: 'effectiveness',
      defenseDetail: () => '',
      stacksDetail: (count: string) => `${count} 层`,
    },
  );
  const rows = detail.multiplierRows;
  expect(detail.contextRows).toContainEqual({
    label: '伤害对象',
    value: '第二目标',
  });
  expect(rows.map(row => row.label)).toEqual([
    'bonus',
    'critical',
    'enhanced',
    'product',
    'direct',
    'vulnerable',
    'taken',
    'combo',
    'defense',
    'resistance',
    'stagger',
    'finisher',
    'level',
    'arts',
    'effectiveness',
  ]);
  expect(rows.find(row => row.label === 'bonus')!.detail).toBe('+32%');
  expect(rows.find(row => row.label === 'combo')!.detail).toBe('3 层');
  expect(rows.find(row => row.label === 'combo')!.tooltip).toBeTruthy();
  expect(rows.find(row => row.label === 'critical')!.detail).toBe('5% × 50%');
  expect(rows.find(row => row.label === 'resistance')!.detail).toBe('40% → 20%');
  expect(rows.find(row => row.label === 'product')!.factor).toBeCloseTo(1.2);
  const stagger = rows.find(row => row.label === 'stagger')!;
  expect(stagger.factor).toBeCloseTo(1.3);
  expect(stagger.tooltip).toBeUndefined();
  expect(rows.reduce((value: number, row) => value * row.factor!, 1)).toBeCloseTo(
    1.452 * 1.025 * 1.2 * 1.56 * 1.05 * 1.1 * 1.3 * 0.5 * 0.8 * 1.5 * 1.454 * 1.72 * 1.1,
  );
});

it('keeps flat, additive percentage and independent attack sources separate without changing receipts', () => {
  const entry: CombatReceiptEntry = {
    sequence: 1,
    frame: 0,
    time: 0,
    event: 'DamageApplied',
    data: {
      value: 100,
      attack: 100,
      levelCoefficient: 1 + 89 / 196,
      artsIntensityMultiplier: 1.5,
      artsIntensity: 50.123456789,
      sourceLevel: 90,
      reactionDamageKind: 'spellBurst',
      skillType: 'battleSkill',
      nonCriticalDamage: 100,
      criticalDamage: 150,
      directDamageMultiplier: 1.2,
      'attackDetailSlot:baseAddition': 15,
      'attackDetailSlot:baseMultiplier': 0.18,
      'attackDetailSlot:baseFinalAddition': -20,
      'attackDetailSlot:finalMultiplier': 1.2,
    },
    appliedDamageModifiers: [
      {
        kind: 'attribute',
        side: 'attacker',
        attribute: 'Atk',
        slot: 'baseFinalAddition',
        value: -20,
        sourceId: 'flat',
      },
      {
        kind: 'attribute',
        side: 'attacker',
        attribute: 'Atk',
        slot: 'baseMultiplier',
        value: 0.18,
        sourceId: 'operator',
        panelSource: {
          kind: 'equipment',
          contribution: { kind: 'weaponTrait', slug: 'weapon', traitKey: 'attack-percent' },
        },
      },
      {
        kind: 'attribute',
        side: 'attacker',
        attribute: 'Atk',
        slot: 'finalMultiplier',
        value: 1.2,
        sourceId: 'product',
      },
      {
        kind: 'attribute',
        side: 'attacker',
        attribute: 'criticalRate',
        slot: 'baseAddition',
        value: 0.1,
        sourceId: 'critical',
      },
    ],
  };
  const before = structuredClone(entry);
  const detail = projectHitDamageDetail(
    entry,
    { ...sources, contributionSourceLabel: () => '武器词条' },
    {
      ...labels,
      attack: 'ATK',
      levelCoefficient: '等级系数',
      defenseMultiplier: '防御修正',
      artsIntensity: '源石技艺强度',
      levelDetail: (value: string) => `等级 ${value}`,
      artsIntensityDetail: (value: string) => {
        expect(typeof value).toBe('string');
        return `${value} 点`;
      },
      directMultiplier: '其他倍率',
      defenseDetail: () => '',
    },
  );
  expect(detail.contextRows.some(row => row.value === 'battleSkill')).toBe(false);
  const defenseIndex = detail.multiplierRows.findIndex(row => row.label === '防御修正');
  expect(detail.multiplierRows.slice(defenseIndex, defenseIndex + 3).map(row => row.label)).toEqual(
    ['防御修正', '等级系数', '源石技艺强度'],
  );
  expect(detail.multiplierRows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        label: '等级系数',
        detail: '等级 90',
        value: 'x1.454',
        factor: 1 + 89 / 196,
      }),
      expect.objectContaining({ label: '源石技艺强度', detail: '50.123 点', value: 'x1.5' }),
      expect.objectContaining({ label: '其他倍率', factor: 1.2 }),
    ]),
  );
  expect(detail.attributeSources).toEqual({});
  expect(detail.attackSlotSources.baseFinalAddition).toEqual([{ label: 'flat', value: 'ATK -20' }]);
  expect(detail.attackSlotSources.baseMultiplier).toEqual([
    { label: '武器词条', value: 'ATK +18%' },
  ]);
  expect(detail.attackSlotSources.finalMultiplier).toEqual([
    { label: 'product', value: 'ATK x1.2' },
  ]);
  expect(detail.attackSlotValues.baseMultiplier).toBe(0.18);
  expect(detail.attackSlotValues.baseAddition).toBe(15);
  expect(detail.attackSlotValues.baseFinalAddition).toBe(-20);
  expect(detail.attackSlotValues.finalMultiplier).toBe(1.2);
  expect(detail.otherAttackSlots).toEqual([
    'baseAddition',
    'baseMultiplier',
    'baseFinalAddition',
    'finalMultiplier',
  ]);
  expect(detail.hasAttackModifiers).toBe(true);
  expect(entry).toEqual(before);
});

it('projects the full attack breakdown from the frozen hit receipt instead of a static panel', () => {
  const entry: CombatReceiptEntry = {
    sequence: 2,
    frame: 0,
    time: 0,
    event: 'DamageApplied',
    data: {
      value: 440,
      attack: 716.474,
      attackDetailActualBase: 319,
      attackDetailOperatorBase: 200,
      attackDetailWeaponBase: 119,
      attackDetailAttackPercent: 0,
      attackDetailFlatAttack: 0,
      attackDetailMainAttribute: 'agility',
      attackDetailSecondaryAttribute: 'strength',
      attackDetailStrength: 123,
      attackDetailAgility: 200,
      attackDetailIntellect: 0,
      attackDetailWill: 0,
      attackDetailStrengthCoefficient: 0.002,
      attackDetailAgilityCoefficient: 0.005,
      attackDetailIntellectCoefficient: 0,
      attackDetailWillCoefficient: 0,
    },
  };
  const detail = projectHitDamageDetail(entry, sources, labels).attackDetail!;
  expect(detail).toMatchObject({
    basicTotal: 319,
    baseAttackTotal: 319,
    operatorBaseAttack: 200,
    weaponBaseAttack: 119,
    attackBonus: 0,
    flatAttack: 0,
    attackPercent: 0,
    attributeBonus: 1.246,
  });
  expect(detail.attributeContributions.map((row: { key: string }) => row.key)).toEqual([
    'agility',
    'strength',
  ]);
  expect(detail.formula).toContain('≈ 716.474');
  for (const attackDetailIntellect of [null, NaN, Infinity, '11']) {
    const data = { ...entry.data, attackDetailIntellect };
    expect(projectHitDamageDetail({ ...entry, data }, sources, labels).attackDetail).toBeNull();
  }
});

it('projects expandable crit rows from the frozen hit facts', () => {
  const entry: CombatReceiptEntry = {
    sequence: 3,
    frame: 0,
    time: 0,
    event: 'DamageApplied',
    data: {
      value: 150,
      standardCalculation: true,
      skillMultiplierPercent: 324,
      skillMultiplierSourceKey: 'atk_scale_final',
      criticalRate: 1.25,
      criticalDamageIncrease: 0.6,
      criticalExpectationMultiplier: 1.6,
    },
    skillMultiplierCalculation: {
      operation: 'multiply',
      left: 0.54,
      right: 6,
      result: 3.24,
      leftKey: 'atk_scale_final',
      rightKey: 'final_rate',
      leftCalculation: {
        operation: 'add',
        left: 0.45,
        right: 0.09,
        result: 0.54,
        leftKey: 'atk_scale',
        rightKey: 'atk_up_final',
        rightCalculation: {
          operation: 'multiply',
          left: 0.09,
          right: 1,
          result: 0.09,
          leftKey: 'atk_up_per_conduct',
          rightKey: 'conductCnt',
        },
      },
    },
    appliedDamageModifiers: [
      {
        kind: 'attribute',
        side: 'attacker',
        attribute: 'criticalRate',
        slot: 'baseAddition',
        value: 0.25,
        sourceId: 'rate-buff',
      },
      {
        kind: 'attribute',
        side: 'attacker',
        attribute: 'criticalDamageIncrease',
        slot: 'baseAddition',
        value: 0.1,
        sourceId: 'damage-buff',
      },
    ],
  };
  const testLabels = hitDetailLabels(t, te, (kind, key) =>
    kind === 'tag' && key === 'Skill/Character/Common/SpellInflict/CrystInflict'
      ? '寒冷附着'
      : undefined,
  );
  const detail = projectHitDamageDetail(entry, sources, testLabels);
  for (const layers of [0, 1, 3]) {
    expect(
      skillMultiplierCalculationRows(
        testLabels,
        {
          operation: 'multiply',
          left: 2.4,
          right: layers,
          result: 2.4 * layers,
          leftKey: 'atk_scale3',
          rightKey: 'infliction_num',
          rightCalculation: {
            operation: 'assign',
            left: 0,
            right: layers,
            result: layers,
            sourceKind: 'buffTagStackCount',
            rightKey: 'Skill/Character/Common/SpellInflict/CrystInflict',
          },
        },
        'final_combo_atkscale',
      ),
    ).toEqual([
      ...(layers === 1
        ? []
        : [
            { label: '基础倍率', value: '240%' },
            { label: '寒冷附着', detail: `${layers} 层`, value: `x${layers}` },
          ]),
    ]);
  }
  expect(detail.baseRows[0]).toMatchObject({
    kind: 'skillMultiplier',
    label: '伤害倍率',
    value: '324%',
  });
  expect(detail.skillMultiplierSources).toEqual([
    { label: '基础倍率', value: '45%' },
    { label: '导电倍率加成', detail: '1 层 × 9%', value: '+9%' },
    { label: '末段雷击倍率', value: 'x6' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      entry.skillMultiplierCalculation!.leftCalculation!,
      'atk_scale_final',
    ),
  ).toEqual(detail.skillMultiplierSources.slice(0, 2));
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 1,
        right: 2,
        result: 2,
        leftKey: 'unknown_internal_key',
      },
      'another_unknown_key',
    )[0]!.label,
  ).not.toMatch(/unknown_internal_key|another_unknown_key/);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 1.5,
        right: 0.1,
        result: 0.15,
        leftKey: 'atk_scale',
      },
      'atk_scale_once',
    ),
  ).toEqual([
    { label: '基础倍率', value: '150%' },
    { label: '本次命中占比', value: '10%' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 1.5,
        right: 0.1,
        result: 0.15,
        leftKey: 'atk_scale',
      },
      'atk_scale',
    ),
  ).toEqual([
    { label: '基础倍率', value: '150%' },
    { label: '本次命中占比', value: '10%' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 1.92,
        right: 0.4,
        result: 0.768,
        leftKey: 'atk_scale_1',
      },
      'atk_scale_once',
    ),
  ).toEqual([
    { label: '基础倍率', value: '192%' },
    { label: '本次命中占比', value: '40%' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 1.5,
        right: 1.2,
        result: 1.8,
        leftKey: 'atk_scale',
      },
      'atk_scale_final',
    ),
  ).toEqual([
    { label: '基础倍率', value: '150%' },
    { label: '额外倍率', value: 'x1.2' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      { operation: 'divide', left: 1.5, right: 2, result: 0.75, leftKey: 'atk_scale' },
      'atk_scale',
    ),
  ).toEqual([
    { label: '基础倍率', value: '150%' },
    { label: '额外倍率', value: 'x0.5' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      { operation: 'multiply', left: 1.5, right: 2, result: 7, leftKey: 'atk_scale' },
      'atk_scale',
    ),
  ).toEqual([]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 1,
        right: 1.6,
        result: 1.6,
        leftKey: 'atk_scale_base',
        rightKey: 'atk_scale_enhence',
      },
      'atk_scale_total',
    ),
  ).toEqual([
    { label: '基础倍率', value: '100%' },
    { label: '强化倍率', value: 'x1.6' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 1,
        right: 0.4,
        result: 0.4,
        leftKey: 'atk_scale_base',
        rightKey: 'unknown_factor',
      },
      'atk_scale_total',
    ),
  ).toEqual([
    { label: '基础倍率', value: '100%' },
    { label: '额外倍率', value: 'x0.4' },
  ]);
  const burstBase = {
    operation: 'multiply',
    left: 1.6,
    right: 1,
    result: 1.6,
    sourceKind: 'skillSetting',
    sourceColumn: 1,
  } as const;
  const burstScale = (factor: number) => ({
    operation: 'multiply' as const,
    left: 1.6,
    right: factor,
    result: 1.6 * factor,
    leftKey: 'atk_scale',
    rightKey: 'damage_enhence',
    leftCalculation: burstBase,
    rightCalculation: {
      operation: 'multiply' as const,
      left: factor,
      right: 1,
      result: factor,
      leftKey: 'potential_damage_rate',
    },
  });
  expect(skillMultiplierCalculationRows(testLabels, burstScale(1), 'atk_scale')).toEqual([]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'assign',
        left: 0,
        right: 2.6,
        result: 2.6,
        sourceKind: 'skillBlackboard',
        sourceSkillId: 'chr_0032_lizhiyan_combo_skill',
        sourceSkillLevel: 12,
        sourceKey: 'atk_scale_laser2',
      },
      'atk_scale_laser2',
    ),
  ).toEqual([]);
  expect(skillMultiplierCalculationRows(testLabels, burstScale(1.1), 'atk_scale')).toEqual([
    { label: '基础倍率', value: '160%' },
    { label: '伤害强化', value: 'x1.1' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 0.45,
        right: 6,
        result: 2.7,
        leftCalculation: {
          operation: 'assign',
          left: 0,
          right: 0.45,
          result: 0.45,
          sourceKind: 'skillBlackboard',
          sourceSkillId: 'source-skill',
          sourceSkillLevel: 12,
          sourceKey: 'atk_scale',
        },
      },
      'atk_scale',
    ),
  ).toEqual([
    { label: '基础倍率', value: '45%' },
    { label: '额外倍率', value: 'x6' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      { ...burstBase, right: 1.25, result: 2 },
      'atk_scale',
    ),
  ).toEqual([
    { label: '基础倍率', value: '160%' },
    { label: '源石技艺强度', value: 'x1.25' },
  ]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      { operation: 'multiply', left: 1.6, right: 1, result: 1.6, leftKey: 'atk_scale' },
      'atk_scale',
    ),
  ).toEqual([]);
  expect(
    skillMultiplierCalculationRows(
      testLabels,
      {
        operation: 'multiply',
        left: 2,
        right: 1.2,
        result: 2.4,
        rightKey: 'unknown_factor',
        rightCalculation: {
          operation: 'multiply',
          left: 1.2,
          right: 1,
          result: 1.2,
          leftKey: 'unknown_factor',
        },
      },
      'unknown_total',
    ),
  ).toEqual([
    { label: '基础倍率', value: '200%' },
    { label: '额外倍率', value: 'x1.2' },
  ]);
  const complexBurstRows = skillMultiplierCalculationRows(
    testLabels,
    {
      operation: 'multiply',
      left: 1.6,
      right: 1.2,
      result: 1.92,
      leftKey: 'atk_scale',
      rightKey: 'damage_enhence',
      leftCalculation: burstBase,
      rightCalculation: {
        operation: 'add',
        left: 1,
        right: 0.2,
        result: 1.2,
      },
    },
    'atk_scale',
  );
  expect(complexBurstRows).toEqual([
    { label: '基础倍率', value: '160%' },
    { label: '伤害强化', value: 'x1.2' },
  ]);
  expect(detail.criticalRateRaw).toBe(1.25);
  expect(detail.criticalRateEffective).toBe(1);
  const critical = detail.multiplierRows.find(row => row.expandsCriticalDetails)!;
  expect(critical.detail).toBe('100% × 60%');
  expect(critical.tooltip).toBeUndefined();
  expect(detail.criticalDamageIncrease).toBe(0.6);
  expect(detail.criticalRateSources).toEqual([{ label: 'rate-buff', value: '+25%' }]);
  expect(detail.criticalDamageSources).toEqual([{ label: 'damage-buff', value: '+10%' }]);

  const sampled = projectHitDamageDetail(
    { ...entry, data: { ...entry.data, isCritical: true, criticalMultiplier: 1.6 } },
    { ...sources, randomMode: 'sampled' },
    testLabels,
  );
  const result = sampled.multiplierRows.find(row => row.expandsCriticalDetails)!;
  expect(result.detail).toBe('暴击率 100% · 暴击');
  expect(result.tooltip).toBeUndefined();
});

it('按当前页的身份设置标记，重算后跟随同一命中并显示已结算的非暴击结果', async () => {
  const hit = (sequence: number, key: string, canEdit: boolean): CombatReceiptEntry => ({
    event: 'DamageApplied',
    frame: 1,
    time: 1 / 30,
    sequence,
    data: {
      hitIdentity: key,
      canBreakWeakness: canEdit,
      canCritical: canEdit,
      value: 85,
      criticalDamage: 100,
      nonCriticalDamage: 100,
      expectedDamage: 105,
      hitCriticalOverride: canEdit ? false : null,
      criticalMultiplier: 1,
      criticalExpectationMultiplier: 1.05,
    },
  });
  const first = hit(5, 'first', false),
    second = hit(7, 'second', true);
  const props = reactive({
    entries: [second, first],
    initialSequence: 5,
    randomMode: 'expected' as HitDamageSources['randomMode'],
    criticalOverrides: { second: false },
    weaknessBreaks: {},
  });
  const scope = effectScope();
  try {
    const emit = vi.fn();
    const state = scope.run(() => useHitDetailSelection(props, emit))!;
    expect(state.damageIndex.value).toBe(1);
    expect(state.criticalKey.value).toBeUndefined();
    expect(state.weaknessKey.value).toBeUndefined();
    state.setCriticalSelection(true);
    state.setWeaknessSelection(true);
    expect(emit).not.toHaveBeenCalled();
    state.damageIndex.value = 0;
    expect(state.criticalSelection.value).toBe(false);
    state.toggle('critical', 7);
    state.toggle('attack', 'second');
    expect(state.expanded.critical.has(7)).toBe(true);
    state.setCriticalSelection(null);
    state.setWeaknessSelection(true);
    expect(emit.mock.calls).toEqual([
      ['setCriticalOverride', 'second', undefined],
      ['setWeaknessBreak', 'second', true],
    ]);
    props.entries = [hit(8, 'second', true), hit(11, 'first', false)];
    props.initialSequence = 11;
    await nextTick();
    expect(state.damageIndex.value).toBe(0);
    expect(state.criticalKey.value).toBe('second');
    expect(state.expanded.critical.size).toBe(0);
    expect(state.expanded.attack.has('second')).toBe(true);
    const current = () =>
      projectHitDamageDetail(
        state.selectedEntry.value!,
        { ...sources, randomMode: props.randomMode },
        zhLabels,
      );
    const detail = current();
    expect(detail).toMatchObject({
      key: 'second',
      headline: 85,
      headlineLabel: '强制非暴击伤害',
      isForced: true,
    });
    const resultRow = () => current().multiplierRows.find(row => row.label === '暴击结果');
    expect(resultRow()).toMatchObject({
      detail: '未暴击',
      expandsCriticalDetails: false,
      factor: 1,
    });
    state.damageIndex.value = 1;
    expect(current().headlineLabel).toBe('期望伤害');
    props.randomMode = 'sampled';
    const critical = hit(8, 'second', true);
    props.entries[0] = {
      ...critical,
      data: {
        ...critical.data,
        hitCriticalOverride: true,
        isCritical: true,
        criticalMultiplier: 1.5,
      },
    };
    expect(current().headlineLabel).toBe('本次伤害');
    expect(resultRow()).toBeUndefined();
    state.damageIndex.value = 0;
    expect(current().headlineLabel).toBe('强制暴击伤害');
    expect(resultRow()).toMatchObject({
      detail: '暴击',
      expandsCriticalDetails: false,
      factor: 1.5,
    });
  } finally {
    scope.stop();
  }
});

it('打断失衡值与命中绑定，参考招式取自当前目标，选用后可手填', () => {
  const hit = (sequence: number, targetId: string): CombatReceiptEntry => ({
    event: 'DamageApplied',
    sequence,
    frame: 1,
    time: 1 / 30,
    targetId,
    data: { canBreakWeakness: true, hitIdentity: `hit-${sequence}` },
  });
  const skillId = 'eny_0018_lbtough_skill02';
  const props = reactive({
    entries: [hit(1, 'enemy:a'), hit(2, 'enemy:b')],
    weaknessBreaks: { 'hit-1': true, 'hit-2': { stagger: 8 } },
    weaknessBreakOptions: (targetId: string) =>
      targetId === 'enemy:a'
        ? [
            { skillId, stagger: 10 },
            { skillId, stagger: 25 },
          ]
        : [],
  });
  const scope = effectScope();
  try {
    const emit = vi.fn();
    const state = scope.run(() => useHitDetailSelection(props, emit))!;
    expect(state.weaknessStagger.value).toBe(0);
    expect(state.enemySkillOptions.value.map((option: { label: string }) => option.label)).toEqual([
      'skill02 · 10',
      'skill02 · 25',
    ]);
    state.setWeaknessStagger(state.enemySkillOptions.value[1]!.stagger);
    state.setWeaknessStagger(3.5);
    expect(emit.mock.calls).toEqual([
      ['setWeaknessBreakStagger', 'hit-1', 25],
      ['setWeaknessBreakStagger', 'hit-1', 3.5],
    ]);
    state.damageIndex.value = 1;
    expect(state.weaknessStagger.value).toBe(8);
    expect(state.enemySkillOptions.value).toEqual([]);
    emit.mockClear();
    for (const invalid of [-1, NaN, Infinity]) state.setWeaknessStagger(invalid);
    state.setWeaknessStagger(8);
    expect(emit).not.toHaveBeenCalled();
    state.setWeaknessStagger(undefined);
    expect(emit.mock.calls).toEqual([['setWeaknessBreakStagger', 'hit-2', 0]]);
    state.damageIndex.value = 0;
    props.weaknessBreaks['hit-1'] = false;
    expect(state.enemySkillOptions.value).toEqual([]);
    emit.mockClear();
    state.setWeaknessStagger(5);
    expect(emit).not.toHaveBeenCalled();
  } finally {
    scope.stop();
  }
});
