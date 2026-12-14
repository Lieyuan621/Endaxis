import { defineActionParser } from './actionParser.ts';
import { requireBoolean, requireActionRecord } from './primitives.ts';
import {
  parseScalarSource,
  parseStringScalarSource,
  type BlackboardLevelValues,
  type ScalarSource,
  type StringScalarSource,
} from './scalar.ts';

/** 向关卡脚本发送具名数值信号；不等同于战斗语义事件。 */
export type BattleLevelSignalActionSource = ReturnType<typeof parseBattleLevelSignalActionSource>;

/** 训练关卡的成功/失败埋点；只保留完整来源事实，Next 战斗模型没有关卡训练消费者。 */
export interface TrainingLevelEventActionSource {
  readonly kind: 'trainingLevelEvent';
  readonly eventKey: StringScalarSource;
  readonly outputStringValue: boolean;
  readonly stringValue: StringScalarSource;
  readonly numericValue: ScalarSource;
}

export const parseBattleLevelSignalActionSource = defineActionParser('battleLevelSignal', {
  signalId: (value: unknown, path: string) => parseStringScalarSource(value, path),
  value: ['doubleValue', parseScalarSource],
});

export function parseTrainingLevelEventActionSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
): TrainingLevelEventActionSource {
  const action = requireActionRecord(
    value,
    ['eventKey', 'outputStringValue', 'stringValue', 'numericValue'],
    path,
  );
  return {
    kind: 'trainingLevelEvent',
    eventKey: parseStringScalarSource(action.eventKey, `${path}.eventKey`),
    outputStringValue: requireBoolean(action.outputStringValue, `${path}.outputStringValue`),
    stringValue: parseStringScalarSource(
      action.stringValue,
      `${path}.stringValue`,
      action.outputStringValue !== false,
    ),
    numericValue: parseScalarSource(
      action.numericValue,
      `${path}.numericValue`,
      inheritedBlackboard,
    ),
  };
}
