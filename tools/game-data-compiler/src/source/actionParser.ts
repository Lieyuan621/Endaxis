import { requireActionRecord, type SourceRecord } from './primitives.ts';
import type { BlackboardLevelValues } from './scalar.ts';

type Reader<T, Args extends unknown[]> = (value: unknown, path: string, ...args: Args) => T;
type Fields<T, Args extends unknown[]> = {
  [K in keyof T]: Reader<T[K], Args> | readonly [nativeName: string, read: Reader<T[K], Args>];
};
type Checks<Args extends unknown[]> = Readonly<Record<string, Reader<unknown, Args>>>;
type WithLevels = [inheritedBlackboard: BlackboardLevelValues];

/** 仅用于逐字段读取的原生动作。字段同名时直接写读取函数，改名时同时声明原名。
 * 第三项只校验原生字段，不将这些字段放进解析结果。跨字段约束和版本变体单独解析。
 */
export function defineActionParser<K extends string, T>(
  kind: K,
  fields: Fields<T, [levels?: BlackboardLevelValues]>,
  checks?: Checks<[levels?: BlackboardLevelValues]>,
): Reader<Readonly<{ kind: K } & T>, []>;
export function defineActionParser<K extends string, T>(
  kind: K,
  fields: Fields<T, WithLevels>,
  checks?: Checks<WithLevels>,
): Reader<Readonly<{ kind: K } & T>, WithLevels>;
export function defineActionParser(
  kind: string,
  fields: Fields<SourceRecord, WithLevels>,
  checks: Checks<WithLevels> = {},
) {
  const entries = Object.entries(fields).map(([key, reader]) => {
    const [name, read] = typeof reader === 'function' ? [key, reader] : reader;
    return { key, name, read };
  });
  const validators = Object.entries(checks);
  const names = [...Object.keys(checks), ...entries.map(field => field.name)];
  if (new Set(names).size !== names.length) throw new Error(`${kind}: duplicate native field`);

  return (value: unknown, path: string, levels: BlackboardLevelValues) => {
    const action = requireActionRecord(value, names, path);
    for (const [name, check] of validators) check(action[name], `${path}.${name}`, levels);
    const parsed: SourceRecord = { kind };
    for (const { key, name, read } of entries)
      parsed[key] = read(action[name], `${path}.${name}`, levels);
    return parsed;
  };
}
