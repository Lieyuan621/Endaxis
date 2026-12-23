// 核心尺寸与兼容性按同一份构建和样本汇总。没有数据的项不推算。
import fs from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const lab = resolve(import.meta.dirname, '..');
const root = resolve(lab, '../..');
const read = p => JSON.parse(fs.readFileSync(resolve(lab, p + '.json'), 'utf8'));
const results = p => read('analysis/' + p);
const stat = (directory, match) => {
  const list = fs.readdirSync(directory, { recursive: true }).filter(match);
  let lines = 0,
    nonempty = 0;
  for (const f of list) {
    const v = fs.readFileSync(resolve(directory, f), 'utf8').split(/\r?\n/);
    lines += v.length - Number(!v.at(-1));
    nonempty += v.filter(l => l.trim()).length;
  }
  return { files: list.length, lines, nonempty };
};
const isBuildScript = file =>
  ['build.mjs', 'contract.mjs', 'host.mjs', 'programWriters.mjs'].includes(file);
const code = {
  rust: stat(resolve(lab, 'rust'), v => v.endsWith('.rs')),
  bridge: stat(resolve(lab, 'bridge'), v => /\.(mjs|mts|ts)$/.test(v) && !isBuildScript(v)),
  build: stat(resolve(lab, 'bridge'), isBuildScript),
};
for (const name of ['core/combat', 'core/compiler', 'core/projection', 'application/simulation']) {
  const base = resolve(root, 'src', name);
  const test = f =>
    /\.(?:test|spec)\.ts$/.test(f) || (/^testSupport[\\/]/.test(f) && f.endsWith('.ts'));
  code[name] = stat(base, f => f.endsWith('.ts') && !test(f));
  code[name + ' tests'] = stat(base, test);
}
const sum = (rows, fn) => rows.reduce((s, r) => s + fn(r), 0);
const real = results('real-results');
const subset = real.filter(r => r.status === 'exact' && r.inputs);
const ids = rows => rows.map(r => Number(r.name ?? r.i)).sort((a, b) => a - b);
const fixtures = results('fixture-results'),
  operators = results('operators-results'),
  variants = results('variants'),
  coverage = results('coverage');
const ipc = results('transport');
const perf = results('bench-chrome');
assert.equal(real.length, results('corpus').length);
assert.ok(fixtures.every(f => f.status === 'exact'));
assert.ok(operators.length && operators.every(f => f.status === 'exact'));
assert.ok(real.every(r => r.status === 'exact'));
assert.ok(variants.rows.every(v => v.stage === 'done' && !v.error));
for (const rows of [
  ipc.rows.filter(r => typeof r.i === 'number'),
  perf.rows,
  coverage.samples,
  ...variants.modes.map(m => variants.rows.filter(r => r.mode === m.mode)),
])
  assert.deepEqual(ids(rows), ids(subset));
const cases = {};
for (const [name, entries] of Object.entries({
  total: real,
  public: real.filter(r => !r.local),
  local: real.filter(r => r.local),
})) {
  const ok = entries.filter(r => r.status === 'exact');
  const active = ok.filter(r => r.inputs);
  cases[name] = {
    total: entries.length,
    withCasts: active.length,
    exact: ok.length,
    // 空轴也可能有出生效果、环境伤害和资源回执。
    casts: sum(ok, r => r.inputs),
    hits: sum(ok, r => r.hits),
    receipts: sum(ok, r => r.entries),
  };
}
const stats = {
  head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  code,
  wasmBytes: fs.statSync(resolve(lab, 'compiled/battle.wasm')).size,
  sources: {
    preparation: read('compiled/compiler-sources'),
    client: read('compiled/client-sources'),
    worker: read('compiled/standalone-sources'),
  },
  cases,
  fixtures: fixtures.length,
  operators: operators.length,
  kinds: {
    actions: [
      coverage.actions.visited.length,
      coverage.actions.converter.length,
      coverage.actions.declared,
    ],
    conditions: [
      coverage.conditions.visited.length,
      coverage.conditions.converter.length,
      coverage.conditions.declared,
    ],
    signals: coverage.unmapped,
  },
  variants: {
    restores: variants.rows.filter(r => r.restored).length,
    edits: variants.rows.filter(r => r.edited).length,
    moves: Object.fromEntries(
      ['total', 'group', 'same', 'crossed'].map(k => [
        k,
        sum(variants.rows, r => r.moves?.[k] ?? 0),
      ]),
    ),
  },
  transport: {
    runs: ipc.rows.length,
    modified: ipc.rows.filter(r => r.modified).length,
    preroll: ipc.rows.filter(r => r.cut < 0).length,
  },
  perf: {
    chrome: perf.passes[0].chrome,
    cpu: perf.cpu.trim(),
    rounds: perf.rounds,
    phaseMs: Object.fromEntries(
      ['compile', 'kernel', 'publish', 'resident', 'wasm', 'wasmEdit'].map(key => {
        const measured = perf.rows.filter(row => row.timings[key]);
        return [
          key,
          { cases: measured.length, medianTotal: sum(measured, row => row.timings[key][1]) },
        ];
      }),
    ),
    linearMemoryMax: Math.max(...perf.rows.map(r => r.bytes)),
  },
};
fs.writeFileSync(resolve(lab, 'analysis/status.json'), JSON.stringify(stats, null, 2) + '\n');
console.table(stats.code);
console.table(stats.cases);
console.log(stats.variants, stats.transport, stats.kinds, stats.perf);
