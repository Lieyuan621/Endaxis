import { Unsupported } from '../compiled/checks.mjs';
import fs from 'node:fs';
import { summarizeBattle } from './regression.mjs';
import { corpusInput, compare, exact, Difference } from './support.mjs';
import { corpus } from '../inputs.mjs';
import { allCases, stressCases } from '../fixtures/cases.mjs';
import { prepare } from '../fixtures/fixtures.mjs';
const [kind = 'fixture', ...args] = process.argv.slice(2);
const which = args.filter(arg => !arg.startsWith('--'));
const baseline = kind !== 'real' ? kind : args.includes('--examples') ? 'examples' : undefined;
const expected =
  baseline &&
  JSON.parse(
    fs.readFileSync(new URL('../fixtures/' + baseline + '.expected.json', import.meta.url), 'utf8'),
  );
const summaries = {};
if (!['fixture', 'operators', 'real'].includes(kind))
  throw Error('Choose fixture, operators or real');
const fixtures = kind === 'fixture';
const allOperators = kind === 'operators';
const set = fixtures
  ? [...allCases(), ...stressCases()]
  : allOperators
    ? await (await import('./operatorCases.mjs')).operatorCases()
    : corpus();
const rows = [];
for (const entry of set) {
  const name = String(entry.name ?? entry.i);
  if (which.length && !which.includes(name)) continue;
  const source = { name, ...(kind === 'real' ? { local: entry.local } : {}), phase: 'input' };
  try {
    const x = fixtures
      ? { name, ...prepare(entry) }
      : allOperators
        ? { name, ...entry.load() }
        : await corpusInput(entry.i);
    source.phase = 'battle';
    const row = await compare(x, result => {
      if (!expected) return;
      const summary = summarizeBattle(result);
      summaries[name] = summary;
      exact(expected[name], summary, name);
    });
    rows.push({ ...source, ...row, status: 'exact' });
    if (which.length) console.log('OK', name, row.entries, row.hits);
  } catch (e) {
    const status =
      e instanceof Unsupported ? 'unsupported' : e instanceof Difference ? 'mismatch' : 'error';
    rows.push({ ...source, status, error: e.message });
    if (which.length) console.log('NO', name, e.stack.slice(0, 280));
  }
}
const bucket = new Map();
for (const { error, name } of rows) {
  const key =
    error
      ?.replace(/frame -?\d+: /, '')
      .split(' / ')
      .at(-1)
      ?.replace(/\.\d+\(.+?\)/g, '.event') ?? 'OK';
  if (!bucket.has(key)) bucket.set(key, []);
  bucket.get(key).push(name);
}
console.log(rows.length, 'tested', rows.filter(v => !v.error).length, 'exact');
for (const [k, v] of [...bucket].sort((a, b) => b[1].length - a[1].length).slice(0, 25))
  console.log(v.length, v.slice(0, 4).join(), k.slice(0, 115));
if (expected && !which.length) {
  fs.mkdirSync(new URL('../analysis/', import.meta.url), { recursive: true });
  fs.writeFileSync(
    new URL('../analysis/' + baseline + '.actual.json', import.meta.url),
    JSON.stringify(summaries, null, 2) + '\n',
  );
  exact(Object.keys(expected).sort(), rows.map(r => r.name).sort(), baseline + ' cases');
}
const errors = rows.filter(v => v.status !== 'exact');
if (!rows.length || which.some(n => !rows.some(r => r.name === n)) || errors.length) {
  console.error('Failed cases', errors.map(v => v.name).join(','));
  process.exitCode = 1;
}
fs.mkdirSync(new URL('../analysis/', import.meta.url), { recursive: true });
if (!which.length)
  fs.writeFileSync(
    new URL('../analysis/' + kind + '-results.json', import.meta.url),
    JSON.stringify(rows),
  );
