/**
 * Next 时间轴 UI 共用的整数帧几何换算。
 * 准备阶段显示在战斗第 0 帧左侧，但项目和模拟中的帧身份保持不变。
 */
export const COLLAPSED_PREP_WIDTH_PX = 18;
// 100% 缩放下 10 帧约 16.7px；至少 11 帧才放得下 18px 折叠栏。
export const MIN_COLLAPSIBLE_PREP_FRAMES = 11;

export function frameToTimelinePx(
  frame: number,
  prepFrames: number,
  pxPerFrame: number,
  prepExpanded = true,
): number {
  if (prepExpanded || prepFrames <= 0) return (frame + prepFrames) * pxPerFrame;
  // 折叠是裁掉历史视野，不是压缩历史时间；跨边界的持续效果仍保持原比例。
  return COLLAPSED_PREP_WIDTH_PX + frame * pxPerFrame;
}

/**
 * 展示用折叠投影：把准备阶段等比压缩到 18px，战斗阶段仍保持原缩放比。
 *
 * 资源监视区需要展示被折叠的历史趋势；编辑时间轴仍使用
 * `frameToTimelinePx`，以便隐藏历史内容并阻止向其中写入新操作。
 */
export function frameToCondensedTimelinePx(
  frame: number,
  prepFrames: number,
  pxPerFrame: number,
  prepExpanded = true,
): number {
  if (!prepExpanded && prepFrames > 0 && frame < 0) {
    return ((frame + prepFrames) / prepFrames) * COLLAPSED_PREP_WIDTH_PX;
  }
  return frameToTimelinePx(frame, prepFrames, pxPerFrame, prepExpanded);
}

export function timelinePxToExactFrame(
  px: number,
  prepFrames: number,
  pxPerFrame: number,
  prepExpanded = true,
): number {
  if (!(pxPerFrame > 0)) throw new RangeError('pxPerFrame must be positive');
  if (prepExpanded || prepFrames <= 0) return px / pxPerFrame - prepFrames;
  return (px - COLLAPSED_PREP_WIDTH_PX) / pxPerFrame;
}

/** 移动端的纵轴和监控曲线一样压缩准备区，触摸位置需要按同一比例还原。 */
export function condensedTimelinePxToExactFrame(
  px: number,
  prepFrames: number,
  pxPerFrame: number,
  prepExpanded = true,
) {
  if (!prepExpanded && prepFrames > 0 && px < COLLAPSED_PREP_WIDTH_PX)
    return (px / COLLAPSED_PREP_WIDTH_PX - 1) * prepFrames;
  return timelinePxToExactFrame(px, prepFrames, pxPerFrame, prepExpanded);
}

export function timelinePxToFrame(
  px: number,
  prepFrames: number,
  pxPerFrame: number,
  prepExpanded = true,
): number {
  return Math.round(timelinePxToExactFrame(px, prepFrames, pxPerFrame, prepExpanded));
}

export function timelineTotalWidth(
  prepFrames: number,
  durationFrames: number,
  pxPerFrame: number,
  prepExpanded = true,
): number {
  return frameToTimelinePx(durationFrames, prepFrames, pxPerFrame, prepExpanded);
}

/**
 * 一次缩放或准备区变更对应一把时间尺。编辑层裁掉折叠区，监控曲线保留压缩的准备期趋势。
 * 将正反换算绑定到同一份参数，避免滚动或切换方案时图层继续用旧比例命中。
 */
export function createTimelineAxis(prepFrames: number, pxPerFrame: number, prepExpanded: boolean) {
  return {
    prepFrames,
    x: (frame: number) => frameToTimelinePx(frame, prepFrames, pxPerFrame, prepExpanded),
    monitorX: (frame: number) =>
      frameToCondensedTimelinePx(frame, prepFrames, pxPerFrame, prepExpanded),
    frame: (x: number) => timelinePxToFrame(x, prepFrames, pxPerFrame, prepExpanded),
  };
}
export type TimelineAxis = ReturnType<typeof createTimelineAxis>;

export interface TimelineCursorGuidePosition {
  /** 辅助线在时间轴内容区内的真实像素位置。 */
  readonly leftPx: number;
  /** 该位置对应的可采样现实帧，包含准备区的负帧。 */
  readonly sampleFrame: number;
}

/**
 * 将鼠标位置解析为悬停辅助线位置和模拟采样帧。
 *
 * 辅助线必须紧跟鼠标，不能吸附到编辑光标；采样帧则必须限制在准备区与战斗区间内。
 */
export function resolveTimelineCursorGuidePosition(
  pointerPx: number,
  prepFrames: number,
  durationFrames: number,
  pxPerFrame: number,
  prepExpanded = true,
): TimelineCursorGuidePosition {
  const width = timelineTotalWidth(prepFrames, durationFrames, pxPerFrame, prepExpanded);
  const leftPx = Math.max(0, Math.min(width, pointerPx));
  const sampleFrame = Math.max(
    -prepFrames,
    Math.min(durationFrames, timelinePxToFrame(leftPx, prepFrames, pxPerFrame, prepExpanded)),
  );
  return { leftPx, sampleFrame };
}
