import { expect, it } from 'vitest';
import { mobileDurationBars } from './mobileCastPresentation';

it('附着图标不占持续条位置，同次连携的异常和冷却不能相互覆盖', () => {
  const common = {
    targetId: 'enemy',
    startFrame: 10,
    endFrame: 40,
    layers: 1,
    enhanceCount: 1,
    enabled: true,
    placement: 'upper',
  } as const;
  const bars = mobileDurationBars(
    [
      { segment: { ...common, instanceId: 1, buffId: 'heat' }, icon: 'heat' },
      { segment: { ...common, instanceId: 2, buffId: 'corrosion' }, icon: 'corrosion' },
    ],
    new Set(['heat']),
    -5,
    [{ startFrame: 10, endFrame: 110 }],
  );
  expect(bars).toHaveLength(2);
  expect(bars[0]).toMatchObject({ kind: 'effect', color: '#8c8c8c' });
  expect(bars[1]).toMatchObject({ kind: 'cooldown', startFrame: 5, endFrame: 105 });
  expect(bars[0]!.lane).not.toBe(bars[1]!.lane);
});
