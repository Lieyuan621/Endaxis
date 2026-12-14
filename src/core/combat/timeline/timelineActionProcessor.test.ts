import { describe, expect, it, vi } from 'vitest';
import { advanceActionStep, type ActionPhase } from '../actions/actionSequenceExecution';
import { CombatStep } from '../actions/combatStep';
import {
  createActionSequenceHostState,
  createActionStepState,
  type ActionStepState,
  type TimelineRuntimeState,
} from '../state/actionState';
import {
  TimelineActionProcessor,
  type TimelineAction,
  type TimelineActionLifecycleSink,
  type TimelineExecution,
} from './timelineActionProcessor';

/** 调度器测试探针：把步骤对象绑定到与图执行器相同的数据驱动序列内核。 */
type ProbeSequenceState = ActionStepState[];

class StepProbeSequence implements TimelineExecution<ProbeSequenceState> {
  readonly #host = {
    canExecute: () => true,
    executionPolicy: createActionSequenceHostState().executionPolicy,
  };
  readonly #steps: readonly CombatStep[];
  readonly runtimeState: ProbeSequenceState;

  constructor(steps: readonly CombatStep[], state?: ProbeSequenceState) {
    this.#steps = steps;
    this.runtimeState = state ?? steps.map(createActionStepState);
  }

  #run(phase: ActionPhase, deltaTime = 0): void {
    for (const [i, step] of this.#steps.entries()) {
      if (!advanceActionStep(phase, step, this.runtimeState[i]!, this.#host, deltaTime)) return;
    }
  }
  execute(): void {
    this.#run('execute');
  }
  reset(): void {
    this.#run('reset');
  }
  tick(deltaTime: number): void {
    this.#run('tick', deltaTime);
  }
  end(): void {
    this.#run('end');
  }
}

class RecordingStep extends CombatStep {
  constructor(
    readonly name: string,
    readonly events: string[],
  ) {
    super();
  }

  execute(): void {
    this.events.push(`${this.name}:execute`);
  }

  override tick(): void {
    this.events.push(`${this.name}:tick`);
  }

  override end(): void {
    this.events.push(`${this.name}:end`);
  }
}

class JumpingStep extends RecordingStep {
  constructor(
    name: string,
    events: string[],
    readonly jump: () => void,
  ) {
    super(name, events);
  }

  override execute(): void {
    super.execute();
    this.jump();
  }
}

function timelineAction(
  startFrame: number,
  name: string,
  events: string[],
): TimelineAction<ProbeSequenceState> {
  return {
    startFrame,
    sequence: new StepProbeSequence([new RecordingStep(name, events)]),
  };
}

function rangedTimelineAction(
  startFrame: number,
  endFrame: number,
  name: string,
  events: string[],
): TimelineAction<ProbeSequenceState> {
  return { ...timelineAction(startFrame, name, events), endFrame };
}

function processorFor(
  actions: readonly TimelineAction<ProbeSequenceState>[],
  lifecycle: TimelineActionLifecycleSink<ProbeSequenceState> = {},
  saved?: TimelineRuntimeState<ProbeSequenceState>,
) {
  return TimelineActionProcessor.bind(actions, sequence => sequence, lifecycle, saved);
}

describe('TimelineActionProcessor', () => {
  it('host CastEnd synchronously closes the current sequence before its next step', () => {
    const calls: string[] = [];
    let processor: TimelineActionProcessor<ProbeSequenceState>;
    class EndHostStep extends RecordingStep {
      override execute(): void {
        super.execute();
        processor.end(0);
        calls.push('returned');
      }
    }
    processor = processorFor([
      {
        startFrame: 0,
        endFrame: 10,
        sequence: new StepProbeSequence([
          new EndHostStep('first', calls),
          new RecordingStep('tail', calls),
        ]),
      },
    ]);
    processor.reset();
    processor.tick(0, 0);
    processor.tick(1, 1);
    expect(calls).toEqual(['first:execute', 'first:end', 'returned']);
  });

  it('does not restart pending timelines after host CastEnd until reset', () => {
    const events: string[] = [];
    const processor = processorFor([timelineAction(2, 'later', events)]);
    processor.reset();
    processor.end(0);
    processor.tick(2, 0);
    expect(events).toEqual([]);
    expect(processor.isComplete).toBe(true);
    processor.reset();
    processor.tick(2, 0);
    expect(events).toEqual(['later:execute']);
  });

  it.each(['execute', 'tick'] as const)(
    'stops later timelines when %s synchronously ends the host',
    phase => {
      const events: string[] = [];
      let processor: TimelineActionProcessor<ProbeSequenceState>;
      class EndingStep extends RecordingStep {
        override execute(): void {
          super.execute();
          if (phase === 'execute') processor.end(0);
        }
        override tick(): void {
          super.tick();
          if (phase === 'tick') processor.end(0);
        }
      }
      processor = processorFor([
        {
          startFrame: 0,
          endFrame: 10,
          sequence: new StepProbeSequence([new EndingStep('first', events)]),
        },
        timelineAction(0, 'same-frame', events),
        timelineAction(2, 'future', events),
      ]);
      processor.reset();
      processor.tick(0, 0);
      processor.tick(20, 1);
      processor.end(20);
      expect(events).toEqual(
        phase === 'execute'
          ? ['first:execute', 'first:end']
          : ['first:execute', 'same-frame:execute', 'first:tick', 'first:end', 'same-frame:end'],
      );
      expect(processor.isComplete).toBe(true);
    },
  );

  it.each([undefined, 2])(
    'defers the first Tick/End for a zero-length interval with end %s',
    endFrame => {
      const events: string[] = [];
      const processor = processorFor([{ ...timelineAction(2, 'action', events), endFrame }]);
      processor.reset();

      processor.tick(1, 1 / 30);
      processor.tick(2, 1 / 30);
      expect(events).toEqual(['action:execute']);
      expect(processor.isComplete).toBe(false);
      // It is the next visit, not necessarily the next frame.
      processor.tick(2, 0);

      expect(events).toEqual(['action:execute', 'action:tick', 'action:end']);
      expect(processor.isComplete).toBe(true);
    },
  );

  it('uses source order for equal start frames', () => {
    const events: string[] = [];
    const processor = processorFor([
      timelineAction(1, 'first', events),
      timelineAction(1, 'second', events),
    ]);
    processor.reset();

    processor.tick(1, 1 / 30);

    expect(events).toEqual(['first:execute', 'second:execute']);
  });

  it('restores a just-executed instant interval without replaying Execute or losing End', () => {
    const events: string[] = [];
    const original = processorFor([timelineAction(0, 'action', events)]);
    original.reset();
    original.tick(0, 0);
    expect(events).toEqual(['action:execute']);
    const saved = structuredClone(original.runtimeState);
    events.length = 0;
    const restored = processorFor(
      [
        {
          startFrame: 0,
          sequence: new StepProbeSequence(
            [new RecordingStep('action', events)],
            saved.sequences[0],
          ),
        },
      ],
      {},
      saved,
    );
    expect(restored.isComplete).toBe(false);
    expect(events).toEqual([]);
    restored.tick(1, 1 / 30);
    restored.tick(2, 1 / 30);
    expect(events).toEqual(['action:tick', 'action:end']);
    expect(restored.isComplete).toBe(true);
    expect(original.isComplete).toBe(false);
  });

  it('keeps a zero-length scoped effect through later same-frame hits, then removes it before next-frame hits', () => {
    let active = false;
    const observed: boolean[] = [];
    class EffectStep extends CombatStep {
      execute(): void {
        active = true;
      }
      override end(): void {
        active = false;
      }
    }
    class HitStep extends CombatStep {
      execute(): void {
        observed.push(active);
      }
    }
    const processor = processorFor([
      { startFrame: 0, endFrame: 0, sequence: new StepProbeSequence([new EffectStep()]) },
      { startFrame: 0, sequence: new StepProbeSequence([new HitStep()]) },
      { startFrame: 1, sequence: new StepProbeSequence([new HitStep()]) },
    ]);
    processor.reset();
    processor.tick(0, 0);
    expect(observed).toEqual([true]);
    processor.tick(1, 1 / 30);
    expect(observed).toEqual([true, false]);
  });

  it('ends an earlier source interval before a same-frame later source hit', () => {
    const events: string[] = [];
    const processor = processorFor([
      rangedTimelineAction(0, 2, 'buff', events),
      timelineAction(2, 'hit', events),
    ]);
    processor.reset();
    processor.tick(0, 0);
    events.length = 0;
    processor.tick(2, 1 / 30);
    expect(events).toEqual(['buff:tick', 'buff:end', 'hit:execute']);
  });

  it('interleaves new and running nodes in source order rather than start-frame order', () => {
    const events: string[] = [];
    const processor = processorFor([
      timelineAction(2, 'hit', events),
      rangedTimelineAction(0, 2, 'buff', events),
    ]);
    processor.reset();
    processor.tick(0, 0);
    events.length = 0;
    processor.tick(2, 1 / 30);
    expect(events).toEqual(['hit:execute', 'buff:tick', 'buff:end']);
    expect(processor.isComplete).toBe(false);
    events.length = 0;
    processor.tick(3, 1 / 30);
    expect(events).toEqual(['hit:tick', 'hit:end']);
    expect(processor.isComplete).toBe(true);
  });

  it('keeps source order when one update crosses several pending starts', () => {
    const events: string[] = [];
    const processor = processorFor([
      timelineAction(2, 'first', events),
      timelineAction(0, 'second', events),
    ]);
    processor.reset();
    processor.tick(2, 1 / 30);
    expect(events).toEqual(['first:execute', 'second:execute']);
    processor.tick(3, 1 / 30);
    expect(events).toEqual([
      'first:execute',
      'second:execute',
      'first:tick',
      'first:end',
      'second:tick',
      'second:end',
    ]);
    expect(processor.isComplete).toBe(true);
  });

  it('executes actions only when their frames are reached', () => {
    const events: string[] = [];
    const processor = processorFor([
      timelineAction(1, 'first', events),
      timelineAction(2, 'second', events),
    ]);
    processor.reset();
    processor.tick(1, 1 / 30);
    events.length = 0;

    processor.tick(2, 1 / 30);

    expect(events).toEqual(['first:tick', 'first:end', 'second:execute']);
  });

  it('does not execute future actions when a skill finishes early', () => {
    const events: string[] = [];
    const future = timelineAction(10, 'future', events);
    const lifecycle = { started: vi.fn(), ended: vi.fn() };
    const processor = processorFor([timelineAction(1, 'action', events), future], lifecycle);
    processor.reset();
    processor.tick(1, 1 / 30);

    processor.end(2);

    expect(events).toEqual(['action:execute', 'action:end']);
    expect(lifecycle.started).toHaveBeenCalledTimes(1);
    expect(lifecycle.ended).toHaveBeenCalledTimes(1);
    expect(processor.isComplete).toBe(true);
  });

  it.each(['jump', 'finish'] as const)(
    '%s stops draining when an end callback synchronously closes the host',
    operation => {
      const events: string[] = [];
      const processor = processorFor(
        [
          rangedTimelineAction(0, 4, 'first', events),
          rangedTimelineAction(0, 2, 'second', events),
          timelineAction(6, 'future', events),
        ],
        {
          ended: (_, index) => {
            if (index === 1) processor.end(2);
          },
        },
      );
      processor.reset();
      processor.tick(0, 0);
      if (operation === 'jump') processor.jumpTo(3, 1);
      else processor.finish(2);
      processor.tick(6, 0);
      expect(events).toEqual(['first:execute', 'second:execute', 'second:end', 'first:end']);
      expect(processor.isComplete).toBe(true);
    },
  );

  it('finishes the timeline by discarding pending actions', () => {
    const events: string[] = [];
    const processor = processorFor([
      timelineAction(2, 'current', events),
      timelineAction(10, 'future', events),
    ]);
    processor.reset();
    processor.tick(2, 1 / 30);

    processor.finish(2);

    expect(events).toEqual(['current:execute', 'current:end']);
    expect(processor.isComplete).toBe(true);
  });

  it('ticks an active ranged action until its inclusive end frame', () => {
    const events: string[] = [];
    const processor = processorFor([rangedTimelineAction(2, 4, 'ranged', events)]);
    processor.reset();

    processor.tick(2, 1 / 30);
    processor.tick(3, 1 / 30);
    processor.tick(4, 1 / 30);

    expect(events).toEqual(['ranged:execute', 'ranged:tick', 'ranged:tick', 'ranged:end']);
    expect(processor.isComplete).toBe(true);
  });

  it('ends an active ranged action when its parent skill is interrupted', () => {
    const events: string[] = [];
    const processor = processorFor([rangedTimelineAction(1, 10, 'ranged', events)]);
    processor.reset();
    processor.tick(1, 1 / 30);

    processor.end(3);

    expect(events).toEqual(['ranged:execute', 'ranged:end']);
  });

  it('skips pending actions whose start frame is before a jump destination', () => {
    const events: string[] = [];
    const processor = processorFor([
      timelineAction(2, 'skipped', events),
      timelineAction(5, 'destination', events),
    ]);
    processor.reset();

    processor.jumpTo(5, 1);
    processor.tick(5, 1 / 30);

    expect(events).toEqual(['destination:execute']);
    processor.tick(6, 1 / 30);
    expect(events).toEqual(['destination:execute', 'destination:tick', 'destination:end']);
    expect(processor.isComplete).toBe(true);
  });

  it('ends active actions crossed by a jump', () => {
    const events: string[] = [];
    const processor = processorFor([rangedTimelineAction(1, 3, 'crossed', events)]);
    processor.reset();
    processor.tick(1, 1 / 30);

    processor.jumpTo(5, 1);

    expect(events).toEqual(['crossed:execute', 'crossed:end']);
    expect(processor.isComplete).toBe(true);
  });

  it('keeps active actions whose end frame is after a jump destination', () => {
    const events: string[] = [];
    const processor = processorFor([rangedTimelineAction(1, 8, 'spanning', events)]);
    processor.reset();
    processor.tick(1, 1 / 30);

    processor.jumpTo(5, 1);
    processor.tick(5, 1 / 30);

    expect(events).toEqual(['spanning:execute', 'spanning:tick']);
    expect(processor.isComplete).toBe(false);
  });

  it('does not skip pending actions at the exact jump destination', () => {
    const events: string[] = [];
    const processor = processorFor([timelineAction(5, 'exact', events)]);
    processor.reset();

    processor.jumpTo(5, 1);

    expect(events).toEqual([]);
    expect(processor.isComplete).toBe(false);
    processor.tick(5, 1 / 30);
    expect(events).toEqual(['exact:execute']);
  });

  it('ends the currently starting action after a reentrant jump and skips crossed actions', () => {
    const events: string[] = [];
    let processor: TimelineActionProcessor<ProbeSequenceState>;
    const jumping: TimelineAction<ProbeSequenceState> = {
      startFrame: 1,
      endFrame: 2,
      sequence: new StepProbeSequence([
        new JumpingStep('jumping', events, () => processor.jumpTo(5, 1)),
      ]),
    };
    processor = processorFor([
      jumping,
      timelineAction(3, 'skipped', events),
      timelineAction(5, 'destination', events),
    ]);
    processor.reset();

    processor.tick(1, 1 / 30);
    processor.tick(5, 0);
    expect(events).toEqual(['jumping:execute', 'jumping:end', 'destination:execute']);
    processor.tick(6, 1 / 30);

    expect(events).toEqual([
      'jumping:execute',
      'jumping:end',
      'destination:execute',
      'destination:tick',
      'destination:end',
    ]);
    expect(processor.isComplete).toBe(true);
  });

  it('rejects unsupported backward jumps', () => {
    const processor = processorFor([]);
    expect(() => processor.jumpTo(1, 2)).toThrow('backward timeline jumps are not supported');
  });

  it('rejects non-integer frames before runtime', () => {
    expect(() => processorFor([timelineAction(1.5, 'invalid', [])])).toThrow(
      'timeline action 0 must use an integer frame',
    );
  });
});
