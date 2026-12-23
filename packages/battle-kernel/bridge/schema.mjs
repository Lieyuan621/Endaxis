// 字段和编号由 Rust 内核声明，构建时一并导出。
import { enums } from '../compiled/layout.mjs';
export { ABI, enums } from '../compiled/layout.mjs';
export const values = Object.fromEntries(
  Object.entries(enums).map(([name, list]) => [
    name,
    Object.fromEntries(list.map((key, i) => [key, i + 1])),
  ]),
);
export const tag = (type, id) => {
  const v = values[type]?.[id];
  if (typeof v !== 'number') throw Error('Unknown ' + type + ' ' + id);
  return v;
};
