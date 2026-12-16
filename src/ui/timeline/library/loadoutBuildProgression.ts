import {
  createDefaultOperatorInstance,
  resolveMaxWeaponTraitLevels,
} from '../../../application/editor/loadoutBuildFactory';
import type {
  OperatorInstanceChanges,
  WeaponInstanceChanges,
} from '../../../application/editor/trackCommands';
import type { OperatorInstanceViewModel, WeaponInstanceViewModel } from './loadoutBuildViewModel';
import {
  operatorProgression,
  buildProgression,
  weaponTraitBounds,
  type BuildLevel,
} from '../../../core/game-data/buildProgression';

/**
 * 等级和晋升共同决定技能/信赖上限。一次用户操作必须把相关字段一起提交，不能留下超出当前养成
 * 阶段的实例状态。该函数只投影编辑器状态，不参与战斗数值计算。
 */
export function projectOperatorProgressionChange(
  operator: OperatorInstanceViewModel,
  level: BuildLevel,
  requestedPromoted: boolean,
): OperatorInstanceChanges {
  const { promoted, maxSkill, maxTrust } = operatorProgression(level, requestedPromoted);
  return {
    level,
    promoted,
    trustLevel: Math.min(Math.max(0, operator.trustLevel), maxTrust),
    skillLevels: Object.fromEntries(
      Object.entries(operator.skillLevels).map(([key, value]) => [
        key,
        Math.min(Math.max(1, value), maxSkill),
      ]),
    ),
  };
}

/** 六星没有默认满潜时保留玩家当前潜能；低星和显式默认潜能继续使用定义策略。 */
export function projectMaxOperatorChanges(
  operator: OperatorInstanceViewModel,
): OperatorInstanceChanges {
  const definition = operator.definition;
  const { operatorSlug: _operatorSlug, ...maximum } = createDefaultOperatorInstance(definition);
  return definition.rarity > 5 && definition.defaultPotential === undefined
    ? { ...maximum, potential: operator.potential }
    : maximum;
}

/** 低星武器拉满潜能；六星保留玩家当前潜能，并按该潜能解析满级特性边界。 */
export function projectMaxWeaponChanges(weapon: WeaponInstanceViewModel): WeaponInstanceChanges {
  const potential = weapon.definition.rarity <= 5 ? 5 : weapon.potential;
  return {
    level: 90,
    tuned: true,
    potential,
    traitLevels: resolveMaxWeaponTraitLevels(weapon.definition, potential),
  };
}

/**
 * 潜能改变会改变第三武器特性的固有起点；平移同样的差值可保留玩家额外投入的槽位数量。
 * 最终仍按当前定义的 levelCount 与当前等级/调谐边界收敛。
 */
export function projectWeaponPotentialChange(
  weapon: WeaponInstanceViewModel,
  nextPotential: number,
): WeaponInstanceChanges {
  const delta = nextPotential - weapon.potential;
  const traitLevels = clampWeaponTraitLevels(
    weapon,
    buildProgression(weapon.level, weapon.tuned).stage,
    nextPotential,
    weapon.traitLevels.map((level, index) =>
      weapon.definition.traits[index]?.key === 'skill3' ? level + delta : level,
    ),
  );
  return { potential: nextPotential, traitLevels };
}

/** 等级 1/90 固定调谐状态；其他节点保留用户请求，并在同一次变更中收敛全部特性等级。 */
export function projectWeaponProgressionChange(
  weapon: WeaponInstanceViewModel,
  level: BuildLevel,
  requestedTuned: boolean,
): WeaponInstanceChanges {
  const { advanced: tuned, stage } = buildProgression(level, requestedTuned);
  return {
    level,
    tuned,
    traitLevels: clampWeaponTraitLevels(weapon, stage, weapon.potential),
  };
}

function clampWeaponTraitLevels(
  weapon: WeaponInstanceViewModel,
  tuning: number,
  potential: number,
  requestedLevels: readonly number[] = weapon.traitLevels,
): number[] {
  return weapon.definition.traits.map((trait, index) => {
    const { min, max } = weaponTraitBounds(trait, tuning, potential);
    return Math.min(Math.max(requestedLevels[index] ?? 1, min), max);
  });
}
