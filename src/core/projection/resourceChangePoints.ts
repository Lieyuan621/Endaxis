import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import type { SpGainKind } from '../game-data/operatorDefinition';
import { readOptionalString, requireData, requireIdentity, requireNumber } from './receiptFields';

interface ResourceValues {
  readonly baseValue: number;
  readonly requestedValue: number;
  readonly actualValue: number;
  readonly previousValue: number;
  readonly currentValue: number;
  readonly skillId?: string;
}

/** 资源回执本身就是有序变化点。同帧的多次扣费、返还或未生效的回能均保留。 */
export type ResourceChangePoint = CombatReceiptEntry &
  (
    | {
        readonly event: 'SpChanged';
        readonly data: ResourceValues & {
          readonly recipient: 'team';
          readonly gainKind?: SpGainKind;
          readonly source?: 'autoRecovery';
        };
      }
    | {
        readonly event: 'UltimateEnergyChanged';
        readonly targetId: string;
        readonly data: ResourceValues & {
          readonly recipient: 'operator';
          readonly applied: boolean;
        };
      }
  );

/** 跳过其他事件。资源事实缺损时报告原回执序号，避免曲线静默断账。 */
export function isResourceChangePoint(entry: CombatReceiptEntry): entry is ResourceChangePoint {
  if (entry.event !== 'SpChanged' && entry.event !== 'UltimateEnergyChanged') return false;
  const data = requireData(entry);
  if (entry.sourceId !== undefined && entry.sourceId.length === 0) {
    throw new Error(`receipt ${entry.sequence} '${entry.event}' has invalid sourceId`);
  }
  readOptionalString(entry, 'skillId');
  requireNumber(entry, 'baseValue');
  requireNumber(entry, 'requestedValue');
  requireNumber(entry, 'actualValue');
  requireNumber(entry, 'previousValue');
  requireNumber(entry, 'currentValue');
  if (entry.event === 'UltimateEnergyChanged') {
    if (data.recipient !== 'operator') {
      throw new Error(`receipt ${entry.sequence} 'UltimateEnergyChanged' has invalid recipient`);
    }
    requireIdentity(entry, 'targetId');
    if (typeof data.applied !== 'boolean') {
      throw new Error(`receipt ${entry.sequence} 'UltimateEnergyChanged' has no applied`);
    }
    return true;
  }
  if (data.recipient !== 'team') {
    throw new Error(`receipt ${entry.sequence} 'SpChanged' has invalid recipient`);
  }
  const gainKind = readOptionalString(entry, 'gainKind');
  if (gainKind !== undefined && gainKind !== 'gain' && gainKind !== 'refund') {
    throw new Error(`receipt ${entry.sequence} 'SpChanged' has invalid gainKind`);
  }
  const source = readOptionalString(entry, 'source');
  if (source !== undefined && source !== 'autoRecovery') {
    throw new Error(`receipt ${entry.sequence} 'SpChanged' has invalid source`);
  }
  return true;
}
