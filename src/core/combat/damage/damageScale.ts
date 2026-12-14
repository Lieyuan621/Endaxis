// 纯数据契约由独立包唯一声明；此路径保留兼容导出。
export {
  DAMAGE_SCALE_ZONES,
  type DamageScaleZone,
  DAMAGE_SCALE_SIDES,
  type DamageScaleSide,
} from '../../../../packages/game-data-contract/src/modifiers.ts';
import {
  DAMAGE_SCALE_ZONES,
  type DamageScaleSide,
  type DamageScaleZone,
} from '../../../../packages/game-data-contract/src/modifiers.ts';
export type { AppliedDamageModifier, DamageModifierResult } from '../state/foundationState';
type SideValues = Partial<Record<DamageScaleZone, number>>;

/** 乘区起始值为 1。同侧只有 product 连乘，其他乘区累加，攻守双方始终相乘。 */
export class DamageScaleAccumulator {
  readonly #attacker: SideValues = {};
  readonly #defender: SideValues = {};

  modify(side: DamageScaleSide, zone: DamageScaleZone, addition: number): void {
    const values = side === 'attacker' ? this.#attacker : this.#defender;
    const previous = values[zone] ?? 1;
    values[zone] = zone === 'product' ? previous * (1 + addition) : previous + addition;
  }

  getSideValue(side: DamageScaleSide, zone: DamageScaleZone): number {
    return (side === 'attacker' ? this.#attacker : this.#defender)[zone] ?? 1;
  }

  getZoneValue(zone: DamageScaleZone): number {
    const value = (this.#attacker[zone] ?? 1) * (this.#defender[zone] ?? 1);
    return value < 0 || Number.isNaN(value) ? 0 : value;
  }

  getFinalValue(): number {
    let value = 1;
    for (const zone of DAMAGE_SCALE_ZONES) value *= this.getZoneValue(zone);
    return value;
  }
}
