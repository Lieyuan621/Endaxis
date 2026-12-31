const PAUSE_MS = 40;
const FIRST_RETRY_MS = 50;
const MAX_RETRY_MS = 160;
const MEDIUM_INTERVAL_MS = 33;
const HIGH_INTERVAL_MS = 50;
const EFFECT_INTERVAL_MS = 65;
const SLOW_EFFECT_INTERVAL_MS = 95;
const MAX_STALE_MS = 70;
const MEDIUM_RECOVERY_FRAMES = 6;
const HIGH_RECOVERY_FRAMES = 18;

/** 只调节拖动中的预览，指针移动和最终提交不走帧采样。 */
export class DragPreviewSchedule {
  private changedAt = 0;
  private startedAt = -Infinity;
  private retryMs = 0;
  private retryAt = 0;
  private interval = 0;
  private effectInterval = 0;
  private frameMs = 1000 / 60;
  private smoothFrames = 0;
  private lastFrame?: number;
  private animation?: number;
  private pendingEffects?: () => void;
  private effectTimer?: ReturnType<typeof setTimeout>;

  constructor(readonly drag: object) {}

  moved() {
    this.changedAt = performance.now();
    if (this.animation === undefined && typeof requestAnimationFrame === 'function') {
      this.animation = requestAnimationFrame(this.sampleFrame);
    }
  }

  started() {
    this.cancelEffects();
    this.startedAt = performance.now();
  }

  discarded() {
    this.retryMs = this.retryMs ? Math.min(this.retryMs * 2, MAX_RETRY_MS) : FIRST_RETRY_MS;
    this.retryAt = performance.now() + this.retryMs;
  }

  published() {
    this.cancelEffects();
    this.retryMs = 0;
    this.retryAt = 0;
  }

  pauseDelayMs() {
    return this.changedAt + PAUSE_MS - performance.now();
  }

  /** 续算快也可能在发布时掉帧。用整次拖动的反馈决定是否暂缓监控与统计更新。 */
  previewEffects(current: boolean, displayMs: number) {
    const elapsed = performance.now() - this.startedAt;
    if (this.pauseDelayMs() <= 0 || (!current && elapsed > MAX_STALE_MS)) return false;
    if (!this.effectInterval && !this.interval && current && elapsed + displayMs < this.frameMs)
      return false;
    this.effectInterval =
      elapsed >= this.frameMs || this.interval === HIGH_INTERVAL_MS
        ? SLOW_EFFECT_INTERVAL_MS
        : EFFECT_INTERVAL_MS;
    return true;
  }

  /** 复用帧采样，让本帧的指针和技能块先绘制，再更新状态区。 */
  showEffects(update: () => void) {
    this.published();
    if (this.animation === undefined) update();
    else this.pendingEffects = update;
  }

  private cancelEffects() {
    this.pendingEffects = undefined;
    if (this.effectTimer !== undefined) clearTimeout(this.effectTimer);
    this.effectTimer = undefined;
  }

  delayMs() {
    const interval = this.effectInterval || this.interval;
    if (!interval && !this.retryAt) return 0;
    // 连续移动只替换目标，不顺延下一次尝试。计算途中已经停稳则立即追上。
    const due = Math.max(this.startedAt + interval, this.retryAt);
    return Math.min(this.changedAt + PAUSE_MS, due) - performance.now();
  }

  private sampleFrame = (now: number) => {
    const update = this.pendingEffects;
    if (update) {
      this.pendingEffects = undefined;
      this.effectTimer = setTimeout(() => {
        this.effectTimer = undefined;
        if (performance.now() - this.startedAt <= MAX_STALE_MS) update();
      }, 0);
    }
    if (this.lastFrame !== undefined) {
      const elapsed = now - this.lastFrame;
      // 用拖动中实际观察到的帧间隔适配高刷屏。恢复比降频慢，避免在两档间来回切换。
      if (elapsed > this.frameMs * 1.5) {
        const severe = this.interval > 0 || elapsed > this.frameMs * 2.5;
        this.interval = severe ? HIGH_INTERVAL_MS : MEDIUM_INTERVAL_MS;
        this.smoothFrames = 0;
      } else if (elapsed > 0) {
        this.frameMs = Math.min(this.frameMs, Math.max(1000 / 240, elapsed));
        const high = this.interval === HIGH_INTERVAL_MS;
        const recovery = high ? HIGH_RECOVERY_FRAMES : MEDIUM_RECOVERY_FRAMES;
        if (this.interval && ++this.smoothFrames >= recovery) {
          this.interval = high ? MEDIUM_INTERVAL_MS : 0;
          this.smoothFrames = 0;
        }
      }
    }
    if (now - this.changedAt < PAUSE_MS) {
      this.lastFrame = now;
      this.animation = requestAnimationFrame(this.sampleFrame);
    } else {
      this.lastFrame = undefined;
      this.animation = undefined;
    }
  };

  dispose() {
    this.cancelEffects();
    if (this.animation !== undefined) cancelAnimationFrame(this.animation);
  }
}
