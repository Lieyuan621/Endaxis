/** 存档与游戏数据共用的字段检查。每项错误都携带输入中的字段路径。 */
export interface ValidationIssue {
  path: string;
  message: string;
}

export function issue(path: string, message: string): ValidationIssue {
  return { path, message };
}

export function push(out: ValidationIssue[], path: string, message: string): void {
  out.push(issue(path, message));
}

export function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asRecord(
  value: unknown,
  path: string,
  out: ValidationIssue[],
): Record<string, unknown> | null {
  const record = recordOf(value);
  if (!record) push(out, path, 'expected an object');
  return record;
}

type ValueReader<T> = (value: unknown, path: string, out: ValidationIssue[]) => T | null;

function readField<T>(read: ValueReader<T>) {
  return (record: Record<string, unknown>, key: string, path: string, out: ValidationIssue[]) =>
    read(record[key], `${path}.${key}`, out);
}

export function scalar<T>(
  matches: (value: unknown) => value is T,
  message: string,
): ValueReader<T> {
  return (value, path, out) => {
    if (matches(value)) return value;
    push(out, path, message);
    return null;
  };
}

export const stringValue = scalar(
  (v): v is string => typeof v === 'string' && !!v.length,
  'expected a non-empty string',
);
export const booleanValue = scalar(
  (v): v is boolean => typeof v === 'boolean',
  'expected a boolean',
);
export const integerValue = scalar((v): v is number => Number.isInteger(v), 'expected an integer');
export const positiveInteger = scalar(
  (v): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0,
  'expected a positive integer',
);
export const nonNegativeInteger = scalar(
  (v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0,
  'expected a non-negative integer',
);
export const finiteNumber = scalar(
  (v): v is number => Number.isFinite(v),
  'expected a finite number',
);

export const requireString = readField(stringValue);
export const requireBoolean = readField(booleanValue);
export const requireInteger = readField(integerValue);
export const requireNonNegativeInteger = readField(nonNegativeInteger);
export const requirePositiveInteger = readField(positiveInteger);
export const requireFiniteNumber = readField(finiteNumber);

type AllowedValues = ReadonlySet<string> | readonly string[];
function permits(allowed: AllowedValues, value: unknown): value is string {
  return (
    typeof value === 'string' && ('has' in allowed ? allowed.has(value) : allowed.includes(value))
  );
}

export type FieldValidator = (value: unknown, path: string, out: ValidationIssue[]) => void;

export function optional(validate: FieldValidator): FieldValidator {
  return (value, path, out) => {
    if (value !== undefined) validate(value, path, out);
  };
}

export function arrayOf(
  validate: FieldValidator,
  length: 'any' | 'nonEmpty' = 'any',
  message = length === 'nonEmpty' ? 'expected a non-empty array' : 'expected an array',
): FieldValidator {
  return (value, path, out) => {
    if (!Array.isArray(value) || (length === 'nonEmpty' && !value.length)) {
      push(out, path, message);
      return;
    }
    value.forEach((item, index) => validate(item, `${path}[${index}]`, out));
  };
}

export function uniqueString(
  seen: Set<string>,
  duplicate: string | ((key: string) => string),
): FieldValidator {
  return (value, path, out) => {
    const id = stringValue(value, path, out);
    if (id === null) return;
    if (seen.has(id)) push(out, path, typeof duplicate === 'function' ? duplicate(id) : duplicate);
    seen.add(id);
  };
}

/** 每个列表各自记录 ID，复用校验规则不能让不同方案互相影响。 */
export function listWithUniqueIds(
  key: string,
  message: string,
  fields: FieldRules,
): FieldValidator {
  return (value, path, out) => {
    const entry = objectFields({ [key]: uniqueString(new Set(), message), ...fields });
    arrayOf(entry)(value, path, out);
  };
}

export function dictionaryOf(
  validate: FieldValidator,
  keys: 'any' | 'nonEmpty' = 'nonEmpty',
): FieldValidator {
  return (input, path, out) => {
    const values = asRecord(input, path, out);
    if (!values) return;
    for (const [key, value] of Object.entries(values)) {
      if (!key && keys === 'nonEmpty') push(out, path, 'contains an empty key');
      validate(value, `${path}.${key}`, out);
    }
  };
}

type FieldRules = Readonly<Record<string, FieldValidator>>;

export function scalarOrArray(validate: FieldValidator): FieldValidator {
  const items = arrayOf(validate);
  return (value, path, out) => (Array.isArray(value) ? items : validate)(value, path, out);
}

/** 封闭的定义对象。所有字段都要有校验规则，只有 optional 包装的字段可以省略。 */
export function strictFields(rules: FieldRules): FieldValidator {
  return objectFields(rules, 'reject');
}

/** 校验嵌套对象的已知字段。封闭类型用 strictFields，保留对额外字段的拒绝。 */
export function objectFields(
  rules: FieldRules,
  extra: 'allow' | 'reject' = 'allow',
): FieldValidator {
  return (input, path, out) => {
    const record = asRecord(input, path, out);
    if (record === null) return;
    if (extra === 'reject') {
      for (const key of Object.keys(record)) {
        if (!Object.hasOwn(rules, key)) push(out, `${path}.${key}`, 'unexpected field');
      }
    }
    new RecordFields(record, path, out).validate(rules);
  };
}

export function oneOf(allowed: AllowedValues, message?: string): FieldValidator {
  return (value, path, out) => {
    if (!permits(allowed, value))
      push(out, path, message ?? `expected one of ${[...allowed].join(', ')}`);
  };
}

export type VariantFields<T extends { kind: string }> = {
  [V in T as V['kind']]: Record<Exclude<keyof V, 'kind'>, FieldValidator>;
};

/** 事件与条件保留扩展字段，只校验所选分支声明的字段。 */
export function fieldsByKind(
  variants: Readonly<Record<string, FieldRules>>,
  unknownKind: string,
): FieldValidator {
  const rules = new Map(Object.entries(variants));
  return (input, path, out) => {
    const record = asRecord(input, path, out);
    if (!record) return;
    const fields = new RecordFields(record, path, out);
    const kind = fields.string('kind');
    if (kind === null) return;
    const rule = rules.get(kind);
    if (rule) fields.validate(rule);
    else fields.reject('kind', unknownKind);
  };
}

export function strictFieldsByKind(variants: Readonly<Record<string, FieldRules>>): FieldValidator {
  const rules = new Map(
    Object.entries(variants).map(([kind, fields]) => [
      kind,
      strictFields({ kind: stringValue, ...fields }),
    ]),
  );
  return (input, path, out) => {
    const record = asRecord(input, path, out);
    if (record === null) return;
    const check = typeof record.kind === 'string' ? rules.get(record.kind) : undefined;
    if (check) check(record, path, out);
    else push(out, `${path}.kind`, `expected one of ${[...rules.keys()].join(', ')}`);
  };
}

/** 一条记录只绑定一次错误路径，避免字段改名后仍把错误报到旧字段。 */
export class RecordFields {
  readonly #record: Record<string, unknown>;
  readonly #path: string;
  readonly #out: ValidationIssue[];

  constructor(record: Record<string, unknown>, path: string, out: ValidationIssue[]) {
    this.#record = record;
    this.#path = path;
    this.#out = out;
  }

  reject(key: string, message: string): void {
    push(this.#out, `${this.#path}.${key}`, message);
  }

  check(key: string, validate: FieldValidator): void {
    validate(this.#record[key], `${this.#path}.${key}`, this.#out);
  }

  validate(rules: FieldRules): void {
    for (const [key, validate] of Object.entries(rules)) this.check(key, validate);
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

  each(key: string, validate: FieldValidator, length: 'any' | 'nonEmpty' = 'any'): void {
    this.check(key, arrayOf(validate, length));
  }
}

export function requireEnum(
  value: Record<string, unknown>,
  key: string,
  allowed: AllowedValues,
  path: string,
  out: ValidationIssue[],
): string | null {
  const v = value[key];
  if (!permits(allowed, v)) {
    push(out, `${path}.${key}`, `expected one of ${[...allowed].join(', ')}`);
    return null;
  }
  return v;
}
