import fs from 'node:fs';
import { files } from './benchmark.mjs';
import { chrome } from '../browser.mjs';
import { exampleInputs } from './examples.mjs';
import { getFixtures } from '../inputs.mjs';

export async function transport(inputs, count = 3) {
  const [report] = await chrome(
    [
      ...files,
      'compiled/compiler.mjs',
      'compiled/standalone.mjs',
      'compiled/client.mjs',
      'compiled/worker.mjs',
      'compiled/battle.wasm',
      'checks/browser-client.mjs',
    ],
    null,
    [{ inputs, count }],
    async ({ inputs, count }) =>
      (await import('/checks/browser-client.mjs')).exercise(inputs, count),
  );
  for (const { i, entries, full, edited, modified } of report.rows)
    console.log(i, entries, '→', full, modified ? 'edited' : 'resumed', edited);
  return report;
}

const args = process.argv.slice(2);
const examples = args[0] === '--examples';
if (examples) args.shift();
const opts = args.map(Number);
if (!opts.length) throw Error('Select at least one input');
const report = await transport([...(examples ? exampleInputs() : []), ...getFixtures(opts)], 4);
fs.writeFileSync(
  new URL('../analysis/transport.json', import.meta.url),
  JSON.stringify(report, null, 2),
);
