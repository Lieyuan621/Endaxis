import { expect, test } from 'vitest';
import { buffMotionChanges } from './useBuffMotion';

const segment = {
  targetId: 'enemy',
  buffId: 'vulnerability',
  instanceId: 1,
  startFrame: 10,
  endFrame: 90,
};
const row = { segment, width: 58, count: 1 };

test('重算后的实例重编号和换行不重播入场，新增段独立淡入，移除不保留旧段', () => {
  const renumbered = { ...row, segment: { ...segment, instanceId: 7, lane: 2 } };
  const added = { ...row, segment: { ...segment, startFrame: 40 } };
  expect(buffMotionChanges([row], [added, renumbered])).toEqual([
    { index: 0, classes: ['timeline-buff-enter'] },
  ]);
  expect(buffMotionChanges([row], [])).toEqual([]);
});

test('同一段可以同时提示层数和终点，隐藏图标及附着虚线不添加无效提示', () => {
  const changed = { width: 80, count: 2, segment: { ...segment, durationEndFrame: 112 } };
  expect(buffMotionChanges([row], [changed])).toEqual([
    { index: 0, classes: ['timeline-buff-layers', 'timeline-buff-end'] },
  ]);
  expect(buffMotionChanges([row], [{ ...changed, count: undefined, attachment: true }])).toEqual(
    [],
  );
  expect(buffMotionChanges([row], [{ ...row, width: 70 }])).toEqual([]);
});

test('敌人摘要按 Buff 种类匹配，换阶段只提示层数', () => {
  const next = { count: 3, segment: { ...segment, startFrame: 45 } };
  expect(buffMotionChanges([row], [next], 'summary')).toEqual([
    { index: 0, classes: ['timeline-buff-layers'] },
  ]);
});

test('不同目标不混用层数，无法分辨旧段或整批变化过多时不误播', () => {
  const another = { count: 2, segment: { ...segment, targetId: 'other' } };
  expect(buffMotionChanges([row], [another])).toEqual([
    { index: 0, classes: ['timeline-buff-enter'] },
  ]);
  expect(buffMotionChanges([row, row], [row])).toEqual([]);
  expect(buffMotionChanges([], [row, another], 'bands', 1)).toBeNull();
});
