import { describe, expect, it } from 'vitest';
import { DEFINITION_FIELD_WINDOW_ROWS, definitionFieldChildren } from './definitionFieldWindow';

const numeric = { kind: 'number' } as const;
const nextPage = DEFINITION_FIELD_WINDOW_ROWS;

describe('定义字段分页', () => {
  it('保留对象字段的声明顺序和缺省项，只隐藏指定字段', () => {
    const object = definitionFieldChildren(
      { kind: 'object', fields: { b: numeric, hidden: numeric, a: numeric } },
      { a: 1, hidden: 0, extra: true },
      ['hidden'],
    );
    expect(object.count).toBe(2);
    expect(object.page(0)).toEqual([
      { key: 'b', name: 'b', schema: numeric, value: undefined },
      { key: 'a', name: 'a', schema: numeric, value: 1 },
    ]);
  });
  it('字典的数字键仍是字符串，翻页前不读取后页的值', () => {
    let reads = 0;
    const record = Object.fromEntries(
      Array.from({ length: nextPage }, (_, index) => [String(index), index]),
    );
    Object.defineProperty(record, 'tail', {
      enumerable: true,
      get() {
        reads++;
        return 42;
      },
    });
    const fields = definitionFieldChildren({ kind: 'record', value: numeric }, record);
    expect(fields.count).toBe(nextPage + 1);
    expect(fields.page(0)[0]?.key).toBe('0');
    expect(reads).toBe(0);
    expect(fields.page(nextPage)).toEqual([
      { key: 'tail', name: 'tail', schema: numeric, value: 42 },
    ]);
    expect(reads).toBe(1);
  });
  it('数组和元组翻页后仍使用绝对下标、声明和位置标签', () => {
    const values = Array.from({ length: nextPage + 1 }, () => 0);
    const array = definitionFieldChildren({ kind: 'array', element: numeric }, values);
    expect(array.page(nextPage)).toEqual([
      { key: nextPage, name: String(nextPage + 1), schema: numeric, value: 0 },
    ]);
    const tuple = definitionFieldChildren(
      {
        kind: 'tuple',
        minLength: 1,
        elements: values.map(() => numeric),
        semantics: {
          tuple: {
            minLength: 1,
            elements: values.map((_, key) => ({ label: `位置${key}`, semantics: {} })),
          },
        },
      },
      values,
    );
    expect(tuple.page(nextPage)).toEqual([
      { key: nextPage, name: `位置${nextPage}`, schema: numeric, value: 0 },
    ]);
  });
});
