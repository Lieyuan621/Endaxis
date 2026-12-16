/** 按起点顺序放入区间。前一个区间结束的同一帧即可复用该行。 */
export function reserveTimelineLane(ends: number[], startFrame: number, endFrame: number) {
  const free = ends.findIndex(end => end <= startFrame);
  const lane = free < 0 ? ends.length : free;
  ends[lane] = endFrame;
  return lane;
}
