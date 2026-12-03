import { expect, it } from 'vitest';
import { formatTimelineFrame } from './timeFormatting';

it.each([
  [0, '0s0f'],
  [1, '0s1f'],
  [29, '0s29f'],
  [30, '1s0f'],
  [45, '1s15f'],
  [-1, '-0s1f'],
  [-45, '-1s15f'],
] as const)('将时间轴第 %i 帧显示为 %s', (frame, label) => {
  expect(formatTimelineFrame(frame)).toBe(label);
});
