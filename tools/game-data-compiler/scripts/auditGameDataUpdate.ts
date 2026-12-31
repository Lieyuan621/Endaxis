import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from './cli.ts';
import { compareDefinitions } from './updateAudit/compare.ts';
import { compareReplays, projectFiles } from './updateAudit/replays.ts';
import { type UpdateReport, markdown, summarize } from './updateAudit/report.ts';
import {
  buildBattle,
  extractBase,
  loadVersion,
  reportRoot,
  resolveCommit,
} from './updateAudit/versions.ts';

import type { UpdateOptions } from './updateAudit/options.ts';

async function compare(
  base: string,
  baseRoot: string,
  candidate: string | undefined,
  files: Map<string, string>,
) {
  const old = await loadVersion({ kind: 'base', root: baseRoot });
  try {
    const current = await loadVersion(
      candidate ? { kind: 'candidate', root: candidate } : { kind: 'worktree' },
    );
    try {
      const { failures, changes, counts } = compareDefinitions(old.catalog, current.catalog);
      for (const entry of changes) {
        const key =
          entry.section === '敌人'
            ? entry.id.replaceAll('-', '_')
            : entry.section === '关卡'
              ? `stage_${entry.id}`
              : entry.id;
        entry.name = current.names.get(key) ?? old.names.get(key);
      }
      console.log(`定义差异 ${changes.length} 项，开始校验技能库与 ${files.size} 份外部项目`);
      const result = await compareReplays(old, current, files);
      return {
        ...result,
        base,
        target: candidate ? '候选' : '工作树',
        definitions: { changes, counts },
        failures: [...failures, ...current.failures, ...result.failures],
      } satisfies UpdateReport;
    } finally {
      await current.close();
    }
  } finally {
    await old.close();
  }
}

export async function auditGameDataUpdate(
  options: UpdateOptions,
  candidate?: string,
  parent = reportRoot,
) {
  const files = await projectFiles(options.timelines);
  const base = resolveCommit(options.base);
  buildBattle();
  await fs.mkdir(parent, { recursive: true });
  const folder = await fs.mkdtemp(path.join(parent, 'run-'));
  const baseRoot = path.join(folder, 'baseline');
  const reportPath = path.join(folder, 'report.md');
  try {
    console.log(`正在读取基准 ${base}`);
    await extractBase(base, baseRoot);
    const report = await compare(base, baseRoot, candidate, files);
    const summary = summarize(report.scenarios);
    await fs.writeFile(
      path.join(folder, 'report.json'),
      JSON.stringify({ summary, ...report }, null, 2) + '\n',
    );
    await fs.writeFile(reportPath, markdown(report));
    console.log(
      `${summary.scenarios} 个方案，${summary.hits} 次命中，战斗事件变化 ${summary.combat}，命中归属变化 ${summary.display}，阻塞 ${report.failures.length}，无法对照 ${report.warnings.length}\n${reportPath}`,
    );
    if (report.failures.length)
      throw new Error(`版本验收未通过，${report.failures[0]}。详见 ${reportPath}`);
    return {
      base,
      reportPath,
      summary,
      definitionChanges: report.definitions.changes.length,
      warnings: report.warnings.length,
    };
  } finally {
    await fs.rm(baseRoot, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      base: { type: 'string', default: 'HEAD' },
      candidate: { type: 'string' },
      timelines: { type: 'string', multiple: true },
      help: { type: 'boolean' },
    },
  });
  if (values.help)
    console.log(
      'npm run audit:game-data:update -- [--base <commit>] [--candidate <directory>] [--timelines <project.json|directory>] ...',
    );
  else
    await auditGameDataUpdate(
      { base: values.base, timelines: values.timelines ?? [] },
      values.candidate === undefined ? undefined : path.resolve(values.candidate),
    );
}
