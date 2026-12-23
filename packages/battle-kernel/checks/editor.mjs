import fs from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { chrome } from '../browser.mjs';
import { corpus, getFixtures } from '../inputs.mjs';
import { files, percentile } from './benchmark.mjs';
import { exampleInputs } from './examples.mjs';

const { values, positionals } = parseArgs({
  options: { all: { type: 'boolean' }, rounds: { type: 'string', default: '5' } },
  allowPositionals: true,
});
const rounds = Number(values.rounds);
if (!Number.isSafeInteger(rounds) || rounds < 0) throw Error('Invalid rounds');
if (values.all && positionals.length) throw Error('Choose either --all or individual cases');
const ids = values.all ? corpus().map(row => row.i) : positionals.map(Number);
const inputs = ids.length ? getFixtures(ids) : exampleInputs();
const dir = resolve(import.meta.dirname, '..');
// 验证正式 Worker 的增量发布与同一方案从首帧直接执行一致。
const base = 'compiled/editor';
const outDir = resolve(dir, base);
await build({
  base: '/' + base + '/',
  logLevel: 'error',
  build: {
    outDir,
    emptyOutDir: true,
    copyPublicDir: false,
    rollupOptions: {
      input: resolve(dir, 'checks/editorClient.ts'),
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: 'index.mjs' },
    },
  },
});
const paths = fs.readdirSync(resolve(outDir, 'assets'));
if (!paths.some(v => v.endsWith('.wasm'))) throw Error('Worker must ship its battle module');
const assets = [
  ...files,
  'compiled/battle.wasm',
  base + '/index.mjs',
  ...paths.map(v => base + '/assets/' + v),
];
const [report] = await chrome(assets, null, [{ inputs, rounds }], async ({ inputs, rounds }) => {
  const { scenario, makeEdit, simulateFresh } = await import('/checks/scenario.mjs');
  const { verify } = await import('/checks/measure.mjs');
  const { prepareBattle } = await import('/compiled/checks.mjs');
  const module = await WebAssembly.compileStreaming(fetch('/compiled/battle.wasm'));
  const client = (await import('/compiled/editor/index.mjs')).createClient();
  const rows = [];
  try {
    for (const input of inputs) {
      const test = await scenario(input);
      const { repository, scenario: original, end } = test;
      const moved = makeEdit(test, prepareBattle(repository, original, end))?.changed;
      const sequence = moved ? [original, moved, original] : [original];
      const row = { i: input.i, samples: [], checks: [] };
      for (let i = 0; i <= rounds; i++) {
        client.load(repository);
        const samples = [];
        for (const [j, scene] of sequence.entries()) {
          const { result, ...sample } = await client.run(scene, end, i === 0 ? verify : undefined);
          if (!i) {
            const fresh = await simulateFresh(module, test, scene);
            verify(fresh, result, 'editor ' + input.i + '/' + j);
            row.checks.push({
              entries: result.receiptHistory.length,
              health: result.finalEnemyHealth,
              transmitted: sample.transmitted,
              prefix: sample.prefix,
            });
          } else {
            const ref = row.checks[j];
            if (
              ref.entries !== result.receiptHistory.length ||
              ref.health !== result.finalEnemyHealth
            )
              throw Error('Inconsistent publication ' + input.i + '/' + j);
            samples.push(sample);
          }
        }
        if (i) row.samples.push(samples);
      }
      rows.push(row);
    }
    return { rows, rounds };
  } finally {
    client.close();
  }
});
console.log(
  'checked',
  report.rows.length,
  'scenarios,',
  report.rows.reduce((n, row) => n + row.checks.length, 0),
  'publications',
);
if (rounds) {
  fs.writeFileSync(resolve(dir, 'analysis/editor.json'), JSON.stringify(report, null, 2));
  for (const [j, label] of ['load', 'move', 'undo'].entries()) {
    const rows = report.rows.filter(row => row.samples[0][j]);
    if (!rows.length) continue;
    const ms = rows.reduce(
      (sum, row) => sum + percentile(row.samples.map(samples => samples[j].elapsed)),
      0,
    );
    console.log(label, rows.length, ms.toFixed(2), 'ms');
  }
}
