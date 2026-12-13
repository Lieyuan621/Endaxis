import type { OperationFor } from '../../compiler/combatProgram';

import type { CombatOperationContext } from './skillRuntime';
import type { UltimatePresentationRuntime } from './ultimatePresentationRuntime';

export class HideUiOperationExecutor {
  constructor(
    readonly runtime: UltimatePresentationRuntime,
    readonly sourceId: string,
    readonly sourceActionId: string,
  ) {}

  execute(step: OperationFor<'hideUi'>, context?: CombatOperationContext): boolean {
    this.#set(step.parameters.onlyBlockInput, true, context);
    return true;
  }

  end(step: OperationFor<'hideUi'>, context?: CombatOperationContext): void {
    this.#set(step.parameters.onlyBlockInput, false, context);
  }

  #set(onlyBlockInput: boolean, active: boolean, context?: CombatOperationContext): void {
    if (onlyBlockInput)
      throw new Error('HideUIAction.onlyBlockInput requires the CommonMask input protocol');
    this.runtime.setActive(
      active,
      this.sourceId,
      this.sourceActionId,
      context?.skillCastInfo?.originCastId,
    );
  }
}
