import type { TrackDocument } from '../../../core/project/schema';
import type { GameDataRepository } from '../../../core/game-data/gameDataRepository';
import type { GearDefinition } from '../../../core/game-data/equipmentDefinition';
import { createDefaultOperatorInstance } from '../../../application/editor/loadoutBuildFactory';
import type { ReviewCatalog, ReviewWeapon } from './reviewCatalog';
import type { OperatorBuildPreset } from '../../../application/editor/operatorBuildPreset';
import { projectOperatorProgressionChange } from '../library/loadoutBuildProgression';
import {
  BUILD_LEVELS,
  buildProgression,
  weaponTraitBounds,
  resolveGearArtificingLevels,
  type BuildLevel,
} from '../../../core/game-data/buildProgression';
import { slots, type Slot, type Ring } from './cardPixels';
import type { CardReading } from './recognizeTeam';

export const levels = BUILD_LEVELS;
export const unequipped = '@none';
export interface GearChoice {
  slug: string | null;
  ring: Ring;
  levels: (number | null)[];
}
export interface MemberChoice {
  operator: string | null;
  level: BuildLevel | null;
  potential: number | null;
  weapon: string | null;
  weaponLevel: BuildLevel | null;
  weaponPotential: number | null;
  traits: (number | null)[];
  gears: Record<Slot, GearChoice>;
  promoted: boolean;
  tuned: boolean;
}
export function levelNode(value: number | null): BuildLevel | null {
  return levels.includes(value as BuildLevel) ? (value as BuildLevel) : null;
}
export function setGear(
  choice: GearChoice,
  slug: string | null,
  definition: GearDefinition | null,
) {
  choice.slug = slug;
  choice.levels = !definition
    ? []
    : choice.ring === 'base' || choice.ring === 'full'
      ? resolveGearArtificingLevels(definition, choice.ring === 'full' ? 'max' : 0)
      : definition.traits.map(t => (t.levelCount === 1 ? 0 : null));
}
export function initialChoice(
  r: CardReading,
  track: TrackDocument | null,
  data: Pick<ReviewCatalog, 'getGear'>,
): MemberChoice {
  const gears = {} as Record<Slot, GearChoice>;
  for (const s of slots) {
    const { art, ring } = r.gears[s];
    gears[s] = { slug: null, ring, levels: [] };
    setGear(gears[s], art.selected, art.selected ? data.getGear(art.selected) : null);
  }
  const same = track?.operator?.operatorSlug === r.operator.selected;
  return {
    operator: r.operator.selected,
    level: levelNode(r.operatorLevel),
    potential: r.operatorPotential,
    weapon: r.weapon.selected,
    weaponLevel: levelNode(r.weaponLevel),
    weaponPotential: r.weaponPotential,
    traits: [...r.traits],
    gears,
    promoted: same && track?.operator ? track.operator.promoted : true,
    tuned: same && track?.weapon?.weaponSlug === r.weapon.selected ? track!.weapon!.tuned : true,
  };
}
function inRange(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
}
export function traitRange(w: ReviewWeapon, i: number, m: MemberChoice) {
  const trait = w.traits[i]!;
  if (m.weaponLevel === null || !inRange(m.weaponPotential, 0, 5))
    return { min: 1, max: trait.levelCount };
  return weaponTraitBounds(
    trait,
    buildProgression(m.weaponLevel, m.tuned).stage,
    m.weaponPotential,
  );
}

/** Validate the preview without loading combat programs for every possible choice. */
export function reviewMember(
  m: MemberChoice,
  data: Pick<ReviewCatalog, 'getOperator' | 'getWeapon' | 'getGear'>,
) {
  const op = m.operator ? data.getOperator(m.operator) : null;
  if (!op || !m.level || !levelNode(m.level) || !inRange(m.potential, 0, 5)) return null;
  const operator = {
    operatorSlug: op.slug,
    level: m.level,
    promoted: m.promoted,
    potential: m.potential,
  };
  let weapon: TrackDocument['weapon'] = null;
  if (m.weapon !== unequipped) {
    const w = m.weapon ? data.getWeapon(m.weapon) : null;
    if (
      !w ||
      w.weaponType !== op.weaponType ||
      !m.weaponLevel ||
      !levelNode(m.weaponLevel) ||
      !inRange(m.weaponPotential, 0, 5)
    )
      return null;
    const values: number[] = [];
    for (let i = 0; i < w.traits.length; i++) {
      const bounds = traitRange(w, i, m),
        n = m.traits[i];
      if (!inRange(n, bounds.min, bounds.max)) return null;
      values.push(n);
    }
    weapon = {
      weaponSlug: w.slug,
      level: m.weaponLevel,
      potential: m.weaponPotential,
      tuned: buildProgression(m.weaponLevel, m.tuned).advanced,
      traitLevels: values,
    };
  }
  const gears = {} as TrackDocument['gears'];
  for (const s of slots) {
    const choice = m.gears[s];
    if (choice.slug === unequipped) {
      gears[s] = null;
      continue;
    }
    const g = choice.slug ? data.getGear(choice.slug) : null;
    if (
      !g ||
      g.slotType !== (s.startsWith('accessory') ? 'accessory' : s) ||
      choice.levels.length !== g.traits.length
    )
      return null;
    const values: number[] = [];
    for (const [i, t] of g.traits.entries()) {
      const n = choice.levels[i];
      if (!inRange(n, 0, t.levelCount - 1)) return null;
      values.push(n);
    }
    gears[s] = { gearSlug: g.slug, artificingLevels: values };
  }
  return { operator, weapon, gears };
}

/** Apply the same validation to the full definitions before inheriting hidden progression. */
export function resolveMember(
  m: MemberChoice,
  track: TrackDocument | null,
  data: GameDataRepository,
): OperatorBuildPreset['build'] | null {
  const reviewed = reviewMember(m, data);
  if (!reviewed) return null;
  const { operator: choice, weapon, gears } = reviewed;
  const op = data.getOperator(choice.operatorSlug)!;
  const same = track?.operator?.operatorSlug === op.slug;
  const base = same ? track!.operator! : createDefaultOperatorInstance(op);
  const operator = {
    ...base,
    ...projectOperatorProgressionChange({ ...base, definition: op }, choice.level, choice.promoted),
    potential: choice.potential,
  };
  return {
    operator,
    weapon:
      weapon && same && track?.weapon?.weaponSlug === weapon.weaponSlug
        ? { ...track.weapon, ...weapon }
        : weapon,
    gears,
  };
}
