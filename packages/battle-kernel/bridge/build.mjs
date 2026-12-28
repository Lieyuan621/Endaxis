import fs from 'node:fs';
import path from 'node:path';
import { runRust, wasmSysroot, wasmTarget } from '../toolchain.mjs';
import { checkContract } from './contract.mjs';
import { programWriters } from './programWriters.mjs';
import { battleStackBytes, compileSharedBattleModule } from './sharedModule.mjs';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'compiled');
fs.mkdirSync(out, { recursive: true });
// 复用 Cargo 缓存时保留产物时间戳，避免触发运行中编辑器的热更新。
function publish(file, content) {
  if (fs.existsSync(file) && fs.readFileSync(file).equals(Buffer.from(content))) return;
  const temporary = file + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temporary, content);
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
const audit = process.argv.includes('--coverage');
const file = root + '/compiled/' + (audit ? 'audit' : 'battle') + '.wasm';
// Panic 位置信息使用相对源文件名，使不同工作目录的产物能逐字节比较。
const sysroot = wasmSysroot();
const flags =
  process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ?? process.env.RUSTFLAGS?.match(/\S+/g) ?? [];
const messages = runRust(
  'cargo',
  [
    'build',
    '--lib',
    '--locked',
    '--release',
    '--target',
    wasmTarget,
    '--message-format',
    'json-render-diagnostics',
    ...(audit ? ['--features', 'coverage'] : []),
  ],
  {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
    env: {
      ...process.env,
      CARGO_ENCODED_RUSTFLAGS: [
        ...flags,
        '--remap-path-prefix',
        sysroot + '=/rust',
        '--remap-path-prefix',
        root + '=.',
        '-C',
        'link-arg=-zstack-size=' + battleStackBytes,
      ].join('\x1f'),
    },
  },
);
const artifact = messages
  .trim()
  .split(/\r?\n/)
  .map(line => JSON.parse(line))
  .find(
    message => message.reason === 'compiler-artifact' && message.target.name === 'endaxis_battle',
  );
const wasm = artifact?.filenames.find(name => name.endsWith('.wasm'));
if (!wasm) throw Error('Missing battle Wasm artifact');
const bin = fs.readFileSync(wasm);
const mod = new WebAssembly.Module(bin);
if (WebAssembly.Module.imports(mod).length) throw Error('Battle kernel must not import the host');
// 发布前确认同一产物可供双实例交接，避免工具链变化导致浏览器静默退回独立实例。
await compileSharedBattleModule(bin);
// 只在构建时读取布局。运行中的 Wasm 既不处理 JSON，也不请求宿主对象。
const [section] = WebAssembly.Module.customSections(mod, 'endaxis.layout');
if (!section) throw Error('Missing battle program layout');
const kernel = new WebAssembly.Instance(mod).exports;
if (typeof kernel.abi !== 'function') throw Error('Missing battle ABI');
// 覆盖率构建多导出 visits，不属于正式会话接口。
const entrypoints = {};
for (const [name, value] of Object.entries(kernel)) {
  if (typeof value === 'function' && name !== 'visits') entrypoints[name] = value.length;
}
const layout = {
  records: {},
  unions: {},
  enums: {},
  constants: {},
  ABI: kernel.abi() >>> 0,
  entrypoints,
};
function fieldType(ty) {
  const text = ty.replaceAll(/\s+/g, '');
  if (text.startsWith('Option<')) return '?' + fieldType(text.slice(7, -1));
  if (text.startsWith('Vec<')) return '[' + fieldType(text.slice(4, -1)) + ']';
  if (text.startsWith('Box<')) return '@' + fieldType(text.slice(4, -1));
  return text;
}
const fields = items => Object.fromEntries(items.map(([k, v]) => [k, fieldType(v)]));
for (const row of new TextDecoder().decode(section).trim().split('\n')) {
  const [kind, name, ...items] = JSON.parse(row);
  switch (kind) {
    case 'record':
      layout.records[name] = fields(items);
      break;
    case 'union':
      layout.unions[name] = Object.fromEntries(items.map(([k, ...args]) => [k, fields(args)]));
      break;
    case 'table':
      layout.enums[name] = items;
      break;
    case 'constants':
      layout.constants[name] = Object.fromEntries(items.map(([k, v]) => [k, Number(v)]));
      break;
    default:
      throw Error('Invalid layout entry ' + kind);
  }
}
checkContract(layout);
publish(path.join(out, 'writers.mjs'), programWriters(layout));
const [summaryLayout] = WebAssembly.Module.customSections(mod, 'endaxis.summary');
if (!summaryLayout) throw Error('Missing summary layout');
const summaryRows = new TextDecoder()
  .decode(summaryLayout)
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
layout.summaryRecords = Object.fromEntries(
  summaryRows.map(([name, ...items]) => [name, fields(items)]),
);
// 编译固定偏移读取器。运行时只按回执编号分派，不逐个字段查表。
function eventReader([name, ...fields]) {
  const keys = new Set();
  let size = 0,
    variable = false;
  const properties = fields.map(([key, ty]) => {
    if (!/^[A-Za-z_]\w*$/.test(key) || keys.has(key) || variable)
      throw Error('Invalid event field ' + name + '.' + key);
    keys.add(key);
    const type = ty.replaceAll(/\s+/g, '');
    const start = 'i+' + size;
    let value;
    const array = type.match(/^\[f64;(\d+)\]$/);
    if (type === 'Producer') {
      value = 'producer(words[' + start + '],words[' + start + '+1])';
      size += 2;
    } else if (array) {
      size += Number(array[1]);
      value = 'words.subarray(' + start + ',i+' + size + ')';
    } else if (type === 'Vec<usize>') {
      variable = true;
      size++;
      value = 'words.subarray(i+' + size + ',i+length)';
    } else {
      if (!['f64', 'f32', 'u8', 'u32', 'i32', 'usize', 'bool'].includes(type))
        throw Error('Unsupported event field ' + ty);
      size++;
      value = 'words[' + start + ']' + (type === 'bool' ? '!==0' : '');
    }
    return key + ':' + value;
  });
  return (
    '{name:' +
    JSON.stringify(name) +
    ',size:' +
    size +
    ',variable:' +
    variable +
    ',read:(words,i,length)=>({' +
    properties.join(',') +
    '})}'
  );
}
const [eventLayout] = WebAssembly.Module.customSections(mod, 'endaxis.events');
if (!eventLayout) throw Error('Missing receipt layout');
const eventRows = new TextDecoder()
  .decode(eventLayout)
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
publish(
  path.join(out, 'events.mjs'),
  'export function createReaders(producer){return [\n' +
    eventRows.map(eventReader).join(',\n') +
    '\n];}\n',
);

publish(
  path.join(out, 'layout.mjs'),
  ['ABI', 'entrypoints', 'enums', 'constants', 'summaryRecords']
    .map(key => 'export const ' + key + '=' + JSON.stringify(layout[key]) + ';\n')
    .join(''),
);
publish(file, bin);
console.log(path.basename(file), bin.length, 'bytes, no imports, ABI', layout.ABI);
