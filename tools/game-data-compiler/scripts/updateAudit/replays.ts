import fs from 'node:fs/promises';
import path from 'node:path';
import { compareEvents, replaySummary } from './compare.ts';
import type { loadVersion } from './versions.ts';

type Version = Awaited<ReturnType<typeof loadVersion>>;
type Summary = ReturnType<typeof replaySummary>;

export interface ReplayComparison {
  input: string;
  name: string;
  id: string;
  before?: Summary;
  after?: Summary;
  changes: ReturnType<typeof compareEvents>;
}

export async function projectFiles(inputs: readonly string[]) {
  const files = new Map<string, string>();
  for (const [index, input] of inputs.entries()) {
    const root = await fs.realpath(input);
    const directory = (await fs.stat(root)).isDirectory();
    const paths = directory
      ? (await fs.readdir(root, { recursive: true, withFileTypes: true }))
          .filter(e => e.isFile() && /\.json$/iu.test(e.name))
          .map(e => path.join(e.parentPath, e.name))
          .sort()
      : [root];
    if (!paths.length) throw new Error(`没有找到项目 JSON 文件 ${input}`);
    for (const file of paths) {
      const name = (directory ? path.relative(root, file) : path.basename(file)).replaceAll(
        '\\',
        '/',
      );
      files.set(file, inputs.length === 1 ? name : `${index + 1}/${name}`);
    }
  }
  return files;
}

export async function compareReplays(base: Version, current: Version, files: Map<string, string>) {
  const scenarios: ReplayComparison[] = [];
  const failures: string[] = [];
  const warnings: string[] = [];
  async function check(input: string, project: string, compare = true) {
    const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
    const next = await current.runtime.replay(project).catch(error => {
      failures.push(`${input} 新版打开失败 · ${message(error)}`);
      return [];
    });
    if (!next.length) return;
    const oldRows = compare
      ? await base.runtime.replay(project).catch(error => {
          warnings.push(`${input} 旧版无法对照 · ${message(error)}`);
          return [];
        })
      : [];
    const previous = new Map(oldRows.map(r => [r.id, r]));
    for (const row of next) {
      const old = previous.get(row.id);
      previous.delete(row.id);
      const label = `${input} · ${row.name}`;
      if (row.failure) failures.push(`${label} 模拟或投影失败 · ${row.failure}`);
      else if (old?.failure) warnings.push(`${label} 旧版模拟失败 · ${old.failure}`);
      for (const issue of row.issues) failures.push(`${label} · ${issue}`);
      scenarios.push({
        input,
        id: row.id,
        name: row.name,
        before: old && replaySummary(old),
        after: replaySummary(row),
        changes: old && !old.failure && !row.failure ? compareEvents(old.events, row.events) : [],
      });
    }
    for (const row of previous.values()) {
      failures.push(`${input} · 方案丢失 ${row.name} (${row.id})`);
      scenarios.push({
        input,
        id: row.id,
        name: row.name,
        before: replaySummary(row),
        changes: [],
      });
    }
  }
  for (const slug of Object.keys(current.catalog.干员!)) {
    const existing = Object.hasOwn(base.catalog.干员!, slug);
    try {
      await check('内置技能库', (existing ? base : current).runtime.skillProject(slug), existing);
    } catch (error) {
      failures.push(`构造 ${slug} 技能库组合失败 · ${String(error)}`);
    }
  }
  let finished = 0;
  for (const [file, name] of files) {
    await check(name, (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    if (++finished % 25 === 0) console.log(`已验收外部项目 ${finished}/${files.size}`);
  }
  return { files: files.size, scenarios, failures, warnings };
}
