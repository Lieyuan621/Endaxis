import type { CombatReceiptEntry } from '../../../../src/core/combat/receipt/combatReceipt';
import type { inspectDisplay } from './display';

import type { AuditEvent } from '../../scripts/updateAudit/contract';
/** 只比较战斗事实，不把动作图解释器的执行轨迹当作版本差异。 */
const excluded = new Set([
  'CombatStepReached',
  'CombatConditionEvaluated',
  'TimelineActionStarted',
  'TimelineActionEnded',
]);
const transient = new Set([
  'stepKey',
  'hitId',
  'instanceId',
  'buffInstanceId',
  'windowSequence',
  'lockSequence',
]);

export function projectEvents(
  entries: readonly CombatReceiptEntry[],
  layout: ReturnType<typeof inspectDisplay>,
  issues: string[],
) {
  const events: AuditEvent[] = [];
  for (const entry of entries) {
    const { event, frame, sequence, sourceId: source, targetId: target } = entry;
    if (excluded.has(event)) continue;
    const data: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(entry.data ?? {})) {
      if (transient.has(key)) continue;
      if (typeof value === 'number' && !Number.isFinite(value))
        issues.push(`F${frame} ${event}.${key} 数值无效`);
      data[key] = value;
    }
    if (entry.buffAttributeEffects?.length) data.attributes = entry.buffAttributeEffects;
    if (entry.buffDamageEffects?.length) data.modifiers = entry.buffDamageEffects;
    const fact: AuditEvent = { event, frame, source, target, data };
    if (event === 'DamageApplied') {
      const detail = layout.detailOwners.get(sequence) ?? [];
      const overview = layout.overviewOwners.get(sequence) ?? [];
      fact.display = { detail, overview };
      for (const [label, owners] of [
        ['详情', detail],
        ['总览', overview],
      ] as const) {
        if (owners.length !== 1)
          issues.push(
            `F${frame} #${sequence} ${target} ${label}命中${owners.length ? '重复 ' + owners.join('、') : '缺失'}`,
          );
      }
    }
    events.push(fact);
  }
  for (const {
    operatorId,
    nextSkillKey,
    startFrame,
    endFrame,
    outcome,
    perfectTiming,
    locked,
  } of layout.windows) {
    events.push({
      event: 'ComboWindowSegment',
      source: operatorId,
      frame: startFrame,
      data: { nextSkillKey, endFrame, outcome, perfectTiming, locked },
    });
  }
  return events;
}
