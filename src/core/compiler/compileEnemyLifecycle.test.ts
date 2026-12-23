import { describe, expect, it } from 'vitest';
import { compileEnemyLifecycle } from './compileEnemyLifecycle';
describe('敌人时间线状态', () => {
  it('拒绝含糊的同帧切入切出及出生前死亡，未指定出生帧时从战前准备阶段入场', () => {
    expect(() =>
      compileEnemyLifecycle({ spawnFrame: 10, deathFrame: 9, presenceChanges: [] }, 0),
    ).toThrow('deathFrame');
    expect(() =>
      compileEnemyLifecycle(
        {
          spawnFrame: 0,
          presenceChanges: [
            { id: 'leave', frame: 2, present: false },
            { id: 'enter', frame: 2, present: true },
          ],
        },
        0,
      ),
    ).toThrow('presenceChanges[1].frame');
    expect(compileEnemyLifecycle(undefined, -60)).toEqual({
      spawnFrame: -60,
      deathFrame: null,
      presenceChanges: [],
    });
  });
});
