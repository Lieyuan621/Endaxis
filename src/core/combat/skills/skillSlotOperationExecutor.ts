import type { OperationFor } from '../../compiler/combatProgram';
import type { AbilitySystemRuntime } from '../abilities/abilitySystemRuntime';
import { resolveActionValueOperand } from '../actions/actionBlackboard';
import { releaseActionRegistration, requireOperationState } from '../actions/operationStepData';
import type { AbilitySystemState, RegisteredBasicAttackMapping } from '../state/abilityState';
import type { ActionRegistrationState, OperationStepData } from '../state/actionState';
import type { CombatOperationContext } from './skillRuntime';

export interface SkillSlotOwner extends Pick<
  AbilitySystemRuntime,
  | 'activatePlayerActionMode'
  | 'finishPlayerActionModeActivation'
  | 'overrideBasicAttackMapping'
  | 'finishBasicAttackMapping'
  | 'changeNativeSkillType'
> {
  readonly skillSlots: Pick<AbilitySystemRuntime['skillSlots'], 'change' | 'replace' | 'finish'>;
  readonly runtimeState: Pick<
    AbilitySystemState,
    | 'movementGaitActionCount'
    | 'skillMovementGaitLimit'
    | 'comboOffsetTargetSkillKey'
    | 'overrideMultiDashLimit'
  >;
}

/** 槽位切换只改变后续技能的选择，当前释放继续持有原技能。 */
export class SkillSlotOperationExecutor {
  constructor(private readonly ability: (ownerId?: string) => SkillSlotOwner) {}

  execute(
    step: OperationFor<'skillSlots'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'limitMovementGait') {
      const state = requireOperationState(data, step.kind);
      const owner = this.#movementGaitState(context);
      owner.movementGaitActionCount++;
      owner.skillMovementGaitLimit = step.parameters;
      state.applications++;
      return true;
    }
    if (step.kind === 'overrideBasicAttackMapping') {
      const register =
        step.parameters.priority === 'skill'
          ? context?.registerSkillBasicAttackMapping
          : (mapping: RegisteredBasicAttackMapping) =>
              this.ability().overrideBasicAttackMapping(mapping);
      const finish =
        step.parameters.priority === 'skill'
          ? context?.finishSkillBasicAttackMapping
          : (id: number) => this.ability().finishBasicAttackMapping(id);
      const state = requireOperationState(data, step.kind);
      if (context === undefined || register === undefined || finish === undefined)
        throw new Error('basic-attack mapping requires action state and lifecycle ports');
      this.#finishAttackMappings(state, finish, step.parameters.clearOffsetTargetSkillIdOnEnd);
      const time = step.parameters.cacheTimeSeconds;
      const cacheTimeSeconds =
        time === undefined ? undefined : resolveActionValueOperand(time, context.blackboard);
      for (const skillId of step.parameters.skillIds) {
        state.registrationIds.push(
          register({
            skillId,
            ...(cacheTimeSeconds === undefined ? {} : { cacheTimeSeconds }),
            ...(step.parameters.cacheEndByAction === false ? { cacheEndByAction: false } : {}),
          }),
        );
      }
      return true;
    }
    if (step.kind === 'changePlayerActionMode') {
      const state = requireOperationState(data, step.kind);
      releaseActionRegistration(state, id => this.ability().finishPlayerActionModeActivation(id));
      state.registrationId = this.ability().activatePlayerActionMode(step.parameters.modeId);
      return true;
    }
    if (step.kind === 'overrideMultiDashLimit') {
      const state = requireOperationState(data, step.kind);
      if (!context) throw new Error('multi-dash limit requires an action context');
      const raw = resolveActionValueOperand(step.parameters.dashCount, context.blackboard);
      const nativeLimit = Math.trunc(raw);
      this.ability().runtimeState.overrideMultiDashLimit =
        nativeLimit < 0 ? 0x7fffffff : nativeLimit;
      state.active = true;
      return true;
    }
    if (step.kind === 'changeNativeSkillType') {
      this.ability().changeNativeSkillType(
        step.parameters.targetSkillKey,
        step.parameters.nativeSkillType,
      );
      return true;
    }
    const {
      skillSlotKey,
      targetSkillKey,
      inheritOriginSkillCooldownProgress = false,
      cacheTimeSeconds,
      lifetime,
      durationSeconds,
      revertedSkillKey,
    } = step.parameters;
    if (lifetime === undefined) {
      this.ability().skillSlots.change(
        skillSlotKey,
        targetSkillKey,
        inheritOriginSkillCooldownProgress,
        cacheTimeSeconds,
      );
      return true;
    }
    const state = requireOperationState(data, step.kind);
    let duration: number | undefined;
    if (lifetime === 'specificTime') {
      if (durationSeconds === undefined || !context)
        throw new Error('timed skill-slot replacement requires duration and action context');
      duration = resolveActionValueOperand(durationSeconds, context.blackboard);
    }
    releaseActionRegistration(state, id => this.ability().skillSlots.finish(skillSlotKey, id));
    state.registrationId = this.ability().skillSlots.replace({
      skillSlotKey,
      targetSkillKey,
      inheritOriginSkillCooldownProgress,
      ...(duration === undefined ? {} : { durationSeconds: duration }),
      ...(revertedSkillKey === undefined ? {} : { revertedSkillKey }),
    });
    return true;
  }

  end(
    step: OperationFor<'skillSlots'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind === 'limitMovementGait') {
      const state = requireOperationState(data, step.kind);
      if (state.applications === 0) return;
      const owner = this.#movementGaitState(context);
      owner.movementGaitActionCount = Math.max(
        0,
        owner.movementGaitActionCount - state.applications,
      );
      if (!owner.movementGaitActionCount) owner.skillMovementGaitLimit = null;
      state.applications = 0;
      return;
    }
    if (step.kind === 'overrideBasicAttackMapping') {
      const state = requireOperationState(data, step.kind);
      const finish =
        step.parameters.priority === 'skill'
          ? context?.finishSkillBasicAttackMapping
          : (id: number) => this.ability().finishBasicAttackMapping(id);
      if (finish === undefined)
        throw new Error('basic-attack mapping requires action state and lifecycle ports');
      this.#finishAttackMappings(state, finish, step.parameters.clearOffsetTargetSkillIdOnEnd);
      return;
    }
    if (step.kind === 'changeSkillSlot' && step.parameters.lifetime === 'finishByAction') {
      releaseActionRegistration(requireOperationState(data, step.kind), id =>
        this.ability().skillSlots.finish(step.parameters.skillSlotKey, id),
      );
      return;
    }
    if (step.kind === 'changePlayerActionMode') {
      releaseActionRegistration(requireOperationState(data, step.kind), id =>
        this.ability().finishPlayerActionModeActivation(id),
      );
      return;
    }
    if (step.kind === 'overrideMultiDashLimit') {
      const state = requireOperationState(data, step.kind);
      if (state.active) this.ability().runtimeState.overrideMultiDashLimit = null;
      state.active = false;
    }
  }

  #movementGaitState(context?: CombatOperationContext) {
    if (!context?.actionOwnerId) throw new Error('movement gait requires an action owner');
    return this.ability(context.actionOwnerId).runtimeState;
  }

  #finishAttackMappings(
    state: ActionRegistrationState,
    finish: (registrationId: number) => void,
    clearOffsetTarget: boolean | undefined,
  ): void {
    if (state.registrationIds.length === 0) return;
    const ids = state.registrationIds;
    state.registrationIds = [];
    for (const id of ids) finish(id);
    if (clearOffsetTarget) this.ability().runtimeState.comboOffsetTargetSkillKey = null;
  }
}
