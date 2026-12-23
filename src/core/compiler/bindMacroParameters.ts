import type { CompiledValueInput } from './compiledGraphData';

/** 宏参数只代入操作数，黑板仍在消费点读取。没有引用参数的分支沿用原定义。 */
export function bindMacroParameters(args: Readonly<Record<string, CompiledValueInput>>) {
  const memo = new WeakMap<object, unknown>();
  const substitute = <T>(value: T): T => {
    if (!value || typeof value !== 'object') return value;
    // 独立资源及其编译入口属于另一个参数作用域，不替换内部节点。
    if ('actionGraph' in value || ('graph' in value && 'entry' in value && 'callSite' in value))
      return value;
    const cached = memo.get(value);
    if (cached !== undefined) return cached as T;
    if (Array.isArray(value)) {
      const items = value.map(item => substitute(item));
      const result = items.some((item, index) => item !== value[index]) ? items : value;
      memo.set(value, result);
      return result as T;
    }
    const record = value as Record<string, unknown>;
    if (record.kind === 'parameter') {
      const name = record.parameter;
      if (typeof name !== 'string' || !Object.hasOwn(args, name))
        throw new Error(`macro parameter '${String(name)}' has no argument at this call site`);
      return args[name] as T;
    }
    const entries = Object.entries(record).map(([key, item]) => [key, substitute(item)] as const);
    const result = entries.some(([key, item]) => item !== record[key])
      ? Object.fromEntries(entries)
      : value;
    memo.set(value, result);
    return result as T;
  };
  return substitute;
}
