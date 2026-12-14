import type { OperationStepData } from '../state/actionState';
import { requireOperationState } from '../actions/operationStepData';
import type { OperationFor } from '../../compiler/combatProgram';
import type { CompiledTargetQuery } from '../../compiler/compiledGraphData.ts';

/**
 * 执行技能步骤中的普通时间膨胀动作，并按动作生命周期清理实例。
 * 曲线存储方式不决定作用范围；目标解析由整场战斗的装配根提供。
 */
import type {
  AbilityEntityTargetQuery,
  TimeDilationEntityTarget,
  TimeDilationIgnoreTarget,
} from '../../game-data/operatorDefinition';
import { resolveActionValueOperand } from '../actions/actionBlackboard';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import type { TimeDilationRuntime } from './timeDilationRuntime';
import { operationProducer } from '../receipt/combatObjectIdentity';
import {
  firstRuntimeEntityTarget,
  runtimeTargetEntityId,
} from '../../game-data/logicalAbilityEntity';

export interface TimeDilationOperationDependencies {
  readonly queryTargets?: CombatOperationExecutor['queryTargets'];
  readonly runtime: TimeDilationRuntime;
  readonly resolveTargetIds: (target: TimeDilationIgnoreTarget) => readonly string[];
  readonly resolveAbilityEntityTargetIds?: (query: AbilityEntityTargetQuery) => readonly string[];
  readonly resolveContextAbilityEntityId?: (instanceId: number) => string | null;
  readonly sourceId: string;
  readonly sourceActionId: string;
}

export class TimeDilationOperationExecutor {
  constructor(readonly dependencies: TimeDilationOperationDependencies) {}

  execute(
    step: OperationFor<'timeDilation'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (context === undefined) throw new Error(`${step.kind} requires an operation context`);
    if (step.kind === 'setIgnoreGlobalTimeScale') {
      const state = step.parameters.revertOnEnd
        ? requireOperationState(data, step.kind)
        : undefined;
      const entityIds =
        step.parameters.targets === undefined
          ? this.#resolveAbilityEntityTargetIds(step.parameters.abilityEntityTargets ?? [], context)
          : this.#resolveQueryTargetIds([step.parameters.targets], context);
      for (const entityId of entityIds) {
        this.dependencies.runtime.setIgnoreGlobalTimeScale(entityId, step.parameters.ignore);
      }
      if (state) state.entityIds = entityIds;
      return true;
    }
    const source = {
      ...(step.kind === 'startTimeDilation' && step.parameters.curve.kind === 'named'
        ? { curveKey: step.parameters.curve.key }
        : {}),
      sourceId: this.dependencies.sourceId,
      sourceActionId: this.dependencies.sourceActionId,
      producedBy: operationProducer(context),
      ...(context.skillCastInfo?.originCastId === undefined
        ? {}
        : { sourceCastId: context.skillCastInfo.originCastId }),
    };
    if (step.kind === 'startUltimateTimeDilation') {
      const state = requireOperationState(data, step.kind);
      const id = this.dependencies.runtime.startUltimate(
        step.parameters.priority,
        resolveActionValueOperand(step.parameters.targetScale, context.blackboard),
        [
          ...(context.actionSourceId === undefined
            ? this.dependencies.resolveTargetIds('caster')
            : [context.actionSourceId]),
          ...this.#resolveQueryTargetIds(step.parameters.ignoredTargets, context),
          ...this.#resolveAbilityEntityTargetIds(
            step.parameters.ignoredAbilityEntityTargets ?? [],
            context,
            true,
          ),
        ],
        source,
      );
      state.instanceIds = [id];
      return true;
    }
    const parameters = step.parameters;
    if (parameters.scope === 'hitStop') {
      const query = this.dependencies.queryTargets;
      if (!query) throw new Error('hit stop requires target query bindings');
      const attacker = firstRuntimeEntityTarget(query(parameters.attacker, context));
      const attackerId = attacker === undefined ? undefined : runtimeTargetEntityId(attacker);
      if (attackerId === undefined) return true;
      const targets = query({ kind: 'partBuffSource', targets: parameters.targets }, context);
      const entityIds = [
        ...(parameters.affectType === 'OnlyTarget' ? [] : [attackerId]),
        ...(parameters.affectType === 'OnlyAttacker'
          ? []
          : targets.flatMap(target => {
              const id = runtimeTargetEntityId(target);
              return id === undefined ? [] : [id];
            })),
      ];
      const durationSeconds = resolveActionValueOperand(
        parameters.durationSeconds,
        context.blackboard,
      );
      const curve = this.dependencies.runtime.resolveCurve(parameters.curve);
      for (const entityId of entityIds)
        this.dependencies.runtime.startEntity({
          entityId,
          durationSeconds,
          slot: 'TimeDilation/Layer/Entity/HitStop',
          priority: parameters.priority,
          curve,
          source,
        });
      return true;
    }
    const state = parameters.finishByAction ? requireOperationState(data, step.kind) : undefined;
    const durationSeconds = resolveActionValueOperand(
      parameters.durationSeconds,
      context.blackboard,
    );
    const curve = this.dependencies.runtime.resolveCurve(parameters.curve);
    const ids =
      parameters.scope === 'global'
        ? [
            this.dependencies.runtime.startGlobal({
              durationSeconds,
              slot: parameters.slot,
              priority: parameters.priority,
              curve,
              ignoredOperatorIds: this.#resolveQueryTargetIds(
                parameters.ignoredTargets,
                context,
              ).concat(
                this.#resolveAbilityEntityTargetIds(
                  parameters.ignoredAbilityEntityTargets ?? [],
                  context,
                  true,
                ),
              ),
              source,
              ...(parameters.influenceSkillCooldownSeconds === undefined
                ? {}
                : {
                    influenceSkillCooldownSeconds: resolveActionValueOperand(
                      parameters.influenceSkillCooldownSeconds,
                      context.blackboard,
                    ),
                  }),
            }),
          ]
        : [
            ...parameters.targets.flatMap(target => {
              if (typeof target === 'string')
                return [resolveSingleTargetId(this.dependencies, target, context)];
              if (!this.dependencies.queryTargets)
                throw new Error('time dilation requires target query bindings');
              return this.dependencies.queryTargets(target, context).flatMap(entity => {
                const id = runtimeTargetEntityId(entity);
                return id === undefined ? [] : [id];
              });
            }),
            ...this.#resolveAbilityEntityTargetIds(parameters.abilityEntityTargets ?? [], context),
          ].map(entityId =>
            this.dependencies.runtime.startEntity({
              entityId,
              durationSeconds,
              slot: parameters.slot,
              priority: parameters.priority,
              curve,
              source,
              ...(parameters.ignoreSlotCheck === undefined
                ? {}
                : { ignoreSlotCheck: parameters.ignoreSlotCheck }),
            }),
          );
    if (state) state.instanceIds.push(...ids);
    return true;
  }

  #resolveQueryTargetIds(
    targets: readonly (TimeDilationIgnoreTarget | CompiledTargetQuery)[],
    context: CombatOperationContext,
  ): string[] {
    return targets.flatMap(target => {
      if (typeof target === 'string') return [...this.dependencies.resolveTargetIds(target)];
      if (!this.dependencies.queryTargets)
        throw new Error('global time dilation requires target query bindings');
      return this.dependencies.queryTargets(target, context).flatMap(entity => {
        const id = runtimeTargetEntityId(entity);
        return id === undefined ? [] : [id];
      });
    });
  }

  #resolveAbilityEntityTargetIds(
    queries: readonly AbilityEntityTargetQuery[],
    context: CombatOperationContext,
    allowMissingContext = false,
  ): readonly string[] {
    if (queries.length === 0) return [];
    const result: string[] = [];
    for (const query of queries) {
      if (query.kind === 'current') {
        if (context.actionOwnerAbilityEntity === undefined) {
          throw new Error('current ability-entity query requires an AbilityEntity action owner');
        }
        const resolve = this.dependencies.resolveContextAbilityEntityId;
        if (resolve === undefined) {
          throw new Error('current ability-entity target requires a stable entity resolver');
        }
        const entityId = resolve(context.actionOwnerAbilityEntity.instanceId);
        if (entityId !== null) result.push(entityId);
        continue;
      }
      if (query.kind === 'context') {
        if (context.targetContext === undefined) {
          throw new Error('ability-entity Context query requires a combat target context');
        }
        const targets = allowMissingContext
          ? (context.targetContext.getOptional(query.contextKey) ?? [])
          : context.targetContext.get(query.contextKey);
        for (const target of targets) {
          if (target.kind !== 'abilityEntity') {
            throw new Error(
              `time-dilation Context '${query.contextKey}' contains a non-AbilityEntity target`,
            );
          }
          const resolve = this.dependencies.resolveContextAbilityEntityId;
          if (resolve === undefined) {
            throw new Error('ability-entity Context targets require a stable entity resolver');
          }
          const entityId = resolve(target.instanceId);
          if (entityId !== null) result.push(entityId);
        }
        continue;
      }
      const resolve = this.dependencies.resolveAbilityEntityTargetIds;
      if (resolve === undefined) {
        throw new Error('ability-entity time-dilation targets require a logical entity resolver');
      }
      result.push(...resolve(query));
    }
    return result;
  }

  end(
    step: OperationFor<'timeDilation'>,
    _context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind === 'setIgnoreGlobalTimeScale') {
      if (!step.parameters.revertOnEnd) return;
      const state = requireOperationState(data, step.kind);
      // 原生按本次设置的反值恢复。
      for (const entityId of state.entityIds)
        this.dependencies.runtime.setIgnoreGlobalTimeScale(entityId, !step.parameters.ignore);
      state.entityIds = [];
      return;
    }
    if (
      step.kind === 'startTimeDilation' &&
      (step.parameters.scope === 'hitStop' || !step.parameters.finishByAction)
    )
      return;
    const { instanceIds } = requireOperationState(data, step.kind);
    for (const id of instanceIds) this.dependencies.runtime.stop(id);
    instanceIds.length = 0;
  }
}

function resolveSingleTargetId(
  dependencies: TimeDilationOperationDependencies,
  target: TimeDilationEntityTarget,
  context: CombatOperationContext,
): string {
  if (target === 'buffOwner') {
    if (context.buffOwnerId === undefined) {
      throw new Error("time-dilation entity target 'buffOwner' requires a Buff lifecycle owner");
    }
    return context.buffOwnerId;
  }
  const ids = dependencies.resolveTargetIds(target);
  if (ids.length !== 1) {
    throw new Error(`time-dilation entity target '${target}' must resolve to exactly one entity`);
  }
  return ids[0]!;
}
