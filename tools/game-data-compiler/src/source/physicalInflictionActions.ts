import { defineActionParser } from './actionParser.ts';
import { requireBoolean, requireNumber, requireRecord } from './primitives.ts';
import { parseScalarSource, type BlackboardLevelValues } from './scalar.ts';
import { parseAdvancedDirectionSource } from './spatial.ts';
import { parseTargetReferenceSource } from './target.ts';

import {
  readControlledStateDeadOption as parseDeadOption,
  readAbilityActionReturnTrueMethod as parseReturnTrueWhen,
} from './controlEnums.ts';
export type {
  ControlledStateDeadOptionSource,
  AbilityActionReturnTrueMethodSource,
} from './controlEnums.ts';

/** 倒地与浮空共用破防和返回规则，但控制参数及原生字段不同。 */
export const parseKnockDownActionSource = defineActionParser('knockDown', {
  source: parseTargetReferenceSource,
  target: ['targetSettings', parseTargetReferenceSource],
  forceKnockDown: requireBoolean,
  duration: parseScalarSource,
  faceDirection: parseAdvancedDirectionSource,
  immobilizedTime: requireNumber,
  isExtra: requireBoolean,
  deadOption: parseDeadOption,
  returnTrueWhen: parseReturnTrueWhen,
});
export type KnockDownActionSource = ReturnType<typeof parseKnockDownActionSource>;

export const parseAirborneActionSource = defineActionParser('airborne', {
  source: parseTargetReferenceSource,
  target: parseTargetReferenceSource,
  forceAirborne: requireBoolean,
  floatingDuration: parseScalarSource,
  floatingHeight: parseScalarSource,
  speedFactorMultiplier: requireNumber,
  faceDirection: parseAdvancedDirectionSource,
  /** 特效负载只保留为来源证据，不投影为木桩战斗状态。 */
  airborneEffect: requireRecord,
  immobilizedTime: requireNumber,
  isExtra: requireBoolean,
  deadOption: parseDeadOption,
  returnTrueWhen: parseReturnTrueWhen,
});
export type AirborneActionSource = ReturnType<typeof parseAirborneActionSource>;

const impactFields = {
  attacker: ['attackerTargetSettings', parseTargetReferenceSource],
  target: ['targetSettings', parseTargetReferenceSource],
  blowOffDistance: parseScalarSource,
  distanceRandomRange: parseScalarSource,
  overwriteHeight: requireBoolean,
  blowOffHeight: parseScalarSource,
  direction: ['directionSettings', parseAdvancedDirectionSource],
  totalTime: parseScalarSource,
  isExtra: requireBoolean,
  deadOption: parseDeadOption,
  immobilizedTime: requireNumber,
} as const;

const impacts = {
  fracture: defineActionParser('fracture', impactFields),
  crush: defineActionParser('crush', {
    ...impactFields,
    damageMultiplier: parseScalarSource,
    ignoreHitEffect: requireBoolean,
  }),
};
export type FractureActionSource = ReturnType<typeof impacts.fracture>;
export type CrushActionSource = ReturnType<typeof impacts.crush>;
export type PhysicalInflictionActionSource = FractureActionSource | CrushActionSource;

export function parsePhysicalInflictionActionSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
  kind: keyof typeof impacts,
): PhysicalInflictionActionSource {
  return impacts[kind](value, path, inheritedBlackboard);
}
