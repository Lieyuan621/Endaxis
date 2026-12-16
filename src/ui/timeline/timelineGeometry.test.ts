import { describe, expect, it } from 'vitest';
import {
  COLLAPSED_PREP_WIDTH_PX,
  condensedTimelinePxToExactFrame,
  frameToCondensedTimelinePx,
  frameToTimelinePx,
  resolveTimelineCursorGuidePosition,
  timelinePxToExactFrame,
  timelinePxToFrame,
  timelineTotalWidth,
} from './timelineGeometry';

describe('timeline geometry', () => {
  it.each([true, false])('移动端准备区展开=%s 时可从像素精确还原拖动位置', expanded => {
    for (const frame of [-150, -75.75, -1, 0, 1, 180.25]) {
      const px = frameToCondensedTimelinePx(frame, 150, 5 / 3, expanded);
      expect(condensedTimelinePxToExactFrame(px, 150, 5 / 3, expanded)).toBeCloseTo(frame, 8);
    }
  });
  it('moves hidden history outside the visible interval without squeezing its contents', () => {
    expect(frameToTimelinePx(-150, 150, 2, false)).toBe(18 - 300);
    expect(frameToTimelinePx(-75, 150, 2, false)).toBe(18 - 150);
    expect(frameToTimelinePx(0, 150, 2, false)).toBe(COLLAPSED_PREP_WIDTH_PX);
    expect(frameToTimelinePx(30, 150, 2, false)).toBe(COLLAPSED_PREP_WIDTH_PX + 60);
    expect(timelinePxToExactFrame(COLLAPSED_PREP_WIDTH_PX / 2, 150, 2, false)).toBe(-4.5);
    expect(timelinePxToFrame(COLLAPSED_PREP_WIDTH_PX + 60, 150, 2, false)).toBe(30);
    expect(timelineTotalWidth(150, 900, 2, false)).toBe(COLLAPSED_PREP_WIDTH_PX + 1800);
  });

  it('condenses preparation history for read-only monitor displays', () => {
    expect(frameToCondensedTimelinePx(-150, 150, 2, false)).toBe(0);
    expect(frameToCondensedTimelinePx(-75, 150, 2, false)).toBe(9);
    expect(frameToCondensedTimelinePx(0, 150, 2, false)).toBe(COLLAPSED_PREP_WIDTH_PX);
    expect(frameToCondensedTimelinePx(30, 150, 2, false)).toBe(COLLAPSED_PREP_WIDTH_PX + 60);
  });

  it('keeps fractional frames available until callers perform snapping', () => {
    expect(timelinePxToExactFrame(383, 150, 2)).toBe(41.5);
    expect(timelinePxToExactFrame(18 + 61, 150, 2, false)).toBe(30.5);
    expect(timelinePxToFrame(383, 150, 2)).toBe(42);
  });

  it('keeps the guide under the pointer while clamping its sample frame', () => {
    expect(resolveTimelineCursorGuidePosition(120, 150, 900, 2)).toEqual({
      leftPx: 120,
      sampleFrame: -90,
    });
    expect(resolveTimelineCursorGuidePosition(384, 150, 900, 2)).toEqual({
      leftPx: 384,
      sampleFrame: 42,
    });
    expect(resolveTimelineCursorGuidePosition(9999, 150, 900, 2)).toEqual({
      leftPx: 2100,
      sampleFrame: 900,
    });
  });
});
