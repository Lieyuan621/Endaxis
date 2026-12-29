import { expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { projectSkillCastTiming } from '../../../core/projection/timelineDisplayTime';
import { groupTimelineReceipts } from '../../../core/projection/timelineReceipts';
import { indexSkillSlotChanges, lastSkillActionFrame } from './skillSlotTimeline';

it('按全队最晚结束的技能推荐，忽略延迟伤害、被拒绝的输入和未归属施放的被动', () => {
  const events: Pick<CombatReceiptEntry, 'frame' | 'event' | 'data'>[] = [
    { frame: 0, event: 'SkillStarted', data: { castId: 'first' } },
    { frame: 20, event: 'SkillStarted', data: { castId: 'other' } },
    { frame: 25, event: 'SkillOperableBoundaryReached', data: { castId: 'other' } },
    { frame: 39, event: 'SkillOperableBoundaryReached', data: { castId: 'first' } },
    { frame: 100, event: 'SkillInputProcessed', data: { castId: 'rejected', accepted: false } },
    { frame: 614, event: 'SkillStarted' },
    { frame: 800, event: 'DamageApplied', data: { castId: 'first' } },
  ];
  const actions = events.map((entry, sequence) => ({ ...entry, sequence, time: entry.frame / 30 }));
  expect(lastSkillActionFrame(projectSkillCastTiming(actions))).toBe(39);
  expect(lastSkillActionFrame(projectSkillCastTiming([]))).toBe(0);
});

it('提前中断取中断帧，尚无操作边界时保留实际起手帧', () => {
  const timing = {
    starts: new Map([['a', 10]]),
    durations: new Map<string, number>(),
    interruptions: new Map<string, number>(),
    placements: new Map<string, number>(),
  };
  expect(lastSkillActionFrame(timing)).toBe(10);
  timing.interruptions.set('a', 22);
  expect(lastSkillActionFrame(timing)).toBe(22);
  timing.durations.set('a', 40);
  expect(lastSkillActionFrame(timing)).toBe(22);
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
