import { describe, expect, it } from 'vitest';
import {
  collectBuffDisplayNameKeys,
  corrosionTooltipAtOffset,
  resolveBuffDisplayName,
  resolveSimpleBuffModifierDisplayName,
  resolveBuffEffectSummary,
} from './buffDisplayName';
import { compoundStatusFactories } from '../../../data/buffs/compoundStatusFactories';
import { mergeOverlappingBuffTimelineSegments } from '../../../core/projection/buffTimelineViz';
import zh from '../../../i18n/locales/zh-CN/common.json';

const messages: Readonly<Record<string, string>> = {
  'effects.name.susceptibility:physical': '物理脆弱',
  'effects.name.lift': '击飞',
  'effects.name.combustion': '燃烧',
  'effects.name.electrification': '导电',
  'effects.name.solidification': '冻结',
  'effects.name.corrosion': '腐蚀',
};
const i18n = {
  te: (key: string) => messages[key] !== undefined,
  t: (key: string) => messages[key] ?? key,
};

describe('Buff display name', () => {
  it('腐蚀五种等值抗性合并，原生百分点不再乘以 100', () => {
    const translate = { te: () => true, t: () => '全抗性' };
    expect(
      resolveBuffEffectSummary(
        {
          enabled: true,
          attributeEffects: [
            'PhysicalResistance',
            'FireResistance',
            'PulseResistance',
            'CrystResistance',
            'NaturalResistance',
          ].map(attribute => ({ attribute, slot: 'baseAddition', value: -4.44 })),
        },
        translate,
      ),
    ).toBe('全抗性-4.44%');
  });
  it('同槽加值求和，独立乘法相乘，四种法术加成只有聚合后等值才合并', () => {
    const messages: Record<string, string> = {
      'effects.name.artsIntensity': '源石技艺强度',
      'effects.name.dmgBonus:arts': '法术伤害加成',
      'effects.name.ampBonus:arts': '法术增幅',
      'effects.name.susceptibility:arts': '法术脆弱',
      'effects.name.dmgBonus:heat': '灼热伤害加成',
      'effects.name.dmgBonus:cryo': '寒冷伤害加成',
      'effects.name.dmgBonus:electric': '电磁伤害加成',
      'effects.name.dmgBonus:nature': '自然伤害加成',
      'statDetail.atkBonus': '攻击加成',
    };
    const translate = { te: (key: string) => key in messages, t: (key: string) => messages[key]! };
    const attributeEffects = [
      ...[16, 16].map(value => ({
        attribute: 'PhysicalAndSpellInflictionEnhance',
        slot: 'baseAddition',
        value,
      })),
      ...['heat', 'cryo', 'electric', 'nature'].flatMap(type =>
        [0.1, 0.2].map(value => ({
          attribute: `${type}DamageIncrease`,
          slot: 'baseAddition',
          value,
        })),
      ),
      ...[1.2, 1.2].map(value => ({ attribute: 'Atk', slot: 'finalMultiplier', value })),
    ];
    expect(
      resolveBuffEffectSummary(
        {
          enabled: true,
          attributeEffects: ['heat', 'cryo', 'electric', 'nature'].map(type => ({
            attribute: `${type}EnhancedDamageIncrease`,
            slot: 'baseAddition',
            value: 0.2,
          })),
        },
        translate,
      ),
    ).toBe('法术增幅+20%');
    expect(
      resolveBuffEffectSummary(
        {
          enabled: true,
          attributeEffects: ['heat', 'cryo', 'electric', 'nature'].map(type => ({
            attribute: `${type}VulnerabilityIncrease`,
            slot: 'baseAddition',
            value: 0.2,
          })),
        },
        translate,
      ),
    ).toBe('法术脆弱+20%');
    expect(resolveBuffEffectSummary({ enabled: true, attributeEffects }, translate)).toBe(
      '源石技艺强度+32\n法术伤害加成+30%\n攻击加成×1.44',
    );
    expect(
      resolveBuffEffectSummary(
        {
          enabled: true,
          attributeEffects: [
            ...attributeEffects,
            { attribute: 'heatDamageIncrease', slot: 'baseAddition', value: 0.01 },
          ],
        },
        translate,
      ),
    ).toContain('灼热伤害加成+31%');
    expect(
      resolveBuffEffectSummary(
        {
          enabled: true,
          attributeEffects: attributeEffects.filter(
            effect => effect.attribute !== 'natureDamageIncrease',
          ),
        },
        translate,
      ),
    ).not.toContain('法术伤害加成');
  });
  it('伤害规则保留作用方、类型限制与附加条件，不冒充无条件属性', () => {
    const translate = {
      te: () => true,
      t: (key: string, values?: Record<string, string>): string => {
        let value: unknown = zh;
        for (const part of key.split('.')) value = (value as Record<string, unknown>)[part];
        return (value as string).replace('{type}', values?.type ?? '');
      },
    };
    const damageEffects = [
      {
        side: 'defender' as const,
        zone: 'normal',
        addition: 0.168,
        damageTypes: ['heat', 'electric', 'cryo', 'nature'],
        conditional: false,
      },
    ];
    expect(resolveBuffEffectSummary({ enabled: true, damageEffects }, translate)).toBe(
      '受到的法术伤害 +16.8%',
    );
    expect(
      resolveBuffEffectSummary(
        { enabled: true, damageEffects: [{ ...damageEffects[0]!, conditional: true }] },
        translate,
      ),
    ).toContain('仅在附加条件满足时生效');
    expect(
      resolveBuffEffectSummary(
        {
          enabled: true,
          damageEffects: [
            {
              ...damageEffects[0]!,
              conditional: true,
              conditionSummary: {
                requirements: ['casterControlled', 'heavyAttack'],
                partial: true,
              },
            },
          ],
        },
        translate,
      ),
    ).toContain('施法者为主控干员；本次命中为重击；另有条件，请查看条件图');
    expect(
      resolveBuffEffectSummary(
        {
          enabled: true,
          damageEffects: [
            { side: 'defender', zone: 'product', addition: -0.3, conditional: false },
          ],
        },
        translate,
      ),
    ).toBe('受到的伤害 -30%');
    expect(
      resolveBuffEffectSummary(
        {
          enabled: true,
          damageEffects: [
            {
              side: 'defender',
              zone: 'product',
              addition: 0.2,
              conditional: true,
              conditionSummary: { requirements: ['crush'], partial: false },
            },
          ],
        },
        translate,
      ),
    ).toBe('受到的猛击伤害+20%');
    expect(resolveBuffEffectSummary({ enabled: false, damageEffects }, translate)).toBeUndefined();
  });
  it('多属性效果独立列出，禁用候选和无法解释的槽位不冒充生效加成', () => {
    const messages: Record<string, string> = {
      'effects.name.atkPercent': '攻击力%',
      'effects.name.critRate': '暴击率',
      'effects.name.artsIntensity': '源石技艺强度',
      'statDetail.atkBonus': '攻击加成',
    };
    const translate = { te: (key: string) => key in messages, t: (key: string) => messages[key]! };
    const segment = {
      enabled: true,
      attributeEffects: [
        { attribute: 'Atk', slot: 'baseMultiplier', value: 0.2 },
        { attribute: 'criticalRate', slot: 'baseAddition', value: 0.1 },
        { attribute: 'PhysicalAndSpellInflictionEnhance', slot: 'baseAddition', value: 35 },
        { attribute: 'Atk', slot: 'finalMultiplier', value: 1.2 },
        { attribute: 'unknown', slot: 'baseAddition', value: 123 },
      ],
    };
    expect(resolveBuffEffectSummary(segment, translate)).toBe(
      '攻击力+20%\n暴击率+10%\n源石技艺强度+35\n攻击加成×1.2',
    );
    expect(resolveBuffEffectSummary({ ...segment, enabled: false }, translate)).toBeUndefined();
  });
  it('将历史增幅事实显示为属性数值摘要', () => {
    const translate = {
      te: (key: string) => key === 'effects.name.ampBonus:electric',
      t: () => zh.effects.name['ampBonus:electric'],
    };
    expect(
      [0.18, 0.2, 0.22].map(value =>
        resolveSimpleBuffModifierDisplayName(
          {
            attribute: 'electricEnhancedDamageIncrease',
            slot: 'baseAddition',
            value,
          },
          translate,
        ),
      ),
    ).toEqual(['电磁增幅+18%', '电磁增幅+20%', '电磁增幅+22%']);
  });
  it('names global modifiers without exposing the internal Buff ID', () => {
    expect(
      resolveBuffDisplayName('scenario:custom-values', {
        te: key => key === 'timeline.globalModifiers.title',
        t: () => zh.timeline.globalModifiers.title,
      }),
    ).toBe(zh.timeline.globalModifiers.title);
  });
  it('translates Razor Clawmark before falling back to its source', () => {
    expect(
      resolveBuffDisplayName(
        'buff_chr_0028_wulfa_normal_bleed',
        {
          te: key => key === 'effects.name.razorClawmark',
          t: () => zh.effects.name.razorClawmark,
        },
        undefined,
        '洛茜',
        collectBuffDisplayNameKeys([
          {
            buff_chr_0028_wulfa_normal_bleed: {
              presentation: { nameKey: 'effects.name.razorClawmark' },
            },
          },
        ]),
      ),
    ).toBe(zh.effects.name.razorClawmark);
  });
  it('读取复合状态 Buff 自身的名称，不按 Buff ID 猜测', () => {
    const names = { heat: '燃烧', electric: '导电', cryo: '冻结', nature: '腐蚀' };
    for (const [element, name] of Object.entries(names)) {
      const factory = compoundStatusFactories.factories.find(
        candidate => candidate.incomingElement === element,
      );
      expect(factory, element).toBeDefined();
      if (factory === undefined) continue;
      expect(resolveBuffDisplayName(factory.createdBuff.buffId, i18n, undefined, '来源技能')).toBe(
        name,
      );
    }
    expect(resolveBuffDisplayName('buff_common_pulse_natural_triggered', i18n)).toBe('导电');
    expect(resolveBuffDisplayName('buff_common_pulse_unknown_triggered', i18n)).toBe(
      'buff_common_pulse_unknown_triggered',
    );
  });
  it('appends a strict single attribute summary after the source name', () => {
    expect(
      resolveBuffDisplayName(
        'buff:test',
        i18n,
        { attribute: 'physicalVulnerabilityIncrease', slot: 'baseAddition', value: 0.1 },
        '触发技能',
      ),
    ).toBe('触发技能 · 物理脆弱+10%');
  });

  it('uses the triggering definition name when no explicit or safe automatic name exists', () => {
    expect(
      resolveBuffDisplayName(
        'buff:test',
        i18n,
        { attribute: 'unknown', slot: 'baseAddition', value: 1 },
        '触发天赋',
      ),
    ).toBe('触发天赋');
  });

  it('uses a configured common Buff name instead of the source name', () => {
    expect(resolveBuffDisplayName('buff_physical_airborne', i18n, undefined, '某个技能名称')).toBe(
      '击飞',
    );
  });

  it('uses the attribute summary alone when the triggering source has no display name', () => {
    expect(
      resolveBuffDisplayName('buff:test', i18n, {
        attribute: 'physicalVulnerabilityIncrease',
        slot: 'baseAddition',
        value: 0.1,
      }),
    ).toBe('物理脆弱+10%');
  });
});

it('keeps user-defined Buff names literal even when they look like translation keys', () => {
  expect(
    resolveBuffDisplayName(
      'custom',
      { te: () => true, t: () => 'translated' },
      undefined,
      undefined,
      new Map([['custom', { text: 'effects.name.atkPercent' }]]),
    ),
  ).toBe('effects.name.atkPercent');
});

it('出生生命加成复用 Buff 摘要，并区分加算与独立乘法', () => {
  const labels: Record<string, string> = {
    'buffEffects.maxHp': '最大生命值',
  };
  const translate = { te: (key: string) => key in labels, t: (key: string) => labels[key]! };
  expect(
    resolveBuffEffectSummary(
      { enabled: true, attributeEffects: [{ attribute: 'MaxHp', slot: 'multiplier', value: 6.6 }] },
      translate,
    ),
  ).toBe('最大生命值+660%');
  expect(
    resolveBuffEffectSummary(
      {
        enabled: true,
        attributeEffects: [{ attribute: 'MaxHp', slot: 'finalMultiplier', value: 2 }],
      },
      translate,
    ),
  ).toBe('最大生命值×2');
});

it('承伤倍率复用属性修正摘要，保持独立乘法语义', () => {
  expect(
    resolveBuffEffectSummary(
      {
        enabled: true,
        attributeEffects: [
          { attribute: 'PhysicalDamageTakenScalar', slot: 'baseFinalMultiplier', value: 0.5 },
        ],
      },
      {
        te: () => true,
        t: (key, values) => (key === 'buffEffects.defender' ? `受到的${values?.type}伤害` : '物理'),
      },
    ),
  ).toBe('受到的物理伤害×0.5');
});

it('承伤倍率仅将四种等值法术合并，物理独立显示', () => {
  const translate = {
    te: () => true,
    t: (key: string, values?: Record<string, string>) =>
      key === 'buffEffects.defender'
        ? `受到的${values?.type}伤害`
        : key === 'buffEffects.arts'
          ? '法术'
          : key.split('.').at(-1)!,
  };
  const attributeEffects = ['Physical', 'Fire', 'Pulse', 'Cryst', 'Natural'].map(type => ({
    attribute: `${type}DamageTakenScalar`,
    slot: 'baseFinalMultiplier',
    value: 0.5,
  }));
  expect(resolveBuffEffectSummary({ enabled: true, attributeEffects }, translate)).toBe(
    '受到的physical伤害×0.5\n受到的法术伤害×0.5',
  );
  attributeEffects[1]!.value = 0.8;
  const different = resolveBuffEffectSummary({ enabled: true, attributeEffects }, translate);
  expect(different).not.toContain('法术');
  expect(different).toContain('受到的heat伤害×0.8');
});

it('多个腐蚀实例交替改值时，每个像素显示该处最后一次生效的合计值，重复悬停不重新翻译', () => {
  const slices = (instanceId: number, frames: number[], values: number[]) =>
    values.map((value, i) => ({
      buffId: 'buff_common_natural_cryst_triggered_wrapper',
      targetId: 'enemy',
      instanceId,
      placement: 'upper' as const,
      enabled: true,
      enhanceCount: 0,
      layers: 1,
      startReason: i === 0 ? ('applied' as const) : ('modifierChanged' as const),
      startFrame: frames[i]!,
      endFrame: frames[i + 1]!,
      attributeEffects: [
        'PhysicalResistance',
        'FireResistance',
        'PulseResistance',
        'CrystResistance',
        'NaturalResistance',
      ].map(attribute => ({ attribute, slot: 'baseAddition' as const, value })),
    }));
  const segments = mergeOverlappingBuffTimelineSegments([
    ...slices(3, [0, 30, 60], [-2, -4]),
    ...slices(8, [0, 10, 40, 60], [-3, -4, -6]),
  ]);
  expect(segments).toHaveLength(1);
  let translations = 0;
  const text = corrosionTooltipAtOffset(segments[0]!, '腐蚀', 0, frame => Math.min(frame, 30), {
    te: () => true,
    t: (key, values) => {
      if (key === 'buffEffects.corrosionAtTime') translations++;
      return zh.buffEffects[key.slice('buffEffects.'.length) as keyof typeof zh.buffEffects]
        .toString()
        .replace('{summary}', String(values?.summary ?? ''));
    },
  })!;
  expect(translations).toBe(0);
  expect(text(10)).toContain('全抗性-6%');
  expect(text(29.9)).toBe(text(10));
  expect(text(30)).toContain('全抗性-10%');
  expect(text(5)).toContain('全抗性-5%');
  expect(translations).toBe(3);
});

it('腐蚀保持一条连续段，鼠标越过回执边界才切换减抗值', () => {
  const segments = mergeOverlappingBuffTimelineSegments(
    [-2, -4.44].map((value, index) => ({
      buffId: 'buff_common_natural_cryst_triggered_wrapper',
      targetId: 'enemy',
      instanceId: 3,
      placement: 'upper',
      enabled: true,
      enhanceCount: 0,
      layers: 1,
      startReason: index === 0 ? 'applied' : 'modifierChanged',
      startFrame: 40 + index * 30,
      endFrame: 70 + index * 30,
      attributeEffects: [
        'PhysicalResistance',
        'FireResistance',
        'PulseResistance',
        'CrystResistance',
        'NaturalResistance',
      ].map(attribute => ({ attribute, slot: 'baseAddition', value })),
    })),
  );
  expect(segments).toHaveLength(1);
  const text = corrosionTooltipAtOffset(segments[0]!, '腐蚀', 80, frame => frame * 2, {
    te: () => true,
    t: (key, values) =>
      zh.buffEffects[key.slice('buffEffects.'.length) as keyof typeof zh.buffEffects]
        .toString()
        .replace('{summary}', String(values?.summary ?? '')),
  });
  expect(text?.(59.9)).toBe('腐蚀\n全抗性随时间降低\n当前时刻全抗性-2%');
  expect(text?.(60)).toBe('腐蚀\n全抗性随时间降低\n当前时刻全抗性-4.44%');
});
