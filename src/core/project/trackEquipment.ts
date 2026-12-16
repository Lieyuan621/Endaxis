import type { GearSlotType } from '../game-data/equipmentDefinition';

/** 表中顺序也是配装展示和编译顺序。两个配件槽彼此独立，可装入同一类型的装备。 */
export const TRACK_GEAR_SLOT_TYPES = {
  armor: 'armor',
  gloves: 'gloves',
  accessory1: 'accessory',
  accessory2: 'accessory',
} as const satisfies Record<string, GearSlotType>;
export type TrackGearSlot = keyof typeof TRACK_GEAR_SLOT_TYPES;
export const TRACK_GEAR_SLOTS = Object.keys(TRACK_GEAR_SLOT_TYPES) as readonly TrackGearSlot[];
export function mapGearSlots<T>(project: (slot: TrackGearSlot) => T): Record<TrackGearSlot, T> {
  return Object.fromEntries(TRACK_GEAR_SLOTS.map(slot => [slot, project(slot)])) as Record<
    TrackGearSlot,
    T
  >;
}

export const GEAR_SET_REQUIRED_PIECES = 3;
export function activeGearSetCounts(
  gears: readonly ({ readonly definition: { readonly gearSetSlug?: string } } | null)[],
) {
  const counts = new Map<string, number>();
  for (const gear of gears) {
    const slug = gear?.definition.gearSetSlug;
    if (slug !== undefined) counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count >= GEAR_SET_REQUIRED_PIECES);
}
