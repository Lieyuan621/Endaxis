import { frameToTimelinePx } from './timelineGeometry';

export type TimelineOperationMarkerKind = 'skill' | 'combo' | 'ultimate' | 'switch';
export type OperationKeycapMode = 'keyboard' | 'gamepad';

export interface TimelineOperationMarkerInput {
  readonly id: string;
  readonly kind: TimelineOperationMarkerKind;
  readonly trackIndex: number;
  readonly frame: number;
  readonly durationFrames?: number;
  readonly perfect?: boolean;
}

export type TimelineOperation =
  | TimelineOperationMarkerInput
  | {
      readonly id: string;
      readonly kind: 'recorded';
      readonly frame: number;
      readonly label: string;
      readonly hold: boolean;
      readonly textWidth: number;
      readonly durationFrames: number;
    };

export interface TimelineOperationMarkerLayout {
  readonly id: string;
  readonly kind: TimelineOperationMarkerKind | 'recorded';
  readonly label: string;
  readonly left: number;
  /** 推定的长按键帽按文字自适应，录制的按键至少覆盖实际按住时间。 */
  readonly width: number | null;
  readonly top: number;
  readonly height: number;
  readonly fontSize: number;
  readonly hold: boolean;
  readonly perfect: boolean;
}

export function skillKeycapKind(operation: string | null) {
  if (operation === 'battleSkill') return 'skill';
  if (operation === 'comboSkill') return 'combo';
  if (operation === 'ultimate') return 'ultimate';
  return null;
}

export function timelineOperationKeycapLabel(
  kind: TimelineOperationMarkerKind,
  trackIndex: number,
  mode: OperationKeycapMode,
  compact = false,
): string {
  if (mode === 'gamepad') {
    // 游戏手柄说明图：技能轮盘为 LB + X/Y/B/A，切人为 LB + 左/上/右/下。
    const skillButtons = ['X', 'Y', 'B', 'A'];
    const switchDirections = ['←', '↑', '→', '↓'];
    if (kind === 'skill') return `LB+${skillButtons[trackIndex]}`;
    if (kind === 'combo') return 'RB';
    if (kind === 'ultimate') return `LB+${skillButtons[trackIndex]}${compact ? 'H' : ' (Hold)'}`;
    return `LB+${switchDirections[trackIndex]}`;
  }
  const key = trackIndex + 1;
  if (kind === 'skill') return String(key);
  if (kind === 'combo') return 'E';
  if (kind === 'ultimate') return compact ? `${key}H` : `${key} (Hold)`;
  return `F${key}`;
}

export function operationKeycap(
  input: TimelineOperation,
  mode: OperationKeycapMode,
  compact = false,
) {
  const { id, kind } = input;
  if (input.kind === 'recorded')
    return { id, kind, label: input.label, hold: input.hold, perfect: false };
  return {
    id,
    kind,
    label: timelineOperationKeycapLabel(input.kind, input.trackIndex, mode, compact),
    hold: kind === 'ultimate',
    perfect: kind === 'combo' && input.perfect === true,
  };
}

/** 推定终结技只用持续时间避让其他键帽。实际录制则直接按住多久就画多长。 */
function keycapSize(input: TimelineOperation, mode: OperationKeycapMode, durationPx: number) {
  if (input.kind === 'recorded') {
    const width = Math.max(input.textWidth, durationPx);
    return { width, span: width };
  }
  const pad = mode === 'gamepad';
  if (input.kind === 'ultimate') return { width: null, span: Math.max(pad ? 78 : 42, durationPx) };
  if (input.kind === 'switch') {
    const width = pad ? 40 : 28;
    return { width, span: width };
  }
  if (!pad) return { width: 20, span: 24 };
  const width = input.kind === 'combo' ? 24 : 40;
  return { width, span: width };
}

export function projectTimelineOperationMarkers(
  inputs: readonly TimelineOperation[],
  prepFrames: number,
  pxPerFrame: number,
  prepExpanded = true,
  keycapMode: OperationKeycapMode = 'keyboard',
): readonly TimelineOperationMarkerLayout[] {
  // 同帧保留轨道输入顺序。每组相交的键帽按最拥挤处的行数决定高度。
  const x = (frame: number) => frameToTimelinePx(frame, prepFrames, pxPerFrame, prepExpanded);
  const markers = inputs
    .map(input => {
      const left = x(input.frame);
      // 技能首尾与相邻键帽使用相同的坐标换算，避免非整数缩放下边界误判为重叠。
      const duration = input.durationFrames ?? 0;
      const durationPx =
        input.kind === 'ultimate' ? x(input.frame + duration) - left : duration * pxPerFrame;
      const { width, span } = keycapSize(input, keycapMode, durationPx);
      return { input, left, width, right: left + span, row: 0 };
    })
    .sort((a, b) => a.left - b.left);
  const result: TimelineOperationMarkerLayout[] = [];
  let start = 0;
  while (start < markers.length) {
    const ends: number[] = [];
    // 折叠时视口左边的准备期键帽沿用首组行高，跨过左边界的键帽也归入同组。
    let right = Math.max(-1, markers[start]!.right);
    let end = start;
    do {
      const marker = markers[end++]!;
      const free = ends.findIndex(x => x + 1 <= marker.left);
      marker.row = free < 0 ? ends.length : free;
      ends[marker.row] = marker.right;
      right = Math.max(right, marker.right);
    } while (end < markers.length && markers[end]!.left < right);
    const depth = ends.length;
    const height = depth <= 2 ? 14 : depth === 3 ? 12 : 10;
    const step = depth <= 2 ? 16 : depth === 3 ? 13 : 10;
    for (; start < end; start++) {
      const { input, left, width, row } = markers[start]!;
      result.push({
        ...operationKeycap(input, keycapMode),
        left,
        width,
        top: row * step,
        height,
        fontSize: input.kind === 'recorded' || depth <= 3 ? 9 : 8,
      });
    }
  }
  return result;
}
