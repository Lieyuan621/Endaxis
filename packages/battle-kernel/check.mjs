import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { strict as assert } from 'node:assert';
import { indexCorpus } from './inputs.mjs';
import { runRust } from './toolchain.mjs';

const base = import.meta.dirname;
const {
  values: { corpus, manifest, chrome, benchmark, edits },
} = parseArgs({
  options: {
    corpus: { type: 'string' },
    manifest: { type: 'string' },
    chrome: { type: 'boolean' },
    edits: { type: 'boolean' },
    benchmark: { type: 'boolean' },
  },
});
if (corpus && manifest) throw Error('Choose either --corpus or --manifest');
const env = { ...process.env };
if (!manifest)
  env.ENDAXIS_LOCAL_INPUT = corpus
    ? resolve(corpus)
    : resolve(base, 'examples/Endaxis_Kernel.json');
for (const name of ['ENDAXIS_LOCAL_INPUT', 'ENDAXIS_PUBLIC_INPUT']) {
  if (env[name]) env[name] = resolve(env[name]);
}
const run = (name, ...args) => {
  console.log('\n>>', name, args.join(' '));
  execFileSync(process.execPath, [resolve(base, name + '.mjs'), ...args.map(String)], {
    cwd: resolve(base, '../..'),
    stdio: 'inherit',
    env,
  });
};
const read = name => JSON.parse(readFileSync(resolve(base, 'analysis', name + '.json'), 'utf8'));
for (const folder of ['analysis', 'compiled', 'examples'])
  mkdirSync(resolve(base, folder), { recursive: true });

runRust('cargo', ['test', '--locked'], { cwd: base, stdio: 'inherit' });
run('checks/examples');
run('checks/survey', 'fixture');
run('checks/survey', 'operators');
run('checks/cuts');
execFileSync(
  process.execPath,
  [resolve(base, '../../node_modules/vitest/vitest.mjs'), 'run', 'packages/battle-kernel/checks'],
  { cwd: resolve(base, '../..'), stdio: 'inherit', env },
);
run('checks/native');
await indexCorpus(corpus, manifest);
if (corpus || manifest) run('checks/native', '--corpus');
run('checks/survey', 'real', ...(!manifest && !corpus ? ['--examples'] : []));
const selected = read('real-results')
  .filter(x => x.status === 'exact' && x.inputs)
  .map(x => x.name);
run('bridge/build', '--coverage');
run('checks/coverage');
assert.ok(selected.length, 'No verified non-empty scenario. See analysis/real-results.json');
run('checks/variants', ...(edits ? ['--edits'] : []));
const { rows, modes } = read('variants');
assert.equal(rows.length, modes.length * selected.length);
assert.ok(
  rows.every(row => row.stage === 'done' && !row.error),
  'Variant regression',
);
if (chrome || benchmark) {
  run('checks/transport', ...(manifest || corpus ? ['--examples'] : []), ...selected);
  run('checks/editor', '--rounds', 0, ...(manifest || corpus ? ['--all'] : []));
}
if (benchmark) {
  run('checks/benchmark', 'chrome', 5, ...selected);
  run('checks/status');
}
