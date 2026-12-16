import type { GearDefinition, WeaponTraitDefinition } from './equipmentDefinition';

/** 下标对应干员基础属性和武器基础攻击的成长表。 */
export const BUILD_LEVELS = [1, 20, 40, 60, 80, 90] as const;
export type BuildLevel = (typeof BUILD_LEVELS)[number];

/** 干员晋升、武器调谐均在中间四个节点可选。首尾节点只有一种有效状态。 */
export function buildProgression(level: number, requested: boolean) {
  const index = BUILD_LEVELS.findIndex(node => node === level);
  const last = BUILD_LEVELS.length - 1;
  const canAdvance = index > 0 && index < last;
  const advanced = canAdvance ? requested : index === last;
  const stage = canAdvance ? index - 1 + Number(advanced) : index === last ? last - 1 : 0;
  return { index, advanced, canAdvance, stage };
}

export function operatorProgression(level: number, promoted: boolean) {
  const { canAdvance, advanced, stage } = buildProgression(level, promoted);
  return { canAdvance, promoted: advanced, maxTrust: stage, maxSkill: Math.max(1, stage) * 3 };
}

/** 前两条特性由调谐解锁，第三条随潜能平移。所有特性都受自身定义的等级数量限制。 */
export function weaponTraitBounds(trait: WeaponTraitDefinition, tuning: number, potential: number) {
  let min = 1;
  let max = trait.levelCount;
  switch (trait.key) {
    case 'skill1':
      min += Math.ceil(tuning / 2);
      max = 3 + Math.ceil(tuning * 1.5);
      break;
    case 'skill2':
      min += Math.floor(tuning / 2);
      max = 3 + Math.floor(tuning * 1.5);
      break;
    case 'skill3':
      min += potential;
      max = 4 + potential;
      break;
  }
  return { min: Math.min(min, trait.levelCount), max: Math.min(max, trait.levelCount) };
}

/** 精锻档位从 0 起算。统一精锻和逐条调整均以各自词条的等级数为上限。 */
export function resolveGearArtificingLevels(
  gear: GearDefinition,
  requested: number | readonly number[] | 'max',
): number[] {
  return gear.traits.map((trait, index) => {
    const max = Math.max(0, trait.levelCount - 1);
    if (requested === 'max') return max;
    const tier = typeof requested === 'number' ? requested : (requested[index] ?? 0);
    return Number.isFinite(tier) ? Math.min(max, Math.max(0, Math.trunc(tier))) : 0;
  });
}
