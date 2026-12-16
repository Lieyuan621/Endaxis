import { defineActionParser } from './actionParser.ts';
import { requireActionRecord, requireString } from './primitives.ts';
import { parseTargetReferenceSource, type TargetReferenceSource } from './target.ts';

export type SaveAtbObtainValueActionSource = ReturnType<typeof parseSaveAtbObtainValueActionSource>;

export type SaveHealValueActionSource = ReturnType<typeof parseSaveHealValueActionSource>;

export interface SaveShieldValueActionSource {
  readonly kind: 'saveShieldValue';
  readonly target: TargetReferenceSource;
  readonly valueType: 'GainedValue' | 'CurValue';
  readonly outputKey: string;
}

export function parseSaveShieldValueActionSource(
  value: unknown,
  path: string,
): SaveShieldValueActionSource {
  const action = requireActionRecord(value, ['shieldValue', 'valueType', 'bbKey'], path);
  const valueType = requireString(action.valueType, `${path}.valueType`);
  if (valueType !== 'GainedValue' && valueType !== 'CurValue') {
    throw new TypeError(`${path}.valueType: unsupported shield value ${JSON.stringify(valueType)}`);
  }
  return {
    kind: 'saveShieldValue',
    target: parseTargetReferenceSource(action.shieldValue, `${path}.shieldValue`),
    valueType,
    outputKey: requireString(action.bbKey, `${path}.bbKey`),
  };
}

export const parseSaveHealValueActionSource = defineActionParser('saveHealValue', {
  /** HealEventData.FinalHealValue：修正后的请求治疗量。 */
  finalHealKey: requireString,
  /** HealEventData.RealHealValue：生命上限截断后的实际治疗量。 */
  realHealKey: requireString,
});

/** 严格读取原生 SaveAtbObtainValue；空键表示不写入相应字段。 */
export const parseSaveAtbObtainValueActionSource = defineActionParser('saveAtbObtainValue', {
  /** OnObtainAtb.Value：效率结算后、共享技力上限截断前的值。 */
  valueKey: requireString,
  /** OnObtainAtb.RealDelta：共享技力实际变化量。 */
  realDeltaKey: requireString,
});
