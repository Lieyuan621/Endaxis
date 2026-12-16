import type { HeldSlotButton, RecordedSlotSkillRequest } from '../state/recordedInputState';

/** 同一帧内的多次设备采样按文件顺序到达 HUD。 */
export type RecordedSkillButtonEvent = { readonly pressIndex: number; readonly timeUs: number } & (
  | { readonly kind: 'press' | 'release' | 'cancel' | 'ultimate'; readonly operatorId: string }
  | { readonly kind: 'combo' }
);

export interface SkillButtonTiming {
  readonly skillPressingUltimateTime: number;
  readonly skillPressingCancelTime: number;
}

interface SkillButtonHost {
  readonly timing?: SkillButtonTiming;
  isPaused(): boolean;
  mode(operatorId: string): HeldSlotButton['mode'] | undefined;
  castSlot(operatorId: string, action: 'battleSkill' | 'ultimate', pressIndex: number): void;
  castCombo(pressIndex: number): void;
}

/** 推进各队员技能按钮的按住状态。普通战技在松手时提交，终结技模式也可以在按住期间提交。 */
export function advanceRecordedSkillButtons(
  held: Map<string, HeldSlotButton>,
  changes: readonly RecordedSkillButtonEvent[],
  frameEndUs: number,
  host: SkillButtonHost,
): void {
  const advance = (timeUs: number) => {
    if (held.size === 0) return;
    if (!host.timing) throw new Error('recorded skill buttons require native press timing');
    const ultimateUs = host.timing.skillPressingUltimateTime * 1e6;
    const cancelUs = host.timing.skillPressingCancelTime * 1e6;
    for (const [id, button] of held) {
      if (!host.isPaused()) button.elapsedUs += Math.max(0, timeUs - button.lastTimeUs);
      button.lastTimeUs = timeUs;
      if (button.elapsedUs > cancelUs + 1e-6) held.delete(id);
      else if (button.mode === 'ultimate' && button.elapsedUs > ultimateUs + 1e-6) {
        held.delete(id);
        // 跨过长按阈值时重新判定。只有复用战技键的长按会在终结技不可用时改放战技。
        const mode = host.mode(id);
        if (mode)
          host.castSlot(id, mode === 'ultimate' ? 'ultimate' : 'battleSkill', button.pressIndex);
      }
    }
  };
  for (const change of changes) {
    advance(change.timeUs);
    if (change.kind === 'combo') {
      host.castCombo(change.pressIndex);
      continue;
    }
    if (change.kind === 'ultimate') {
      host.castSlot(change.operatorId, 'ultimate', change.pressIndex);
      continue;
    }
    if (change.kind === 'press') {
      for (const [id, button] of held) if (id !== change.operatorId) button.mode = 'normal';
      const mode = host.mode(change.operatorId);
      if (mode)
        held.set(change.operatorId, {
          pressIndex: change.pressIndex,
          mode,
          elapsedUs: 0,
          lastTimeUs: change.timeUs,
        });
      continue;
    }
    const button = held.get(change.operatorId);
    if (button?.pressIndex !== change.pressIndex) continue;
    held.delete(change.operatorId);
    if (change.kind === 'release')
      host.castSlot(change.operatorId, 'battleSkill', button.pressIndex);
  }
  advance(frameEndUs);
}

/** 返回本帧结束时是否仍需缓存该请求。 */
export function advancePendingSlotSkill(
  request: RecordedSlotSkillRequest,
  input: {
    deltaSeconds: number;
    selected: boolean;
    attackPressed: boolean;
    retry(): 'started' | 'waiting' | 'unavailable';
  },
): boolean {
  request.remainingSeconds -= input.deltaSeconds;
  return (
    input.selected &&
    request.remainingSeconds > 1e-5 &&
    !input.attackPressed &&
    input.retry() === 'waiting'
  );
}
