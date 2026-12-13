/** 复用原生八槽公式及修正器注册规则；算法不持有属性状态。 */
import {
  ATTRIBUTE_MODIFIER_SLOTS,
  type AttributeModifierTiming,
  type AttributeModifierValues,
} from '../../../../packages/game-data-contract/src/modifiers.ts';
import {
  ATTRIBUTE_MODIFIER_SOURCES,
  type AttributeModifierSource,
  type CombatAttributeDefinition,
  type CombatAttributeModifier,
  type CombatAttributeState,
  type CombatAttributeValueStage,
} from '../state/foundationState';

/** 校验并创建修正项；注册时继续保留同一对象身份。 */
export function createCombatAttributeModifier<Key extends string>(
  attribute: Key,
  values: AttributeModifierValues,
  source: AttributeModifierSource,
  timing: AttributeModifierTiming,
): CombatAttributeModifier<Key> {
  for (const slot of ATTRIBUTE_MODIFIER_SLOTS) {
    if (!Number.isFinite(values[slot]))
      throw new TypeError(`attribute modifier ${slot} must be finite`);
  }
  return { attribute, values, source, timing };
}

export function defineCombatAttribute<Key extends string>(
  state: CombatAttributeState<Key>,
  attribute: Key,
  rawValue: number,
  definition: CombatAttributeDefinition,
): void {
  assertFinite(rawValue, 'raw attribute value');
  assertDefinition(definition);
  state.rawValues.set(attribute, rawValue);
  state.definitions.set(attribute, definition);
}

export function setCombatAttributeRawValue<Key extends string>(
  state: CombatAttributeState<Key>,
  attribute: Key,
  value: number,
): void {
  assertFinite(value, 'raw attribute value');
  if (state.rawBeneathOverrides.has(attribute)) state.rawBeneathOverrides.set(attribute, value);
  else state.rawValues.set(attribute, value);
}

/** 原生 PushRawOverride：覆盖 Raw 槽，仍继续参与八槽计算。 */
export function pushCombatAttributeRawOverride<Key extends string>(
  state: CombatAttributeState<Key>,
  attribute: Key,
  value: number,
): number {
  assertFinite(value, 'raw attribute override');
  const entries = state.rawOverrides.get(attribute) ?? [];
  if (entries.length === 0) {
    state.rawBeneathOverrides.set(attribute, state.rawValues.get(attribute) ?? 0);
    state.rawOverrides.set(attribute, entries);
  }
  const token = state.nextRawOverrideToken++;
  entries.push({ token, value });
  state.rawValues.set(attribute, value);
  return token;
}

/** 按句柄移除，允许先结束下层覆盖；最后一层移除时恢复期间更新过的底值。 */
export function popCombatAttributeRawOverride<Key extends string>(
  state: CombatAttributeState<Key>,
  attribute: Key,
  token: number,
): void {
  const entries = state.rawOverrides.get(attribute);
  const index = entries?.findIndex(entry => entry.token === token) ?? -1;
  if (entries === undefined || index < 0) return;
  entries.splice(index, 1);
  if (entries.length > 0) state.rawValues.set(attribute, entries.at(-1)!.value);
  else {
    state.rawValues.set(attribute, state.rawBeneathOverrides.get(attribute)!);
    state.rawOverrides.delete(attribute);
    state.rawBeneathOverrides.delete(attribute);
  }
}

/** 原生 Attributes.CloneTo：容器独立，修正对象共享；不是最终数值快照或 Buff 克隆。 */
export function cloneCombatAttributes<Key extends string>(
  source: CombatAttributeState<Key>,
  target: CombatAttributeState<Key>,
): void {
  if (source === target) throw new Error('attribute clone requires a distinct target');
  target.rawValues.clear();
  // 原生 CloneTo 复制当前 Raw 数据，但不继承覆盖句柄及底值账本。
  target.rawOverrides.clear();
  target.rawBeneathOverrides.clear();
  for (const [key, value] of source.rawValues) target.rawValues.set(key, value);
  target.definitions.clear();
  for (const [key, definition] of source.definitions) target.definitions.set(key, definition);
  target.modifiersByAttribute.clear();
  for (const [key, modifiers] of source.modifiersByAttribute)
    target.modifiersByAttribute.set(key, [...modifiers]);
  target.instantModifiers = source.instantModifiers && new Set(source.instantModifiers);
}

export function readCombatAttribute<Key extends string>(
  state: CombatAttributeState<Key>,
  attribute: Key,
  stage: CombatAttributeValueStage,
  filter: AttributeModifierSource,
  additionalValues?: readonly AttributeModifierValues[],
): number {
  const additionalCount = additionalValues?.length ?? 0;
  const rawValue = state.rawValues.get(attribute);
  if (rawValue === undefined) {
    if (additionalCount > 0) throw new Error(`attribute '${attribute}' is not defined`);
    return 0;
  }
  const modifiers = state.modifiersByAttribute.get(attribute);
  const definition = state.definitions.get(attribute);
  if (definition === undefined) {
    if (additionalCount > 0 || modifiers?.some(modifier => (modifier.source & filter) !== 0)) {
      throw new Error(`attribute '${attribute}' requires explicit native bounds`);
    }
    return rawValue;
  }

  // 保持每个槽的原始累计顺序，一次遍历完成八槽聚合，不为每次属性读取创建临时数组。
  let baseAddition = 0,
    baseMultiplier = 0,
    baseFinalAddition = 0,
    baseFinalMultiplier = 1;
  let addition = 0,
    multiplier = 0,
    finalAddition = 0,
    finalMultiplier = 1;
  const registeredCount = modifiers?.length ?? 0;
  for (let index = 0; index < registeredCount + additionalCount; index++) {
    let values: AttributeModifierValues;
    if (index < registeredCount) {
      const modifier = modifiers![index]!;
      if ((modifier.source & filter) === 0) continue;
      values = modifier.values;
    } else values = additionalValues![index - registeredCount]!;
    baseAddition += values.baseAddition;
    baseMultiplier += values.baseMultiplier;
    baseFinalAddition += values.baseFinalAddition;
    baseFinalMultiplier *= values.baseFinalMultiplier;
    addition += values.addition;
    multiplier += values.multiplier;
    finalAddition += values.finalAddition;
    finalMultiplier *= values.finalMultiplier;
  }
  const baseValue = clamp(
    rawValue + baseAddition + (definition.otherAttributeBaseAddition ?? 0),
    definition,
  );
  const armedValue = clamp(
    (baseValue * Math.max(0, 1 + baseMultiplier) + baseFinalAddition) *
      baseFinalMultiplier *
      (definition.otherAttributeBaseFinalMultiplier ?? 1),
    definition,
  );
  if (stage === 'armed') return armedValue;
  const finalValue =
    ((armedValue + addition) * Math.max(0, 1 + multiplier) + finalAddition) *
    finalMultiplier *
    (definition.otherAttributeFinalMultiplier ?? 1);
  return clamp(finalValue, definition);
}

export function addCombatAttributeModifier<Key extends string>(
  state: CombatAttributeState<Key>,
  modifier: CombatAttributeModifier<Key>,
): void {
  if (!state.definitions.has(modifier.attribute)) {
    throw new Error(`attribute '${modifier.attribute}' requires explicit native bounds`);
  }
  const bucket = state.modifiersByAttribute.get(modifier.attribute);
  if (!bucket) state.modifiersByAttribute.set(modifier.attribute, [modifier]);
  else if (!bucket.includes(modifier)) bucket.push(modifier);
  if (modifier.source === ATTRIBUTE_MODIFIER_SOURCES.instant)
    (state.instantModifiers ??= new Set()).add(modifier);
}

export function removeCombatAttributeModifier<Key extends string>(
  state: CombatAttributeState<Key>,
  modifier: CombatAttributeModifier<Key>,
): boolean {
  const bucket = state.modifiersByAttribute.get(modifier.attribute);
  if (!bucket) return false;
  const index = bucket.indexOf(modifier);
  if (index < 0) return false;
  bucket.splice(index, 1);
  if (!bucket.length) state.modifiersByAttribute.delete(modifier.attribute);
  if (modifier.source === ATTRIBUTE_MODIFIER_SOURCES.instant)
    state.instantModifiers?.delete(modifier);
  return true;
}

function clamp(value: number, definition: CombatAttributeDefinition): number {
  return Math.min(
    Math.max(value, definition.minimum ?? Number.NEGATIVE_INFINITY),
    definition.maximum ?? Number.POSITIVE_INFINITY,
  );
}

function assertDefinition(definition: CombatAttributeDefinition): void {
  for (const [name, value] of Object.entries(definition)) assertFinite(value, name);
  if (
    definition.minimum !== undefined &&
    definition.maximum !== undefined &&
    definition.minimum > definition.maximum
  ) {
    throw new RangeError('minimum attribute value cannot exceed maximum value');
  }
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
}
