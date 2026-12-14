import { requireEnemyEnvironment } from '../state/environmentState';
import { CombatResources, type CombatResourceSnapshot } from '../resources/combatResources';
import { sameScheduledPrefix } from './scheduledInputBoundary';
import { sameScheduledSkillInput } from './combatInputRuntime';
import { sameDodgeInput } from '../skills/dodgeInputRuntime';
import { sameExternalEventInput } from '../events/externalCombatEventRuntime';
import type { CombatStateGraph } from '../state/combatState';
import type { CombatRuntimeAssembly } from './combatRuntimeAssembly';
import type { CombatFrameInput } from './combatFrameInput';
import type { CombatSkillPrograms } from '../skills/combatSkillPrograms';
import type { CombatReceiptEntry } from '../receipt/combatReceipt';
import type { CombatReceiptView, CombatReceiptCursor } from '../receipt/combatReceiptHistory';

const combatCheckpointIdentity: unique symbol = Symbol('combat runtime checkpoint');

export interface CombatRuntimeCheckpoint {
  readonly [combatCheckpointIdentity]: true;
}

export type RestoreCombatRuntimeAssembly = (
  graph: CombatStateGraph,
  skillPrograms: CombatSkillPrograms,
  history: CombatReceiptView,
) => CombatRuntimeAssembly;

interface SavedCombatRuntime {
  readonly fixedInputs: CombatRuntimeAssembly['fixedInputPrograms'];
  readonly graph: CombatStateGraph;
  readonly skillPrograms: CombatSkillPrograms;
  readonly history: CombatReceiptView;
}

/** 只摘取结算需要的值。完整状态图仅供切面和显式调试读取。 */
export function snapshotStandardCombat(
  assembly: CombatRuntimeAssembly,
  initial: CombatResourceSnapshot,
) {
  const graph = assembly.stateGraph;
  if (graph.environment === null)
    throw new Error('standard combat result requires environment state');
  const primary = requireEnemyEnvironment(graph.enemies, graph.primaryEnemyId).vitals;
  const enemyVitalsById = Object.fromEntries(
    Array.from(graph.enemies.keys(), id => {
      const { initialVitals, vitals } = requireEnemyEnvironment(graph.enemies, id);
      return [
        id,
        Object.freeze({
          initialHealth: initialVitals.health,
          maxHealth: initialVitals.maxHealth,
          initialPoise: initialVitals.poise,
          maxPoise: initialVitals.maxPoise,
          finalPoise: vitals.poise,
        }),
      ] as const;
    }),
  );
  return {
    frame: graph.shared.clock.frame,
    history: assembly.receipt.history.snapshot(),
    // 结果沿用构筑上限，不能套用仍处于生效期的临时上限解析器。
    finalResources: new CombatResources(initial, {}, graph.shared.resources).snapshot(),
    finalEnemyHealth: primary.health,
    enemyVitalsById: Object.freeze(enemyVitalsById),
    maxHealth: primary.maxHealth,
    maxPoise: primary.maxPoise,
    finalPoise: primary.poise,
  };
}

/** 切面持有数据图副本和技能登记表，共享固定程序。新装配恢复成功后才替换当前分支。 */
export class CombatRuntimeSession {
  #current: CombatRuntimeAssembly;
  readonly #restoreAssembly: RestoreCombatRuntimeAssembly;
  readonly #checkpoints = new WeakMap<CombatRuntimeCheckpoint, SavedCombatRuntime>();
  #phase: 'idle' | 'advancing' | 'saving' | 'restoring' | 'faulted' = 'idle';
  #generation = 0;
  /** 会话一旦由逐帧输入驱动，省略输入仅表示空帧，不重新启用旧排程。 */
  #liveInputs = false;

  constructor(current: CombatRuntimeAssembly, restoreAssembly: RestoreCombatRuntimeAssembly) {
    this.#current = current;
    this.#restoreAssembly = restoreAssembly;
  }

  get frame(): number {
    return this.#current.clock.frame;
  }

  /** 恢复后换代；观察缓存和外部句柄可据此拒绝旧分支。 */
  get generation(): number {
    return this.#generation;
  }

  get initialInputPending(): boolean {
    this.#assertIdle('read');
    return this.#current.stateGraph.inputs.initialInputPending;
  }

  /** 只复制所需的新事实；游标属于当前分支，恢复后调用方须重建观察进度。 */
  readReceipts(
    cursor?: CombatReceiptCursor,
    events?: ReadonlySet<string>,
  ): { readonly entries: readonly CombatReceiptEntry[]; readonly cursor: CombatReceiptCursor } {
    this.#assertIdle('read');
    const history = this.#current.receipt.history;
    return history.readSince(cursor ?? history.cursor(), events);
  }

  readHistory(): CombatReceiptView {
    this.#assertIdle('read');
    return this.#current.receipt.history.snapshot();
  }

  readStandardResult(initial: CombatResourceSnapshot) {
    this.#assertIdle('read');
    return snapshotStandardCombat(this.#current, initial);
  }

  readState(): CombatStateGraph {
    this.#assertIdle('read');
    return structuredClone(this.#current.stateGraph);
  }

  freeJumpStartFrame(operatorId: string): number | undefined {
    this.#assertIdle('read');
    return this.#current.stateGraph.operators.get(operatorId)?.ability.freeJump?.startFrame;
  }

  advanceFrame(): void {
    this.advanceFrames(1);
  }

  /** 从完整帧截面提交下一帧输入，调用结束后不保留输入对象。 */
  advanceInputFrame(input: CombatFrameInput): void {
    this.#applyLiveInput(() => this.#current.advanceInputFrame(input));
  }

  /** 提交初始化完成后的第一次输入，帧号不变。 */
  applyInitialInput(input: CombatFrameInput): void {
    this.#applyLiveInput(() => this.#current.applyInitialInput(input));
  }

  #applyLiveInput(apply: () => void): void {
    this.#assertIdle('advance');
    const previousLiveInputs = this.#liveInputs;
    this.#liveInputs = true;
    this.#phase = 'advancing';
    try {
      apply();
      this.#phase = 'idle';
    } catch (error) {
      this.#liveInputs = previousLiveInputs;
      this.#phase = 'faulted';
      throw error;
    }
  }

  advanceFrames(count: number): void {
    this.#assertIdle('advance');
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError('combat session frame count must be a non-negative safe integer');
    }
    this.#phase = 'advancing';
    try {
      if (this.#liveInputs) {
        for (let frame = 0; frame < count; frame += 1) this.#current.advanceInputFrame({});
      } else this.#current.advanceFrames(count);
      this.#phase = 'idle';
    } catch (error) {
      this.#phase = 'faulted';
      throw error;
    }
  }

  save(): CombatRuntimeCheckpoint {
    const checkpoint: CombatRuntimeCheckpoint = Object.freeze({
      [combatCheckpointIdentity]: true as const,
    });
    this.#checkpoints.set(checkpoint, this.#snapshot());
    return checkpoint;
  }

  /** 只保留切面及装配所需的固定程序，原会话可以继续执行或释放。 */
  captureFork(): () => CombatRuntimeSession {
    const saved = this.#snapshot();
    const restore = this.#restoreAssembly;
    const liveInputs = this.#liveInputs;
    return () => CombatRuntimeSession.#branch(saved, restore, liveInputs);
  }

  #snapshot(): SavedCombatRuntime {
    this.#assertIdle('save');
    this.#phase = 'saving';
    try {
      return {
        fixedInputs: this.#current.fixedInputPrograms,
        graph: structuredClone(this.#current.stateGraph),
        skillPrograms: this.#current.combatSkillPrograms.fork(),
        history: this.#current.receipt.history.snapshot(),
      };
    } finally {
      this.#phase = 'idle';
    }
  }

  /** 从保存点建立完全独立的试探会话；父会话不登记候选，也不改变当前分支。 */
  fork(
    checkpoint: CombatRuntimeCheckpoint,
    restoreAssembly: RestoreCombatRuntimeAssembly = this.#restoreAssembly,
  ): CombatRuntimeSession {
    this.#assertIdle('fork');
    return CombatRuntimeSession.#branch(
      this.#requireCheckpoint(checkpoint),
      restoreAssembly,
      this.#liveInputs,
    );
  }

  static #branch(
    saved: SavedCombatRuntime,
    restore: RestoreCombatRuntimeAssembly,
    liveInputs: boolean,
  ): CombatRuntimeSession {
    const branch = new CombatRuntimeSession(
      CombatRuntimeSession.#restoreSaved(saved, restore),
      restore,
    );
    branch.#liveInputs = liveInputs;
    return branch;
  }

  /** 显式释放仍被调用方持有句柄的历史数据；之后该句柄不能再恢复或分叉。 */
  discardCheckpoint(checkpoint: CombatRuntimeCheckpoint): void {
    this.#assertIdle('discard checkpoint');
    if (!this.#checkpoints.delete(checkpoint)) {
      throw new Error('checkpoint does not belong to this combat session');
    }
  }

  restore(
    checkpoint: CombatRuntimeCheckpoint,
    restoreAssembly: RestoreCombatRuntimeAssembly = this.#restoreAssembly,
  ): void {
    if (this.#phase !== 'idle' && this.#phase !== 'faulted') {
      throw new Error(`cannot restore combat session while ${this.#phase}`);
    }
    const saved = this.#requireCheckpoint(checkpoint);
    const previousPhase = this.#phase;
    this.#phase = 'restoring';
    try {
      const candidate = CombatRuntimeSession.#restoreSaved(saved, restoreAssembly);
      this.#current = candidate;
      this.#generation += 1;
      this.#phase = 'idle';
    } catch (error) {
      this.#phase = previousPhase;
      throw error;
    }
  }

  #assertIdle(operation: string): void {
    if (this.#phase !== 'idle') {
      throw new Error(`cannot ${operation} combat session while ${this.#phase}`);
    }
  }

  static #restoreSaved(
    saved: SavedCombatRuntime,
    restore: RestoreCombatRuntimeAssembly,
  ): CombatRuntimeAssembly {
    const programs = saved.skillPrograms.fork();
    const candidate = restore(structuredClone(saved.graph), programs, saved.history);
    const boundary =
      saved.graph.shared.clock.frame + (saved.graph.inputs.initialInputPending ? 0 : 1);
    const original = saved.fixedInputs;
    const next = candidate.fixedInputPrograms;
    if (!sameScheduledPrefix(original.skills, next.skills, boundary, sameScheduledSkillInput))
      throw new Error('restored fixed input prefix does not match program');
    if (!sameScheduledPrefix(original.dodges, next.dodges, boundary, sameDodgeInput))
      throw new Error('restored dodge input prefix does not match program');
    if (!sameScheduledPrefix(original.events, next.events, boundary, sameExternalEventInput))
      throw new Error('restored external event prefix does not match program');
    if (candidate.combatSkillPrograms !== programs) {
      throw new Error('restored combat must use the checkpoint skill program bindings');
    }
    if (candidate.receipt.history.snapshot() !== saved.history) {
      throw new Error('restored combat must retain the saved receipt history without replay');
    }
    return candidate;
  }

  #requireCheckpoint(checkpoint: CombatRuntimeCheckpoint): SavedCombatRuntime {
    const saved = this.#checkpoints.get(checkpoint);
    if (saved === undefined) throw new Error('checkpoint does not belong to this combat session');
    return saved;
  }
}
