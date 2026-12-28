import { PROJECT_FPS } from '../../core/project/schema';
import {
  PREVIEW_HISTORY_LIMIT,
  PREVIEW_IDLE_MS,
  RECEIPT_BATCH_SIZE,
} from './scenarioSimulationInputs';

interface SavedPrefix<T> {
  readonly frame: number;
  readonly checkpoint: T;
  readonly receiptCount: number;
}

interface PreviewSession<T, R> {
  advance(frame: number): void;
  save(): T;
  readonly receiptCount: number;
  collectResult(): R;
}

const MIN_PREFIX_MS = 25;
const MIN_GAP = 3 * PROJECT_FPS;
const MAX_CHECKPOINTS = 3;

interface PreviewInputs {
  readonly setup: string;
  readonly frames: readonly { frame: number; key: string }[];
}

/** 按实际提交顺序比较。同帧换序也会使这一帧之后的切面失效。 */
export function firstChangedFrame(
  previous: PreviewInputs | undefined,
  current: PreviewInputs,
): number {
  if (!previous || previous.setup !== current.setup) return -Infinity;
  const a = previous.frames;
  const b = current.frames;
  let i = 0;
  while (i < a.length && i < b.length && a[i]!.frame === b[i]!.frame && a[i]!.key === b[i]!.key)
    i++;
  return Math.min(a[i]?.frame ?? Infinity, b[i]?.frame ?? Infinity);
}

/** 首次计算按输入分布取点，避开末尾空白。拖动时在变化帧之前留一秒供左右微调。 */
function checkpointTargets(
  frames: readonly { frame: number }[],
  start: number,
  end: number,
  changed: number,
  latest: { frame: number } | undefined,
) {
  const targets: number[] = [];
  if (!latest) {
    const count = frames.findLastIndex(input => input.frame <= end) + 1;
    if (count >= 4) {
      const early = frames[Math.floor(count / 4)]!.frame - PROJECT_FPS - 1;
      const middle = frames[Math.floor(count / 2)]!.frame - PROJECT_FPS - 1;
      if (early > start && middle - early > MIN_GAP) targets.push(early, middle);
    }
    if (!targets.length) targets.push(Math.floor((start + end) / 2));
  }
  if (Number.isFinite(changed) && changed <= end) {
    const local = changed - PROJECT_FPS - 1;
    while (targets.length && targets.at(-1)! >= local - MIN_GAP) targets.pop();
    targets.push(local);
  }
  return targets.filter(frame => frame > (latest ? latest.frame + MIN_GAP : start));
}

/**
 * 一轮连续编辑共用一条回执历史。切面只记录已完成帧，具体的保存、恢复和释放由会话负责。
 * 仅缩短终止线时保留后面的切面，重新延长时仍可复用。
 */
export class PreviewCheckpoints<T> {
  readonly #saved: SavedPrefix<T>[] = [];
  #expiry: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly now: () => number,
    private readonly clearSession: () => void,
    private readonly release?: (checkpoint: T) => void,
    private readonly shared = false,
  ) {}

  get entries(): readonly SavedPrefix<T>[] {
    return this.#saved;
  }

  // 对方已经在同一块内存上释放了失效切面，只替换本线程的索引。
  adopt(entries: readonly SavedPrefix<T>[]) {
    if (!this.shared) throw new Error('Cannot adopt foreign checkpoints');
    this.#saved.splice(0, this.#saved.length, ...entries);
  }

  resumePoint(changed: number, endFrame: number) {
    return this.#saved.findLast(point => point.frame < changed && point.frame <= endFrame);
  }

  clear(): void {
    if (this.#expiry !== undefined) clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#saved.length = 0;
    this.clearSession();
  }

  run<R>(
    frames: readonly { frame: number }[],
    initialFrame: number,
    endFrame: number,
    changed: number,
    open: (prefix?: SavedPrefix<T>) => PreviewSession<T, R>,
  ): R {
    try {
      while (this.#saved.length && this.#saved.at(-1)!.frame >= changed) this.#dropLatest();
      const saved = this.resumePoint(changed, endFrame);
      const session = open(saved);
      // 只在最后一个切面之后追加，避免把两次分叉的回执前缀混用。
      const latest = this.#saved.at(-1);
      if (saved === latest) {
        const targets = checkpointTargets(frames, initialFrame, endFrame, changed, latest);
        let startedAt = this.now();
        let previousCount = saved?.receiptCount ?? 0;
        for (const frame of targets) {
          session.advance(frame);
          const receiptCount = session.receiptCount;
          if (receiptCount > PREVIEW_HISTORY_LIMIT) break;
          // 快速算出的前缀也可能很长。每个切面单独计算能省下的推进时间和回执传输量。
          if (
            this.now() - startedAt < MIN_PREFIX_MS &&
            receiptCount - previousCount < RECEIPT_BATCH_SIZE
          )
            continue;
          if (this.#saved.length === MAX_CHECKPOINTS) this.#dropLatest();
          this.#saved.push({ frame, receiptCount, checkpoint: session.save() });
          previousCount = receiptCount;
          startedAt = this.now();
        }
      }
      session.advance(endFrame);
      const result = session.collectResult();
      // 共享会话由调度方统一回收，不能让空闲的一方提前丢弃索引。
      if (this.shared) return result;
      if (this.#expiry !== undefined) clearTimeout(this.#expiry);
      this.#expiry = setTimeout(() => this.clear(), PREVIEW_IDLE_MS);
      // Node 工具结束后，无需为预览缓存再等待一个空闲周期。
      this.#expiry.unref?.();
      return result;
    } catch (error) {
      // 失败的执行可能已经保存了新输入的部分结果，不能留给下一轮编辑。
      this.clear();
      throw error;
    }
  }

  #dropLatest(): void {
    const saved = this.#saved.pop()!;
    this.release?.(saved.checkpoint);
  }
}
