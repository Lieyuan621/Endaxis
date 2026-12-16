import { valueInputExpression, valueInputBlackboardKey } from '../../compiler/compiledGraphData';
import type { CompiledValueInput } from '../../compiler/compiledGraphData.ts';
/** 黑板的读取、赋值与子作用域创建。只操作传入数据，不持有运行实例或隐藏缓存。 */
import type { ActionBlackboardValue } from '../../../../packages/game-data-contract/src/primitives.ts';
import type { ActionValueExpression } from '../../../../packages/game-data-contract/src/conditions';

import { createActionBlackboardState, type ActionBlackboardState } from '../state/foundationState';

export function readActionBlackboard(
  state: ActionBlackboardState,
  key: string,
): ActionBlackboardValue | undefined {
  // 只回退到 entity 的 direct 层，不能递归查找更上层实体板。
  return state.values.has(key) ? state.values.get(key) : state.entity?.values.get(key);
}

function writeValue(state: ActionBlackboardState, key: string, value: ActionBlackboardValue): void {
  state.values.set(key, value);
  state.artsIntensityFactors?.delete(key);
  state.valueCalculations?.delete(key);
}

export function assignActionBlackboard(
  state: ActionBlackboardState,
  values?: Readonly<Record<string, ActionBlackboardValue>>,
): void {
  if (values === undefined) return;
  for (const [key, value] of Object.entries(values)) writeValue(state, key, value);
}

export function dynamicBlackboardTarget(
  state: ActionBlackboardState,
  key: string,
): ActionBlackboardState {
  return key.startsWith('EntityBB_') ? (state.entity ?? state) : state;
}

export function assignDynamicBlackboard(
  state: ActionBlackboardState,
  key: string,
  value: number,
): boolean {
  const target = dynamicBlackboardTarget(state, key);
  const current = target.values.get(key);
  if (typeof current === 'number' && Math.abs(current - value) <= 0.00001) return false;
  writeValue(target, key, value);
  return true;
}

/** 直接写入原生动态目标层，不进行数值近似比较。 */
export function assignDynamicBlackboardUnconditionally(
  state: ActionBlackboardState,
  key: string,
  value: ActionBlackboardValue,
): void {
  writeValue(dynamicBlackboardTarget(state, key), key, value);
}

export function resolveBlackboardOperand(
  operand: CompiledValueInput,
  state: ActionBlackboardState,
): number {
  return resolveActionOperand(operand, key => readActionBlackboard(state, key));
}

/** 共用的缺键与回退规则；读取端口只在本次解析中使用。 */
export function resolveActionOperand(
  operand: CompiledValueInput,
  read: (key: string) => ActionBlackboardValue | undefined,
): number {
  const expression = valueInputExpression(operand);
  return resolveBlackboardExpression(expression, read);
}

/** 已绑定的变量读取只保存键与缺省值，切面无需保存编译节点。 */
export function resolveBlackboardExpression(
  expression: Exclude<ActionValueExpression, { kind: 'valueNode' }>,
  read: (key: string) => ActionBlackboardValue | undefined,
): number {
  if (expression.kind === 'constant') return expression.value;
  // 参数操作数由宏调用宿主在消费前代入；到达这里说明定义越过了校验。
  if (expression.kind === 'parameter')
    throw new Error(`macro parameter '${expression.parameter}' outside a macro call host`);
  const value = read(expression.key);
  if (typeof value === 'number') return value;
  if (expression.fallback !== undefined) return expression.fallback;
  throw new Error(`action blackboard value '${expression.key}' is missing`);
}

/** 复制一层黑板。局部值覆盖定义初值，实体层由调用方决定共享还是复制。 */
export function copyBlackboardLayer(
  source: ActionBlackboardState,
  entity = source.entity,
  defaults?: Readonly<Record<string, ActionBlackboardValue>>,
): ActionBlackboardState {
  const result: ActionBlackboardState = defaults
    ? createActionBlackboardState(defaults, entity)
    : { values: new Map(source.values), entity };
  if (defaults) for (const [key, value] of source.values) result.values.set(key, value);
  if (source.artsIntensityFactors)
    result.artsIntensityFactors = new Map(source.artsIntensityFactors);
  if (source.valueCalculations) result.valueCalculations = new Map(source.valueCalculations);
  return result;
}

export function createLocalBlackboardState(
  parent: ActionBlackboardState,
  initialValues: Readonly<Record<string, ActionBlackboardValue>>,
  inheritDirect: boolean,
  entityInitialValues?: Readonly<Record<string, ActionBlackboardValue>>,
  entityAssignments?: Readonly<Record<string, CompiledValueInput>>,
  resolveOperand: (operand: CompiledValueInput) => number = operand =>
    resolveBlackboardOperand(operand, parent),
): ActionBlackboardState {
  const entity =
    entityInitialValues === undefined && entityAssignments === undefined
      ? parent.entity
      : createActionBlackboardState(entityInitialValues);
  if (entityAssignments && entity) {
    for (const [key, operand] of Object.entries(entityAssignments)) {
      entity.values.set(key, resolveOperand(operand));
      const sourceKey = valueInputBlackboardKey(operand);
      if (sourceKey === undefined) continue;
      const source = parent.values.has(sourceKey) ? parent : parent.entity;
      const factor = source?.artsIntensityFactors?.get(sourceKey);
      if (factor !== undefined) (entity.artsIntensityFactors ??= new Map()).set(key, factor);
      const calculation = source?.valueCalculations?.get(sourceKey);
      if (calculation !== undefined) (entity.valueCalculations ??= new Map()).set(key, calculation);
    }
  }
  return inheritDirect
    ? copyBlackboardLayer(parent, entity, initialValues)
    : createActionBlackboardState(initialValues, entity);
}
