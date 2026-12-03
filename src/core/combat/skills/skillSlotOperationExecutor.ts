import type { CompiledCondition } from '../../compiler/compiledGraphData.ts';
import type { CombatStepParameters } from '../../../../packages/game-data-contract/src/actions';

import type { CombatOperationContext } from './skillRuntime';
/** 切换原生技能槽后续选择的技能；当前释放已经持有的 SkillRuntime 引用不会改变。 */
import type { ResolvedCombatOperationStep } from '../../compiler/combatProgram';
import type { CombatOperationExecutor } from './skillRuntime';
import type { NativeSkillType } from '../../game-data/operatorDefinition';
import type { RegisteredBasicAttackMapping } from '../state/abilityState';
import type { ActionRegistrationState } from '../state/actionState';
import { resolveActionValueOperand } from '../actions/actionBlackboard';

export interface SkillSlotOperationExecutorOptions {
  readonly changeSkillSlot: (
    skillSlotKey: string,
    targetSkillKey: string,
    inheritOriginSkillCooldownProgress: boolean,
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
  readonly delegate: CombatOperationExecutor;
}

export class SkillSlotOperationExecutor implements CombatOperationExecutor {
  constructor(readonly options: SkillSlotOperationExecutorOptions) {}

  execute(step: ResolvedCombatOperationStep, context?: CombatOperationContext): boolean {
    if (step.kind === 'limitMovementGait') {
      const state = context?.actionRegistrationState;
      const owner = context?.actionOwnerId;
      const register = this.options.registerMovementGait;
      const finish = this.options.finishMovementGait;
      if (!state || !owner || !register || !finish)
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
      const state = context?.actionRegistrationState;
      if (
        context === undefined ||
        register === undefined ||
        finish === undefined ||
        state === undefined
      )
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
      const state = context?.actionRegistrationState;
      if (activate === undefined || finish === undefined || state === undefined)
        throw new Error('native player-action mode requires action state and lifecycle ports');
      for (const id of state.registrationIds) finish(id);
      state.registrationIds = [activate(step.parameters.modeId)];
      return true;
    }
    if (step.kind === 'overrideMultiDashLimit') {
      const setLimit = this.options.setMultiDashLimit;
      const state = context?.actionRegistrationState;
      if (setLimit === undefined || context === undefined || state === undefined)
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
    if (step.kind !== 'changeSkillSlot') {
      return context === undefined
        ? this.options.delegate.execute(step)
        : this.options.delegate.execute(step, context);
    }
    if (step.parameters.lifetime !== undefined) {
      const replace = this.options.replaceSkillSlot;
      const finish = this.options.finishSkillSlotReplacement;
      const state = context?.actionRegistrationState;
      if (replace === undefined || finish === undefined || state === undefined)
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
      );
    }
    return true;
  }

  end(step: ResolvedCombatOperationStep, context?: CombatOperationContext): void {
    if (step.kind === 'limitMovementGait') {
      const state = context?.actionRegistrationState;
      const owner = context?.actionOwnerId;
      const finish = this.options.finishMovementGait;
      if (!state || !owner || !finish)
        throw new Error('movement gait requires owner, action state and lifecycle ports');
      for (const id of state.registrationIds) finish(owner, id);
      state.registrationIds = [];
      return;
    }
    if (step.kind === 'overrideBasicAttackMapping') {
      const state = context?.actionRegistrationState;
      const finish =
        step.parameters.priority === 'skill'
          ? context?.finishSkillBasicAttackMapping
          : this.options.finishBasicAttackMapping;
      if (state === undefined || finish === undefined)
        throw new Error('basic-attack mapping requires action state and lifecycle ports');
      this.#finishAttackMappings(state, finish, step.parameters.clearOffsetTargetSkillIdOnEnd);
      return;
    }
    if (step.kind === 'changeSkillSlot') {
      if (step.parameters.lifetime === 'finishByAction') {
        const state = context?.actionRegistrationState;
        const finish = this.options.finishSkillSlotReplacement;
        if (state === undefined || finish === undefined)
          throw new Error('skill-slot replacement requires action state and lifecycle ports');
        for (const id of state.registrationIds) finish(step.parameters.skillSlotKey, id);
        state.registrationIds = [];
      }
      return;
    }
    if (step.kind === 'changePlayerActionMode') {
      const state = context?.actionRegistrationState;
      const finish = this.options.finishPlayerActionMode;
      if (state === undefined || finish === undefined)
        throw new Error('native player-action mode requires action state and lifecycle ports');
      for (const id of state.registrationIds) finish(id);
      state.registrationIds = [];
      return;
    }
    if (step.kind === 'overrideMultiDashLimit') {
      const state = context?.actionRegistrationState;
      const setLimit = this.options.setMultiDashLimit;
      if (state === undefined || setLimit === undefined)
        throw new Error('multi-dash limit requires action state and lifecycle ports');
      if (state.registrationIds.length > 0) setLimit(null);
      state.registrationIds = [];
      return;
    }
    this.options.delegate.end?.(step, context);
  }

  evaluate(condition: CompiledCondition, context?: CombatOperationContext): boolean {
    return context === undefined
      ? this.options.delegate.evaluate(condition)
      : this.options.delegate.evaluate(condition, context);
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
