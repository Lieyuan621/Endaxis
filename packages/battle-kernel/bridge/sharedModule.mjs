// 单线程内核在完整调用之间交接。两个实例的栈地址相同，宿主须在首次调用前
// 实例化双方（活动数据段会再次初始化），且从写入输入到读完输出只允许一方访问。
export const battleStackBytes = 1 << 20;
const maximum = 65536; // wasm32 地址空间，页大小 64 KiB。

/**
 * 保留原内核的代码、导出和数据段，只把唯一的内存定义换成 env.memory 导入。
 * @param {ArrayBuffer | Uint8Array} source
 */
export async function compileSharedBattleModule(source) {
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
  let at = 8; // magic + version
  function readU32() {
    let value = 0;
    for (let shift = 0; shift <= 28 && at < bytes.length; shift += 7) {
      const byte = bytes[at++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw Error('Invalid battle Wasm integer');
  }

  let afterTypes, memoryStart, memoryEnd, initial;
  let stackPointer = false;
  while (at < bytes.length) {
    const start = at;
    const section = bytes[at++];
    const size = readU32();
    const end = at + size;
    if (end > bytes.length) throw Error('Truncated battle Wasm section');
    if (section === 1) afterTypes = end;
    if (section === 2 || section === 8) throw Error('Unexpected battle Wasm imports or start');
    if (section === 5) {
      if (memoryStart || readU32() !== 1 || readU32() !== 0) {
        throw Error('Expected a single private wasm32 memory');
      }
      memoryStart = start;
      initial = readU32();
      if (at !== end || initial > maximum) throw Error('Unexpected battle Wasm memory size');
      memoryEnd = end;
    }
    if (section === 6) {
      // 每个实例各自保存 Wasm 全局变量。只有栈指针会变，且正常返回后必须已复位。
      for (let n = readU32(); n > 0; n--) {
        const type = bytes[at++],
          mutable = bytes[at++];
        if (type !== 0x7f || bytes[at++] !== 0x41) throw Error('Expected an i32 constant');
        const value = readU32();
        if (bytes[at++] !== 0x0b) throw Error('Unexpected battle Wasm initializer');
        if (!mutable) continue;
        if (stackPointer || value !== battleStackBytes)
          throw Error('Unexpected mutable battle Wasm global');
        stackPointer = true;
      }
    }
    at = end;
  }
  if (
    !afterTypes ||
    !memoryStart ||
    !memoryEnd ||
    !initial ||
    afterTypes >= memoryStart ||
    !stackPointer
  )
    throw Error('Missing battle Wasm memory');

  // import section: 一项内存导入，limits=3 表示共享且给出上限。
  const entry = [1, ...new TextEncoder().encode('\x03env\x06memory'), 2, 3];
  for (let pages of [initial, maximum]) {
    while (pages >= 128) {
      entry.push((pages & 127) | 128);
      pages >>>= 7;
    }
    entry.push(pages);
  }
  const out = new Uint8Array(bytes.length + entry.length + 2 - (memoryEnd - memoryStart));
  out.set(bytes.subarray(0, afterTypes));
  out.set([2, entry.length, ...entry], afterTypes);
  out.set(bytes.subarray(afterTypes, memoryStart), afterTypes + 2 + entry.length);
  out.set(bytes.subarray(memoryEnd), out.length - (bytes.length - memoryEnd));
  return { module: await WebAssembly.compile(out), initial, maximum };
}
