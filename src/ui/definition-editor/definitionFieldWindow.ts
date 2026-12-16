import type { InjectionKey } from 'vue';
import type { DefinitionFieldSchema } from './fieldSchema';

export const DEFINITION_FIELD_WINDOW_DEPTH = 8;
export const DEFINITION_FIELD_WINDOW_ROWS = 50;
export interface DefinitionFieldFocus {
  readonly path: readonly (string | number)[];
  readonly schema: DefinitionFieldSchema;
  readonly name: string;
  readonly editable: boolean;
  readonly referenceKind?: string;
}
export const definitionFieldWindowKey: InjectionKey<{
  focus: (target: DefinitionFieldFocus) => void;
}> = Symbol('definitionFieldWindow');

/** 对象按声明顺序，字典按实际键分页。数组与元组用绝对下标定位，翻页不改变编辑路径。 */
export function definitionFieldChildren(
  shape: DefinitionFieldSchema,
  value: unknown,
  hidden?: readonly string[],
) {
  if (shape.kind === 'object' || shape.kind === 'record') {
    const record =
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    const keys =
      shape.kind === 'object'
        ? Object.keys(shape.fields).filter(key => !hidden?.includes(key))
        : Object.keys(record);
    return {
      count: keys.length,
      page: (start: number) =>
        keys.slice(start, start + DEFINITION_FIELD_WINDOW_ROWS).map(key => ({
          key,
          name: key,
          value: record[key],
          schema: shape.kind === 'object' ? shape.fields[key] : shape.value,
        })),
    };
  }
  const items: readonly unknown[] =
    (shape.kind === 'array' || shape.kind === 'tuple') && Array.isArray(value) ? value : [];
  const tuple = shape.kind === 'tuple' ? shape : undefined;
  return {
    count: items.length,
    page: (start: number) =>
      items.slice(start, start + DEFINITION_FIELD_WINDOW_ROWS).map((value, offset) => {
        const key = start + offset;
        return {
          key,
          name: tuple?.semantics?.tuple?.elements[key]?.label ?? String(key + 1),
          value,
          schema: shape.kind === 'array' ? shape.element : tuple?.elements[key],
        };
      }),
  };
}
