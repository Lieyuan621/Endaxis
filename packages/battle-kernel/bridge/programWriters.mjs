// 只在构建时读取 Rust 声明，生成顺序写入函数。字段、变体和编号都不在宿主另行维护。
export function programWriters({ records, unions }) {
  const primitives = new Set(['usize', 'u32', 'i32', 'f64', 'bool']);
  const types = new Set([...Object.keys(records), ...Object.keys(unions)]);
  const identifier = value => {
    if (!/^[A-Za-z_]\w*$/.test(value)) throw Error('Invalid layout identifier ' + value);
    return value;
  };
  function write(type, value, path) {
    if (type.startsWith('?')) {
      const inner = write(type.slice(1), value, path);
      return `if (${value} === undefined) out.push(0); else {out.push(1);${inner}}`;
    }
    if (type.startsWith('@')) return write(type.slice(1), value, path);
    if (type.startsWith('[') && type.endsWith(']')) {
      const element = write(type.slice(1, -1), 'item', path);
      return `{const items=${value};out.lengthOf(items,${path});for(const item of items){${element}}}`;
    }
    if (primitives.has(type)) {
      const method = type === 'usize' ? 'u32' : type;
      return `out.${method}(${value},${path});`;
    }
    if (!types.has(type)) throw Error('Unknown program type ' + type);
    return `write${identifier(type)}(out,${value},${path});`;
  }
  const fields = (name, declaration) =>
    Object.entries(declaration)
      .map(([key, type]) => write(type, 'v.' + identifier(key), JSON.stringify(name + '.' + key)))
      .join('\n');
  const writers = [];
  for (const [name, record] of Object.entries(records)) {
    writers.push(`function write${identifier(name)}(out,v,path) {
      if (v == null) throw Error('Missing ' + path);
      ${fields(name, record)}
    }`);
  }
  for (const [name, variants] of Object.entries(unions)) {
    const cases = Object.entries(variants).map(
      ([variant, record], index) =>
        `case ${JSON.stringify(variant)}: out.push(${index});${fields(name + '.' + variant, record)}return;`,
    );
    writers.push(`function write${identifier(name)}(out,v,path) {
      switch(v?.kind) {
        ${cases.join('\n')}
        default: throw Error('Invalid ${name} at ' + path + ': ' + v?.kind);
      }
    }`);
  }
  return writers.join('\n') + '\nexport { writeProgram, writeInputTimeline };\n';
}
