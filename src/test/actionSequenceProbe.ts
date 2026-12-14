import {
  advanceActionStep,
  type ActionPhase,
} from '../core/combat/actions/actionSequenceExecution';
import {
  createActionSequenceHostState,
  type ActionStepState,
} from '../core/combat/state/actionState';

/** 用真实生命周期推进小型探针。事件回调可同步触发分支、时间轴或技能的结束。 */
export function actionSequenceProbe(
  steps: readonly ActionStepState[],
  record: (phase: ActionPhase, index: number) => boolean | void,
  executionPolicy = createActionSequenceHostState().executionPolicy,
  canExecute = () => true,
) {
  const host = { canExecute, executionPolicy };
  return (phase: ActionPhase, deltaTime = 0) => {
    for (const [index, state] of steps.entries()) {
      const step = {
        tryExecute: () => record('execute', index) !== false,
        reset: () => record('reset', index),
        tick: () => record('tick', index),
        end: () => record('end', index),
      };
      if (!advanceActionStep(phase, step, state, host, deltaTime)) return false;
    }
    return true;
  };
}
