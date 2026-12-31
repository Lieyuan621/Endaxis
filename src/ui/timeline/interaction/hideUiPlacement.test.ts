import { expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { perlica } from '../../../data/operators/perlica.generated';
import { resolveSkillGroupPlacementSkills } from '../../../application/editor/skillGroupPlacement';
import {
  hideUiDurations,
  initialHideUiFrames,
  placementInput,
  projectHideUiPlacementIntervals,
  snapSkillPlacementDelta,
} from './hideUiPlacement';

const event = (frame: number, active: boolean, sourceActionId = 'cast'): CombatReceiptEntry => ({
  sequence: frame,
  frame,
  time: frame / 30,
  event: 'UltimatePresentationChanged',
  sourceId: 'operator',
  data: { active, sourceActionId: 'skill-definition', sourceCastId: sourceActionId },
});

it('uses HideUI state changes and snaps to the first input frame after OnEnd', () => {
  const intervals = projectHideUiPlacementIntervals([event(10, true), event(20, false)]);
  expect(intervals).toEqual([{ startFrame: 10, endFrame: 21 }]);
  expect(snapSkillPlacementDelta([9], 0, intervals)).toBe(0);
  expect(snapSkillPlacementDelta([10], 0, intervals)).toBe(11);
  expect(snapSkillPlacementDelta([20], 0, intervals)).toBe(1);
  expect(snapSkillPlacementDelta([21], 0, intervals)).toBe(0);
});

it('preserves group spacing, skips consecutive intervals and respects movement bounds', () => {
  const intervals = [
    { startFrame: 10, endFrame: 21 },
    { startFrame: 21, endFrame: 31 },
  ];
  expect(snapSkillPlacementDelta([0, 15], 0, intervals)).toBe(31);
  expect(snapSkillPlacementDelta([15], 0, intervals, 15)).toBeNull();
  expect(snapSkillPlacementDelta([], 12, intervals)).toBe(12);
});

it('ignores the moved source and follows direct boolean writes rather than reference counting', () => {
  const entries = [
    event(1, true, 'first'),
    event(5, true, 'second'),
    event(10, false, 'first'),
    event(20, false, 'second'),
  ];
  expect(projectHideUiPlacementIntervals(entries)).toEqual([{ startFrame: 1, endFrame: 11 }]);
  expect(projectHideUiPlacementIntervals(entries, new Set(['first']))).toEqual([
    { startFrame: 5, endFrame: 21 },
  ]);
  expect(projectHideUiPlacementIntervals(entries, new Set(['first', 'second']))).toEqual([]);
  expect(hideUiDurations(entries).size).toBe(0);
});

it('does not invent a natural end for an interval still active at the simulation boundary', () => {
  expect(projectHideUiPlacementIntervals([event(5, true)])).toEqual([
    { startFrame: 5, endFrame: Infinity },
  ]);
  expect(snapSkillPlacementDelta([10], 0, [{ startFrame: 5, endFrame: Infinity }])).toBeNull();
});

it('较早的终结技向右移动时保留整段演出，越过起点后吸附到另一侧', () => {
  const entries = [
    event(150, true, 'moving'),
    event(205, false, 'moving'),
    event(300, true, 'fixed'),
    event(352, false, 'fixed'),
  ];
  const fixed = projectHideUiPlacementIntervals(entries, new Set(['moving']));
  const input = placementInput(150, hideUiDurations(entries).get('moving'));
  const snap = (frame: number) => 150 + snapSkillPlacementDelta([input], frame - 150, fixed)!;
  expect([243, 244, 245, 299, 300, 352, 353, 354].map(snap)).toEqual([
    243, 244, 244, 244, 353, 353, 353, 354,
  ]);
  expect(snapSkillPlacementDelta([input], 150, fixed, 180)).toBeNull();
});

it('整组移动时保留相对位置，左侧不足以容纳演出时跳过冲突区间', () => {
  const input = placementInput(10, 56);
  const fixed = [{ startFrame: 50, endFrame: 100 }];
  expect(snapSkillPlacementDelta([input], 0, fixed, 200, -10)).toBe(90);
  expect(snapSkillPlacementDelta([input], 0, fixed, 200, -20)).toBe(-16);
  expect(snapSkillPlacementDelta([input, 80], 0, fixed, 200, -20)).toBe(90);
  expect(snapSkillPlacementDelta([input], 0, fixed, 89, -10)).toBeNull();
});

it('首次放置按演出结束后的首个输入帧避让，不用技能块全长或冻屏长度', () => {
  const group = perlica.skillGroups.find(g => g.key === 'ultimate')!;
  const [skill] = resolveSkillGroupPlacementSkills(group, perlica);
  const frames = initialHideUiFrames(skill!);
  expect(frames).toBe(53);
  expect(
    snapSkillPlacementDelta([placementInput(270, frames)], 0, [{ startFrame: 300, endFrame: 356 }]),
  ).toBe(-23);
});
