/** 伤害修正的条件与处理器只读取本次计算包，条件状态随 Buff 保存。 */
import type { ModifierConditionRuntime } from '../actions/modifierConditionRuntime';
import type { BuffConditionSummary } from '../receipt/combatReceipt';
import type {
  DamageModifierDefinition,
  DamageProcessorDefinition,
} from '../../../../packages/game-data-contract/src/modifiers';
import {
  ATTRIBUTE_MODIFIER_IDENTITY,
  ATTRIBUTE_MODIFIER_SLOTS,
  attributeModifierValues,
} from '../attributes/combatAttributes';
import type { BuffModifierNumberSource } from '../state/foundationState';
import type { DamageModifierResult, DamageScaleSide } from './damageScale';
import type {
  DamageModifierSide,
  DamageProcessTiming,
  PlayerDamageContext,
} from './playerDamageContext';
import type { BoundModifier } from '../buffs/buffModifierBinding';
import { resolveBuffModifierNumber } from '../buffs/buffModifierNumberSource';

/** 同步条件只能读取本次伤害身份；不能持有或任意修改可变 DamageContext。 */
export interface DamageModifierConditionInput {
  readonly side: DamageModifierSide;
  readonly sourceId: string;
  readonly targetId: string;
  readonly skillCastId: number | null;
  readonly damageType: PlayerDamageContext['damageType'];
  readonly tags: PlayerDamageContext['tags'];
  readonly gameplayTags?: PlayerDamageContext['gameplayTags'];
}

/** 已编译动作程序的运行端口，不属于可保存的游戏数据协议。 */
export interface DamageModifierConditionRuntime extends ModifierConditionRuntime<DamageModifierConditionInput> {
  /** 单一伤害类型筛选的展示摘要；实际判断仍执行动作序列。 */
  readonly damageTypes?: readonly PlayerDamageContext['damageType'][];
  readonly summary?: BuffConditionSummary;
}

export type DamageModifier = BoundModifier<
  DamageModifierDefinition,
  DamageModifierConditionRuntime
>;
export function applyDamageModifier(
  { runtimeState: { ownerId, definition, numberSource }, condition }: DamageModifier,
  timing: DamageProcessTiming,
  side: DamageModifierSide,
  context: PlayerDamageContext,
  recordModifier?: (side: DamageScaleSide, result: DamageModifierResult) => void,
): void {
  if (side !== definition.enabledSide || context.getEntityId(side) !== ownerId) {
    return;
  }
  if (
    condition !== undefined &&
    !condition.execute({
      side,
      sourceId: context.sourceId,
      targetId: context.targetId,
      skillCastId: context.skillCastId,
      damageType: context.damageType,
      tags: context.tags ?? [],
      gameplayTags: context.gameplayTags,
    })
  )
    return;
  for (const processor of definition.processors) {
    applyProcessor(processor, timing, context, numberSource, recordModifier, side);
  }
}

function applyProcessor(
  processor: DamageProcessorDefinition,
  timing: DamageProcessTiming,
  context: PlayerDamageContext,
  numberSource: BuffModifierNumberSource,
  recordModifier?: (side: DamageScaleSide, result: DamageModifierResult) => void,
  modifierSide: DamageModifierSide = 'attacker',
): void {
  if (context.damageType === 'lifeDrain') return;
  switch (processor.kind) {
    case 'multiplyValue':
      if (
        timing === processor.timing &&
        processor.targetHealthTypes.includes(context.targetHealthType)
      ) {
        context.multiplyCalculationValue(processor.scale);
        recordModifier?.(modifierSide, { kind: 'multiplyValue', multiplier: processor.scale });
      }
      return;
    case 'damageScale':
      if (timing === 'afterCalculation' && context.targetHealthType === 'normal') {
        // 原生 DamageScaleProcessor 经 ActionBlackboard.GetFloat 读取，缺键时返回 0。
        const addition = resolveBuffModifierNumber(numberSource, processor.addition, 'damage', 0);
        context.damageScales.modify(processor.side, processor.zone, addition);
        recordModifier?.(processor.side, { kind: 'damageScale', zone: processor.zone, addition });
      }
      return;
    case 'instantAttribute':
      if (timing === 'beforeCalculation' && context.targetHealthType === 'normal') {
        const values =
          'slot' in processor.values
            ? attributeModifierValues(
                processor.values.slot,
                resolveBuffModifierNumber(numberSource, processor.values.value, 'damage'),
              )
            : processor.values;
        context.addInstantAttributeModifier(processor.targetSide, {
          attribute: processor.attribute,
          values,
          timing: processor.attributeTiming,
        });
        for (const slot of ATTRIBUTE_MODIFIER_SLOTS) {
          const value = values[slot];
          if (value !== ATTRIBUTE_MODIFIER_IDENTITY[slot])
            recordModifier?.(processor.targetSide, {
              kind: 'attribute',
              attribute: processor.attribute,
              slot,
              value,
            });
        }
      }
  }
}
