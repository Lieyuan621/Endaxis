import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { chrome } from '../browser.mjs';
import { getFixtures } from '../inputs.mjs';
import { measure } from './measure.mjs';
const dir = import.meta.dirname + '/..';
const worker = `import {measure} from './checks/measure.mjs'
self.onmessage=async({data})=>{
 try{postMessage({result:await measure(data)})}catch(e){postMessage({error:e.stack?.slice(0,1100)})}
}`;
export const files = ['compiled/checks.mjs', 'checks/measure.mjs', 'checks/scenario.mjs'];
export function percentile(values, p = 0.5) {
  const v = values.toSorted((a, b) => a - b);
  const i = (v.length - 1) * p;
  return v[Math.floor(i)] * (1 - (i % 1)) + v[Math.ceil(i)] * (i % 1);
}
export function summarize(passes) {
  return passes[0].rows.map(({ i, samples, first, ...base }) => {
    const peers = passes.map(p => p.rows.find(r => r.i === i));
    const timings = Object.fromEntries(
      Object.keys(samples).map(k => {
        const v = peers.flatMap(r => r.samples[k].ms);
        return [k, [0.1, 0.5, 0.9, 0.95].map(p => +percentile(v, p).toFixed(4))];
      }),
    );
    return { i, ...base, timings };
  });
}
export async function benchmark(inputs, mode, count) {
  const bytes = new Uint8Array(fs.readFileSync(dir + '/compiled/battle.wasm'));
  const jobs = [false, true].map(reverse => ({ bytes, inputs, reverse, count }));
  const passes = mode === 'node' ? [] : await chrome(files, worker, jobs);
  if (mode === 'node') for (const job of jobs) passes.push(await measure(job));
  const rows = summarize(passes);
  for (const r of rows) {
    console.log(
      r.i,
      r.entries,
      Object.entries(r.timings)
        .map(([k, v]) => k + ' ' + v[1].toFixed(2))
        .join(' '),
    );
  }
  return { cpu: os.cpus()[0].model, node: process.version, mode, rounds: count * 2, rows, passes };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mode = 'chrome', n = '12', ...which] = process.argv.slice(2);
  if (!which.length || !['chrome', 'node'].includes(mode) || !Number.isSafeInteger(+n) || +n < 1)
    throw Error('Expected mode, positive round count and case IDs');
  const inputs = getFixtures(which.map(Number));
  try {
    const result = await benchmark(inputs, mode, Number(n));
    fs.writeFileSync(dir + '/analysis/bench-' + mode + '.json', JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.stack.slice(0, 1200));
    process.exitCode = 1;
  }
}
