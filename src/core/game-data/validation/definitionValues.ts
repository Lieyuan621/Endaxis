import {
  arrayOf,
  dictionaryOf,
  oneOf,
  optional,
  asRecord,
  stringValue,
  push,
  requireFiniteNumber,
  requireString,
  type FieldValidator,
  type ValidationIssue,
} from '../../validationFields';
import { GAMEPLAY_TAG_QUERY_TYPES } from '../../../../packages/game-data-contract/src/gameplayTags';
import { assertGameplayTag } from '../definitionGuards.ts';
import {
  NATIVE_SKILL_TYPES,
  COMBAT_RESOURCES,
  BUFF_APPLICATION_SOURCES,
  COMBAT_TARGETS,
  DAMAGE_TAGS,
  DAMAGE_ELEMENTS,
  DAMAGE_TYPES,
  INFLICTION_ELEMENTS,
  OPERATOR_ATTRIBUTES,
  PHYSICAL_INFLICTION_TYPES,
  SKILL_TYPES,
} from '../operatorDefinition';

export const DAMAGE_TAGS_SET = new Set<string>(DAMAGE_TAGS);
export const DAMAGE_ELEMENTS_SET = new Set<string>(DAMAGE_ELEMENTS);

export const DAMAGE_TYPES_SET = new Set<string>(DAMAGE_TYPES);

export const INFLICTION_ELEMENTS_SET = new Set<string>(INFLICTION_ELEMENTS);

export const COMBAT_TARGETS_SET = new Set<string>(COMBAT_TARGETS);

export const OPERATOR_ATTRIBUTES_SET = new Set<string>(OPERATOR_ATTRIBUTES);

export const PHYSICAL_INFLICTION_TYPES_SET = new Set<string>(PHYSICAL_INFLICTION_TYPES);

export const SKILL_TYPES_SET = new Set<string>(SKILL_TYPES);

export const TAG_QUERY_TYPES_SET = new Set<string>(GAMEPLAY_TAG_QUERY_TYPES);

export const NATIVE_SKILL_TYPES_SET = new Set<string>(NATIVE_SKILL_TYPES);
export const NORMAL_SKILL_SUB_TYPES_SET = new Set<string>(['normal', 'additionalNormalSkill']);
export const COMBAT_RESOURCES_SET = new Set<string>(COMBAT_RESOURCES);

/**
 * LevelValues：接受 finite number 或非空 finite number 数组。
 * 数组元素逐项校验；空数组、非数值、无穷均报错。
 */
export function validateLevelValues(value: unknown, path: string, out: ValidationIssue[]): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) push(out, path, 'expected a finite number');
    return;
  }
  if (!Array.isArray(value) || value.length === 0) {
    push(out, path, 'expected a finite number or a non-empty number array');
    return;
  }
  value.forEach((entry, index) => {
    if (typeof entry !== 'number' || !Number.isFinite(entry)) {
      push(out, `${path}[${index}]`, 'expected a finite number');
    }
  });
}

/** Buff 和连携条件的初始黑板只允许字面值，不接受等级数组。 */
export function validateLiteralBlackboard(
  value: unknown,
  path: string,
  out: ValidationIssue[],
  requireKey = false,
): void {
  const record = asRecord(value, path, out);
  if (!record) return;
  for (const [key, item] of Object.entries(record)) {
    if (requireKey && !key) push(out, `${path}.""`, 'expected a non-empty blackboard key');
    if (item !== null && typeof item !== 'string' && !Number.isFinite(item))
      push(out, `${path}.${JSON.stringify(key)}`, 'expected a finite number, string, or null');
  }
}

export function validateActionValueOperand(
  value: unknown,
  path: string,
  out: ValidationIssue[],
): void {
  const record = asRecord(value, path, out);
  if (record === null) return;
  const kind = requireString(record, 'kind', path, out);
  if (kind === 'valueNode') {
    requireString(record, 'nodeId', path, out);
  } else if (kind === 'blackboard') {
    requireString(record, 'key', path, out);
    if (record.fallback !== undefined) requireFiniteNumber(record, 'fallback', path, out);
  } else if (kind === 'constant') {
    requireFiniteNumber(record, 'value', path, out);
  } else if (kind === 'parameter') {
    // 宏作用域归属由 actionGraphValidation 负责，这里只查形状。
    requireString(record, 'parameter', path, out);
  } else if (kind !== null) {
    push(out, `${path}.kind`, "expected 'blackboard', 'constant' or 'parameter'");
  }
}

export function validateActionStringOperand(
  value: unknown,
  path: string,
  out: ValidationIssue[],
): void {
  if (typeof value === 'string') {
    if (value.length === 0) push(out, path, 'expected a non-empty string');
    return;
  }
  const record = asRecord(value, path, out);
  if (record === null) return;
  if (record.kind === 'stringNode') {
    requireString(record, 'nodeId', path, out);
    return;
  }
  // 字符串数据节点中的变量读取。
  requireString(record, 'blackboardKey', path, out);
  for (const field of Object.keys(record))
    if (field !== 'blackboardKey') push(out, `${path}.${field}`, 'unexpected field');
}

/** 值可以是 LevelValues 或 ActionValueOperand 的字段。 */
export function validateLevelValuesOrActionValueOperand(
  value: unknown,
  path: string,
  out: ValidationIssue[],
): void {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    validateActionValueOperand(value, path, out);
  } else {
    validateLevelValues(value, path, out);
  }
}

export const validateValueAssignments = dictionaryOf(validateActionValueOperand);

/** 等级表可以共用一个常量。声明等级数的模板按槽位数量校验数组。 */
export function levelBlackboard(count: number | null, keys: 'any' | 'nonEmpty' = 'nonEmpty') {
  return dictionaryOf((values, path, out) => {
    validateLevelValues(values, path, out);
    if (count !== null && Array.isArray(values) && values.length !== count)
      push(out, path, `expected ${count} level values`);
  }, keys);
}

// 创建能力实体和安装 Buff 都能写数值、字符串。只有 Buff 的数值还能随技能等级变化。
export function blackboardAssignmentFields(validateNumber: FieldValidator) {
  return {
    blackboardAssignments: optional(dictionaryOf(validateNumber)),
    stringBlackboardAssignments: optional(validateStringAssignments),
  };
}

export function validateStringAssignments(
  value: unknown,
  path: string,
  out: ValidationIssue[],
): void {
  const values = asRecord(value, path, out);
  if (values)
    for (const [key, value] of Object.entries(values)) {
      if (!key.trim()) push(out, path, 'contains an empty key');
      if (typeof value !== 'string' || !value.trim())
        push(out, `${path}.${key}`, 'expected a non-empty string');
    }
}

export const validateStringArray = arrayOf(stringValue);
export const validateNonEmptyStringArray = arrayOf(stringValue, 'nonEmpty');
export const validateDamageTags = arrayOf(oneOf(DAMAGE_TAGS_SET, 'unknown damage tag'));

export function validateGameplayTag(value: unknown, path: string, out: ValidationIssue[]): void {
  try {
    assertGameplayTag(value);
  } catch {
    push(out, path, 'expected readable GameplayTag path');
  }
}

export function validateGameplayTags(
  value: unknown,
  path: string,
  out: ValidationIssue[],
  allowEmpty = false,
): void {
  arrayOf(validateGameplayTag, allowEmpty ? 'any' : 'nonEmpty')(value, path, out);
}

export const BUFF_APPLICATION_SOURCES_SET = new Set<string>(BUFF_APPLICATION_SOURCES);

/** 干员技能和能力实体子技能使用相同的施放分类与资源费用。 */
export const skillTypeFields = {
  nativeSkillType: oneOf(NATIVE_SKILL_TYPES_SET),
  skillTags: optional(validateGameplayTags),
  normalSkillSubType: optional(oneOf(NORMAL_SKILL_SUB_TYPES_SET)),
};
export const skillCostFields = {
  resource: oneOf(COMBAT_RESOURCES_SET),
  value: validateLevelValues,
};
