import { isDeepStrictEqual as equal } from 'node:util';

function brief(x) {
  if (x === undefined) return 'undefined';
  return typeof x === 'object' && x !== null
    ? (x.event ?? x.constructor?.name ?? 'object')
    : String(x).slice(0, 200);
}
// 参照模拟与投影分别打包，回执视图的私有分段只能通过公开接口核对。
function comparable(result) {
  if (!result?.receiptHistory) return result;
  return { ...result, receiptHistory: result.receiptHistory.toArray() };
}

export function difference(expected, actual, name = 'result') {
  const a = comparable(expected),
    b = comparable(actual);
  if (equal(a, b)) return;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if ((a instanceof Map && b instanceof Map) || (a instanceof Set && b instanceof Set)) {
      const item = difference([...a], [...b], name);
      if (item) return item;
    }
    const suffix = a.event ? '(' + a.event + '@' + a.frame + ')' : '';
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const path = name + suffix + '.' + k;
      if (!Object.hasOwn(a, k) || !Object.hasOwn(b, k))
        return (
          path +
          ' ' +
          (Object.hasOwn(a, k) ? brief(a[k]) : 'missing') +
          ' != ' +
          (Object.hasOwn(b, k) ? brief(b[k]) : 'missing')
        );
      if (!equal(a[k], b[k])) return difference(a[k], b[k], path);
    }
  }
  return name + ' ' + brief(a) + ' != ' + brief(b);
}
export class Difference extends Error {
  name = 'Difference';
}
export function exact(a, b, where = 'result') {
  const err = difference(a, b, where);
  if (err) throw new Difference(err);
}
