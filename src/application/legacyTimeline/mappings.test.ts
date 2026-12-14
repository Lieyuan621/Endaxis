import { expect, it } from 'vitest';
import mappings from './mappings.json';
import { gameDataRepository } from '../../data/gameDataRepository';
import {
  type ConversionMappings,
  expandLegacySkillRules,
  sameLegacySkill,
} from './sourcePreparation';

const rulesFor = (slug: string) =>
  expandLegacySkillRules((mappings as ConversionMappings).skills![slug]!);

function targets(slug: string, key: string) {
  return rulesFor(slug)
    .filter(rule => rule.source.sourceSkillKey === key)
    .map(rule => rule.target);
}

it('resolves historical gamedata targets and does not collapse an enhanced attack sequence', () => {
  for (const rule of mappings.historicalSkills) {
    const target = rule.target;
    const operator = gameDataRepository.getOperator(rule.operator)!;
    const group = operator.skillGroups.find(group => group.key === target.skillGroupKey)!;
    expect(group, rule.id).toBeDefined();
    if (target.kind === 'operatorSkillSequence') {
      expect(group.skillIds.length > 1, rule.id).toBe(true);
    } else if (target.kind === 'operatorSkill') {
      const skills = [...group.skillIds, ...(group.variants ?? []).flatMap(v => v.skillIds)];
      expect(
        skills.some(id => id === target.skillKey),
        rule.id,
      ).toBe(true);
    }
  }
});

it('keeps sequence and plunge mappings distinct from single-skill mappings', () => {
  // 旧版把伊冯整套强化普攻保存成一个技能块；新版是可递归分叉的技能序列，不能映射到某一段。
  expect(targets('yvonne', 'enhancedBasicAttack')).toEqual([
    { kind: 'operatorSkillSequence', skillGroupKey: 'enhancedBasicAttack' },
  ]);
  for (const slug of Object.keys(mappings.skills))
    expect(targets(slug, 'dive')).toMatchObject([
      { kind: 'operatorSkill', skillGroupKey: 'plungingAttack' },
    ]);
});

it('keeps reviewed entity identities resolvable in the current repository', () => {
  for (const id of Object.values(mappings.enemies))
    expect(gameDataRepository.getEnemy(id)?.id, id).toBe(id);
  for (const id of Object.values(mappings.operators))
    expect(gameDataRepository.getOperator(id), id).not.toBeNull();
  for (const id of Object.values(mappings.weapons))
    expect(gameDataRepository.getWeapon(id), id).not.toBeNull();
  for (const id of Object.values(mappings.gears))
    expect(gameDataRepository.getGear(id), id).not.toBeNull();
  // 共享图标不等于同一装备；T1 手套不能落到基础款。
  expect(mappings.gears['eternal-xiranite-gloves-t1']).toBe('item_equip_t4_suit_usp02_hand_02');
});
it('public sample weapon asset identities do not assume matching native ID suffixes', () => {
  for (const [slug, assetSlug] of [
    ['detonation-unit', 'wpn_funnel_0010'],
    ['dreams-of-the-starry-beach', 'wpn_funnel_0013'],
    ['khravengger', 'wpn_claym_0013'],
    ['umbra-of-frigid', 'wpn_funnel_0019'],
    ['sufferings-end', 'wpn_funnel_0020'],
  ] as const) {
    expect(gameDataRepository.getWeapon(mappings.weapons[slug])?.assetSlug).toBe(assetSlug);
  }
  expect(gameDataRepository.getWeapon(mappings.weapons['delivery-guaranteed'])?.assetSlug).toBe(
    'wpn_funnel_0011',
  );
  expect(gameDataRepository.getWeapon(mappings.weapons['rapid-ascent'])?.assetSlug).toBe(
    'wpn_sword_0011',
  );
  expect(mappings.gears['mi-security-gloves-t1']).toBe('item_equip_t4_suit_criti01_hand_04');
  expect(mappings.gears['frontiers-comm']).toBe('item_equip_t4_suit_atb01_edc_01');
  expect(mappings.gears['lynx-slab']).toBe('item_equip_t4_suit_heal01_edc_03');
});
it('keeps each reviewed skill mapping unique and points to an existing group member', () => {
  for (const slug of Object.keys(mappings.skills)) {
    const rules = rulesFor(slug);
    const definition = gameDataRepository.getOperator(slug)!;
    for (const { source, target } of rules) {
      expect(
        rules.filter(rule => sameLegacySkill(source, rule.source)),
        slug,
      ).toHaveLength(1);
      if (target.kind === 'custom') throw new Error(slug + ': expected skill library target');
      const group = definition.skillGroups.find(group => group.key === target.skillGroupKey)!;
      expect(group, slug + '/' + target.skillGroupKey).toBeDefined();
      if (!('skillKey' in target)) {
        const variantKey = 'variantKey' in target ? target.variantKey : undefined;
        if (variantKey !== undefined) {
          const variant = group.variants?.find(candidate => candidate.key === variantKey);
          expect(variant, slug + '/' + variantKey).toBeDefined();
        }
        for (const continuation of 'continuations' in target ? (target.continuations ?? []) : []) {
          const continuationGroup = definition.skillGroups.find(
            group => group.key === continuation.skillGroupKey,
          );
          expect(continuationGroup, slug + '/' + continuation.skillGroupKey).toBeDefined();
        }
        continue;
      }
      const skills = [...group.skillIds, ...(group.variants ?? []).flatMap(v => v.skillIds)];
      expect(
        skills.some(id => id === target.skillKey),
        slug + '/' + target.skillKey,
      ).toBe(true);
    }
  }
  function segments(slug: string, key: string) {
    return targets(slug, key).map(target =>
      target.kind === 'operatorSkill' ? target.skillKey : undefined,
    );
  }
  expect(segments('rossi', 'comboSkill')).toEqual([
    'chr_0028_wulfa_combo_2_skill',
    'chr_0028_wulfa_combo_3_skill',
  ]);
  expect(segments('mifu', 'battleSkill')).toEqual([
    'chr_0031_mifu_normalskill_1',
    'chr_0031_mifu_normalskill_2',
    'chr_0031_mifu_normalskill_3',
  ]);
  expect(segments('last-rite', 'basicAttack')).toEqual([
    'chr_0026_lastrite_attack1',
    'chr_0026_lastrite_attack2',
    'chr_0026_lastrite_attack3',
    'chr_0026_lastrite_attack4',
  ]);
  expect(targets('camille', 'ultimate')).toEqual([
    {
      kind: 'operatorSkill',
      skillGroupKey: 'ultimate',
      skillKey: 'chr_0033_camille_ultimate_skill',
    },
  ]);
});
