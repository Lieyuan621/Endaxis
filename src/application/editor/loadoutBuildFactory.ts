/**
 * 把只读定义转换为可编辑的初始养成实例。
 * 这里集中的是编辑器默认策略，不是游戏事实；调用方可在创建后通过命令修改。
 */
import {
  buildProgression,
  weaponTraitBounds,
  resolveGearArtificingLevels,
} from '../../core/game-data/buildProgression';
import type { GearDefinition, WeaponDefinition } from '../../core/game-data/equipmentDefinition';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';
import type {
  GearInstanceDocument,
  OperatorInstanceDocument,
  WeaponInstanceDocument,
} from '../../core/project/schema';

export function createDefaultOperatorInstance(
  operator: OperatorDefinition,
): OperatorInstanceDocument {
  const skillLevels = Object.fromEntries(
    [
      ...new Set(
        operator.skills.flatMap(skill =>
          skill.levelSource === undefined ? [] : [skill.levelSource],
        ),
      ),
    ].map(source => [source, 12]),
  );
  return {
    operatorSlug: operator.slug,
    level: 90,
    promoted: true,
    potential: resolveDefaultOperatorPotential(operator),
    trustLevel: 4,
    skillLevels,
    talentStates: Object.fromEntries(
      operator.talents.map((talent, index) => [String(index), talent.levels]),
    ),
  };
}

export function createDefaultWeaponInstance(weapon: WeaponDefinition): WeaponInstanceDocument {
  const potential = weapon.rarity <= 5 ? 5 : 0;
  return {
    weaponSlug: weapon.slug,
    level: 90,
    tuned: true,
    potential,
    traitLevels: resolveMaxWeaponTraitLevels(weapon, potential),
  };
}

/** 与旧版时间轴选择及干员编辑器“拉满”按钮一致。 */
export function resolveDefaultOperatorPotential(operator: OperatorDefinition): number {
  return operator.defaultPotential ?? (operator.rarity <= 5 ? 5 : 0);
}

export function resolveMaxWeaponTraitLevels(weapon: WeaponDefinition, potential: number): number[] {
  const { stage } = buildProgression(90, true);
  return weapon.traits.map(trait => weaponTraitBounds(trait, stage, potential).max);
}

export function createDefaultGearInstance(
  gear: GearDefinition,
  artificingTier: number,
): GearInstanceDocument {
  return {
    gearSlug: gear.slug,
    artificingLevels: resolveGearArtificingLevels(gear, artificingTier),
  };
}
