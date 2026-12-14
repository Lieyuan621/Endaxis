import { describe, expect, it } from 'vitest';
import {
  advanceSkillOperableBoundaries,
  beginSkillOperableBoundary,
} from './skillOperableBoundaryRuntime';
import { createSkillOperableBoundaryState } from '../state/abilityState';
import { createStateTestSession } from '../../../test/stateTestSession';

describe('技能显示边界', () => {
  it('在时间膨胀中保存，恢复后可按另一倍率推进，完成登记也一起恢复', () => {
    const state = createSkillOperableBoundaryState();
    beginSkillOperableBoundary(state, 'cast', 1, 0);
    advanceSkillOperableBoundaries(state, 0.25, 1);
    const session = createStateTestSession(state, (step, delta: number) =>
      advanceSkillOperableBoundaries(step.state, delta, 2),
    );
    const saved = session.save();
    expect(session.step(0.75)).toEqual([{ castId: 'cast', durationFrames: 1, reachedAtFrame: 2 }]);
    expect(session.read().pendingByCastId.size).toBe(0);
    session.restore(saved);
    expect(session.step(0.25)).toEqual([]);
    expect(session.read().pendingByCastId.get('cast')!.accumulatedFrames).toBe(0.5);
    session.restore(saved);
    expect(session.step(0.75)).toHaveLength(1);
    expect(() => beginSkillOperableBoundary(session.read(), 'cast', 1, 2)).toThrow('duplicate');
    expect(state.pendingByCastId.get('cast')!.accumulatedFrames).toBe(0.25);
  });

  it.each([
    { start: -3, scale: 1, end: 27 },
    { start: 10, scale: 0.5, end: 70 },
    { start: 0, scale: 0.2, end: 150 },
  ])('第 $start 帧施放后按 $scale 倍速推进，第 $end 帧恰好到达一次', ({ start, scale, end }) => {
    const state = createSkillOperableBoundaryState();
    beginSkillOperableBoundary(state, 'cast', 30, start);
    // 施放当帧不累计。0.2 × 150 的浮点误差不能推迟显示边界。
    for (let frame = start; frame < end; frame++)
      expect(advanceSkillOperableBoundaries(state, scale, frame)).toEqual([]);
    expect(advanceSkillOperableBoundaries(state, scale, end)).toEqual([
      { castId: 'cast', durationFrames: 30, reachedAtFrame: end },
    ]);
    expect(advanceSkillOperableBoundaries(state, scale, end + 1)).toEqual([]);
    expect(() => beginSkillOperableBoundary(state, 'cast', 30, end)).toThrow('duplicate');
  });

  it('与 sequence 是否结束无关，多个 cast 可以重叠跟踪并各自返回一次', () => {
    const state = createSkillOperableBoundaryState();
    beginSkillOperableBoundary(state, 'cast:short', 10, 0);
    beginSkillOperableBoundary(state, 'cast:long', 20, 0);

    for (let frame = 1; frame <= 9; frame += 1) {
      expect(advanceSkillOperableBoundaries(state, 1, frame)).toEqual([]);
    }
    expect(advanceSkillOperableBoundaries(state, 1, 10)).toEqual([
      { castId: 'cast:short', durationFrames: 10, reachedAtFrame: 10 },
    ]);
    // 短序列已经到达，但长序列仍继续累计；本模块不关心前者的 sequence 是否自然结束。
    for (let frame = 11; frame <= 19; frame += 1) {
      expect(advanceSkillOperableBoundaries(state, 1, frame)).toEqual([]);
    }
    expect(advanceSkillOperableBoundaries(state, 1, 20)).toEqual([
      { castId: 'cast:long', durationFrames: 20, reachedAtFrame: 20 },
    ]);
  });

  it('拒绝非法输入、0 delta 不推进，并拒绝同 castId 重复登记', () => {
    const state = createSkillOperableBoundaryState();

    expect(() => beginSkillOperableBoundary(state, '', 30, 0)).toThrow('castId');
    expect(() => beginSkillOperableBoundary(state, 'cast:bad', 0, 0)).toThrow('durationFrames');
    expect(() => beginSkillOperableBoundary(state, 'cast:bad', Number.NaN, 0)).toThrow(
      'durationFrames',
    );
    expect(() => beginSkillOperableBoundary(state, 'cast:bad', 30, 0.5)).toThrow(
      'actualStartFrame',
    );

    beginSkillOperableBoundary(state, 'cast:once', 10, 0);
    expect(() => beginSkillOperableBoundary(state, 'cast:once', 10, 0)).toThrow('duplicate');

    expect(() => advanceSkillOperableBoundaries(state, -1, 1)).toThrow('deltaFrames');
    expect(() => advanceSkillOperableBoundaries(state, Number.POSITIVE_INFINITY, 1)).toThrow(
      'deltaFrames',
    );
    expect(() => advanceSkillOperableBoundaries(state, 1, 1.5)).toThrow('updateFrame');
    expect(advanceSkillOperableBoundaries(state, 1, -1)).toEqual([]);

    expect(advanceSkillOperableBoundaries(state, 0, 10)).toEqual([]);
    expect(advanceSkillOperableBoundaries(state, 1, 1)).toEqual([]);
  });
});
