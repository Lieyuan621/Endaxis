import type { OperationStepData } from '../state/actionState';
import { requireOperationState } from '../actions/operationStepData';
import type { OperationFor } from '../../compiler/combatProgram';
import type { CombatStepParameters } from '../../../../packages/game-data-contract/src/actions';

import type { CombatOperationContext } from './skillRuntime';
/** 切换原生技能槽后续选择的技能；当前释放已经持有的 SkillRuntime 引用不会改变。 */
import type { NativeSkillType } from '../../game-data/operatorDefinition';
import type { RegisteredBasicAttackMapping } from '../state/abilityState';
import type { ActionRegistrationState } from '../state/actionState';
import { resolveActionValueOperand } from '../actions/actionBlackboard';

export interface SkillSlotOperationExecutorOptions {
  readonly changeSkillSlot: (
    skillSlotKey: string,
    targetSkillKey: string,
    inheritOriginSkillCooldownProgress: boolean,
    cacheTimeSeconds?: number,
  ) => void;
  readonly replaceSkillSlot?: (parameters: {
    readonly skillSlotKey: string;
    readonly targetSkillKey: string;
    readonly revertedSkillKey?: string;
    readonly durationSeconds?: number;
    readonly inheritOriginSkillCooldownProgress: boolean;
  }) => number;
  readonly finishSkillSlotReplacement?: (skillSlotKey: string, registrationId: number) => void;
  readonly activatePlayerActionMode?: (modeId: string) => number;
  readonly finishPlayerActionMode?: (registrationId: number) => void;
  readonly overrideBasicAttackMapping?: (mapping: RegisteredBasicAttackMapping) => number;
  readonly finishBasicAttackMapping?: (registrationId: number) => void;
  readonly clearOffsetTargetSkillId?: () => void;
  readonly setMultiDashLimit?: (limit: number | null) => void;
  readonly registerMovementGait?: (
    ownerId: string,
    parameters: Readonly<CombatStepParameters['limitMovementGait']>,
  ) => number;
  readonly finishMovementGait?: (ownerId: string, id: number) => void;
  readonly changeNativeSkillType?: (skillKey: string, nativeSkillType: NativeSkillType) => void;
}

export class SkillSlotOperationExecutor {
  constructor(readonly options: SkillSlotOperationExecutorOptions) {}

  execute(
    step: OperationFor<'skillSlots'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'limitMovementGait') {
      const state = requireOperationState(data, step.kind);
      const owner = context?.actionOwnerId;
      const register = this.options.registerMovementGait;
      const finish = this.options.finishMovementGait;
      if (!owner || !register || !finish)
        throw new Error('movement gait requires owner, action state and lifecycle ports');
      state.registrationIds.push(register(owner, step.parameters));
      return true;
    }
    if (step.kind === 'overrideBasicAttackMapping') {
      const register =
        step.parameters.priority === 'skill'
          ? context?.registerSkillBasicAttackMapping
          : this.options.overrideBasicAttackMapping;
      const finish =
        step.parameters.priority === 'skill'
          ? context?.finishSkillBasicAttackMapping
          : this.options.finishBasicAttackMapping;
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
      const activate = this.options.activatePlayerActionMode;
      const finish = this.options.finishPlayerActionMode;
      const state = requireOperationState(data, step.kind);
      if (activate === undefined || finish === undefined)
        throw new Error('native player-action mode requires action state and lifecycle ports');
      for (const id of state.registrationIds) finish(id);
      state.registrationIds = [activate(step.parameters.modeId)];
      return true;
    }
    if (step.kind === 'overrideMultiDashLimit') {
      const setLimit = this.options.setMultiDashLimit;
      const state = requireOperationState(data, step.kind);
      if (setLimit === undefined || context === undefined)
        throw new Error('multi-dash limit requires action state and lifecycle ports');
      const raw = resolveActionValueOperand(step.parameters.dashCount, context.blackboard);
      const nativeLimit = Math.trunc(raw);
      setLimit(nativeLimit < 0 ? 0x7fffffff : nativeLimit);
      state.registrationIds = [0];
      return true;
    }
    if (step.kind === 'changeNativeSkillType') {
      const change = this.options.changeNativeSkillType;
      if (change === undefined) throw new Error('native SkillType mutation is unavailable');
      change(step.parameters.targetSkillKey, step.parameters.nativeSkillType);
      return true;
    }
    if (step.parameters.lifetime !== undefined) {
      const replace = this.options.replaceSkillSlot;
      const finish = this.options.finishSkillSlotReplacement;
      const state = requireOperationState(data, step.kind);
      if (replace === undefined || finish === undefined)
        throw new Error('skill-slot replacement requires action state and lifecycle ports');
      const duration = step.parameters.durationSeconds;
      if (
        step.parameters.lifetime === 'specificTime' &&
        (duration === undefined || context === undefined)
      )
        throw new Error('timed skill-slot replacement requires duration and action context');
      for (const id of state.registrationIds) finish(step.parameters.skillSlotKey, id);
      state.registrationIds = [
        replace({
          skillSlotKey: step.parameters.skillSlotKey,
          targetSkillKey: step.parameters.targetSkillKey,
          ...(step.parameters.lifetime === 'specificTime' &&
          duration !== undefined &&
          context !== undefined
            ? { durationSeconds: resolveActionValueOperand(duration, context.blackboard) }
            : {}),
          ...(step.parameters.revertedSkillKey === undefined
            ? {}
            : { revertedSkillKey: step.parameters.revertedSkillKey }),
          inheritOriginSkillCooldownProgress:
            step.parameters.inheritOriginSkillCooldownProgress ?? false,
        }),
      ];
    } else {
      this.options.changeSkillSlot(
        step.parameters.skillSlotKey,
        step.parameters.targetSkillKey,
        step.parameters.inheritOriginSkillCooldownProgress ?? false,
        step.parameters.cacheTimeSeconds,
      );
    }
    return true;
  }

  end(
    step: OperationFor<'skillSlots'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind === 'limitMovementGait') {
      const state = requireOperationState(data, step.kind);
      const owner = context?.actionOwnerId;
      const finish = this.options.finishMovementGait;
      if (!owner || !finish)
        throw new Error('movement gait requires owner, action state and lifecycle ports');
      for (const id of state.registrationIds) finish(owner, id);
      state.registrationIds = [];
      return;
    }
    if (step.kind === 'overrideBasicAttackMapping') {
      const state = requireOperationState(data, step.kind);
      const finish =
        step.parameters.priority === 'skill'
          ? context?.finishSkillBasicAttackMapping
          : this.options.finishBasicAttackMapping;
      if (finish === undefined)
        throw new Error('basic-attack mapping requires action state and lifecycle ports');
      this.#finishAttackMappings(state, finish, step.parameters.clearOffsetTargetSkillIdOnEnd);
      return;
    }
    if (step.kind === 'changeSkillSlot') {
      if (step.parameters.lifetime === 'finishByAction') {
        const state = requireOperationState(data, step.kind);
        const finish = this.options.finishSkillSlotReplacement;
        if (finish === undefined)
          throw new Error('skill-slot replacement requires action state and lifecycle ports');
        for (const id of state.registrationIds) finish(step.parameters.skillSlotKey, id);
        state.registrationIds = [];
      }
      return;
    }
    if (step.kind === 'changePlayerActionMode') {
      const state = requireOperationState(data, step.kind);
      const finish = this.options.finishPlayerActionMode;
      if (finish === undefined)
        throw new Error('native player-action mode requires action state and lifecycle ports');
      for (const id of state.registrationIds) finish(id);
      state.registrationIds = [];
      return;
    }
    if (step.kind === 'overrideMultiDashLimit') {
      const state = requireOperationState(data, step.kind);
      const setLimit = this.options.setMultiDashLimit;
      if (setLimit === undefined)
        throw new Error('multi-dash limit requires action state and lifecycle ports');
      if (state.registrationIds.length > 0) setLimit(null);
      state.registrationIds = [];
      return;
    }
  }

  #finishAttackMappings(
    state: ActionRegistrationState,
    finish: (registrationId: number) => void,
    clearOffsetTarget: boolean | undefined,
  ): void {
    if (state.registrationIds.length === 0) return;
    for (const id of state.registrationIds) finish(id);
    state.registrationIds = [];
    if (clearOffsetTarget) {
      if (!this.options.clearOffsetTargetSkillId)
        throw new Error('missing attack offset target cleanup');
      this.options.clearOffsetTargetSkillId();
    }
  }
}
