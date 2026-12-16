import type { OperationStepData } from '../state/actionState';
import { releaseActionRegistration, requireOperationState } from '../actions/operationStepData';
import type { OperationFor, ResolvedCombatStepForKind } from '../../compiler/combatProgram';
import type { CombatOperationContext } from '../skills/skillRuntime';
import { resolveActionValueOperand } from '../actions/actionBlackboard';

type Parameters = ResolvedCombatStepForKind<'startTyphoeaArchery'>['parameters'];
export interface TyphoeaArcheryRegistrationRequest extends Omit<Parameters, 'targetCount'> {
  readonly targetCount: number;
}

/** 注册句柄随每次动作调用恢复；不会通过重新执行动作来重建瞄准系统。 */
export class TyphoeaArcheryOperationExecutor {
  constructor(
    readonly register: (
      request: TyphoeaArcheryRegistrationRequest,
      context: CombatOperationContext,
    ) => number,
    readonly unregister: (id: number) => void,
  ) {}

  execute(
    step: OperationFor<'archery'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (!context) throw new Error('archery registration requires an action context');
    const state = requireOperationState(data, step.kind);
    if (state.registrationId !== null) return true;
    const targetCount = resolveActionValueOperand(step.parameters.targetCount, context.blackboard);
    if (!Number.isSafeInteger(targetCount) || targetCount < 0)
      throw new Error(`invalid archery target count ${targetCount}`);
    state.registrationId = this.register({ ...step.parameters, targetCount }, context);
    return true;
  }

  end(
    step: OperationFor<'archery'>,
    _context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    const state = requireOperationState(data, step.kind);
    releaseActionRegistration(state, this.unregister);
  }
}
