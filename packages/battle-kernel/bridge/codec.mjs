import { writeProgram, writeInputTimeline } from '../compiled/writers.mjs';

// Rust 与宿主共享 f64 字槽。编号及帧号即使可以转为浮点数，也必须满足目标整数类型的约束。
class ProgramWriter {
  #pages = [];
  #tail;
  #used = 0;

  constructor(pageSize) {
    this.#tail = new Float64Array(pageSize);
  }

  push(value) {
    if (this.#used === this.#tail.length) {
      this.#pages.push(this.#tail);
      this.#tail = new Float64Array(this.#tail.length);
      this.#used = 0;
    }
    this.#tail[this.#used++] = value;
  }

  u32(value, path) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff)
      throw Error('Invalid u32 at ' + path + ': ' + value);
    this.push(value);
  }

  i32(value, path) {
    if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff)
      throw Error('Invalid i32 at ' + path + ': ' + value);
    this.push(value);
  }

  f64(value, path) {
    if (!Number.isFinite(value)) throw Error('Invalid operand at ' + path + ': ' + value);
    this.push(value);
  }

  bool(value, path) {
    if (typeof value !== 'boolean') throw Error('Invalid flag at ' + path + ': ' + value);
    this.push(+value);
  }

  lengthOf(items, path) {
    if (!Array.isArray(items) && !(ArrayBuffer.isView(items) && 'length' in items))
      throw Error('Expected array at ' + path);
    this.u32(items.length, path);
  }

  finish() {
    // 追加时不搬动已有字槽。交给 Wasm 或 Worker 前一次性合并，末页不传空余部分。
    if (!this.#pages.length) return this.#tail.slice(0, this.#used);
    const result = new Float64Array(this.#pages.length * this.#tail.length + this.#used);
    let offset = 0;
    for (const page of this.#pages) {
      result.set(page, offset);
      offset += page.length;
    }
    result.set(this.#tail.subarray(0, this.#used), offset);
    return result;
  }
}

export function encodeBattle(program) {
  const writer = new ProgramWriter(8192);
  writeProgram(writer, program, 'Program');
  return writer.finish();
}

export function encodeTimeline(timeline) {
  const writer = new ProgramWriter(1024);
  writeInputTimeline(writer, timeline, 'InputTimeline');
  return writer.finish();
}
