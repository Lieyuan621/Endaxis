/**
 * 将失衡结算回执转换为曲线可消费的有序变化点。
 * 本投影只校验和搬运 `PoiseApplied` 事实，不计算失衡伤害或状态转换。
 */
import { requireIdentity, requireNumber, requireBoolean } from './receiptFields';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';

/** 一次失衡结算及其结算前后状态。 */
export interface PoiseChangePoint {
  readonly frame: number;
  readonly time: number;
  readonly sequence: number;
  readonly sourceId: string;
  readonly targetId: string;
  readonly calculationValue: number;
  readonly calculatedDamage: number;
  readonly requestedDelta: number;
  readonly actualDelta: number;
  readonly previousPoise: number;
  readonly currentPoise: number;
  readonly cancelled: boolean;
  readonly cancelledByImmunity: boolean;
  readonly poiseImmune: boolean;
  readonly ignorePoiseImmune: boolean;
  readonly brokePoise: boolean;
  readonly inPoiseRecovery: boolean;
  readonly hasPoiseBrokenTag: boolean;
}

function readPoint(entry: CombatReceiptEntry): PoiseChangePoint {
  return {
    frame: entry.frame,
    time: entry.time,
    sequence: entry.sequence,
    sourceId: requireIdentity(entry, 'sourceId'),
    targetId: requireIdentity(entry, 'targetId'),
    calculationValue: requireNumber(entry, 'calculationValue'),
    calculatedDamage: requireNumber(entry, 'calculatedDamage'),
    requestedDelta: requireNumber(entry, 'requestedDelta'),
    actualDelta: requireNumber(entry, 'actualDelta'),
    previousPoise: requireNumber(entry, 'previousPoise'),
    currentPoise: requireNumber(entry, 'currentPoise'),
    cancelled: requireBoolean(entry, 'cancelled'),
    cancelledByImmunity: requireBoolean(entry, 'cancelledByImmunity'),
    poiseImmune: requireBoolean(entry, 'poiseImmune'),
    ignorePoiseImmune: requireBoolean(entry, 'ignorePoiseImmune'),
    brokePoise: requireBoolean(entry, 'brokePoise'),
    inPoiseRecovery: requireBoolean(entry, 'inPoiseRecovery'),
    hasPoiseBrokenTag: requireBoolean(entry, 'hasPoiseBrokenTag'),
  };
}

/** 按回执原始顺序输出；同帧多次失衡结算不能合并。 */
export function projectPoiseChangePoints(
  entries: readonly CombatReceiptEntry[],
): readonly PoiseChangePoint[] {
  return entries.filter(entry => entry.event === 'PoiseApplied').map(readPoint);
}
