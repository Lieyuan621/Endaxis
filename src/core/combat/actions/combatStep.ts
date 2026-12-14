import {
  STATELESS_ACTION_DATA,
  type ActionGraphNodeData,
  type GraphLeafStepData,
} from '../state/actionState';

/** 即时执行后的复位保留 DoOnce 标记，普通复位清除它。 */
export type ActionResetReason = 'normal' | 'afterInstant';

/** 图中的叶子动作。持有状态的动作要同时实现读取和恢复。 */
export abstract class CombatStep {
  get executionData(): GraphLeafStepData {
    return STATELESS_ACTION_DATA;
  }

  bindExecutionData(data: ActionGraphNodeData): void {
    if (data.kind !== 'stateless') throw new Error('expected stateless step data');
  }

  abstract execute(): void;

  tryExecute(): boolean {
    this.execute();
    return true;
  }

  reset?(reason?: ActionResetReason): void;
  tick?(deltaTime: number): void;
  end?(): void;
}
