import { numberData, stringData } from '../../../core/projection/receiptFields';
import type {
  CombatReceiptEntry,
  CombatReceiptValue,
} from '../../../core/combat/receipt/combatReceipt';

export interface TimelineBattleLogEntrySummaryOptions {
  readonly damageTypeLabel: (damageType: string) => string;
  readonly formatValue: (value: CombatReceiptValue) => string;
  readonly formatDamage: (value: number) => string;
  readonly overhealingLabel: (value: string) => string;
  readonly semanticLabel: (
    group: 'flag' | 'inflictionOutcome' | 'reason' | 'condition',
    value: string,
  ) => string;
  /** 技能等未知身份不猜测；Buff 无显示名时允许稳定 ID 回退。 */
  readonly identityLabel: (
    kind: 'skill' | 'buff',
    id: string,
    entry: CombatReceiptEntry,
  ) => string | null;
}

function compact(...parts: (string | null | undefined)[]) {
  return parts.filter(Boolean).join(' · ');
}

/**
 * 将已发生回执压缩为用户可读摘要。未知字段保留在可展开的原始详情，
 * 不根据邻近技能推断来源；Buff 没有显示名时保留可辨认的 ID。
 */
export function summarizeTimelineBattleLogEntry(
  entry: CombatReceiptEntry,
  options: TimelineBattleLogEntrySummaryOptions,
): string {
  const { data } = entry;
  const { formatValue, formatDamage, semanticLabel, damageTypeLabel } = options;
  function amount(key: string, format: (n: number) => string = formatValue) {
    const value = numberData(data, key);
    return value === undefined ? '' : format(value);
  }
  function change(from: string, to: string) {
    const previous = numberData(data, from);
    const current = numberData(data, to);
    return previous === undefined || current === undefined
      ? ''
      : `${formatValue(previous)} → ${formatValue(current)}`;
  }
  function signed(value: number, format: (n: number) => string = formatValue) {
    return (value > 0 ? '+' : '') + format(value);
  }
  function identity(kind: 'skill' | 'buff', key: string) {
    const id = stringData(data, key);
    return id ? (options.identityLabel(kind, id, entry) ?? '') : '';
  }
  function reason() {
    const value = stringData(data, 'reason');
    return value ? semanticLabel('reason', value) : '';
  }
  switch (entry.event) {
    case 'SkillInterrupted':
    case 'AbilityEntityFinished':
      return reason();
    case 'CombatConditionEvaluated':
      return typeof data?.passed === 'boolean'
        ? semanticLabel('condition', data.passed ? 'passed' : 'failed')
        : '';
    case 'PoiseRecovered':
      return amount('poise');
    case 'SpellBurstApplied':
      return amount('value', formatDamage);
    case 'HealingApplied':
      return compact(
        amount('actualHealing', value => signed(value, formatDamage)),
        amount('overhealing', value => options.overhealingLabel(formatDamage(value))),
      );
    case 'PoiseApplied':
      return compact(
        change('previousPoise', 'currentPoise'),
        data?.brokePoise === true ? semanticLabel('flag', 'poiseBreak') : null,
        data?.cancelled === true ? semanticLabel('flag', 'cancelled') : null,
      );
    case 'SpChanged':
    case 'UltimateEnergyChanged':
      return compact(change('previousValue', 'currentValue'), amount('actualValue', signed));
    case 'BuffCreated':
    case 'BuffApplied':
    case 'BuffPresentationStarted':
      return compact(
        identity('buff', 'buffId'),
        amount('layers', n => `×${formatValue(n)}`),
      );
    case 'BuffFinished':
    case 'BuffReleased':
    case 'BuffPresentationFinished':
      return compact(identity('buff', 'buffId'), reason());
    case 'BuffEnhanceAttempted':
      return compact(
        identity('buff', 'buffId'),
        amount('attemptedLayers', n => `+${formatValue(n)}`),
      );
    case 'BuffStackChanged':
      return compact(identity('buff', 'buffId'), change('previousLayers', 'layers'));
    case 'ElementalInflictionApplied': {
      const requested = stringData(data, 'requestedElement');
      const current = stringData(data, 'currentElement');
      const outcome = stringData(data, 'outcomeKind');
      return compact(
        requested && damageTypeLabel(requested),
        current &&
          `${damageTypeLabel(current)} ×${formatValue(numberData(data, 'currentLayers') ?? 0)}`,
        outcome && semanticLabel('inflictionOutcome', outcome),
      );
    }
    case 'AbilityEntitySpawned':
      return compact(
        identity('skill', 'childSkillId'),
        amount('remainingDurationSeconds', n => `${formatValue(n)}s`),
      );
    case 'AbilityEntityChildSkillRequested':
      return identity('skill', 'childSkillId');
    case 'SkillCostApplied':
      return compact(
        amount('nonReturnedSpCost', n => `SP -${formatValue(n)}`),
        amount('remainingUltimateEnergy', n => `ULT ${formatValue(n)}`),
      );
    case 'SkillTimelineJumped':
      return amount('destinationFrame', n => `→ ${formatValue(n)}f`);
    case 'SkillCooldownAdjusted':
      return compact(
        identity('skill', 'skillId'),
        amount('remainingFrames', n => `${formatValue(n)}f`),
      );
    default:
      return '';
  }
}
