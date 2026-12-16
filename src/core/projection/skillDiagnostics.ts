import { requireIdentity } from './receiptFields';
import { skillInputIssues, type SkillInputIssue } from '../combat/skills/combatInputExecution';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import type { ComboWindowConsumeFailure } from '../combat/skills/comboWindowRuntime';

export type SkillAvailabilityDiagnosticReason =
  | 'resourceUnavailable'
  | 'cooldownUnavailable'
  | SkillInputIssue
  | 'controlSwitchOutUnavailable'
  | 'controlSwitchInUnavailable'
  | 'skillLocked';
export type SkillExecutionDiagnosticReason = 'costPaymentRejected';
export type ComboWindowDiagnosticReason = ComboWindowConsumeFailure;

interface SkillDiagnostic<Reason extends string> {
  readonly frame: number;
  readonly sourceId: string;
  readonly skillId: string;
  readonly reasons: readonly Reason[];
  readonly receiptSequences: readonly number[];
}

interface SkillAvailabilityDiagnostic extends SkillDiagnostic<SkillAvailabilityDiagnosticReason> {
  /** 槽位不一致时保留原生实际解析到的具体技能，供感叹号解释而不是只给枚举。 */
  readonly actualSkillId?: string;
  /** 原生操作路由证据不足时的具体边界，不得折叠成普通不可用。 */
  readonly inputResolutionDetail?: string;
  /** 无法提前中断时正在执行的技能。 */
  readonly currentSkillId?: string;
  /** 当时正在执行的轴上释放身份；显示文案不从技能 ID 猜实例。 */
  readonly currentCastId?: string;
  /** 中断判定缺少证据时的具体边界。 */
  readonly interruptionDetail?: string;
  /** 释放受限时实际命中的标签；不从模拟结束状态倒推。 */
  readonly tagBlockers?: Partial<
    Record<'skillCommonTagUnavailable' | 'skillTypeTagUnavailable', readonly string[]>
  >;
}

export interface SkillDiagnostics {
  readonly availabilityDiagnostics: readonly SkillAvailabilityDiagnostic[];
  readonly executionDiagnostics: readonly SkillDiagnostic<SkillExecutionDiagnosticReason>[];
  readonly comboWindowDiagnostics: readonly SkillDiagnostic<ComboWindowDiagnosticReason>[];
}

function availabilityReason(
  event: string,
  entry: CombatReceiptEntry,
): SkillAvailabilityDiagnosticReason | undefined {
  if (event === 'ControlSwitchBlockedByTag' && typeof entry.data?.skillId === 'string') {
    if (entry.data.blocker === 'CantMainCharSwitched') return 'controlSwitchOutUnavailable';
    if (entry.data.blocker === 'CantSwitchToCenter') return 'controlSwitchInUnavailable';
  }
  if (event === 'SkillCostUnavailableAtStart') return 'resourceUnavailable';
  if (event === 'SkillCooldownUnavailableAtStart') return 'cooldownUnavailable';
  return skillInputIssues.get(event);
}

export function readSkillExecutionDiagnosticReason(
  event: string,
): SkillExecutionDiagnosticReason | undefined {
  if (event === 'SkillCostRejected' || event === 'SkillCostUnavailableAtPayment')
    return 'costPaymentRejected';
  return undefined;
}

function comboReason(entry: CombatReceiptEntry): ComboWindowDiagnosticReason | undefined {
  const reason = entry.data?.reason;
  // 木桩没有主动攻击，未产生受击窗口不能证明玩家放置错误；其他失败仍显示。
  if (reason === 'windowMissing' && entry.data?.triggerNotModeled === true) return undefined;
  if (
    reason === 'windowMissing' ||
    reason === 'releaseOrderMismatch' ||
    reason === 'comboLocked' ||
    reason === 'skillStageMismatch'
  ) {
    return reason;
  }
  throw new Error(`receipt ${entry.sequence} has invalid combo-window failure reason`);
}

interface MutableSkillDiagnostic<Reason extends string> {
  readonly frame: number;
  readonly sourceId: string;
  readonly skillId: string;
  readonly reasons: Reason[];
  readonly receiptSequences: number[];
}

/** Map 的插入顺序与首个失败事实一致。同一位置的相同原因只提示一次，保留所有回执序号。 */
function appendDiagnostic<Reason extends string>(
  groups: Map<string, MutableSkillDiagnostic<Reason>>,
  entry: CombatReceiptEntry,
  reason: Reason,
): void {
  const frame = entry.frame;
  const sourceId = requireIdentity(entry, 'sourceId');
  const skillId = entry.data?.skillId;
  if (typeof skillId !== 'string' || !skillId)
    throw new Error(`receipt ${entry.sequence} '${entry.event}' has no skillId`);
  // 同一帧可能排了两次相同技能，各自的失败原因仍属于不同的释放。
  const key = JSON.stringify([frame, sourceId, skillId, entry.data?.castId]);
  let group = groups.get(key);
  if (!group) {
    group = { frame, sourceId, skillId, reasons: [], receiptSequences: [] };
    groups.set(key, group);
  }
  if (!group.reasons.includes(reason)) group.reasons.push(reason);
  group.receiptSequences.push(entry.sequence);
}

type DetailIndex = Map<number, { entry: CombatReceiptEntry; index: number }[]>;

function describeAvailability(
  diagnostic: SkillAvailabilityDiagnostic,
  detailsBySequence: DetailIndex,
): SkillAvailabilityDiagnostic {
  if (!detailsBySequence.size) return diagnostic;
  // 外部日志可能乱序或重复使用序号，按输入顺序取第一条对应事实。
  const related = diagnostic.receiptSequences
    .flatMap(sequence => detailsBySequence.get(sequence) ?? [])
    .sort((left, right) => left.index - right.index)
    .map(detail => detail.entry);
  const mismatch = related.find(entry => entry.event === 'SkillInputResolvedToDifferentSkill');
  const inputUnknown = related.find(entry => entry.event === 'SkillInputResolutionUnknown');
  const interruptionBlocked = related.find(
    entry => entry.event === 'SkillInputCannotInterruptCurrentSkill',
  );
  const interruptionUnknown = related.find(
    entry => entry.event === 'SkillInputInterruptionUnknown',
  );
  const actualSkillId = mismatch?.data?.actualSkillId;
  const inputResolutionDetail = inputUnknown?.data?.reason;
  const currentSkillId = interruptionBlocked?.data?.currentSkillId;
  const currentCastId = interruptionBlocked?.data?.currentCastId;
  const interruptionDetail = interruptionUnknown?.data?.reason;
  const tagBlockers: NonNullable<SkillAvailabilityDiagnostic['tagBlockers']> = {};
  for (const entry of related) {
    const reason = availabilityReason(entry.event, entry);
    if (reason !== 'skillCommonTagUnavailable' && reason !== 'skillTypeTagUnavailable') continue;
    const tags = entry.data?.blockingTags;
    if (typeof tags !== 'string' || tags.length === 0) continue;
    const values = tags.split('|').filter(Boolean);
    if (values.length)
      tagBlockers[reason] = Object.freeze([
        ...new Set([...(tagBlockers[reason] ?? []), ...values]),
      ]);
  }
  return {
    ...diagnostic,
    ...(Object.keys(tagBlockers).length ? { tagBlockers: Object.freeze(tagBlockers) } : {}),
    ...(typeof actualSkillId === 'string' && actualSkillId.length > 0 ? { actualSkillId } : {}),
    ...(typeof inputResolutionDetail === 'string' && inputResolutionDetail.length > 0
      ? { inputResolutionDetail }
      : {}),
    ...(typeof currentSkillId === 'string' && currentSkillId.length > 0 ? { currentSkillId } : {}),
    ...(typeof currentCastId === 'string' && currentCastId.length > 0 ? { currentCastId } : {}),
    ...(typeof interruptionDetail === 'string' && interruptionDetail.length > 0
      ? { interruptionDetail }
      : {}),
  };
}

function freezeDiagnostics<T extends SkillDiagnostic<string>>(diagnostics: T[]): readonly T[] {
  for (const diagnostic of diagnostics) {
    Object.freeze(diagnostic.reasons);
    Object.freeze(diagnostic.receiptSequences);
    Object.freeze(diagnostic);
  }
  return Object.freeze(diagnostics);
}

/** 时间轴和导入检查只读已发生的事实，分别归并输入、实际扣费和连携窗口问题。 */
export function projectSkillDiagnostics(entries: readonly CombatReceiptEntry[]): SkillDiagnostics {
  const availability = new Map<string, MutableSkillDiagnostic<SkillAvailabilityDiagnosticReason>>();
  const execution = new Map<string, MutableSkillDiagnostic<SkillExecutionDiagnosticReason>>();
  const combo = new Map<string, MutableSkillDiagnostic<ComboWindowDiagnosticReason>>();
  const details: DetailIndex = new Map();
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    if (entry.event === 'ComboWindowUnavailableAtStart') {
      const reason = comboReason(entry);
      if (reason) appendDiagnostic(combo, entry, reason);
      continue;
    }
    const payment = readSkillExecutionDiagnosticReason(entry.event);
    if (payment) {
      appendDiagnostic(execution, entry, payment);
      continue;
    }
    const reason = availabilityReason(entry.event, entry);
    if (!reason) continue;
    appendDiagnostic(availability, entry, reason);
    if (
      reason === 'skillInputMismatch' ||
      reason === 'skillInputUnknown' ||
      reason === 'skillInterruptUnavailable' ||
      reason === 'skillInterruptUnknown' ||
      reason === 'skillCommonTagUnavailable' ||
      reason === 'skillTypeTagUnavailable'
    ) {
      const group = details.get(entry.sequence);
      if (group) group.push({ entry, index });
      else details.set(entry.sequence, [{ entry, index }]);
    }
  }
  return {
    availabilityDiagnostics: freezeDiagnostics(
      Array.from(availability.values(), item => describeAvailability(item, details)),
    ),
    executionDiagnostics: freezeDiagnostics([...execution.values()]),
    comboWindowDiagnostics: freezeDiagnostics([...combo.values()]),
  };
}
