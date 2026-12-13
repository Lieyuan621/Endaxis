import type { OperationFor } from '../../compiler/combatProgram';
import type { CompiledTargetQuery } from '../../compiler/compiledGraphData.ts';
import { runtimeTargetEntityId, type RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import type { CombatClock } from '../time/combatClock';
import type { CombatReceiptSink } from '../receipt/combatReceipt';
import type { CombatOperationContext } from './skillRuntime';
import { resolveActionValueOperand } from '../actions/actionBlackboard';

export interface CharacterPassiveUiOperationExecutorOptions {
  readonly sourceOperatorId: string;
  readonly queryTargets: (
    target: CompiledTargetQuery,
    context: CombatOperationContext,
  ) => readonly RuntimeTargetRef[];
  readonly clock: CombatClock;
  readonly receipt: CombatReceiptSink;
}

export class CharacterPassiveUiOperationExecutor {
  constructor(readonly options: CharacterPassiveUiOperationExecutorOptions) {}

  execute(step: OperationFor<'passiveUi'>, context?: CombatOperationContext): boolean {
    if (context === undefined) {
      throw new Error('character passive UI value requires an action blackboard');
    }
    const targetId = this.options
      .queryTargets(step.parameters.target, context)
      .map(runtimeTargetEntityId)
      .find(id => id !== undefined);
    if (targetId === undefined) return true;
    this.options.receipt.record({
      frame: this.options.clock.frame,
      time: this.options.clock.time,
      event: 'CharacterPassiveUiValueChanged',
      sourceId: this.options.sourceOperatorId,
      targetId,
      data: { value: resolveActionValueOperand(step.parameters.value, context.blackboard) },
    });
    return true;
  }
}
