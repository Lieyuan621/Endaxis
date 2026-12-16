import { describe, expect, it } from 'vitest';
import { endChanneling, tickChanneling } from './channelingActionExecution';
import { createChannelingActionState } from '../state/actionState';
import type { EntityTargetRef } from '../../game-data/logicalAbilityEntity';

describe('Channeling 部位计数', () => {
  it('部位退场后主体不能重获次数，执行仍绑定部位，其他敌人独立计数', () => {
    const state = createChannelingActionState();
    const body: EntityTargetRef = { kind: 'enemy', enemyId: 'enemy:body' };
    const other: EntityTargetRef = { kind: 'enemy', enemyId: 'enemy:other' };
    const part: EntityTargetRef = { kind: 'abilityEntity', instanceId: 1 };
    const parameters = {
      target: { kind: 'inputTarget' as const },
      executeEachFrame: true,
      catchUpMissedTicks: false,
      triggerIntervalSeconds: 0,
      targetTriggerIntervalSeconds: 0,
      maxCountPerTarget: 1,
    };
    const hits: EntityTargetRef[] = [];
    const countTarget = (target: EntityTargetRef) =>
      target.kind === 'abilityEntity' ? body : target;
    tickChanneling(
      state,
      parameters,
      0,
      0,
      () => [{ kind: 'spatialPoint', pointId: 10 }, part],
      target => hits.push(target),
      countTarget,
    );
    expect([...state.targets.keys()]).toEqual(['enemy:body']);
    const restored = structuredClone(state);
    tickChanneling(
      restored,
      parameters,
      1,
      1 / 30,
      () => [body, other],
      target => hits.push(target),
      countTarget,
    );
    expect(hits).toEqual([part, other]);
  });

  it.each([false, true])(
    '首个目标同步结束引导后不再计数、执行其余目标或补轮次（逐帧=%s）',
    executeEachFrame => {
      const state = createChannelingActionState();
      state.checkFrame = 0;
      let hits = 0;
      tickChanneling(
        state,
        {
          target: { kind: 'inputTarget' },
          executeEachFrame,
          catchUpMissedTicks: true,
          triggerIntervalSeconds: 0.1,
          targetTriggerIntervalSeconds: 0,
          maxCountPerTarget: -1,
        },
        3,
        0.3,
        () => [
          { kind: 'enemy', enemyId: 'one' },
          { kind: 'enemy', enemyId: 'two' },
        ],
        () => {
          if (++hits === 1) endChanneling(state);
        },
      );
      expect([hits, state.scanCount, state.targets.size]).toEqual([1, 0, 0]);
    },
  );
});
