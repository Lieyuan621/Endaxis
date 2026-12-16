/** 只比较文档自有字段，忽略键顺序。缺少字段和显式写入 undefined 仍有区别。 */
export function sameDocumentValue(
  left: unknown,
  right: unknown,
  same: (a: unknown, b: unknown) => boolean = (a, b) => a === b,
): boolean {
  if (same(left, right)) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object')
    return false;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
  } else if (Array.isArray(right)) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameDocumentValue(a[key], b[key], same))
  );
}
