import { describe, expect, it } from 'vitest';
import type { RecordedAttackState } from '../state/recordedInputState';
import { advanceRecordedAttack } from './recordedAttackInput';

describe('玩家普攻预输入', () => {
  const press = { kind: 'press', pressIndex: 2 } as const;
  const release = { kind: 'release' } as const;
  it('按下松开可以同帧，获准时执行当时请求的技能', () => {
    const state: RecordedAttackState = { heldPressIndex: null, pending: null };
    const starts: string[] = [];
    const host: Parameters<typeof advanceRecordedAttack>[2] = {
      operatorId: 'one',
      deltaSeconds: 1 / 30,
      resolve: () => ({ skillKey: 'A2', cacheTimeSeconds: 0.3, mapping: { kind: 'buff', id: 5 } }),
      cacheSeconds: (_id, cacheTimeSeconds) => cacheTimeSeconds ?? 0.15,
      start: () => 'waiting',
    };
    advanceRecordedAttack(state, [press, release], host);
    expect(state.pending).toStrictEqual({
      operatorId: 'one',
      pressIndex: 2,
      skillKey: 'A2',
      mapping: { kind: 'buff', id: 5 },
      remainingSeconds: 0.3,
    });
    advanceRecordedAttack(state, [], {
      ...host,
      resolve: () => ({ skillKey: 'A1' }),
      start: request => {
        starts.push(request.skillKey);
        return 'started';
      },
    });
    expect(starts).toEqual(['A2']);
    expect(state.pending).toBeNull();
  });
  it('缓存按战斗时间到期，失焦立即作废，松开仅结束持续攻击', () => {
    const state: RecordedAttackState = { heldPressIndex: null, pending: null };
    const host: Parameters<typeof advanceRecordedAttack>[2] = {
      operatorId: 'one',
      deltaSeconds: 0,
      resolve: () => ({ skillKey: 'A1' }),
      cacheSeconds: () => 0.15,
      start: () => 'waiting',
    };
    advanceRecordedAttack(state, [press, release], host);
    advanceRecordedAttack(state, [], host);
    expect(state.pending?.remainingSeconds).toBe(0.15);
    advanceRecordedAttack(state, [], { ...host, deltaSeconds: 0.15 });
    expect(state.pending).toBeNull();
    advanceRecordedAttack(state, [press], host);
    advanceRecordedAttack(state, [{ kind: 'reset' }], host);
    expect(state).toEqual({ heldPressIndex: null, pending: null });
  });
});
