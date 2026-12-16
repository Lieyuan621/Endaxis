import {
  requireBoolean,
  requireActionRecord,
  requireNonEmptyString,
  requireNativeEnum,
  requireRecord,
  requireString,
  stringChoice,
} from './primitives.ts';

import { defineActionParser } from './actionParser.ts';
import { readBlackboardCalculationType } from './nativeEnums.ts';
import { parseTargetReferenceSource } from './target.ts';
import { parseScalarSource, type BlackboardLevelValues, type ScalarSource } from './scalar.ts';
import { ATTRIBUTE_TYPES } from './attributeModifiers.ts';

// OperationType 的原生元数据常量。
const BLACKBOARD_OPERATIONS = new Map([
  [0, 'Assign'],
  [1, 'Add'],
  [2, 'Multiply'],
  [3, 'Divide'],
  [4, 'Floor'],
  [5, 'Ceil'],
  [6, 'RoundToInt'],
] as const);

function readBlackboardOperation(value: unknown, path: string): string {
  return requireNativeEnum(value, BLACKBOARD_OPERATIONS, path);
}

export interface BlackboardCalculationPayloadSource {
  readonly key: string;
  readonly operation: string;
  readonly left: ScalarSource;
  readonly right: ScalarSource;
  readonly addend: ScalarSource | null;
}

export interface BlackboardMutationPayloadSource {
  readonly key: string;
  readonly operation: string;
  readonly value: ScalarSource;
}

export interface BlackboardCalculationActionSource extends BlackboardCalculationPayloadSource {
  readonly kind: 'blackboardCalculation';
}

export type BlackboardMutationActionSource = ReturnType<typeof parseBlackboardMutationActionSource>;

export type RandomBlackboardActionSource = ReturnType<typeof parseRandomBlackboardActionSource>;

export type AttributeSnapshotActionSource = ReturnType<typeof parseAttributeSnapshotActionSource>;
export type EntityPropertySnapshotActionSource = ReturnType<
  typeof parseEntityPropertySnapshotActionSource
>;

const snapshotFormula = {
  useFloor: requireBoolean,
  divisor: ['divisorValue', parseScalarSource],
  multiplier: ['multiplierValue', parseScalarSource],
  baseValue: parseScalarSource,
} as const;

export const parseEntityPropertySnapshotActionSource = defineActionParser(
  'entityPropertySnapshot',
  {
    target: ['targetSettings', parseTargetReferenceSource],
    property: ['propertyType', stringChoice(['CurHp', 'CurPoise'])],
    ...snapshotFormula,
    outputKey: ['key', requireNonEmptyString],
  },
);

/** 只保存随机写入的原生配置；上下界包含性和随机算法留给有运行时证据的投影层。 */
export const parseRandomBlackboardActionSource = defineActionParser('randomBlackboardWrite', {
  randomType: requireNonEmptyString,
  minimum: ['minValue', parseScalarSource],
  maximum: ['maxValue', parseScalarSource],
  targetKey: ['targetBlackboardKey', requireNonEmptyString],
});

/** 读取目标属性快照及写回公式；具体属性求值由后续公共执行层负责。 */
export const parseAttributeSnapshotActionSource = defineActionParser('attributeSnapshot', {
  target: ['targetSettings', parseTargetReferenceSource],
  primaryAttributeType: stringChoice(['Specific', 'Sub']),
  attributeType: stringChoice(ATTRIBUTE_TYPES),
  storeAttributeType: stringChoice(['BaseNonConverted', 'FinalNonConverted']),
  ...snapshotFormula,
  // StoreAttributeValue 将 key 直接传入 AssignDynamic，不跳过空字符串。
  outputKey: ['key', requireString],
});

/** 完整读取 SimpleCalcBBAction；调度帧仍由外层时间轴节点负责。 */
export function parseBlackboardCalculationActionSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
): BlackboardCalculationActionSource {
  const action = requireActionRecord(value, ['key', 'operation', 'value1', 'value2'], path);
  return {
    kind: 'blackboardCalculation',
    ...parseBlackboardCalculationPayloadSource(action, path, inheritedBlackboard),
  };
}

/**
 * 完整读取 ModifyDynamicBlackboard 来源事实。间接路径是合法原生数据；是否能执行由投影层判断。
 */
export const parseBlackboardMutationActionSource = defineActionParser('blackboardMutation', {
  key: requireNonEmptyString,
  operation: readBlackboardOperation,
  value: parseScalarSource,
  directValue: requireBoolean,
  calculationTarget: parseTargetReferenceSource,
  calculationType: ['calculateType', readBlackboardCalculationType],
});

/** 读取 SimpleCalcBBAction 的纯计算载荷；调度帧由外层时间轴收集器附加。 */
export function parseBlackboardCalculationPayloadSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
): BlackboardCalculationPayloadSource {
  const action = requireRecord(value, path);
  return {
    key: requireNonEmptyString(action.key, `${path}.key`),
    operation: readBlackboardOperation(action.operation, `${path}.operation`),
    left: parseScalarSource(action.value1, `${path}.value1`, inheritedBlackboard),
    right: parseScalarSource(action.value2, `${path}.value2`, inheritedBlackboard),
    addend: null,
  };
}

/**
 * 读取当前 Endaxis 可执行的直接值子集。完整来源读取必须使用
 * parseBlackboardMutationActionSource，不能把这里的投影限制当成源数据无效。
 */
export function parseBlackboardMutationPayloadSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
): BlackboardMutationPayloadSource {
  const action = requireRecord(value, path);
  if (!requireBoolean(action.directValue, `${path}.directValue`)) {
    throw new Error(`${path}.directValue: unsupported false`);
  }
  return {
    key: requireNonEmptyString(action.key, `${path}.key`),
    operation: readBlackboardOperation(action.operation, `${path}.operation`),
    value: parseScalarSource(action.value, `${path}.value`, inheritedBlackboard),
  };
}
