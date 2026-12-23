import { BattleSession, IndependentBattle, prepareBattle, publish } from '../compiled/checks.mjs';
import { scenario, makeEdit } from './scenario.mjs';

function canonical(object) {
  const value = object?.receiptHistory
    ? { ...object, receiptHistory: object.receiptHistory.toArray() }
    : object;
  return JSON.stringify(value, (_, v) =>
    v instanceof Map || v instanceof Set
      ? [...v]
      : v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map(k => [k, v[k]]),
          )
        : v,
  );
}
export function verify(a, b, label) {
  const a0 = canonical(a),
    b0 = canonical(b);
  if (a0 !== b0) {
    let i = 0;
    while (i < a0.length && a0[i] === b0[i]) i++;
    throw Error(
      label +
        ' output mismatch at ' +
        i +
        ': ' +
        a0.slice(Math.max(0, i - 42), i + 70) +
        ' | ' +
        b0.slice(Math.max(0, i - 42), i + 70),
    );
  }
}
const consume = r => r.finalEnemyHealth + r.receiptHistory.length + r.finalResources.sp;
const now = () => performance.now();
const time = async (fn, n, value) => {
  const start = now();
  for (let i = 0; i < n; i++) {
    if (!Object.is(await fn(), value)) throw Error('Inconsistent output');
  }
  return now() - start;
};

async function measureOne(input, module, count, reverse) {
  const x = await scenario(input),
    { scenario: source, end } = x;
  const compile = () => prepareBattle(x.repository, source, end);
  const wasm = new IndependentBattle(module);
  const complete = () => {
    wasm.load(compile());
    return wasm.run();
  };
  const start = now();
  const ref = complete();
  const first = { wasm: now() - start };
  const plan = compile();
  const resident = new IndependentBattle(module, structuredClone(plan));
  const reset = () => {
    resident.reset();
    return resident.run();
  };
  verify(ref, complete(), 'full');
  verify(ref, reset(), 'clone');
  const raw = new BattleSession(module, plan);
  const trace = raw.run(),
    final = raw.read();
  verify(ref, publish(plan, final, trace), 'project');
  const tasks = [];
  const add = (key, run, expected) => tasks.push({ key, run, expected });
  add('wasm', () => consume(complete()), consume(ref));
  add('resident', () => consume(reset()), consume(ref));
  add('compile', () => compile().data.length, plan.data.length);
  add(
    'kernel',
    () => {
      raw.reset();
      return raw.advance(end, words => words.length);
    },
    trace.length,
  );
  add('publish', () => consume(publish(plan, final, trace)), consume(ref));
  const edit = makeEdit(x, plan);
  if (edit) {
    const { cut, changed, id, frame } = edit;
    const expected = new IndependentBattle(module, prepareBattle(x.repository, changed, end)).run();
    const branch = new IndependentBattle(module, plan);
    branch.advance(cut);
    const token = branch.save();
    const runWasm = () => {
      branch.restore(token);
      branch.retime(id, frame);
      return branch.run();
    };
    verify(expected, runWasm(), 'wasm branch');
    add('wasmEdit', () => consume(runWasm()), consume(expected));
  }
  const samples = {};
  for (const task of tasks) {
    task.reps = 1;
    await time(task.run, 2, task.expected);
    for (;;) {
      const ms = await time(task.run, task.reps, task.expected);
      if (ms >= 5 || task.reps >= 128) break;
      task.reps *= 2;
    }
    samples[task.key] = { reps: task.reps, ms: [] };
  }
  for (let i = 0; i < count; i++) {
    // 交替轮转任务，防止某个测项总出现在预热前或 GC 后。
    const order = tasks.slice(i % tasks.length).concat(tasks.slice(0, i % tasks.length));
    if ((i % 2 === 0) !== reverse) order.reverse();
    for (const task of order) {
      const ms = await time(task.run, task.reps, task.expected);
      samples[task.key].ms.push(ms / task.reps);
    }
  }
  return {
    i: input.i,
    frames: end - plan.initial,
    casts: plan.meta.casts.length - 1,
    entries: ref.receiptHistory.length,
    hits: final.hits,
    bytes: resident.bytes,
    plan: plan.data.byteLength,
    trace: trace.byteLength,
    cut: edit?.cut,
    first,
    samples,
  };
}

export async function measure({ bytes, inputs, count, reverse }) {
  const start = now();
  const module = new WebAssembly.Module(bytes);
  const init = now() - start;
  const rows = [];
  for (const x of reverse ? inputs.toReversed() : inputs) {
    if (typeof postMessage === 'function') postMessage({ progress: 'Scenario ' + x.i });
    try {
      rows.push(await measureOne(x, module, count, reverse));
    } catch (e) {
      throw Error('#' + x.i + ' ' + e.stack?.slice(0, 800));
    }
  }
  return { init, rows };
}
