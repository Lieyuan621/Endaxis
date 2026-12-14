import { requireActionRecord, type SourceRecord } from './primitives.ts';
import type { BlackboardLevelValues } from './scalar.ts';

type Reader<T, Args extends unknown[]> = (value: unknown, path: string, ...args: Args) => T;
type Fields<T, Args extends unknown[]> = {
  [K in keyof T]: Reader<T[K], Args> | readonly [nativeName: string, read: Reader<T[K], Args>];
};
type WithLevels = [inheritedBlackboard: BlackboardLevelValues];

/** 仅用于逐字段读取的原生动作。字段同名时直接写读取函数，改名时同时声明原名。
 * 依赖其他字段或带版本变体的动作仍单独解析。
 */
export function defineActionParser<K extends string, T>(
  kind: K,
  fields: Fields<T, [levels?: BlackboardLevelValues]>,
): Reader<Readonly<{ kind: K } & T>, []>;
export function defineActionParser<K extends string, T>(
  kind: K,
  fields: Fields<T, WithLevels>,
): Reader<Readonly<{ kind: K } & T>, WithLevels>;
export function defineActionParser(kind: string, fields: Fields<SourceRecord, WithLevels>) {
  const entries = Object.entries(fields).map(([key, reader]) => {
    const [name, read] = typeof reader === 'function' ? [key, reader] : reader;
    return { key, name, read };
  });
  const names = entries.map(field => field.name);
  return (value: unknown, path: string, levels: BlackboardLevelValues) => {
    const action = requireActionRecord(value, names, path);
    const parsed: SourceRecord = { kind };
    for (const { key, name, read } of entries)
      parsed[key] = read(action[name], `${path}.${name}`, levels);
    return parsed;
  };
}
