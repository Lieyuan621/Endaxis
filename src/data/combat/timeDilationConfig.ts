/**
 * 当前游戏数据版本的公共时间膨胀配置。
 * 技能生成时已把版本相关优先级标签降为数值；槽位规则和命名曲线仍在这里统一装配。
 */
import type { TimeScaleCurveKeyDefinition } from '../../core/game-data/operatorDefinition';
import { requireGameplayTag } from './gameplayTagCatalog';
import { HIT_STOP_NAMED_CURVE_DEFINITIONS } from './hitStopCurveCatalog.generated';
import {
  TIME_DILATION_NAMED_CURVE_DEFINITIONS,
  TIME_DILATION_SLOT_SPECIAL_CONFIGS,
} from './timeDilationCatalog';

export const timeScaleCurveDefinitions: Readonly<
  Record<string, readonly TimeScaleCurveKeyDefinition[]>
> = Object.freeze({
  ...TIME_DILATION_NAMED_CURVE_DEFINITIONS,
  ...HIT_STOP_NAMED_CURVE_DEFINITIONS,
});
if (
  Object.keys(timeScaleCurveDefinitions).length !==
  Object.keys(TIME_DILATION_NAMED_CURVE_DEFINITIONS).length +
    Object.keys(HIT_STOP_NAMED_CURVE_DEFINITIONS).length
) {
  throw new Error('TimeDilationConfig and HitStopConfig curve identities overlap');
}

/** 这些实体槽位的持续时间随全局时间缩放。 */
export const globalTimeDilationSlots: ReadonlySet<string> = new Set(
  TIME_DILATION_SLOT_SPECIAL_CONFIGS.filter(item => item.influencesDuration).map(item =>
    requireGameplayTag(item.entitySlot),
  ),
);
