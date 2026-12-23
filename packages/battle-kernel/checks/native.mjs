import { prepareBattle } from '../compiled/checks.mjs';
// 同一份编译程序跨原生位宽和 Wasm 校验，比较未经结果投影的回执与状态。
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { endianness } from 'node:os';
import { prepare } from '../fixtures/fixtures.mjs';
import { createExamples, exampleInputs } from './examples.mjs';
import { makeEdit, scenario } from './scenario.mjs';
import { corpusInput, module } from './support.mjs';
import { corpus } from '../inputs.mjs';
import { runRust } from '../toolchain.mjs';

const projects = process.argv.includes('--corpus');
const build = runRust(
  'cargo',
  [
    'build',
    '--locked',
    ...(projects ? ['--release'] : []),
    '--example',
    'native_check',
    '--message-format=json-render-diagnostics',
  ],
  {
    cwd: path.resolve(import.meta.dirname, '..'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  },
);
const executable = build
  .trim()
  .split('\n')
  .map(line => JSON.parse(line))
  .find(item => item.target?.name === 'native_check' && item.executable)?.executable;
assert.ok(executable, 'missing native example executable');

function check(name, fixture) {
  const plan = prepareBattle(fixture.repository, fixture.scenario, fixture.end);
  const edit = makeEdit(fixture, plan);
  const split = edit?.cut ?? Math.floor((plan.initial + plan.end) / 2);
  const args = [plan.abi, split];
  if (edit) args.push(edit.index, edit.frame);
  const bytes = Buffer.from(plan.data.buffer, plan.data.byteOffset, plan.data.byteLength);
  const native = execFileSync(executable, args.map(String), {
    input: endianness() === 'LE' ? bytes : Buffer.from(bytes).swap64(),
    maxBuffer: 128 * 1024 * 1024,
  });
  const m = new WebAssembly.Instance(module).exports;
  const ptr = m.reserve(plan.words) >>> 0;
  new Float64Array(m.memory.buffer, ptr, plan.words).set(plan.data);
  assert.equal(m.load(plan.initial, plan.end), 0);
  let offset = 0;
  function compare(label, length, pointer) {
    assert.ok(length >= 0, name + ' ' + label + ' rejected by Wasm');
    assert.equal(native.readUInt32LE(offset), length, name + ' ' + label + ' length');
    offset += 4;
    const wasm = Buffer.from(m.memory.buffer, pointer >>> 0, length * 8);
    const expected = native.subarray(offset, offset + length * 8);
    if (!wasm.equals(expected)) {
      const index = wasm.findIndex((byte, i) => byte !== expected[i]) >> 3;
      assert.fail(
        name +
          ' ' +
          label +
          ' word ' +
          index +
          ' differs, native ' +
          expected.readDoubleLE(index * 8) +
          ' vs Wasm ' +
          wasm.readDoubleLE(index * 8),
      );
    }
    offset += length * 8;
  }
  function run(label, stop) {
    compare(label + ' trace', m.advance(stop), m.output());
    compare(label + ' state', m.status(), m.view());
  }
  run('prefix', split);
  const cut = m.save();
  assert.ok(cut > 0);
  run('suffix', plan.end);
  if (edit) {
    assert.equal(m.restore(cut), 0);
    assert.equal(m.retime(edit.index, edit.frame), 0);
    run('retimed', plan.end);
  }
  assert.equal(m.release(cut), 0);
  assert.equal(offset, native.length);
  return !!edit;
}

if (projects) {
  const cases = corpus();
  let edits = 0;
  for (const entry of cases) {
    if (check('scenario ' + entry.i, await corpusInput(entry.i))) edits++;
  }
  console.log('native/Wasm equal', cases.length, 'including', edits, 'retimed branches');
} else {
  check('fixture', prepare());
  check('sampled', prepare({ seed: 0xffffffff }));
  const [projectiles] = exampleInputs(await createExamples());
  check('entities', await scenario(projectiles));
  console.log('native/Wasm equal for fixture, sampled, entities');
}
