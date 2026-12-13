import type { OperationStepData } from '../state/actionState';
import { requireOperationState } from '../actions/operationStepData';
import type { ConditionFor, ConditionHandler } from '../actions/combatOperationDispatch';
import type { OperationFor } from '../../compiler/combatProgram';
import type { CompiledTargetQuery } from '../../compiler/compiledGraphData';
import {
  singleTargetList,
  runtimeTargetEntityId,
  firstRuntimeEntityTarget,
  type RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';

import { resolveDirectActionTargets } from '../abilities/targetContextOperationExecutor';
import type { SpGainSource } from '../../game-data/operatorDefinition';
/**
 * 处理技能释放、处决和闪避产生的资源变化。
 */
import type { CombatReceiptSink } from '../receipt/combatReceipt';
import type { CombatClock } from '../time/combatClock';
import type { CombatResources, SpChange, UltimateEnergyChange } from './combatResources';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import { resolveActionValueOperand } from '../actions/actionBlackboard';

import type { AbilitySpGainPayload } from '../events/combatAbilityEvent';
import { operationProducer } from '../receipt/combatObjectIdentity';

/** 资源执行节点所需的来源身份、账本、回执和后继执行器。 */
export interface SkillResourceOperationDependencies {
  readonly sourceOperatorId: string;
  /** 技能 key 或配装事件来源 key；仅用于当前兼容回执中的 `skillId` 字段。 */
  readonly sourceActionId: string;
  readonly clock: CombatClock;
  readonly resources: CombatResources;
  readonly receipt: CombatReceiptSink;
  readonly getNonReturnedSpCost: () => number;
  /** 读取目标敌人模板的 BreakingAttackedAtbObtain；undefined 表示没有模板，不能以零代替。 */
  readonly readFinisherSpRecovery: (target: RuntimeTargetRef) => number | undefined;
  readonly onSpGained?: (event: AbilitySpGainPayload) => void;
  readonly onPerfectDodge?: (sourceOperatorId: string) => void;
  readonly queryTargets?: NonNullable<CombatOperationExecutor['queryTargets']>;
  readonly control?: ConditionHandler<'control'>;
}

/** 处理已还原的技能资源操作，并将其他操作继续委托。 */
export class SkillResourceOperationExecutor {
  constructor(readonly dependencies: SkillResourceOperationDependencies) {}

  #checkControl(condition: ConditionFor<'control'>, context: CombatOperationContext): boolean {
    if (!this.dependencies.control) throw new Error('SP gain requires operator control queries');
    return this.dependencies.control.evaluate(condition, context);
  }

  execute(
    step: OperationFor<'resources'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'restrictUltimateEnergyRecovery') {
      if (!context) throw new Error('ultimate-energy restriction requires an action context');
      const targets = this.#queryTargets(step.parameters.target, context);
      const { handles } = requireOperationState(data, step.kind);
      for (const target of targets) {
        if (target.kind !== 'operator') continue;
        handles.push(
          this.dependencies.resources.requestUltimateEnergyRecoveryRestriction(
            target.operatorId,
            new Set(step.parameters.allowedRecoveryTags),
          ),
        );
      }
      return true;
    }
    if (step.kind === 'recoverDashEnergy') {
      if (context === undefined)
        throw new Error('recoverDashEnergy requires a combat operation context');
      const amount = Math.fround(
        resolveActionValueOperand(step.parameters.amount, context.blackboard),
      );
      const change = this.dependencies.resources.recoverDashEnergy(
        amount,
        step.parameters.canRecoverWhenOverdraft,
      );
      this.dependencies.receipt.record({
        frame: this.dependencies.clock.frame,
        time: this.dependencies.clock.time,
        event: 'DashEnergyChanged',
        sourceId: this.dependencies.sourceOperatorId,
        producedBy: operationProducer(context),
        data: { skillId: this.dependencies.sourceActionId, ...change },
      });
      return true;
    }
    if (step.kind === 'recordPerfectDodge') {
      this.dependencies.onPerfectDodge?.(this.dependencies.sourceOperatorId);
      this.dependencies.receipt.record({
        frame: this.dependencies.clock.frame,
        time: this.dependencies.clock.time,
        event: 'PerfectDodgeSucceeded',
        sourceId: this.dependencies.sourceOperatorId,
        producedBy: operationProducer(context),
        data: { skillId: this.dependencies.sourceActionId },
      });
      return true;
    }
    if (step.kind === 'changeResource') {
      const p = step.parameters;
      if (context === undefined) throw new Error('resource change requires an action context');
      const source = firstRuntimeEntityTarget(this.#queryTargets(p.source, context));
      if (!source) return false;
      const sourceId = runtimeTargetEntityId(source);
      if (sourceId === undefined) return false;
      const targets = this.#queryTargets(p.targets, context);
      if (
        p.resource === 'sp' &&
        p.onlyMainOperator &&
        (source.kind !== 'operator' ||
          !this.#checkControl(
            {
              kind: 'checkMainCharacter',
              target: { kind: 'inputTarget' },
            },
            { ...context, actionInputTargets: singleTargetList(source) },
          ))
      )
        return true;
      const read = (value: typeof p.amount): number => {
        if (typeof value === 'number') return value;
        if (context === undefined)
          throw new Error('dynamic resource amount requires an action context');
        return Math.fround(resolveActionValueOperand(value, context.blackboard));
      };
      const amount = read(p.amount);
      const coefficient = p.coefficient === undefined ? undefined : read(p.coefficient);
      for (const target of targets) {
        if (target.kind === 'spatialPoint') continue;
        if (p.resource === 'sp') {
          const change = this.dependencies.resources.gainSp(
            Math.fround(amount * (coefficient ?? 1)),
            p.spGainKind,
            p.spGainSource ?? 'default',
          );
          this.#recordSpChange(change, p.spGainSource ?? 'default', context, sourceId);
        } else {
          if (target.kind !== 'operator')
            throw new Error('ultimate energy recipient requires an operator');
          const change = this.dependencies.resources.changeUltimateEnergy(
            target.operatorId,
            Math.fround(amount),
            {
              coefficient,
              isPercentValue: p.isPercentValue,
              recoveryTag: p.ultimateRecoveryTag,
              ignoreGainMultiplier: p.ignoreUltimateEnergyGainMultiplier,
            },
          );
          this.#recordUltimateEnergyChange(change, context, sourceId);
        }
      }
      return true;
    }

    if (step.kind === 'gainFinisherSp') {
      if (context === undefined) throw new Error('gainFinisherSp requires an action context');
      const source = firstRuntimeEntityTarget(this.#queryTargets(step.parameters.source, context));
      const sourceId = source === undefined ? undefined : runtimeTargetEntityId(source);
      if (sourceId === undefined) return false;
      const target = firstRuntimeEntityTarget(this.#queryTargets(step.parameters.target, context));
      if (target === undefined || runtimeTargetEntityId(target) === undefined) return false;
      const recovery = this.dependencies.readFinisherSpRecovery(target);
      if (recovery === undefined) return false;
      const factor = Math.fround(
        resolveActionValueOperand(step.parameters.factor, context.blackboard),
      );
      const baseValue = Math.fround(recovery * factor);
      const change = this.dependencies.resources.gainSp(baseValue, 'gain', 'powerAttack');
      this.#recordSpChange(change, 'powerAttack', context, sourceId);
      return true;
    }

    const changes = this.dependencies.resources.gainSquadUltimateEnergyFromSkillCost(
      this.dependencies.sourceOperatorId,
      context?.skillCastInfo?.nonReturnedSpCost ?? this.dependencies.getNonReturnedSpCost(),
      step.parameters.coefficient,
    );
    for (const change of changes) this.#recordUltimateEnergyChange(change, context);
    return true;
  }

  end(
    step: OperationFor<'resources'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind === 'restrictUltimateEnergyRecovery') {
      const { handles } = requireOperationState(data, step.kind);
      for (const handle of handles) {
        const clearChange = this.dependencies.resources.revertUltimateEnergyRecoveryRestriction(
          handle,
          step.parameters.clearUltimateEnergyOnEnd,
        );
        if (clearChange !== null) this.#recordUltimateEnergyChange(clearChange, context);
      }
      handles.length = 0;
      return;
    }
  }

  #queryTargets(
    query: CompiledTargetQuery,
    context: CombatOperationContext,
  ): readonly RuntimeTargetRef[] {
    const direct = resolveDirectActionTargets(query, context, this.dependencies.sourceOperatorId);
    if (direct !== undefined) return direct;
    if (!this.dependencies.queryTargets) throw new Error('resource target query is unavailable');
    return this.dependencies.queryTargets(query, context);
  }

  #recordSpChange(
    change: SpChange,
    source: SpGainSource,
    context?: CombatOperationContext,
    sourceId = this.dependencies.sourceOperatorId,
  ): void {
    this.dependencies.receipt.record({
      frame: this.dependencies.clock.frame,
      time: this.dependencies.clock.time,
      event: 'SpChanged',
      sourceId,
      producedBy: operationProducer(context),
      data: {
        skillId: this.dependencies.sourceActionId,
        recipient: 'team',
        baseValue: change.baseValue,
        requestedValue: change.requestedValue,
        actualValue: change.actualValue,
        previousValue: change.previousValue,
        currentValue: change.currentValue,
        gainKind: change.gainKind,
        spGainSource: source,
      },
    });
    // 原生 OnObtainAtb 以 Value（效率结算后的请求量）决定是否发布；即使技力已满、
    // RealDelta 为 0，Pogranichnik 等监听器仍需观察这次技能产出。
    if (change.requestedValue > 0) {
      this.dependencies.onSpGained?.({
        sourceId,
        source,
        gainKind: change.gainKind,
        requestedAmount: change.requestedValue,
        amount: change.actualValue,
      });
    }
  }

  #recordUltimateEnergyChange(
    change: UltimateEnergyChange,
    context?: CombatOperationContext,
    sourceId = this.dependencies.sourceOperatorId,
  ): void {
    this.dependencies.receipt.record({
      frame: this.dependencies.clock.frame,
      time: this.dependencies.clock.time,
      event: 'UltimateEnergyChanged',
      sourceId,
      producedBy: operationProducer(context),
      targetId: change.operatorId,
      data: {
        skillId: this.dependencies.sourceActionId,
        recipient: 'operator',
        baseValue: change.baseValue,
        requestedValue: change.requestedValue,
        applied: change.applied,
        actualValue: change.actualValue,
        previousValue: change.previousValue,
        currentValue: change.currentValue,
      },
    });
  }
}
