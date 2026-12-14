/** 验证真实序列内核在兄弟分支中恢复进度，以及同步结束不会继续执行后续步骤。 */
import { describe, expect, it } from 'vitest';
import { createStateTestSession } from '../../../test/stateTestSession';
import {
  createActionStepState,
  createActionSequenceHostState,
  STEP_RESULT_MODE,
} from '../state/actionState';
import { actionSequenceProbe } from '../../../test/actionSequenceProbe';

function createSession() {
  return createStateTestSession(
    {
      sequence: [createActionStepState(), createActionStepState()],
      policy: createActionSequenceHostState().executionPolicy,
      calls: [] as string[],
      enabled: true,
    },
    (step, input: 'execute' | 'tick' | 'interrupt' | 'invert') => {
      const state = step.state;
      const run = actionSequenceProbe(
        state.sequence,
        (phase, index) => {
          state.calls.push(`${phase}:${index}`);
          if (phase === 'execute' && input === 'interrupt') run('end');
          return input !== 'invert';
        },
        state.policy,
        () => state.enabled,
      );
      if (input === 'invert') state.policy.resultMode = STEP_RESULT_MODE.invertNextResult;
      if (input === 'tick') run('tick', 1);
      else run('execute');
    },
  );
}

describe('action sequence data branches', () => {
  it('结束回调同步要求结束同一序列时，每项只清理一次', () => {
    const calls: number[] = [];
    const run = actionSequenceProbe(
      [createActionStepState(), createActionStepState()],
      (phase, index) => {
        if (phase !== 'end') return;
        calls.push(index);
        if (calls.length === 1) run('end');
      },
    );
    run('execute');
    run('end');
    expect(calls).toEqual([0, 1]);
  });

  it('restores independent running and synchronously interrupted branches', () => {
    const session = createSession();
    const root = session.save();
    session.step('execute');
    const running = session.save();
    session.step('tick');
    const expected = session.read();
    session.restore(root);
    session.step('interrupt');
    const interrupted = session.save();
    expect(session.read().calls).toEqual(['execute:0', 'end:0']);
    session.restore(running);
    session.step('tick');
    expect(session.read()).toEqual(expected);
    session.restore(interrupted);
    session.step('tick');
    expect(session.read().calls).toEqual(['execute:0', 'end:0']);
  });

  it('restores the consumed inversion and failed step result with the sequence', () => {
    const session = createSession();
    session.step('invert');
    const branch = session.save();
    expect(session.read().policy.resultMode).toBe(STEP_RESULT_MODE.normal);
    session.step('tick');
    expect(session.read().calls).toEqual(['execute:0', 'execute:1', 'tick:0']);
    const expected = session.read();
    session.restore(branch);
    session.step('tick');
    expect(session.read()).toEqual(expected);
  });
});
