import type { ActionGraphDefinition } from '../../../packages/game-data-contract/src/actionGraph';
import { hasSemanticAlias } from '../../core/editor/fieldSemantics.ts';
import {
  isEmptyGraphSequence,
  type GraphContainerBoundaries,
} from '../field-editor/graphSequenceContainerSchema';
import { selectDefinitionSchema } from '../../core/editor/selectDefinitionSchema.ts';
import {
  assertTimeScaleCurveValue,
  timeScaleCurveBoundaryValues,
} from '../field-editor/timeScaleCurveValue.ts';
import {
  isReadonlyDefinitionSlot,
  isProtectedDefinitionIdentity,
} from '../field-editor/structuredValueSchema.ts';
import type { DefinitionFieldSchema, DefinitionSchemaReferences } from './fieldSchema';
import {
  assertFiniteFieldValue,
  createFieldTraversalWork,
  type FieldTraversalWork,
  resolveDefinitionSchema,
  EMPTY_SCHEMA_REFERENCES,
  FIELD_VALUE_DEPTH_LIMIT,
} from '../../core/editor/resolveDefinitionSchema.ts';

export { isProtectedDefinitionIdentity } from '../field-editor/structuredValueSchema.ts';

/** 空图只建立资源边界；执行节点和连线由图编辑器添加。 */
export function emptyDefinitionActionGraph() {
  return { main: { nodes: {} }, macros: {} };
}

function isEmptyDefinitionActionGraph(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const graph = value as Record<string, unknown>;
  if (
    Object.keys(graph).length !== 2 ||
    !graph.main ||
    !graph.macros ||
    typeof graph.main !== 'object'
  )
    return false;
  const main = graph.main as Record<string, unknown>;
  return (
    Object.keys(main).length === 1 &&
    main.nodes !== null &&
    typeof main.nodes === 'object' &&
    !Array.isArray(main.nodes) &&
    Object.keys(main.nodes).length === 0 &&
    typeof graph.macros === 'object' &&
    !Array.isArray(graph.macros) &&
    Object.keys(graph.macros).length === 0
  );
}

/** 只允许契约描述过的字段编辑；未知形状保持只读，不能靠样本值猜类型。 */
export function fieldSchemaForValue(
  declared: DefinitionFieldSchema | undefined,
  value: unknown,
  _key?: string,
  references: DefinitionSchemaReferences = declared?.references ?? EMPTY_SCHEMA_REFERENCES,
): DefinitionFieldSchema {
  assertFiniteFieldValue(value);
  return selectDefinitionSchema(declared, value, references);
}

/** A branch switch removes incompatible declared slots but preserves undeclared extensions. */
export function preserveDefinitionExtensions(
  schema: DefinitionFieldSchema,
  previous: unknown,
  next: unknown,
  references: DefinitionSchemaReferences = schema.references ?? EMPTY_SCHEMA_REFERENCES,
): unknown {
  assertFiniteFieldValue(previous);
  assertFiniteFieldValue(next);
  schema = resolveDefinitionSchema(schema, references);
  if (
    schema.kind !== 'union' ||
    !previous ||
    typeof previous !== 'object' ||
    Array.isArray(previous) ||
    !next ||
    typeof next !== 'object' ||
    Array.isArray(next)
  )
    return next;
  const known = new Set(
    schema.variants
      .map(variant => resolveDefinitionSchema(variant, references))
      .flatMap(variant => (variant.kind === 'object' ? Object.keys(variant.fields) : [])),
  );
  return {
    ...Object.fromEntries(Object.entries(previous).filter(([key]) => !known.has(key))),
    ...next,
  };
}

export type DefinitionEditingContext = 'definition' | 'value';

const RECURSIVE_DEFAULT = Symbol('recursive default');

export function editableDefault(
  schema: DefinitionFieldSchema,
  references: DefinitionSchemaReferences = schema.references ?? EMPTY_SCHEMA_REFERENCES,
): unknown {
  const value = defaultValue(schema, references, new Set(), false);
  return value === RECURSIVE_DEFAULT ? undefined : value;
}

function defaultValue(
  declared: DefinitionFieldSchema,
  references: DefinitionSchemaReferences,
  ancestors: ReadonlySet<DefinitionFieldSchema>,
  draft: boolean,
  graphBoundaries?: GraphContainerBoundaries,
): unknown {
  const schema = resolveDefinitionSchema(declared, references);
  if (ancestors.has(schema) || ancestors.size >= FIELD_VALUE_DEPTH_LIMIT) return RECURSIVE_DEFAULT;
  const nested = new Set(ancestors).add(schema);
  if (graphBoundaries?.sequences.has(schema)) return { $sequence: null };
  switch (schema.kind) {
    case 'null':
      return null;
    case 'enum':
      return schema.options.length === 1 ? schema.options[0] : undefined;
    case 'array':
      return [];
    case 'record':
      return {};
    case 'tuple': {
      const values = schema.elements
        .slice(0, schema.minLength)
        .map(child => defaultValue(child, references, nested, draft, graphBoundaries));
      if (values.includes(RECURSIVE_DEFAULT)) return RECURSIVE_DEFAULT;
      return !draft && values.some(value => value === undefined) ? undefined : values;
    }
    case 'object': {
      const values: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(schema.fields)) {
        if (child.optional) continue;
        const initial = defaultValue(child, references, nested, draft, graphBoundaries);
        if (initial === RECURSIVE_DEFAULT) return RECURSIVE_DEFAULT;
        if (initial === undefined) {
          if (!draft) return undefined;
        } else values[key] = initial;
      }
      return values;
    }
    default:
      return undefined;
  }
}

/** Required recursive children stay unselected; optional/empty containers terminate. */
export function createDefinitionValueDraft(
  schema: DefinitionFieldSchema,
  references: DefinitionSchemaReferences = schema.references ?? EMPTY_SCHEMA_REFERENCES,
  graphBoundaries?: GraphContainerBoundaries,
): unknown {
  const value = defaultValue(schema, references, new Set(), true, graphBoundaries);
  return value === RECURSIVE_DEFAULT ? undefined : value;
}

/** 使用正式字段写入边界检查临时表单，未完成或不允许创建的结构不会进入资产历史。 */
export function isCompleteDefinitionValue(
  schema: DefinitionFieldSchema,
  value: unknown,
  context: DefinitionEditingContext = 'definition',
  references: DefinitionSchemaReferences = schema.references ?? EMPTY_SCHEMA_REFERENCES,
): boolean {
  try {
    assertEditableDefinitionField(
      { kind: 'object', fields: { value: schema } },
      {},
      ['value'],
      value,
      context,
      references,
    );
    return value !== undefined;
  } catch {
    return false;
  }
}

export function fieldValueAt(root: unknown, path: readonly (string | number)[]): unknown {
  if (path.length > FIELD_VALUE_DEPTH_LIMIT)
    throw new Error('field path traversal budget exceeded');
  return path.reduce<unknown>(
    (value, key) =>
      value && typeof value === 'object'
        ? (value as Record<string | number, unknown>)[key]
        : undefined,
    root,
  );
}

/** UI 和命令共用的字段边界；事件伪造也不能修改身份或未知结构。 */
export function assertEditableDefinitionField(
  declared: DefinitionFieldSchema,
  root: unknown,
  path: readonly (string | number)[],
  next: unknown,
  context: DefinitionEditingContext = 'definition',
  references: DefinitionSchemaReferences = declared.references ?? EMPTY_SCHEMA_REFERENCES,
  resourceGraph?: ActionGraphDefinition,
): void {
  const work = createFieldTraversalWork();
  assertFiniteFieldValue(root);
  assertFiniteFieldValue(next);
  if (path.length > FIELD_VALUE_DEPTH_LIMIT)
    throw new Error('field path traversal budget exceeded');
  if (!path.length) throw new Error('cannot replace an entire definition from a field control');
  let schema = declared;
  let value = root;
  for (const [index, key] of path.entries()) {
    const declaredScope = resolveDefinitionSchema(schema, references);
    if (hasSemanticAlias(declaredScope.semantics, 'ActionValueOperand'))
      throw new Error('numeric operands require their graph input controls');
    if (isGraphInputReference(value))
      throw new Error('graph input references require their graph connection controls');
    schema = selectDefinitionSchema(schema, value, references, work);
    if (schema.kind === 'object') {
      if (typeof key !== 'string' || !Object.hasOwn(schema.fields, key))
        throw new Error(`unknown definition field '${String(key)}'`);
      if (context === 'definition' && isProtectedDefinitionIdentity(key, index === 0))
        throw new Error(`definition identity '${key}' is read-only`);
      if (
        context === 'definition' &&
        isReadonlyDefinitionSlot(schema.fields[key]!) &&
        !Object.is(fieldValueAt(root, path), next)
      )
        throw new Error('this field cannot be changed in a field control');
      schema = schema.fields[key]!;
      value =
        value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
    } else if (schema.kind === 'record') {
      if (typeof key !== 'string' || !key.trim()) throw new Error('record key must not be empty');
      schema = schema.value;
      value =
        value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
    } else if (schema.kind === 'tuple' || schema.kind === 'array') {
      if (
        typeof key !== 'number' ||
        !Number.isInteger(key) ||
        !Array.isArray(value) ||
        key < 0 ||
        key >= value.length ||
        (schema.kind === 'tuple' && !schema.elements[key])
      )
        throw new Error(
          schema.kind === 'tuple' ? 'tuple slot does not exist' : 'array item does not exist',
        );
      schema = schema.kind === 'tuple' ? schema.elements[key]! : schema.element;
      value = value[key];
    } else throw new Error(`field path crosses unsupported value at ${index}`);
  }
  const targetSchema = resolveDefinitionSchema(schema, references);
  if (targetSchema.kind === 'condition' && resourceGraph) {
    if (next === undefined && targetSchema.optional) return;
    if (!next || typeof next !== 'object' || !('kind' in next))
      throw new Error('expected a condition input');
    if (next.kind === 'constant' && 'value' in next && typeof next.value === 'boolean') return;
    if (
      next.kind === 'conditionNode' &&
      'nodeId' in next &&
      typeof next.nodeId === 'string' &&
      resourceGraph.dataNodes?.[next.nodeId]?.type === 'boolean'
    )
      return;
    throw new Error('condition input must reference a boolean node in its resource main graph');
  }
  assertValue(schema, value, next, { context, references, work });
}

export function assertEditableValue(
  schema: DefinitionFieldSchema,
  previous: unknown,
  next: unknown,
  context: DefinitionEditingContext = 'definition',
  references: DefinitionSchemaReferences = schema.references ?? EMPTY_SCHEMA_REFERENCES,
  graphOperands?: ReadonlySet<DefinitionFieldSchema>,
  graphBoundaries?: GraphContainerBoundaries,
): void {
  assertFiniteFieldValue(previous);
  assertFiniteFieldValue(next);
  assertValue(schema, previous, next, {
    context,
    references,
    work: createFieldTraversalWork(),
    graphOperands,
    graphBoundaries,
  });
}

interface FieldChecks {
  readonly context: DefinitionEditingContext;
  readonly references: DefinitionSchemaReferences;
  readonly work: FieldTraversalWork;
  readonly graphOperands?: ReadonlySet<DefinitionFieldSchema>;
  readonly graphBoundaries?: GraphContainerBoundaries;
}

function assertValue(
  schema: DefinitionFieldSchema,
  previous: unknown,
  next: unknown,
  checks: FieldChecks,
) {
  const { context, references, work, graphOperands, graphBoundaries } = checks;
  work.visit();
  schema = resolveDefinitionSchema(schema, references);
  if (previous !== undefined && Object.is(previous, next)) return;
  if (graphBoundaries?.sequences.has(schema)) {
    if ((previous === undefined || isEmptyGraphSequence(previous)) && isEmptyGraphSequence(next))
      return;
    throw new Error('execution references require their graph connection controls');
  }
  if (graphBoundaries?.conditions.has(schema)) {
    if (previous === undefined && next === undefined && schema.optional) return;
    throw new Error('graph conditions require their graph input controls');
  }
  if (hasSemanticAlias(schema.semantics, 'ActionValueOperand') && !graphOperands?.has(schema))
    throw new Error('numeric operands require their graph input controls');
  if ([previous, next].some(isGraphInputReference))
    throw new Error('graph input references require their graph connection controls');
  if (
    previous !== undefined &&
    schema.kind === 'union' &&
    selectDefinitionSchema(schema, previous, references, work).kind === 'opaque'
  )
    throw new Error('unmatched or ambiguous value cannot be changed in a field control');
  if (next === undefined && schema.optional) {
    assertNoBoundaryRemoval(schema, previous, checks);
    return;
  }
  const shape = selectDefinitionSchema(schema, next, references, work);
  switch (shape.kind) {
    case 'timeScaleCurve':
      assertTimeScaleCurveValue(previous, next);
      return;
    case 'null':
      if (next !== null) throw new Error('expected null');
      return;
    case 'number':
      if (typeof next !== 'number' || !Number.isFinite(next))
        throw new Error('expected a finite number');
      return;
    case 'string':
      if (typeof next !== 'string') throw new Error('expected text');
      return;
    case 'boolean':
      if (typeof next !== 'boolean') throw new Error('expected true or false');
      return;
    case 'enum':
      if (!shape.options.includes(next as string | number | boolean))
        throw new Error('expected a listed choice');
      return;
    case 'tuple':
      if (
        !Array.isArray(next) ||
        next.length < shape.minLength ||
        next.length > shape.elements.length
      )
        throw new Error('expected fixed tuple slots');

      for (let i = next.length; Array.isArray(previous) && i < previous.length; i++)
        assertNoBoundaryRemoval(shape.elements[i]!, previous[i], checks);
      next.forEach((entry, index) =>
        assertValue(
          shape.elements[index]!,
          Array.isArray(previous) ? previous[index] : undefined,
          entry,
          checks,
        ),
      );
      return;
    case 'array':
      if (!Array.isArray(next)) throw new Error('expected a list');
      assertRows(shape.element, Array.isArray(previous) ? previous : [], next, checks);
      return;
    case 'record':
    case 'object': {
      if (next === null || typeof next !== 'object' || Array.isArray(next))
        throw new Error(shape.kind === 'record' ? 'expected keyed entries' : 'expected an object');
      const entries = Object.entries(next);
      const before =
        previous && typeof previous === 'object' && !Array.isArray(previous)
          ? (previous as Record<string, unknown>)
          : {};
      if (shape.kind === 'object') {
        for (const [key, child] of Object.entries(shape.fields)) {
          if (!child.optional && !Object.hasOwn(next, key))
            throw new Error(`missing required field '${key}'`);
        }
      }
      const previousShape = selectDefinitionSchema(schema, previous, references, work);
      for (const [key, old] of Object.entries(before)) {
        if (Object.hasOwn(next, key)) continue;
        const child =
          previousShape.kind === 'object'
            ? previousShape.fields[key]
            : previousShape.kind === 'record'
              ? previousShape.value
              : undefined;
        if (!child) throw new Error(`unknown definition field '${key}' must be preserved`);
        assertNoBoundaryRemoval(child, old, checks);
      }
      for (const [key, entry] of entries) {
        if (shape.kind === 'object' && !Object.hasOwn(shape.fields, key)) {
          if (!Object.hasOwn(before, key) || !Object.is(before[key], entry))
            throw new Error(`unknown definition field '${key}' must be preserved`);
          continue;
        }
        // 技能定义的 skillId 是身份；其他结构上的同名字段仍可能是可更换的技能引用。
        const skillIdentity =
          key === 'skillId' &&
          Object.hasOwn(next, 'actionGraph') &&
          Object.hasOwn(before, 'actionGraph');
        if (
          shape.kind === 'object' &&
          context === 'definition' &&
          (['slug', 'key', 'gameId'].includes(key) || skillIdentity)
        ) {
          if (!Object.hasOwn(before, key) || !Object.is(before[key], entry))
            throw new Error(`definition identity '${key}' is read-only`);
          continue;
        }
        if (
          shape.kind === 'object' &&
          context === 'definition' &&
          isReadonlyDefinitionSlot(shape.fields[key]!) &&
          !Object.is(before[key], entry)
        )
          throw new Error('this field cannot be changed in a field control');
        assertValue(
          shape.kind === 'object' ? shape.fields[key]! : shape.value,
          before[key],
          entry,
          checks,
        );
      }
      return;
    }
    case 'condition':
    case 'opaque':
    case 'union':
    case 'graph':
      if (
        shape.kind === 'graph' &&
        context === 'definition' &&
        previous === undefined &&
        schema.optional &&
        isEmptyDefinitionActionGraph(next)
      )
        return;
      if (Object.is(previous, next)) return;
      throw new Error('this field cannot be changed in a field control');
  }
}

/** 重排时优先按原值匹配。旧行只允许使用一次，含连线的行还必须保留每个引用的出现次数。 */
function assertRows(
  element: DefinitionFieldSchema,
  before: readonly unknown[],
  next: readonly unknown[],
  checks: FieldChecks,
) {
  const { work, graphBoundaries } = checks;
  const identities = new Map<unknown, number>();
  const negativeZero = Symbol();
  function identity(value: unknown) {
    work.visit();
    const key = Object.is(value, -0) ? negativeZero : value;
    if (!identities.has(key)) identities.set(key, identities.size);
    return identities.get(key)!;
  }
  // 此处只对本次检查中的身份编号排序，保留重复项，不比较对象内容。
  const signature = (values: readonly unknown[]) =>
    values
      .map(identity)
      .sort((a, b) => a - b)
      .join(',');
  const inspect = (value: unknown) => boundaryValues(element, value, checks);
  const oldTokens = Array.from(before, inspect);
  const newTokens = Array.from(next, inspect);
  if (signature(oldTokens.flat()) !== signature(newTokens.flat()))
    throw new Error('this field cannot be changed in a field control');

  const rowGroup = (row: unknown, tokens: unknown[]) => {
    if (tokens.length) return 'protected:' + signature(tokens);
    if (graphBoundaries)
      return 'inputs:' + signature(graphRowValues(element, row, checks, graphBoundaries));
    return '';
  };
  const rows = new Map<string | number, Set<number>>();
  function register(key: string | number, index: number) {
    let indices = rows.get(key);
    if (!indices) {
      indices = new Set();
      rows.set(key, indices);
    }
    indices.add(index);
    return indices;
  }
  const available = Array.from(before, (value, i) => ({
    direct: register(identity(value), i),
    group: register(rowGroup(value, oldTokens[i]!), i),
  }));
  for (const [index, entry] of next.entries()) {
    let match = rows.get(identity(entry))?.values().next().value;
    if (match === undefined) {
      const tokens = newTokens[index]!;
      const group = rowGroup(entry, tokens);
      const candidates = rows.get(group);
      if (group && candidates?.size === 1) match = candidates.values().next().value;
      else if (tokens.length) throw new Error('ambiguous protected list item');
      else if (group ? candidates?.has(index) : available[index]?.direct.has(index)) match = index;
    }
    if (match !== undefined) {
      available[match]!.direct.delete(match);
      available[match]!.group.delete(match);
    }
    assertValue(element, match === undefined ? undefined : before[match], entry, checks);
  }
}

function visitChildren(
  shape: DefinitionFieldSchema,
  value: object,
  visit: (schema: DefinitionFieldSchema, entry: unknown) => void,
) {
  if (shape.kind === 'object') {
    for (const [key, child] of Object.entries(shape.fields))
      visit(child, (value as Record<string, unknown>)[key]);
  } else if (shape.kind === 'record') {
    for (const entry of Object.values(value)) visit(shape.value, entry);
  } else if (Array.isArray(value)) {
    if (shape.kind === 'array') value.forEach(entry => visit(shape.element, entry));
    if (shape.kind === 'tuple')
      value.forEach((entry, index) => visit(shape.elements[index]!, entry));
  }
}

/** 删除可选容器时，一次检查整个旧值的连接，再按声明查找受保护字段。 */
function assertNoBoundaryRemoval(
  schema: DefinitionFieldSchema,
  previous: unknown,
  checks: FieldChecks,
) {
  const { references, work, graphBoundaries } = checks;
  if (previous === undefined) return;
  if (
    graphBoundaries?.sequences.has(resolveDefinitionSchema(schema, references)) &&
    isEmptyGraphSequence(previous)
  )
    return;
  if (containsOpaqueGraphBoundary(previous, work))
    throw new Error('this field cannot be changed in a field control');
  visit(schema, previous);
  function visit(declared: DefinitionFieldSchema, value: unknown) {
    work.visit();
    if (value === undefined) return;
    const resolved = resolveDefinitionSchema(declared, references);
    if (graphBoundaries?.conditions.has(resolved)) return;
    const shape = selectDefinitionSchema(resolved, value, references, work);
    if (['graph', 'opaque', 'condition'].includes(shape.kind))
      throw new Error('this field cannot be changed in a field control');
    if (value && typeof value === 'object') visitChildren(shape, value, visit);
  }
}
function boundaryValues(
  schema: DefinitionFieldSchema,
  value: unknown,
  checks: FieldChecks,
): unknown[] {
  const { references, work, graphBoundaries } = checks;
  const found: unknown[] = [];
  visit(schema, value);
  return found;
  function visit(declared: DefinitionFieldSchema, current: unknown): void {
    work.visit();
    if (current === undefined) return;
    const resolved = resolveDefinitionSchema(declared, references);
    if (graphBoundaries?.sequences.has(resolved)) {
      if (!isEmptyGraphSequence(current)) found.push(current);
      return;
    }
    if (graphBoundaries?.conditions.has(resolved)) {
      found.push(...graphConditionBoundaries(current, work));
      return;
    }
    if (isGraphInputReference(current)) {
      found.push(current);
      return;
    }
    const shape = selectDefinitionSchema(resolved, current, references, work);
    if (shape.kind === 'timeScaleCurve') {
      found.push(...timeScaleCurveBoundaryValues(current));
      return;
    }
    if (['graph', 'opaque', 'condition'].includes(shape.kind)) {
      found.push(current);
      return;
    }
    if (!current || typeof current !== 'object') return;
    visitChildren(shape, current, visit);
    if (shape.kind === 'object') {
      for (const [key, child] of Object.entries(current))
        if (!Object.hasOwn(shape.fields, key) && containsOpaqueGraphBoundary(child, work))
          found.push(child);
    }
  }
}

function graphRowValues(
  schema: DefinitionFieldSchema,
  value: unknown,
  checks: FieldChecks,
  boundaries: GraphContainerBoundaries,
): unknown[] {
  const { work, references } = checks;
  work.visit();
  schema = resolveDefinitionSchema(schema, references);
  if (boundaries.conditions.has(schema) || boundaries.sequences.has(schema))
    return value === undefined ? [] : [value];
  if (schema.kind === 'object' && value && typeof value === 'object')
    return Object.entries(schema.fields).flatMap(([key, child]) =>
      graphRowValues(child, (value as Record<string, unknown>)[key], checks, boundaries),
    );
  return [];
}

/** 行表单不展开条件节点；删除或重排行时保留已连接的输入，常量不占用连线。 */
function graphConditionBoundaries(value: unknown, work: FieldTraversalWork): unknown[] {
  work.visit();
  if (!value || typeof value !== 'object') return [];
  if (isGraphBoundary(value)) return [value];
  return Object.values(value).flatMap(child => graphConditionBoundaries(child, work));
}
function isGraphBoundary(value: object): boolean {
  return (
    isGraphInputReference(value) ||
    Object.hasOwn(value, '$sequence') ||
    Object.hasOwn(value, 'actionGraph')
  );
}
function containsOpaqueGraphBoundary(value: unknown, work: FieldTraversalWork): boolean {
  work.visit();
  if (!value || typeof value !== 'object') return false;
  return (
    isGraphBoundary(value) ||
    Object.values(value).some(child => containsOpaqueGraphBoundary(child, work))
  );
}

function isGraphInputReference(value: unknown): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    ['valueNode', 'conditionNode', 'stringNode'].includes(
      String((value as Record<string, unknown>).kind),
    ) &&
    Object.hasOwn(value, 'nodeId')
  );
}
