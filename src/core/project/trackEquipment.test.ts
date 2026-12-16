import { expect, it } from 'vitest';
import {
  TRACK_GEAR_SLOTS,
  TRACK_GEAR_SLOT_TYPES,
  mapGearSlots,
  activeGearSetCounts,
} from './trackEquipment';
it('两个配件槽分别参与套装计数，卸下任一件回到两件时不激活套装', () => {
  expect(TRACK_GEAR_SLOTS).toEqual(['armor', 'gloves', 'accessory1', 'accessory2']);
  expect(TRACK_GEAR_SLOTS.map(slot => TRACK_GEAR_SLOT_TYPES[slot])).toEqual([
    'armor',
    'gloves',
    'accessory',
    'accessory',
  ]);
  const gear = { definition: { gearSetSlug: 'a' } };
  const loadout = mapGearSlots(slot => (slot === 'gloves' ? null : gear));
  expect(activeGearSetCounts(Object.values(loadout))).toEqual([['a', 3]]);
  for (const slot of ['accessory1', 'accessory2']) {
    expect(activeGearSetCounts(Object.values({ ...loadout, [slot]: null }))).toEqual([]);
  }
});
