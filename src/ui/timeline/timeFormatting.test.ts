import { expect, it } from 'vitest';
import { formatFrameSeconds, formatTimelineFrame } from './timeFormatting';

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

it.each([
  [0, '0s', '0s', '0.00s'],
  [3, '0.10s', '0.1s', '0.10s'],
  [30, '1s', '1s', '1.00s'],
  [-35, '-1.17s', '-1.17s', '-1.17s'],
] as const)('第 %i 帧在详情、技能条和精确时间中的显示', (frame, detail, compact, fixed) => {
  expect(formatFrameSeconds(frame)).toBe(detail);
  expect(formatFrameSeconds(frame, 'compact')).toBe(compact);
  expect(formatFrameSeconds(frame, 'fixed')).toBe(fixed);
});
