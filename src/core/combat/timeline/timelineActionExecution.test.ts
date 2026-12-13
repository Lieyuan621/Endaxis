/** 使用真实调度和序列内核，验证活动区间、跳转游标及动作进度在同一切面恢复。 */
import { describe, expect, it } from 'vitest';
import { actionSequenceProbe } from '../../../test/actionSequenceProbe';
import { createStateTestSession } from '../../../test/stateTestSession';
import { createActionStepState, createTimelineActionState } from '../state/actionState';
import {
  compileTimelineActionIntervals,
  endTimelineActions,
  jumpToTimelineActions,
  tickTimelineActions,
  type TimelineActionExecutionHost,
} from './timelineActionExecution';

const program = compileTimelineActionIntervals([
  { startFrame: 0, endFrame: 5 },
  { startFrame: 2, endFrame: 3 },
  { startFrame: 4, endFrame: 6 },
]);

function createSession() {
  return createStateTestSession(
    {
      timeline: createTimelineActionState(),
      sequences: program.schedule.map(() => [createActionStepState(), createActionStepState()]),
      calls: [] as string[],
    },
    (step, input: { frame: number; jump?: number; interrupt?: boolean }) => {
      const state = step.state;
      const sequences = state.sequences.map((steps, action) =>
        actionSequenceProbe(steps, (phase, index) => {
          if (phase !== 'reset') state.calls.push(`${phase}:${action}:${index}`);
          if (phase === 'execute' && input.interrupt)
            endTimelineActions(state.timeline, input.frame, host);
        }),
      );
      const host: TimelineActionExecutionHost = {
        program,
        starting: null,
        startingJumpDestination: null,
        execute: index => sequences[index]!('execute'),
        reset: index => sequences[index]!('reset'),
        tick: (index, delta) => sequences[index]!('tick', delta),
        end: index => {
          state.calls.push(`closing:${index}`);
          sequences[index]!('end');
        },
        started: (index, frame) => {
          state.calls.push(`started:${index}:${frame}`);
        },
        ended: (index, frame) => {
          state.calls.push(`ended:${index}:${frame}`);
        },
      };
      if (input.jump !== undefined) {
        jumpToTimelineActions(state.timeline, input.jump, input.frame, host);
      } else tickTimelineActions(state.timeline, input.frame, 1, host);
    },
  );
}

describe('timeline and sequence data branches', () => {
  it('restores active intervals and skipped pending actions independently', () => {
    const session = createSession();
    session.step({ frame: 0 });
    const root = session.save();
    session.step({ frame: 2 });
    const normal = session.save();
    session.step({ frame: 3 });
    const expectedNormal = session.read();
    session.restore(root);
    session.step({ frame: 0, jump: 4 });
    expect(session.read().timeline.active).toEqual([0]);
    expect(session.read().timeline.nextPendingIndex).toBe(2);
    const jumped = session.save();
    session.step({ frame: 4 });
    expect(session.read().timeline.active).toEqual([0, 2]);
    const expectedJump = session.read();
    session.restore(normal);
    session.step({ frame: 3 });
    expect(session.read()).toEqual(expectedNormal);
    session.restore(jumped);
    session.step({ frame: 4 });
    expect(session.read()).toEqual(expectedJump);
    const fresh = createSession();
    fresh.step({ frame: 0 });
    fresh.step({ frame: 0, jump: 4 });
    fresh.step({ frame: 4 });
    expect(session.read()).toEqual(fresh.read());
  });

  it('restores after synchronous skill end without resurrecting the entering sequence', () => {
    const session = createSession();
    const root = session.save();
    session.step({ frame: 0, interrupt: true });
    const ended = session.save();
    expect(session.read().calls).toEqual([
      'started:0:0',
      'execute:0:0',
      'closing:0',
      'end:0:0',
      'ended:0:0',
    ]);
    expect(session.read().timeline.active).toEqual([]);
    session.restore(root);
    session.step({ frame: 0 });
    expect(session.read().timeline.active).toEqual([0]);
    session.restore(ended);
    const before = session.read();
    session.step({ frame: 4 });
    expect(session.read()).toEqual(before);
  });
});
