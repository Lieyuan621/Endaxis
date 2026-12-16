import { expect, it } from 'vitest';
import { resourceDisplayPoints } from './resourceCurveDisplay';

it('holds buildup until the hit, jumps vertically and extends the last known value', () => {
  const input = [
    { frame: -30, value: 0 },
    { frame: 66, value: 10 },
  ];
  expect(resourceDisplayPoints(input, undefined, 300)).toEqual([
    input[0],
    { frame: 66, value: 0 },
    input[1],
    { frame: 300, value: 10 },
  ]);
  expect(input).toHaveLength(2);
});
it('preserves ordered same-frame changes and holds full buildup until recovery', () => {
  const input = [
    { frame: 0, value: 0 },
    { frame: 30, value: 100 },
    { frame: 30, value: 300 },
    { frame: 90, value: 0 },
  ];
  expect(resourceDisplayPoints(input, undefined, 90)).toEqual([
    input[0],
    { frame: 30, value: 0 },
    input[1],
    input[2],
    { frame: 90, value: 300 },
    input[3],
  ]);
});
