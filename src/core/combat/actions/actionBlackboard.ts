import type { ActionBlackboardValue } from '../../../../packages/game-data-contract/src/primitives.ts';
import {
  stringInputExpression,
  valueInputBlackboardKey,
  type CompiledStringInput,
  type CompiledValueInput,
} from '../../compiler/compiledGraphData';
import type { ActionValueCalculation, ArtsIntensityFactor } from '../state/foundationState';
/**
 * 将现有黑板对象调用接到纯数据黑板算法。共享实体板在数据中保持同一引用。
 * 此绑定不提供整场恢复入口；对象身份缓存仍需随技能宿主迁移。
 */
export { type ActionBlackboardValue } from '../../../../packages/game-data-contract/src/primitives.ts';

import { createActionBlackboardState, type ActionBlackboardState } from '../state/foundationState';
import {
  copyBlackboardLayer,
  dynamicBlackboardTarget,
  assignActionBlackboard,
  assignDynamicBlackboard,
  assignDynamicBlackboardUnconditionally,
  createLocalBlackboardState,
  readActionBlackboard,
  resolveActionOperand,
} from './actionBlackboardExecution';

/** 技能 direct 层与共享 entity 层的现有对象绑定。 */
export class ActionBlackboard {
  #state: ActionBlackboardState;
  #observeRead: ((key: string, value: ActionBlackboardValue | undefined) => void) | undefined;

  /** 诊断只观察真实读取；作用于本对象和当前同步调用，退出后恢复，不进入保存状态。 */
  observeReads<T>(
    observer: (key: string, value: ActionBlackboardValue | undefined) => void,
    execute: () => T,
  ): T {
    const previous = this.#observeRead;
    this.#observeRead = observer;
    try {
      return execute();
    } finally {
      this.#observeRead = previous;
    }
  }
  /** 仅供未迁移的宿主接线使用；正式执行器直接接收步进数据，不持有此对象。 */
  get runtimeState(): ActionBlackboardState {
    return this.#state;
  }

  /** 为恢复后的数据重新建立对象接线，不执行赋值或游戏动作。 */
  static bindRuntimeState(state: ActionBlackboardState): ActionBlackboard {
    return ActionBlackboard.#bind(state);
  }
  constructor(
    values?: Readonly<Record<string, ActionBlackboardValue>>,
    entityBlackboard?: ActionBlackboard,
  ) {
    this.#state = createActionBlackboardState(
      values,
      entityBlackboard === undefined ? undefined : entityBlackboard.#state,
    );
  }
  assign(
    values?: Readonly<Record<string, ActionBlackboardValue>>,
    factors?: Readonly<Record<string, ArtsIntensityFactor>>,
    calculations?: Readonly<Record<string, ActionValueCalculation>>,
  ): void {
    assignActionBlackboard(this.#state, values);
    if (factors)
      for (const [key, factor] of Object.entries(factors)) {
        if (Number.isFinite(factor.multiplier) && factor.multiplier > 0)
          (this.#state.artsIntensityFactors ??= new Map()).set(key, factor);
      }
    if (calculations)
      for (const [key, calculation] of Object.entries(calculations))
        (this.#state.valueCalculations ??= new Map()).set(key, limitValueCalculation(calculation));
  }
  getValueCalculation(key: string): ActionValueCalculation | undefined {
    return (this.#state.values.has(key) ? this.#state : this.#state.entity)?.valueCalculations?.get(
      key,
    );
  }
  setValueCalculation(key: string, calculation: ActionValueCalculation | undefined): void {
    const state = dynamicBlackboardTarget(this.#state, key);
    if (calculation === undefined) state.valueCalculations?.delete(key);
    else (state.valueCalculations ??= new Map()).set(key, limitValueCalculation(calculation));
  }
  getArtsIntensityFactor(key: string): ArtsIntensityFactor | undefined {
    const state = this.#state.values.has(key) ? this.#state : this.#state.entity;
    return state?.artsIntensityFactors?.get(key);
  }
  setArtsIntensityFactor(key: string, factor: ArtsIntensityFactor | undefined): void {
    const state = dynamicBlackboardTarget(this.#state, key);
    if (factor === undefined || !Number.isFinite(factor.multiplier) || factor.multiplier <= 0)
      state.artsIntensityFactors?.delete(key);
    else (state.artsIntensityFactors ??= new Map()).set(key, factor);
  }
  getString(key: string): string | undefined {
    const value = this.getValue(key);
    return typeof value === 'string' ? value : undefined;
  }
  getNumber(key: string): number | undefined {
    const value = this.getValue(key);
    return typeof value === 'number' ? value : undefined;
  }
  getValue(key: string): ActionBlackboardValue | undefined {
    const value = readActionBlackboard(this.#state, key);
    this.#observeRead?.(key, value);
    return value;
  }
  assignDynamic(key: string, value: number): boolean {
    return assignDynamicBlackboard(this.#state, key, value);
  }
  /** 直接写入原生动态目标层，不进行数值近似比较。 */
  assignDynamicUnconditionally(key: string, value: ActionBlackboardValue): void {
    assignDynamicBlackboardUnconditionally(this.#state, key, value);
  }
  snapshot(): Readonly<Record<string, ActionBlackboardValue>> {
    return Object.fromEntries(this.#state.values);
  }
  /** 新实体复制发射时的实体板，随后各回调只共享这份副本。 */
  forkEntityScope(): ActionBlackboard {
    const entity = this.#state.entity;
    return ActionBlackboard.#bind(
      copyBlackboardLayer(this.#state, entity && copyBlackboardLayer(entity)),
    );
  }
  restore(
    values: Readonly<Record<string, ActionBlackboardValue>>,
    factors?: Readonly<Record<string, ArtsIntensityFactor>>,
    calculations?: Readonly<Record<string, ActionValueCalculation>>,
  ): void {
    this.#state.values.clear();
    this.#state.artsIntensityFactors?.clear();
    this.#state.valueCalculations?.clear();
    this.assign(values, factors, calculations);
  }
  createLocalScope(
    initialValues: Readonly<Record<string, ActionBlackboardValue>>,
    inheritDirect: boolean,
    entityInitialValues?: Readonly<Record<string, ActionBlackboardValue>>,
    entityAssignments?: Readonly<Record<string, CompiledValueInput>>,
  ): ActionBlackboard {
    return ActionBlackboard.#bind(
      createLocalBlackboardState(
        this.#state,
        initialValues,
        inheritDirect,
        entityInitialValues,
        entityAssignments,
        operand => resolveActionValueOperand(operand, this),
      ),
    );
  }
  static #bind(state: ActionBlackboardState): ActionBlackboard {
    const board = new ActionBlackboard();
    board.#state = state;
    return board;
  }
}

/** 单次命中的解释只保留有限层级，避免循环更新黑板时无限增大存档。 */
export function limitValueCalculation(
  calculation: ActionValueCalculation,
  depth = 4,
): ActionValueCalculation {
  const copy: { -readonly [K in keyof ActionValueCalculation]: ActionValueCalculation[K] } = {
    operation: calculation.operation,
    left: calculation.left,
    right: calculation.right,
    result: calculation.result,
  };
  if (calculation.sourceKind !== undefined) copy.sourceKind = calculation.sourceKind;
  if (calculation.sourceColumn !== undefined) copy.sourceColumn = calculation.sourceColumn;
  if (calculation.sourceSkillId !== undefined) copy.sourceSkillId = calculation.sourceSkillId;
  if (calculation.sourceSkillLevel !== undefined)
    copy.sourceSkillLevel = calculation.sourceSkillLevel;
  if (calculation.sourceKey !== undefined) copy.sourceKey = calculation.sourceKey;
  if (calculation.leftKey !== undefined) copy.leftKey = calculation.leftKey;
  if (calculation.rightKey !== undefined) copy.rightKey = calculation.rightKey;
  if (depth > 1) {
    if (calculation.leftCalculation)
      copy.leftCalculation = limitValueCalculation(calculation.leftCalculation, depth - 1);
    if (calculation.rightCalculation)
      copy.rightCalculation = limitValueCalculation(calculation.rightCalculation, depth - 1);
  }
  return copy;
}

/** 字符串比较允许空值，动态技能和标记标识必须非空。 */
export function resolveActionStringOperand(
  operand: CompiledStringInput,
  blackboard: ActionBlackboard | undefined,
  identifier?: 'marker id' | 'deferred skill id',
): string {
  const expression = stringInputExpression(operand);
  if (typeof expression === 'string') return expression;
  const { blackboardKey } = expression;
  const value = blackboard?.getString(blackboardKey);
  if (identifier !== undefined && !value)
    throw new Error(`${identifier} blackboard '${blackboardKey}' is missing`);
  if (value === undefined) throw new Error(`missing string variable '${blackboardKey}'`);
  return value;
}

/** 缺键严格报错，只有操作数显式声明 fallback 时允许回退。 */
export function resolveActionValueOperand(
  operand: CompiledValueInput | number,
  blackboard: ActionBlackboard,
): number {
  if (typeof operand === 'number') return operand;
  return resolveActionOperand(operand, key => blackboard.getNumber(key));
}

/** 记录技能表基础值之后实际执行的乘除；不从运算结果反推基础值。 */
export function combineSkillSettingFactors(
  operation: ActionValueCalculation['operation'],
  left: ArtsIntensityFactor | undefined,
  right: ArtsIntensityFactor | undefined,
  leftValue: number,
  rightValue: number,
): ArtsIntensityFactor | undefined {
  if (operation === 'assign') return right;
  if (operation === 'multiply') {
    if (left && !right)
      return left.unitEnhancementFactor
        ? { ...left, baseValue: rightValue, unitEnhancementFactor: false }
        : { ...left, additionalMultiplier: (left.additionalMultiplier ?? 1) * rightValue };
    if (right && !left)
      return right.unitEnhancementFactor
        ? { ...right, baseValue: leftValue, unitEnhancementFactor: false }
        : { ...right, additionalMultiplier: (right.additionalMultiplier ?? 1) * leftValue };
  }
  if (operation === 'divide' && left && !right && rightValue !== 0)
    return { ...left, additionalMultiplier: (left.additionalMultiplier ?? 1) / rightValue };
  // 加法、取整或两个独立基础值相乘不能再表示为同一个表格基础值的乘积。
  return undefined;
}

export function resolveSkillSettingFactor(
  operand: CompiledValueInput | number,
  blackboard: ActionBlackboard,
): ArtsIntensityFactor | undefined {
  const key = valueInputBlackboardKey(operand);
  return key !== undefined ? blackboard.getArtsIntensityFactor(key) : undefined;
}

/** 原生要求变量已声明的直接读取；不经过图输入构造临时节点。 */
export function readRequiredActionNumber(blackboard: ActionBlackboard, key: string): number {
  const value = blackboard.getNumber(key);
  if (value === undefined) throw new Error(`action blackboard value '${key}' is missing`);
  return value;
}
