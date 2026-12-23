export { type BuffFinishReason } from '../../../../packages/game-data-contract/src/conditions';

import type {
  AttributeModifierSlot,
  DamageScaleSide,
  DamageScaleZone,
} from '../../../../packages/game-data-contract/src/modifiers';
import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';

/** 一项配装贡献的原始定义位置。 */
export type EquipmentContributionSource =
  | { readonly kind: 'weaponTrait'; readonly slug: string; readonly traitKey: string }
  | { readonly kind: 'gearTrait'; readonly slug: string; readonly traitKey: string }
  | { readonly kind: 'gearSet'; readonly slug: string };

/** 面板数值贡献的来源，供伤害快照追溯。 */
export type OperatorPanelContributionSource =
  | { readonly kind: 'operatorBase'; readonly operatorSlug: string }
  | { readonly kind: 'trust'; readonly operatorSlug: string; readonly node: number }
  | {
      readonly kind: 'operatorUpgrade';
      readonly source: 'talent' | 'potential';
      readonly index: number;
    }
  | { readonly kind: 'weaponBase'; readonly weaponSlug: string }
  | { readonly kind: 'gearBase'; readonly gearSlug: string }
  | { readonly kind: 'equipment'; readonly contribution: EquipmentContributionSource };

/** 回执中的对象身份，也是来源图与命中标记的关联依据。 */
export type CombatObjectRef =
  | RuntimeTargetRef
  | ({ readonly kind: 'buff' } & BuffReference)
  | { readonly kind: 'globalBuff'; readonly instanceId: number }
  | { readonly kind: 'action'; readonly ownerId: string; readonly actionId: string }
  | { readonly kind: 'receipt'; readonly sequence: number }
  | { readonly kind: 'modifier'; readonly sequence: number; readonly index: number };

export type DamageModifierResult =
  | { readonly kind: 'damageScale'; readonly zone: DamageScaleZone; readonly addition: number }
  | { readonly kind: 'multiplyValue'; readonly multiplier: number }
  | {
      readonly kind: 'attribute';
      readonly attribute: string;
      readonly zone?: DamageScaleZone;
      readonly slot: AttributeModifierSlot;
      readonly value: number;
    };

/** 已实际应用的伤害修正快照。 */
export type AppliedDamageModifier = {
  /** 连击修正实际消费的层数；不是承载该修正的临时 Buff 的层数。 */
  readonly consumedStacks?: number;
  readonly panelSource?: OperatorPanelContributionSource;
  readonly buff?: BuffReference;
  readonly buffId?: string;
  readonly sourceId: string;
  readonly sourceActionId?: string;
  readonly side: DamageScaleSide;
} & DamageModifierResult;

export interface AttackComponents {
  readonly operatorBaseAttack: number;
  readonly weaponBaseAttack: number;
  readonly attackPercent: number;
  readonly flatAttack: number;
}

export interface ActionValueCalculation {
  readonly operation: 'add' | 'multiply' | 'divide' | 'floor' | 'ceil' | 'roundToInt' | 'assign';
  readonly left: number;
  readonly right: number;
  readonly result: number;
  /** 层数读取以 assign 保存当时的值，rightKey 是查询的 Buff ID 或标签，不是黑板键。 */
  readonly sourceKind?:
    'skillSetting' | 'skillBlackboard' | 'buffIdStackCount' | 'buffTagStackCount';
  readonly sourceColumn?: number;
  /** 技能初始黑板数值的定义身份；只用于解释，不参与公式。 */
  readonly sourceSkillId?: string;
  readonly sourceSkillLevel?: number;
  readonly sourceKey?: string;
  readonly leftKey?: string;
  readonly rightKey?: string;
  readonly leftCalculation?: ActionValueCalculation;
  readonly rightCalculation?: ActionValueCalculation;
}

/** 单场战斗中定位一个 Buff 实例；各目标容器独立分配编号，因此必须同时保留所属目标。 */
export interface BuffReference {
  readonly ownerId: string;
  readonly instanceId: number;
}
