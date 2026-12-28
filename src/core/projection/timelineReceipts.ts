import type { CombatReceiptEntry, CombatReceiptValue } from '../combat/receipt/combatReceipt';

export type TimelineReceiptGroups = {
  readonly actions: readonly CombatReceiptEntry[];
  readonly timeDilation: readonly CombatReceiptEntry[];
  readonly effects: readonly CombatReceiptEntry[];
  readonly operatorStates: readonly CombatReceiptEntry[];
  readonly inflictions: readonly CombatReceiptEntry[];
  readonly vitals: readonly CombatReceiptEntry[];
};

/** 计算明细中的连携增益决定命中点的外观。预览只需要知道是否触发。 */
export interface TimelineReceiptEntry extends CombatReceiptEntry {
  readonly linkBuffed?: boolean;
}

export function isLinkBuff(buffId?: string) {
  return buffId === 'buff_common_affixes_skillimbue_atk';
}

export function hasLinkBuff(entry: TimelineReceiptEntry) {
  return (
    entry.linkBuffed ??
    entry.appliedDamageModifiers?.some(modifier => isLinkBuff(modifier.buffId)) ??
    false
  );
}

/** 调试记录和资源变化不直接生成轨道元素，部分记录仍用于追踪来源和技能费用。 */
function isOutsideTimelineGroups(event: CombatReceiptEntry['event']) {
  switch (event) {
    case 'CombatStepReached':
    case 'CombatConditionEvaluated':
    case 'TimelineActionStarted':
    case 'TimelineActionEnded':
    case 'SpChanged':
    case 'UltimateEnergyChanged':
      return true;
    default:
      return false;
  }
}

const damageFields = [
  'damageType',
  'value',
  'expectedDamage',
  'actualDamage',
  'remainingHealth',
  'isCritical',
  'castId',
  'hitId',
  'stepKey',
  'skillType',
  'skillId',
  'buffId',
  'buffOwnerId',
  'buffInstanceId',
  'spellBurstType',
  'reactionDamageKind',
  'hitIdentity',
  'canCritical',
  'canBreakWeakness',
  'hitCriticalOverride',
  'breaksWeakness',
];

/** 资源曲线单独传输。技能付费与闪避详情还需要能追溯到具体操作的变化。 */
export function projectTimelineReceipt(
  entry: CombatReceiptEntry,
): TimelineReceiptEntry | undefined {
  switch (entry.event) {
    case 'DamageApplied': {
      const data: Record<string, CombatReceiptValue> = {};
      if (entry.data)
        for (const key of damageFields) {
          const value = entry.data[key];
          if (value !== undefined) data[key] = value;
        }
      const {
        sequence,
        frame,
        time,
        event,
        sourceId,
        targetId,
        subject,
        producedBy,
        runtimeSource,
      } = entry;
      return {
        sequence,
        frame,
        time,
        event,
        sourceId,
        targetId,
        subject,
        producedBy,
        runtimeSource,
        data,
        linkBuffed: hasLinkBuff(entry),
      };
    }
    default: {
      if (!isOutsideTimelineGroups(entry.event)) return entry;
      if (entry.subject || entry.producedBy || entry.runtimeSource) return entry;
      if (
        (entry.event === 'SpChanged' || entry.event === 'UltimateEnergyChanged') &&
        typeof entry.data?.castId === 'string'
      )
        return entry;
      return undefined;
    }
  }
}

/** 序号小于 prefix 的事实已由同一段历史证明相同。时间区间仍根据新旧两段共同计算。 */
export function receiptLowerBound(
  rows: readonly { readonly sequence: number | null }[],
  prefix: number,
) {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((rows[mid]!.sequence ?? -1) < prefix) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function receiptPrefixRows(rows: readonly CombatReceiptEntry[] | undefined, prefix: number) {
  return rows && prefix ? rows.slice(0, receiptLowerBound(rows, prefix)) : [];
}

/**
 * 按回执原序分组。同一事实可以参与多项投影，例如伤害同时改变血量并产生命中标记。
 * 这里只保存引用。日志、命中详情和来源追溯仍按原始序号访问完整历史。
 */
export function groupTimelineReceipts(
  entries: readonly CombatReceiptEntry[],
  previous?: TimelineReceiptGroups,
  prefix = 0,
): TimelineReceiptGroups {
  const actions = receiptPrefixRows(previous?.actions, prefix);
  const timeDilation = receiptPrefixRows(previous?.timeDilation, prefix);
  const effects = receiptPrefixRows(previous?.effects, prefix);
  const operatorStates = receiptPrefixRows(previous?.operatorStates, prefix);
  const inflictions = receiptPrefixRows(previous?.inflictions, prefix);
  const vitals = receiptPrefixRows(previous?.vitals, prefix);
  for (const entry of entries) {
    const { event } = entry;
    switch (event) {
      case 'DamageApplied':
        effects.push(entry);
        vitals.push(entry);
        break;
      case 'HealingApplied':
      case 'MaxHealthChanged':
      case 'EnemyHealthCleared':
      case 'EnemyLifecycleChanged':
      case 'MaxPoiseChanged':
      case 'PoiseApplied':
      case 'PoiseRecovered':
      case 'PoiseBrokenTagEnded':
        vitals.push(entry);
        break;
      case 'ElementalInflictionApplied':
        effects.push(entry);
        inflictions.push(entry);
        break;
      case 'ElementalAttachmentConverted':
      case 'TimedMarkerFinished':
        effects.push(entry);
        break;
      case 'BuffApplied':
      case 'BuffStackChanged':
      case 'BuffFinished':
      case 'BuffReleased':
      case 'AbilityEntityFinished':
        effects.push(entry);
        operatorStates.push(entry);
        break;
      case 'CharacterPassiveUiValueChanged':
        operatorStates.push(entry);
        break;
      case 'AbilityEntitySpawned':
        operatorStates.push(entry);
        actions.push(entry);
        break;
      case 'TimeDilationStarted':
      case 'TimeDilationEnded':
      case 'TimeDilationRejected':
        timeDilation.push(entry);
        break;
      default:
        if (isOutsideTimelineGroups(event)) break;
        if (event.startsWith('Buff')) effects.push(entry);
        else actions.push(entry);
    }
  }
  return Object.freeze({
    actions: Object.freeze(actions),
    timeDilation: Object.freeze(timeDilation),
    effects: Object.freeze(effects),
    operatorStates: Object.freeze(operatorStates),
    inflictions: Object.freeze(inflictions),
    vitals: Object.freeze(vitals),
  });
}
