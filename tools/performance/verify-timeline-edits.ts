import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type * as editor from './timelineEdits.ts';
import type * as checks from './checkTimelineEdits.ts';
import type * as transfer from '../../src/application/editor/projectTransfer.ts';
import type * as serialization from '../../src/core/project/serialization.ts';
import { loadSimulationProject, withSimulationServer } from '../withProjectSimulation.ts';

const { positionals: files, values } = parseArgs({
  allowPositionals: true,
  options: {
    seed: { type: 'string', default: '123' },
    steps: { type: 'string', default: '16' },
    scenario: { type: 'string' },
    edits: { type: 'string' },
    output: { type: 'string', default: '.local/timeline-edits' },
  },
});
function integer(value: string, name: string) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n > 0xffffffff)
    throw new Error(name + ' 必须是 32 位无符号整数');
  return n;
}
if (!files.length)
  throw new Error(
    '用法：npm run verify:timeline-edits -- <项目.json> ... [--scenario 0] [--seed 123] [--steps 16] [--edits 编辑序列.json]',
  );
const seed = integer(values.seed, 'seed');
const steps = integer(values.steps, 'steps');
const index = values.scenario === undefined ? undefined : integer(values.scenario, 'scenario');
function readJsonText(path: string) {
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}
const replay: readonly editor.TimelineEdit[] | undefined =
  values.edits === undefined ? undefined : JSON.parse(readJsonText(values.edits));
if (replay !== undefined && (!Array.isArray(replay) || files.length !== 1))
  throw new Error('重放需要一个项目和一个操作数组');

await withSimulationServer(async server => {
  const { generateEdits } = (await server.ssrLoadModule(
    '/tools/performance/timelineEdits.ts',
  )) as typeof editor;
  const { checkTimelineEdits, reduceFailure, sameFailure } = (await server.ssrLoadModule(
    '/tools/performance/checkTimelineEdits.ts',
  )) as typeof checks;
  const { selectProjectExportScope } = (await server.ssrLoadModule(
    '/src/application/editor/projectTransfer.ts',
  )) as typeof transfer;
  const { serializeProjectDocument } = (await server.ssrLoadModule(
    '/src/core/project/serialization.ts',
  )) as typeof serialization;
  for (const path of files) {
    const { project, repository } = await loadSimulationProject(server, readJsonText(path));
    if (index !== undefined && !project.scenarios[index])
      throw new Error('项目不存在方案 ' + index);
    for (const [i, scenario] of project.scenarios.entries()) {
      if (index !== undefined && i !== index) continue;
      const initial = selectProjectExportScope(project, { scenarioIds: [scenario.id] });
      const edits = replay ?? generateEdits(initial, repository, seed, steps);
      const { counts, failure } = await checkTimelineEdits({ project: initial, edits }, repository);
      const report = {
        file: basename(path),
        scenario: i,
        seed: replay ? undefined : seed,
        steps: edits.length,
        ...counts,
        failure,
      };
      console.log(JSON.stringify(report));
      if (!failure) continue;
      process.exitCode = 1;
      if (replay) continue;
      const root = resolve(values.output);
      mkdirSync(root, { recursive: true });
      const directory = mkdtempSync(join(root, 'failure-'));
      const save = (name: string, data: unknown) =>
        writeFileSync(join(directory, name), JSON.stringify(data, null, 2));
      save('failure.json', { ...report, edits });
      const reduced = await reduceFailure({ project: initial, edits }, repository, failure);
      const content = serializeProjectDocument(reduced.project);
      const reopened = await loadSimulationProject(server, content);
      const verified = await checkTimelineEdits(
        { ...reduced, project: reopened.project },
        reopened.repository,
      );
      if (!verified.failure || !sameFailure(failure.difference, verified.failure.difference))
        throw new Error('精简后的项目重新载入后无法复现，原始记录位于 ' + directory);
      writeFileSync(join(directory, 'project.json'), content);
      save('edits.json', reduced.edits);
      console.error(
        '复现命令：npm run verify:timeline-edits -- "' +
          join(directory, 'project.json') +
          '" --edits "' +
          join(directory, 'edits.json') +
          '"',
      );
    }
  }
});
