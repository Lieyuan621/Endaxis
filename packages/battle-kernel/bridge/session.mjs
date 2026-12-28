import { Unsupported } from './errors.mjs';
import { ABI, entrypoints, summaryRecords } from '../compiled/layout.mjs';
import { createReaders } from '../compiled/events.mjs';

/** @returns {value is WebAssembly.Exports & {memory: WebAssembly.Memory} & Record<keyof typeof entrypoints, (...args: number[]) => number>} */
function matchesKernel(value) {
  if (!(value.memory instanceof WebAssembly.Memory)) return false;
  for (const name in entrypoints) {
    if (typeof value[name] !== 'function' || value[name].length !== entrypoints[name]) return false;
  }
  return value.abi() >>> 0 === ABI;
}

function producer(tag, id) {
  if (tag === 0) return null;
  if (tag === 1) return { kind: 'buff', id };
  if (tag === 2) return { kind: 'abilityEntity', id };
  throw Error('Invalid producer');
}

const readers = createReaders(producer);

// Rust Vec 的单次分配上限为 wasm32 的 isize::MAX 字节。
const maxProgramWords = Math.floor(0x7fff_ffff / Float64Array.BYTES_PER_ELEMENT);

// Rust 返回结算所需的资源和生命状态。活动对象只随 Rust 切面保存。
function readSummary(words, root = 'BattleSummary') {
  let at = 0;
  function take() {
    if (at >= words.length) throw Error('Truncated battle summary');
    return words[at++];
  }
  function decode(type) {
    if (type.startsWith('?')) return take() ? decode(type.slice(1)) : null;
    if (type.startsWith('[')) {
      const count = take(),
        element = type.slice(1, -1);
      if (!Number.isSafeInteger(count) || count < 0 || count > words.length - at)
        throw Error('Invalid summary list length');
      return Array.from({ length: count }, () => decode(element));
    }
    const record = summaryRecords[type];
    if (record) {
      const result = {};
      for (const key in record) result[key] = decode(record[key]);
      return result;
    }
    if (type === 'bool') return take() !== 0;
    if (type === 'usize' || type === 'i32' || type === 'f64') return take();
    throw Error('Unknown summary field ' + type);
  }
  const state = decode(root);
  if (at !== words.length) throw Error('Trailing summary words');
  return state;
}

// offset 只由 visitEvents 校验后交给调用方。延后读取时 raw 必须是本批的只读副本。
export function readEvent(raw, offset) {
  const reader = readers[raw[offset] - 1];
  return { name: reader.name, data: reader.read(raw, offset + 3, raw[offset + 2]) };
}

export function visitEvents(raw, visit) {
  for (let i = 0; i < raw.length;) {
    const reader = readers[raw[i] - 1],
      frame = raw[i + 1],
      size = raw[i + 2];
    if (
      !reader ||
      !Number.isInteger(frame) ||
      !Number.isInteger(size) ||
      (reader.variable ? size < reader.size : size !== reader.size) ||
      i + 3 + size > raw.length
    )
      throw Error('Truncated trace at ' + i);
    if (reader.variable && raw[i + 3 + reader.size - 1] !== size - reader.size)
      throw Error('Malformed receipt list');
    visit(reader.name, frame, reader.read(raw, i + 3, size), i);
    i += 3 + size;
  }
}

export class BattleSession {
  #wasm;
  #cuts = new Map();
  #frame = 0;
  #fault = false;
  #plan;
  constructor(module, plan) {
    const shared = module instanceof WebAssembly.Instance;
    if (!shared && WebAssembly.Module.imports(module).length)
      throw Error('Unexpected host dependency');
    const kernel = (shared ? module : new WebAssembly.Instance(module)).exports;
    if (!matchesKernel(kernel)) throw Error('Kernel ABI mismatch');
    if (
      shared &&
      (typeof SharedArrayBuffer === 'undefined' ||
        !(kernel.memory.buffer instanceof SharedArrayBuffer))
    )
      throw Error('Shared battle instance requires shared memory');
    this.#wasm = kernel;
    if (plan) this.load(plan);
  }
  get plan() {
    return this.#plan;
  }
  get frame() {
    return this.#frame;
  }
  get bytes() {
    return this.#wasm.memory.buffer.byteLength;
  }
  load(plan) {
    if (plan?.abi !== ABI) throw Error('Program ABI mismatch');
    if (
      !(plan.data instanceof Float64Array) ||
      !plan.words ||
      plan.words > maxProgramWords ||
      plan.data.length !== plan.words ||
      (plan.initial | 0) !== plan.initial ||
      (plan.end | 0) !== plan.end ||
      plan.initial > plan.end
    )
      throw Error('Invalid compiled program');
    this.#upload(plan.data);
    const m = this.#wasm;
    this.#fault = true;
    this.#plan = undefined;
    this.#frame = 0;
    this.#cuts.clear();
    this.#result(m.load(plan.initial, plan.end));
    this.#frame = plan.initial;
    this.#fault = false;
    // 解码后仅保留投影需要的信息，输入缓冲可以随 load 调用结束而回收。
    const { initial, end, meta } = plan;
    this.#plan = { initial, end, meta };
  }
  #upload(data) {
    const m = this.#wasm;
    const ptr = m.reserve(data.length) >>> 0;
    if (!ptr) throw RangeError('Unable to reserve program memory');
    new Float64Array(m.memory.buffer, ptr, data.length).set(data);
  }
  replaceFuture(data) {
    this.#check();
    if (!(data instanceof Float64Array) || !data.length || data.length > maxProgramWords)
      throw Error('Invalid compiled timeline');
    this.#upload(data);
    this.#result(this.#wasm.replace_future());
  }
  reset() {
    if (!this.plan) throw Error('No compiled battle loaded');
    this.#result(this.#wasm.reset());
    this.#frame = this.plan.initial;
    this.#fault = false;
  }
  #check() {
    if (!this.plan) throw Error('No compiled battle loaded');
    if (this.#fault) throw Error('Faulted combat session, restore or reset first');
  }
  #result(code) {
    if (Number.isInteger(code) && code >= 0) return code;
    if (code === -1) throw RangeError('Rejected frame interval or input');
    if (code === -4) throw Error('Faulted combat session, restore or reset first');
    if (code === -5) throw Error('Unrelated or released checkpoint');
    if (code === -7) throw Error('No compiled battle loaded');
    if (code === -8) throw RangeError('Battle session capacity exceeded');
    if (code !== -2 && code !== -3 && code !== -6 && code !== -9)
      throw Error('Unexpected kernel status');
    const m = this.#wasm;
    const ptr = m.output() >>> 0;
    if (!ptr) throw Error('Missing kernel error record');
    const [frame, detail] = new Float64Array(m.memory.buffer, ptr, 2);
    if (code === -9) {
      const key = this.plan.meta.strings[detail] ?? detail;
      throw Error(`frame ${frame}: action blackboard value '${key}' is missing`);
    }
    if (code === -2) {
      const id = this.plan.meta.strings[detail] ?? detail;
      throw new Error(`frame ${frame}: unknown combat buff '${id}'`);
    }
    if (!Number.isSafeInteger(detail) || detail < 0) throw Error('Invalid kernel error length');
    const bytes = new Float64Array(
      m.memory.buffer,
      ptr + 2 * Float64Array.BYTES_PER_ELEMENT,
      detail,
    );
    const message = new TextDecoder().decode(Uint8Array.from(bytes));
    if (code === -6) throw Error('Invalid compiled program: ' + message);
    throw new Unsupported('frame ' + frame + ': ' + message);
  }
  run(stop = this.plan?.end) {
    // 只有显式索取原始回执的调用方需要跨次推进持有副本。
    return this.advance(stop, words => words.slice());
  }
  advance(stop, consume, diagnostic) {
    this.#check();
    if (!Number.isSafeInteger(stop) || stop < this.#frame || stop > this.plan.end)
      throw RangeError('Invalid stop frame');
    const m = this.#wasm;
    this.#fault = true;
    const code = diagnostic
      ? m.diagnose(stop, diagnostic.origin, diagnostic.limit)
      : m.advance(stop);
    const report =
      diagnostic && m.view_len()
        ? readSummary(
            new Float64Array(m.memory.buffer, m.view() >>> 0, m.view_len()),
            'ExecutionReport',
          )
        : undefined;
    if (code < 0 && report) diagnostic.failed(report);
    const len = this.#result(code);
    // 在下一次可能改变内存的调用之前同步消费，视图不能存入切面或发布结果。
    const trace = new Float64Array(m.memory.buffer, m.output() >>> 0, len);
    const result = consume(trace, report);
    this.#fault = false;
    // 空中普攻探测在指定跳跃被消耗或落地后即可结束。
    this.#frame = m.current_frame();
    return result;
  }
  opening(mode, consume) {
    this.#check();
    const m = this.#wasm;
    const len = this.#result(m.opening(mode === 'loadout' ? 1 : 0));
    const words = new Float64Array(m.memory.buffer, m.view() >>> 0, len);
    const start = words[0] + 1;
    return consume(
      words.subarray(1, start),
      readSummary(words.subarray(start), 'OpeningAttributes'),
    );
  }
  read() {
    this.#check();
    const m = this.#wasm,
      len = this.#result(m.status());
    const a = new Float64Array(m.memory.buffer, m.view() >>> 0, len);
    const result = readSummary(a);
    if (result.frame !== this.#frame) throw Error('Invalid state frame');
    return result;
  }
  retime(i, frame) {
    this.#check();
    if (
      !Number.isSafeInteger(i) ||
      i < 0 ||
      i > 0xffffffff ||
      !Number.isSafeInteger(frame) ||
      frame < this.#frame ||
      frame > this.plan.end ||
      this.#wasm.retime(i, frame) !== 0
    )
      throw RangeError('Invalid or already submitted input');
  }
  save() {
    this.#check();
    const token = Object.freeze({ frame: this.#frame });
    this.#cuts.set(token, this.#result(this.#wasm.save()));
    return token;
  }
  checkpointHandle(token) {
    if (!this.#cuts.has(token)) throw Error('Unrelated or released checkpoint');
    return this.#cuts.get(token);
  }
  // 同一块内存中的句柄只增不复用。接管只更新本地引用，首次恢复或重置后才能推进。
  adoptCheckpoints({ initial, end, meta }, checkpoints) {
    const prior = new Map();
    for (const [token, handle] of this.#cuts) prior.set(handle, token);
    const next = new Map();
    for (const { handle, frame } of checkpoints) {
      if (
        !Number.isInteger(handle) ||
        handle < 1 ||
        handle > 0x7fff_ffff ||
        !Number.isInteger(frame) ||
        frame < initial ||
        frame > end
      )
        throw Error('Invalid shared checkpoint');
      const token = prior.get(handle) ?? Object.freeze({ frame });
      if (token.frame !== frame || next.has(token)) throw Error('Invalid shared checkpoint');
      prior.set(handle, token);
      next.set(token, handle);
    }
    this.#cuts = next;
    this.#plan = { initial, end, meta };
    this.#frame = initial;
    this.#fault = true;
    return [...next.keys()];
  }
  restore(token) {
    this.#result(this.#wasm.restore(this.checkpointHandle(token)));
    this.#frame = token.frame;
    this.#fault = false;
  }
  release(token) {
    this.#result(this.#wasm.release(this.checkpointHandle(token)));
    this.#cuts.delete(token);
  }
}
