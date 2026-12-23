import path from 'node:path';

export interface UpdateOptions {
  base: string;
  timelines: readonly string[];
}

/** 两个重建入口使用相同的参数，未请求版本对照时不要求存在 Git 历史。 */
export function splitUpdateOptions(values: readonly string[]) {
  const args: string[] = [];
  const timelines: string[] = [];
  let base: string | undefined;
  for (let i = 0; i < values.length; i++) {
    const key = values[i]!;
    if (key !== '--audit-base' && key !== '--timelines') {
      args.push(key);
      continue;
    }
    const value = values[++i];
    if (!value || value.startsWith('--')) throw new Error(`missing value for ${key}`);
    if (key === '--timelines') timelines.push(path.resolve(value));
    else if (base !== undefined) throw new Error('duplicate --audit-base');
    else base = value;
  }
  const audit =
    base !== undefined || timelines.length ? { base: base ?? 'HEAD', timelines } : undefined;
  if (audit && (args.includes('--check-inputs') || args.includes('--tables-only')))
    throw new Error('版本对照需要完整候选，不能与 --check-inputs 或 --tables-only 同时使用');
  return { args, audit };
}
