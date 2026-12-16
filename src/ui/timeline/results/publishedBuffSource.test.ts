import { createTestTrack } from '../../../core/project/fixtures/track';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import type { PublishedOperatorMetadata } from './publishedOperatorMetadata';
import { capturePublishedOperatorMetadata } from './publishedOperatorMetadata';
import { arcane } from '../../../data/operators/arcane.generated';
import {
  capturePublishedEquipmentSources,
  createCombatSources,
  resolvePublishedEquipmentTrait,
} from './publishedBuffSource';

it('从冻结词条定位事件处理器，重复处理器键不强选词条', () => {
  const weapon = {
    slug: 'weapon',
    traits: [
      { key: 'skill3', eventHandlers: [{ key: 'on-hit' }] },
      { key: 'skill2', eventHandlers: [{ key: 'shared' }] },
      { key: 'skill1', eventHandlers: [{ key: 'shared' }] },
    ],
  };
  const source = capturePublishedEquipmentSources([weapon]).get('weapon')!;
  weapon.traits[0]!.eventHandlers[0]!.key = 'edited';
  expect(resolvePublishedEquipmentTrait(source, 'equipment:weaponTrait:weapon:on-hit')).toBe(
    'skill3',
  );
  expect(
    resolvePublishedEquipmentTrait(source, 'upgrade-initialization:weapon-trait:weapon:skill2'),
  ).toBe('skill2');
  expect(
    resolvePublishedEquipmentTrait(source, 'equipment:weaponTrait:weapon:shared'),
  ).toBeUndefined();
  expect(
    resolvePublishedEquipmentTrait(source, 'equipment:weaponTrait:weapon:unknown'),
  ).toBeUndefined();
});

it('装备按发布时的处理器定位到具体词条', () => {
  const gear = { slug: 'gear', traits: [{ key: 'secondary', eventHandlers: [{ key: 'on-hit' }] }] };
  const gears = capturePublishedEquipmentSources([gear], 'gear');
  const source = createCombatSources(scenario, operators, { gears }).resolve({
    sourceId: 'track',
    sourceActionId: 'equipment:gearTrait:gear:on-hit',
  })!;
  expect(source.kind).toBe('gear');
  expect(resolvePublishedEquipmentTrait(source, 'equipment:gearTrait:gear:on-hit')).toBe(
    'secondary',
  );
});

it('captures native weapon presentation identity and custom names without retaining mutable definitions', () => {
  const weapon = {
    slug: 'wpn_funnel_0016',
    assetSlug: 'wpn_funnel_0016',
    icon: 'endaxis:weapons/default',
  };
  const captured = capturePublishedEquipmentSources([
    weapon,
    { slug: 'custom', displayName: '自定义武器' },
  ]);
  weapon.assetSlug = 'changed-after-publication';
  expect(
    createCombatSources(scenario, operators, { weapons: captured }).resolve({
      sourceActionId: 'upgrade-initialization:weapon-trait:wpn_funnel_0016:skill3',
    }),
  ).toEqual({
    kind: 'weapon',
    slug: 'wpn_funnel_0016',
    iconPath: '/weapons/default.webp',
  });
  expect(
    createCombatSources(scenario, operators, { weapons: captured }).resolve({
      sourceActionId: 'equipment:weaponTrait:custom:skill3',
    }),
  ).toEqual({ kind: 'weapon', slug: 'custom', name: '自定义武器' });
});

const scenario = createEmptyScenario('test', 'test');
scenario.tracks[0] = createTestTrack('track', 'custom', {
  operator: {
    level: 1,
    promoted: false,
    trustLevel: 0,
    skillLevels: { basicAttack: 1, battleSkill: 1, comboSkill: 1, ultimate: 1 },
  },
  skillCasts: [
    {
      id: 'cast',
      source: { kind: 'operatorSkill', skillGroupKey: 'group', skillKey: 'skill' },
      placement: { startFrame: 0 },
    },
  ],
});
const metadata: PublishedOperatorMetadata = {
  slug: 'custom',
  assetSlug: 'native',
  displayName: 'custom name',
  element: 'electric',
  skillKeys: ['skill'],
  talents: [
    { levels: 2, passiveKeys: [] },
    { levels: 1, passiveKeys: ['passive-t'] },
  ],
  potentials: [{ levels: 1, passiveKeys: ['passive-p'] }],
};
const operators = new Map([['custom', metadata]]);

it('captures the generated Arcane replacement skill through the shared definition traversal', () => {
  const original = structuredClone(scenario);
  original.tracks[0]!.operator!.operatorSlug = 'arcane';
  const captured = capturePublishedOperatorMetadata(original, { getOperator: () => arcane });
  expect(captured.get('arcane')?.skillKeys).toContain('chr_0032_lizhiyan_ultimate_skill2');
  expect(
    createCombatSources(original, captured).resolve({
      sourceActionId: 'chr_0032_lizhiyan_ultimate_skill2',
      sourceId: 'track',
    }),
  ).toEqual({
    kind: 'skill',
    slug: 'arcane',
    key: 'chr_0032_lizhiyan_ultimate_skill2',
    fallbackKey: 'ultimate',
  });
});

it('keeps the skill identity while carrying its own level-source title fallback', () => {
  const withTitles = new Map([
    ['custom', { ...metadata, skillLevelSources: { skill: 'ultimate' } }],
  ]);
  for (const sourceActionId of ['cast', 'skill']) {
    expect(
      createCombatSources(scenario, withTitles).resolve({ sourceActionId, sourceId: 'track' }),
    ).toEqual({ kind: 'skill', slug: 'native', key: 'skill', fallbackKey: 'ultimate' });
  }
});

it('Buff 的接收者和施法者位于不同轨道时仍按全局技能块 ID 找施法者', () => {
  const crossTrack = structuredClone(scenario);
  crossTrack.tracks[1] = {
    ...crossTrack.tracks[0]!,
    id: 'receiving-track',
    skillCasts: [],
  };
  expect(
    createCombatSources(crossTrack, operators).resolve({
      sourceId: 'receiving-track',
      sourceActionId: 'cast',
    }),
  ).toEqual({ kind: 'skill', slug: 'native', key: 'skill' });
});

it.each([
  ['cast', { kind: 'skill', slug: 'native', key: 'skill' }],
  ['skill', { kind: 'skill', slug: 'native', key: 'skill' }],
  ['upgrade-initialization:talent:1', { kind: 'talent', slug: 'native', index: 2 }],
  ['passive:passive-t', { kind: 'talent', slug: 'native', index: 2 }],
  ['upgrade-initialization:potential:0', { kind: 'potential', slug: 'native', index: 0 }],
  ['passive:passive-p', { kind: 'potential', slug: 'native', index: 0 }],
  ['unknown', undefined],
] as const)('resolves published source %s without a live definition repository', (id, expected) => {
  expect(
    createCombatSources(scenario, operators).resolve({ sourceId: 'track', sourceActionId: id }),
  ).toEqual(expected);
});

it.each(['weaponTrait', 'weapon-trait', 'gearTrait', 'gear-trait', 'gearSet', 'gear-set'])(
  'keeps equipment alias %s',
  alias => {
    const kind = alias.startsWith('weapon')
      ? 'weapon'
      : alias === 'gearSet' || alias === 'gear-set'
        ? 'gearSet'
        : 'gear';
    for (const prefix of ['equipment', 'upgrade-initialization'])
      expect(
        createCombatSources(scenario, operators).resolve({
          sourceActionId: `${prefix}:${alias}:item:rest`,
        }),
      ).toEqual({ kind, slug: 'item' });
  },
);

it('does not invent names without a publication or matching source', () => {
  expect(
    createCombatSources(undefined, operators).resolve({ sourceActionId: 'cast' }),
  ).toBeUndefined();
  expect(createCombatSources(scenario, operators).resolve({})).toBeUndefined();
  expect(
    createCombatSources(scenario, operators).resolve({
      sourceActionId: 'passive:passive-t',
      sourceId: 'missing',
    }),
  ).toBeUndefined();
});

it('发布后改动原技能块和移除轨道不会改变已发布命中的来源', () => {
  const scene = structuredClone(scenario);
  const { resolve, hasSkillCast } = createCombatSources(scene, operators);
  const track = scene.tracks[0]!;
  track.skillCasts.length = 0;
  scene.tracks[0] = null;
  expect(hasSkillCast('cast')).toBe(true);
  expect(hasSkillCast('passive:passive-t')).toBe(false);
  expect(resolve({ sourceActionId: 'cast' })).toEqual({
    kind: 'skill',
    slug: 'native',
    key: 'skill',
  });
  expect(resolve({ sourceId: 'track', sourceActionId: 'passive:passive-t' })).toEqual({
    kind: 'talent',
    slug: 'native',
    index: 2,
  });
});
