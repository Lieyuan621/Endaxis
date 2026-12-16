import { describe, expect, test } from 'vitest';
import type { GearInstanceViewModel, TrackLoadoutInstanceViewModel } from './loadoutBuildViewModel';
import { activeGearSets, gearPieceName, loadoutText } from './loadoutText';
import { getGearPieceGameName, getGearSetGameDescription } from '../../gameText';

function gear(slot: GearInstanceViewModel['slot'], set: string): GearInstanceViewModel {
  return {
    slot,
    gearSlug: `gear:${slot}`,
    artificingLevels: [],
    definition: {
      slug: `gear:${slot}`,
      slotType: slot === 'accessory1' || slot === 'accessory2' ? 'accessory' : slot,
      levelRequirement: 1,
      baseDefense: 0,
      traits: [],
      gearSetSlug: set,
    },
  };
}

function loadout(sets: readonly (string | null)[]): TrackLoadoutInstanceViewModel {
  const resolve = (slot: GearInstanceViewModel['slot'], index: number) =>
    sets[index] === null ? null : gear(slot, sets[index]!);
  return {
    trackIndex: 0,
    operator: null,
    weapon: null,
    gears: {
      armor: resolve('armor', 0),
      gloves: resolve('gloves', 1),
      accessory1: resolve('accessory1', 2),
      accessory2: resolve('accessory2', 3),
    },
  };
}

describe('activeGearSets', () => {
  function labels(gear: TrackLoadoutInstanceViewModel, names: Readonly<Record<string, string>>) {
    return activeGearSets(Object.values(gear.gears), slug =>
      names[slug] ? { slug, name: names[slug]!, description: null } : null,
    ).map(set => set.name);
  }
  test('uses the same three-piece activation boundary as scenario compilation', () => {
    expect(labels(loadout(['set:a', 'set:a', null, null]), { 'set:a': 'A' })).toEqual([]);
    expect(labels(loadout(['set:a', 'set:a', 'set:a', null]), { 'set:a': 'A' })).toEqual(['A']);
  });

  test('does not claim an unresolved set is active', () => {
    expect(labels(loadout(['missing', 'missing', 'missing', null]), {})).toEqual([]);
  });
});

test('uses the project name and the description of the original set in the chosen locale', () => {
  const slug = 'project:gearSet:1';
  const definition = { slug, displayName: '自定义套装' };
  const template = { id: slug, name: '模板', definition, origin: { templateId: 'suit_usp02' } };
  for (const locale of ['zh-CN', 'en']) {
    const names = loadoutText(
      {
        getOperator: () => null,
        getWeapon: () => null,
        getGear: () => null,
        getGearSet: key => (key === slug ? definition : null),
      },
      locale,
      { [slug]: template },
    );
    const description = getGearSetGameDescription('suit_usp02', locale);
    expect(description).toBeTruthy();
    expect(names.gearSet(slug)).toEqual({ slug, name: definition.displayName, description });
    expect(names.gearSet('missing')).toBeNull();
  }
});

test('shared gear artwork does not conflate different model names', () => {
  const first = 'item_equip_t4_suit_usp02_hand_01';
  const next = {
    ...gear('gloves', 'suit_usp02').definition,
    slug: 'item_equip_t4_suit_usp02_hand_02',
    assetSlug: first,
  };
  const locale = 'zh-CN';
  const name = getGearPieceGameName(next.slug, locale);
  expect(name).not.toBe(getGearPieceGameName(first, locale));
  expect(gearPieceName(next, locale)).toBe(name);
  expect(gearPieceName({ ...next, displayName: '自定义护手' }, locale)).toBe('自定义护手');
});
