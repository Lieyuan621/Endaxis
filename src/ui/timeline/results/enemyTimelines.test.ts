import { expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { projectEnemyTimelines } from './enemyTimelines';

it('主目标高亮跟随手动切换、切出和死亡，不高亮未出生的敌人', () => {
  const event = (frame: number, targetId: string, current: string): CombatReceiptEntry => ({
    frame,
    time: frame / 30,
    sequence: frame,
    targetId,
    event: 'EnemyLifecycleChanged',
    data: { current },
  });
  const rows = projectEnemyTimelines(
    [
      event(0, 'a', 'present'),
      event(0, 'c', 'present'),
      event(10, 'b', 'present'),
      event(40, 'b', 'absent'),
      event(50, 'b', 'present'),
      event(60, 'b', 'dead'),
    ],
    { order: ['a', 'b', 'c'], switches: [{ frame: 20, targetId: 'b' }] },
    -10,
    80,
  );
  const points = [-10, 0, 20, 40, 50, 60, 80];
  const selected = points.slice(0, -1).map((start, index) => {
    const targets = [...rows].filter(([, row]) =>
      row.segments.some(
        segment => segment.mainTarget && segment.start <= start && start < segment.end,
      ),
    );
    expect(targets.length).toBeLessThanOrEqual(1);
    return { start, end: points[index + 1], targetId: targets[0]?.[0] };
  });
  expect(selected).toEqual([
    { start: -10, end: 0, targetId: undefined },
    { start: 0, end: 20, targetId: 'a' },
    { start: 20, end: 40, targetId: 'b' },
    { start: 40, end: 50, targetId: 'a' },
    { start: 50, end: 60, targetId: 'b' },
    { start: 60, end: 80, targetId: 'a' },
  ]);
  expect(rows.get('b')?.death).toBe(60);
  expect(rows.get('b')?.segments).toEqual([
    { start: 10, end: 20, present: true, mainTarget: false },
    { start: 20, end: 40, present: true, mainTarget: true },
    { start: 40, end: 50, present: false, mainTarget: false },
    { start: 50, end: 60, present: true, mainTarget: true },
  ]);
  expect(rows.get('c')?.segments).toEqual([
    { start: 0, end: 80, present: true, mainTarget: false },
  ]);
});

it('同帧先结算全部出生和死亡，再选择目标，终止帧的死亡也保留', () => {
  const events = ['a', 'b', 'c', 'a', 'b'].map((targetId, sequence) => ({
    targetId,
    sequence,
    frame: [0, 10, 10, 10, 30][sequence]!,
    time: sequence / 30,
    event: 'EnemyLifecycleChanged',
    data: { current: sequence < 3 ? 'present' : 'dead' },
  }));
  const rows = projectEnemyTimelines(
    events,
    { order: ['a', 'b', 'c'], switches: [{ frame: 10, targetId: 'c' }] },
    0,
    30,
  );
  expect(rows.get('a')?.segments).toEqual([{ start: 0, end: 10, present: true, mainTarget: true }]);
  expect(rows.get('b')?.segments).toEqual([
    { start: 10, end: 30, present: true, mainTarget: false },
  ]);
  expect(rows.get('c')?.segments).toEqual([
    { start: 10, end: 30, present: true, mainTarget: true },
  ]);
  expect(rows.get('b')?.death).toBe(30);
});
