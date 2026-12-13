import {
  COMBAT_STEP_STATE,
  STEP_RESULT_MODE,
  type ActionStepState,
  type SequenceExecutionState,
} from '../state/actionState';
import type { ActionResetReason, CombatStep } from './combatStep';

export type ActionPhase = 'execute' | 'instant' | 'reset' | 'tick' | 'end';
type Step = Pick<CombatStep, 'tryExecute' | 'reset' | 'tick' | 'end'>;

function reset(step: Step, state: ActionStepState, reason?: ActionResetReason): void {
  step.reset?.(reason);
  state.state = COMBAT_STEP_STATE.pending;
  state.executeResult = false;
  state.executionPermitted = false;
}

function end(step: Step, state: ActionStepState): void {
  if (
    (state.state === COMBAT_STEP_STATE.started || state.state === COMBAT_STEP_STATE.ticking) &&
    state.executionPermitted
  ) {
    // 清理可以同步结束所属序列。先撤销本步的执行许可，回调返回前仍保持执行中的重入门禁。
    state.executionPermitted = false;
    step.end?.();
  }
  // 尚未开始的动作也要封闭，直到 Reset。
  state.state = COMBAT_STEP_STATE.ended;
}

/** 推进一个动作的生命周期。返回 false 时，所属序列及其内联子序列都要短路。 */
export function advanceActionStep(
  phase: ActionPhase,
  step: Step,
  state: ActionStepState,
  host: { canExecute(): boolean; readonly executionPolicy: SequenceExecutionState },
  deltaTime: number,
  reason?: ActionResetReason,
): boolean {
  switch (phase) {
    case 'tick':
      // 不需要逐帧回调的动作也要记录首次 Tick，切面才保留相同的生命周期。
      if (!step.tick && state.state === COMBAT_STEP_STATE.ticking) return true;
      if (
        (state.state === COMBAT_STEP_STATE.started || state.state === COMBAT_STEP_STATE.ticking) &&
        state.executeResult &&
        state.executionPermitted &&
        host.canExecute()
      ) {
        state.state = COMBAT_STEP_STATE.ticking;
        step.tick?.(deltaTime);
      }
      return true;
    case 'reset':
      reset(step, state, reason);
      return true;
    case 'end':
      end(step, state);
      return true;
  }

  if (state.state === COMBAT_STEP_STATE.ended) return true;
  // 同步重入遇到正在执行的项时返回，不能结束外层动作。
  if (state.state !== COMBAT_STEP_STATE.pending) return false;
  const sequence = host.executionPolicy;
  const resultMode = sequence.resultMode;
  // 每步都读实时门禁，在 OnExecute 前标记开始，允许同步事件结束整个序列。
  state.executionPermitted = host.canExecute();
  state.state = COMBAT_STEP_STATE.started;
  try {
    let result = state.executionPermitted && step.tryExecute();
    if (resultMode === STEP_RESULT_MODE.invertNextResult) {
      sequence.resultMode = STEP_RESULT_MODE.normal;
      result = !result;
    }
    state.executeResult = result;
    return result;
  } finally {
    if (phase === 'instant') {
      end(step, state);
      reset(step, state, 'afterInstant');
    }
  }
}
