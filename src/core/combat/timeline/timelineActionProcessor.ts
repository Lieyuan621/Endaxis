import {
  createTimelineActionState,
  type ActionSequenceState,
  type TimelineRuntimeState,
} from '../state/actionState';
import {
  compileTimelineActionIntervals,
  endTimelineActions,
  finishTimelineActions,
  jumpToTimelineActions,
  resetTimelineActions,
  tickTimelineActions,
  type TimelineActionExecutionHost,
  type TimelineActionProgram,
} from './timelineActionExecution';

/** 固定帧调度器消费的不可变行为区间。 */
export interface TimelineExecution<State> {
  readonly runtimeState: State;
  execute(): void;
  reset(): void;
  tick(deltaTime: number): void;
  end(): void;
}

export interface TimelineAction<State = ActionSequenceState> {
  readonly startFrame: number;
  readonly endFrame?: number;
  readonly sequence: TimelineExecution<State>;
}

/** 调度行为开始和结束时调用的同步生命周期端口。 */
export interface TimelineActionLifecycleSink<State = ActionSequenceState> {
  started?(action: TimelineAction<State>, sourceIndex: number, currentFrame: number): void;
  ended?(action: TimelineAction<State>, sourceIndex: number, currentFrame: number): void;
}

/** 固定区间和动作实例属于执行器，进度与动作状态单独保存在切面。 */
export class TimelineActionProcessor<State = ActionSequenceState> {
  readonly #host: TimelineHost<State>;
  readonly runtimeState: TimelineRuntimeState<State>;

  /** 按配置顺序绑定，保证实例身份稳定。切面按起始帧顺序查找原有状态。 */
  static bind<Input, State>(
    actions: readonly { startFrame: number; endFrame?: number; sequence: Input }[],
    bind: (input: Input, saved?: State) => TimelineExecution<State>,
    lifecycle: TimelineActionLifecycleSink<State>,
    saved?: TimelineRuntimeState<State>,
  ): TimelineActionProcessor<State> {
    if (saved && saved.sequences.length !== actions.length)
      throw new Error('timeline state does not match program length');
    const program = compileTimelineActionIntervals(actions);
    const bound: TimelineAction<State>[] = [];
    actions.forEach((action, sourceIndex) => {
      const index = program.sourceOrder[sourceIndex]!;
      const sequence = bind(action.sequence, saved?.sequences[index]);
      if (saved && sequence.runtimeState !== saved.sequences[index])
        throw new Error('timeline sequence is not bound to the supplied state');
      bound[index] = { ...action, sequence };
    });
    return new TimelineActionProcessor(new TimelineHost(program, bound, lifecycle), saved);
  }

  private constructor(host: TimelineHost<State>, saved?: TimelineRuntimeState<State>) {
    this.#host = host;
    this.runtimeState = saved ?? {
      scheduling: createTimelineActionState(),
      sequences: host.actions.map(action => action.sequence.runtimeState),
    };
  }

  get isComplete(): boolean {
    return (
      this.runtimeState.scheduling.nextPendingIndex === this.#host.program.schedule.length &&
      this.runtimeState.scheduling.active.length === 0
    );
  }

  reset(): void {
    resetTimelineActions(this.runtimeState.scheduling, this.#host);
  }

  tick(currentFrame: number, deltaTime: number): void {
    tickTimelineActions(this.runtimeState.scheduling, currentFrame, deltaTime, this.#host);
  }

  /** 向前跳转，目标帧上的待执行序列保留到下一次 Tick。 */
  jumpTo(destinationFrame: number, currentFrame: number): void {
    jumpToTimelineActions(this.runtimeState.scheduling, destinationFrame, currentFrame, this.#host);
  }

  /** 结束活动项，丢弃全部尚未开始项。 */
  finish(currentFrame: number): void {
    finishTimelineActions(this.runtimeState.scheduling, currentFrame, this.#host);
  }

  end(currentFrame: number): void {
    endTimelineActions(this.runtimeState.scheduling, currentFrame, this.#host);
  }
}

/** 当前进入中的区间只存在于同步调用栈，不写入切面。 */
class TimelineHost<State> implements TimelineActionExecutionHost {
  starting: number | null = null;
  startingJumpDestination: number | null = null;

  constructor(
    readonly program: TimelineActionProgram,
    readonly actions: readonly TimelineAction<State>[],
    readonly lifecycle: TimelineActionLifecycleSink<State>,
  ) {}

  reset(index: number): void {
    this.actions[index]!.sequence.reset();
  }
  execute(index: number): void {
    this.actions[index]!.sequence.execute();
  }
  tick(index: number, deltaTime: number): void {
    this.actions[index]!.sequence.tick(deltaTime);
  }
  end(index: number): void {
    this.actions[index]!.sequence.end();
  }
  started(index: number, frame: number): void {
    this.lifecycle.started?.(
      this.actions[index]!,
      this.program.schedule[index]!.sourceIndex,
      frame,
    );
  }
  ended(index: number, frame: number): void {
    this.lifecycle.ended?.(this.actions[index]!, this.program.schedule[index]!.sourceIndex, frame);
  }
}
