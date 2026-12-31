import { expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { projectSkillCastTiming } from '../../../core/projection/timelineDisplayTime';
import { groupTimelineReceipts } from '../../../core/projection/timelineReceipts';
import { indexSkillSlotChanges, lastSkillActionFrame } from './skillSlotTimeline';

function actionHistory(
  events: Pick<CombatReceiptEntry, 'frame' | 'event' | 'sourceId' | 'data'>[],
) {
  return events.map((entry, sequence) => ({ ...entry, sequence, time: entry.frame / 30 }));
}

it('按全队最晚结束的技能推荐，忽略延迟伤害、被拒绝的输入和未归属施放的被动', () => {
  const actions = actionHistory([
    { frame: 0, event: 'SkillStarted', data: { castId: 'first' } },
    { frame: 20, event: 'SkillStarted', data: { castId: 'other' } },
    { frame: 25, event: 'SkillOperableBoundaryReached', data: { castId: 'other' } },
    { frame: 39, event: 'SkillOperableBoundaryReached', data: { castId: 'first' } },
    { frame: 100, event: 'SkillInputProcessed', data: { castId: 'rejected', accepted: false } },
    { frame: 614, event: 'SkillStarted' },
    { frame: 800, event: 'DamageApplied', data: { castId: 'first' } },
  ]);
  expect(lastSkillActionFrame(projectSkillCastTiming(actions))).toBe(39);
  expect(lastSkillActionFrame(projectSkillCastTiming([]))).toBe(0);
});

it('提前中断取中断帧，尚无操作边界时保留实际起手帧', () => {
  const actions = actionHistory([
    { frame: 10, event: 'SkillStarted', data: { castId: 'a' } },
    { frame: 22, event: 'SkillInterrupted', data: { castId: 'a' } },
    { frame: 49, event: 'SkillOperableBoundaryReached', data: { castId: 'a' } },
  ]);
  expect(lastSkillActionFrame(projectSkillCastTiming(actions.slice(0, 1)))).toBe(10);
  expect(lastSkillActionFrame(projectSkillCastTiming(actions.slice(0, 2)))).toBe(22);
  expect(lastSkillActionFrame(projectSkillCastTiming(actions))).toBe(22);
});

function change(
  sequence: number,
  frame: number,
  targetSkillKey: string,
  sourceId = 'track:1',
  skillSlotKey = 'battleSkill',
): CombatReceiptEntry {
  return {
    sequence,
    frame,
    time: frame / 30,
    event: 'SkillSlotChanged',
    sourceId,
    data: { skillSlotKey, targetSkillKey },
  };
}

it('梨诺的「姿态中止」直接转为 Buff，当帧恢复战技，后续被拒绝的输入不推进取样', () => {
  const actions = actionHistory([
    { frame: 0, event: 'SkillStarted', data: { castId: 'battle' } },
    change(1, 0, 'end'),
    { frame: 50, event: 'SkillOperableBoundaryReached', data: { castId: 'battle' } },
    change(3, 120, 'battle'),
    { frame: 120, event: 'SkillSwitchedToBuff', data: { castId: 'end' } },
    { frame: 120, event: 'SkillInputProcessed', data: { castId: 'end', accepted: true } },
    { frame: 150, event: 'SkillInputProcessed', data: { castId: 'rejected', accepted: false } },
  ]);
  const frame = lastSkillActionFrame(projectSkillCastTiming(actions));
  expect(frame).toBe(120);
  expect(indexSkillSlotChanges(actions)('track:1', 'battleSkill', frame)).toBe('battle');
});

it('祀的战技同帧先还原再切到三段，回看前一帧仍显示二段', () => {
  const { actions } = groupTimelineReceipts([
    change(0, 15, 'second'),
    change(1, 38, 'first'),
    change(2, 38, 'third'),
    change(3, 83, 'first'),
  ]);
  const lookup = indexSkillSlotChanges(actions);
  const at = (frame: number) => lookup('track:1', 'battleSkill', frame);
  expect(at(14)).toBeUndefined();
  expect(at(15)).toBe('second');
  expect(at(38)).toBe('third');
  expect(at(82)).toBe('third');
  expect(at(83)).toBe('first');
  expect(at(37)).toBe('second');
});

it('按干员和技能槽分别查询，跳过无关或不完整的回执', () => {
  const lookup = indexSkillSlotChanges([
    change(0, -5, 'battle'),
    change(1, 0, 'ultimate', 'track:1', 'ultimate'),
    change(2, 0, 'other', 'track:2'),
    { ...change(3, 1, 'ignored'), event: 'SkillStarted' },
    change(4, 2, ''),
  ]);
  expect(lookup('track:1', 'battleSkill', 5)).toBe('battle');
  expect(lookup('track:1', 'ultimate', 5)).toBe('ultimate');
  expect(lookup('track:2', 'battleSkill', 5)).toBe('other');
  expect(lookup('track:2', 'ultimate', 5)).toBeUndefined();
  expect(lookup('track:3', 'battleSkill', 5)).toBeUndefined();
});
