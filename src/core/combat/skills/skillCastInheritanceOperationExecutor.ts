import type { OperationStepData } from '../state/actionState';
import { requireOperationState } from '../actions/operationStepData';
import type { OperationFor } from '../../compiler/combatProgram';

import type {
  SkillCastInheritanceRegistration,
  SkillCastInheritanceState,
} from '../state/environmentState';
import type { CombatSkillCastInfo } from '../state/foundationState';
import type { CombatOperationContext } from './skillRuntime';

/** 原生 AbilitySystem 的普通攻击施法身份继承槽；首次注册优先，按动作结束撤销。 */
export class BasicAttackSkillCastInheritanceRegistry {
  constructor(
    readonly runtimeState: SkillCastInheritanceState = {
      registrations: new Map(),
      nextId: 1,
    },
  ) {}

  register(
    operatorId: string,
    skillCastInfo: CombatSkillCastInfo,
  ): SkillCastInheritanceRegistration {
    const registration = { operatorId, id: this.runtimeState.nextId++, skillCastInfo };
    if (!this.runtimeState.registrations.has(operatorId)) {
      this.runtimeState.registrations.set(operatorId, registration);
    }
    return registration;
  }

  unregister(registration: SkillCastInheritanceRegistration): void {
    if (this.runtimeState.registrations.get(registration.operatorId)?.id === registration.id)
      this.runtimeState.registrations.delete(registration.operatorId);
  }

  get(operatorId: string): CombatSkillCastInfo | undefined {
    return this.runtimeState.registrations.get(operatorId)?.skillCastInfo;
  }
}

/** Buff enable 序列中的注册动作；同一步骤实例在 end/reset 时只撤销自己的注册。 */
export class SkillCastInheritanceOperationExecutor {
  constructor(
    readonly operatorId: string,
    readonly registry: BasicAttackSkillCastInheritanceRegistry,
  ) {}

  execute(
    step: OperationFor<'skillCastInheritance'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    const state = requireOperationState(data, step.kind);
    if (state.registration) return true;
    if (context?.skillCastInfo === undefined) {
      throw new Error('basic-attack SkillCastInfo inheritance requires a source SkillCastInfo');
    }
    state.registration = this.registry.register(this.operatorId, context.skillCastInfo);
    return true;
  }

  end(
    step: OperationFor<'skillCastInheritance'>,
    _context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    const state = requireOperationState(data, step.kind);
    if (state.registration !== undefined) this.registry.unregister(state.registration);
    delete state.registration;
  }
}
