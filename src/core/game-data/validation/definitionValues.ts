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

export interface SkillDefinitionValidationIssue {
  path: string;
  message: string;
}

export const DAMAGE_TYPES_SET = new Set<string>(DAMAGE_TYPES);

export const INFLICTION_ELEMENTS_SET = new Set<string>(INFLICTION_ELEMENTS);

export const COMBAT_TARGETS_SET = new Set<string>(COMBAT_TARGETS);

export const OPERATOR_ATTRIBUTES_SET = new Set<string>(OPERATOR_ATTRIBUTES);

export const PHYSICAL_INFLICTION_TYPES_SET = new Set<string>(PHYSICAL_INFLICTION_TYPES);

export const SKILL_TYPES_SET = new Set<string>(SKILL_TYPES);

export const TAG_QUERY_TYPES_SET = new Set<string>(GAMEPLAY_TAG_QUERY_TYPES);

export function issue(path: string, message: string): SkillDefinitionValidationIssue {
  return { path, message };
}

export function push(out: SkillDefinitionValidationIssue[], path: string, message: string): void {
  out.push(issue(path, message));
}

/** 结构判断：仅当是普通对象时返回 Record，否则记录 issue 并返回 null。 */
export function asRecord(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    push(out, path, 'expected an object');
    return null;
  }
  return value as Record<string, unknown>;
}

export function requireString(
  value: Record<string, unknown>,
  key: string,
  path: string,
  out: SkillDefinitionValidationIssue[],
): string | null {
  const v = value[key];
  if (typeof v !== 'string' || v.length === 0) {
    push(out, `${path}.${key}`, 'expected a non-empty string');
    return null;
  }
  return v;
}

export const NATIVE_SKILL_TYPES_SET = new Set<string>(NATIVE_SKILL_TYPES);
export const NORMAL_SKILL_SUB_TYPES_SET = new Set<string>(['normal', 'additionalNormalSkill']);
export const COMBAT_RESOURCES_SET = new Set<string>(COMBAT_RESOURCES);

export function requireFiniteNumber(
  value: Record<string, unknown>,
  key: string,
  path: string,
  out: SkillDefinitionValidationIssue[],
): number | null {
  const v = value[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    push(out, `${path}.${key}`, 'expected a finite number');
    return null;
  }
  return v;
}

export function requireNonNegativeInteger(
  value: Record<string, unknown>,
  key: string,
  path: string,
  out: SkillDefinitionValidationIssue[],
): number | null {
  const v = value[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    push(out, `${path}.${key}`, 'expected a non-negative integer');
    return null;
  }
  return v;
}

export function requireBoolean(
  value: Record<string, unknown>,
  key: string,
  path: string,
  out: SkillDefinitionValidationIssue[],
): boolean | null {
  const v = value[key];
  if (typeof v !== 'boolean') {
    push(out, `${path}.${key}`, 'expected a boolean');
    return null;
  }
  return v;
}

type AllowedValues = ReadonlySet<string> | readonly string[];
function permits(allowed: AllowedValues, value: unknown): value is string {
  return (
    typeof value === 'string' && ('has' in allowed ? allowed.has(value) : allowed.includes(value))
  );
}

type FieldValidator = (value: unknown, path: string, out: SkillDefinitionValidationIssue[]) => void;

/** 一条记录只绑定一次错误路径，避免字段改名后仍把错误报到旧字段。 */
export class DefinitionFields {
  readonly #record: Record<string, unknown>;
  readonly #path: string;
  readonly #out: SkillDefinitionValidationIssue[];

  constructor(
    record: Record<string, unknown>,
    path: string,
    out: SkillDefinitionValidationIssue[],
  ) {
    this.#record = record;
    this.#path = path;
    this.#out = out;
  }

  check(key: string, validate: FieldValidator): void {
    validate(this.#record[key], `${this.#path}.${key}`, this.#out);
  }

  optional(key: string, validate: FieldValidator): void {
    if (this.#record[key] !== undefined) this.check(key, validate);
  }

  string(key: string): string | null {
    return requireString(this.#record, key, this.#path, this.#out);
  }

  boolean(key: string): boolean | null {
    return requireBoolean(this.#record, key, this.#path, this.#out);
  }

  optionalBooleans(...keys: string[]): void {
    for (const key of keys) if (this.#record[key] !== undefined) this.boolean(key);
  }

  oneOf(key: string, allowed: AllowedValues): string | null {
    return requireEnum(this.#record, key, allowed, this.#path, this.#out);
  }

  listOf(key: string, allowed: AllowedValues, length: 'any' | 'nonEmpty' = 'nonEmpty'): void {
    const values = this.#record[key];
    const path = `${this.#path}.${key}`;
    if (!Array.isArray(values) || (length === 'nonEmpty' && values.length === 0)) {
      push(
        this.#out,
        path,
        length === 'nonEmpty' ? 'expected a non-empty array' : 'expected an array',
      );
      return;
    }
    values.forEach((value, index) => {
      if (!permits(allowed, value))
        push(this.#out, `${path}[${index}]`, `expected one of ${[...allowed].join(', ')}`);
    });
  }
}

export function requireEnum(
  value: Record<string, unknown>,
  key: string,
  allowed: AllowedValues,
  path: string,
  out: SkillDefinitionValidationIssue[],
): string | null {
  const v = value[key];
  if (!permits(allowed, v)) {
    push(out, `${path}.${key}`, `expected one of ${[...allowed].join(', ')}`);
    return null;
  }
  return v;
}

/**
 * LevelValues：接受 finite number 或非空 finite number 数组。
 * 数组元素逐项校验；空数组、非数值、无穷均报错。
 */
export function validateLevelValues(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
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

/** ActionValueOperand：blackboard（key）、constant（value）或 parameter（形参名）。 */
export function validateActionValueOperand(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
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
  out: SkillDefinitionValidationIssue[],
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
  out: SkillDefinitionValidationIssue[],
): void {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    validateActionValueOperand(value, path, out);
  } else {
    validateLevelValues(value, path, out);
  }
}

/** 创建能力实体与安装 Buff 都能写数值、字符串。只有 Buff 的数值还可随技能等级变化。 */
export function validateBlackboardAssignments(
  record: Record<string, unknown>,
  path: string,
  out: SkillDefinitionValidationIssue[],
  validateNumber: typeof validateActionValueOperand,
): void {
  if (record.blackboardAssignments !== undefined) {
    const base = `${path}.blackboardAssignments`;
    const values = asRecord(record.blackboardAssignments, base, out);
    if (values)
      for (const [key, value] of Object.entries(values)) {
        if (!key) push(out, base, 'contains an empty key');
        validateNumber(value, `${base}.${key}`, out);
      }
  }
  if (record.stringBlackboardAssignments !== undefined)
    validateStringAssignments(
      record.stringBlackboardAssignments,
      `${path}.stringBlackboardAssignments`,
      out,
    );
}

export function validateStringAssignments(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const values = asRecord(value, path, out);
  if (values)
    for (const [key, value] of Object.entries(values)) {
      if (!key.trim()) push(out, path, 'contains an empty key');
      if (typeof value !== 'string' || !value.trim())
        push(out, `${path}.${key}`, 'expected a non-empty string');
    }
}

/** 非空字符串数组。 */
export function validateNonEmptyStringArray(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  if (!Array.isArray(value) || value.length === 0) {
    push(out, path, 'expected a non-empty array');
    return;
  }
  value.forEach((entry, index) => {
    if (typeof entry !== 'string' || entry.length === 0) {
      push(out, `${path}[${index}]`, 'expected a non-empty string');
    }
  });
}

/** 非空且只包含已定义伤害标签的数组。 */
export function validateDamageTags(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
  requireNonEmpty = true,
): void {
  if (!Array.isArray(value) || (requireNonEmpty && value.length === 0)) {
    push(out, path, requireNonEmpty ? 'expected a non-empty array' : 'expected an array');
    return;
  }
  value.forEach((entry, index) => {
    if (typeof entry !== 'string' || !DAMAGE_TAGS_SET.has(entry)) {
      push(out, `${path}[${index}]`, 'unknown damage tag');
    }
  });
}

/** 元素或元素数组。 */
export function validateElements(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  if (Array.isArray(value)) {
    value.forEach((element, index) => {
      if (typeof element !== 'string' || !DAMAGE_ELEMENTS_SET.has(element)) {
        push(out, `${path}[${index}]`, 'unknown damage element');
      }
    });
    return;
  }
  if (typeof value !== 'string' || !DAMAGE_ELEMENTS_SET.has(value)) {
    push(out, path, 'unknown damage element');
  }
}

export function validateGameplayTag(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  try {
    assertGameplayTag(value);
  } catch {
    push(out, path, 'expected readable GameplayTag path');
  }
}

export function validateGameplayTags(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
  allowEmpty = false,
): void {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    push(out, path, allowEmpty ? 'expected an array' : 'expected a non-empty array');
    return;
  }
  value.forEach((tag, index) => validateGameplayTag(tag, path + '[' + index + ']', out));
}

export const BUFF_APPLICATION_SOURCES_SET = new Set<string>(BUFF_APPLICATION_SOURCES);
export function requireInteger(
  value: Record<string, unknown>,
  key: string,
  path: string,
  out: SkillDefinitionValidationIssue[],
): number | null {
  const v = value[key];
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    push(out, `${path}.${key}`, 'expected an integer');
    return null;
  }
  return v;
}
