import type { OperationStepData } from '../state/actionState';
import { requireOperationState } from '../actions/operationStepData';
import type { ConditionFor } from '../actions/combatOperationDispatch';
import type { OperationFor } from '../../compiler/combatProgram';
import type { CompiledTargetQuery, CompiledStringInput } from '../../compiler/compiledGraphData';
import { stringInputExpression } from '../../compiler/compiledGraphData';

import type { CombatOperationContext } from '../skills/skillRuntime';
/**
 * 执行定时标记的创建、条件查询与动作结束清理。
 * 目标到实体容器的映射由装配层提供；动态时长只读取当前技能实例黑板。
 */
import {
  firstRuntimeEntityTarget,
  runtimeTargetEntityId,
  type RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';

import type { GlobalCooldowns } from '../skills/globalCooldowns';
import { resolveActionValueOperand } from '../actions/actionBlackboard';
import type { TimedMarkerClock, TimedMarkerContainer } from './timedMarkers';

export interface TimedMarkerOperationDependencies {
  readonly resolveEventTarget: (targetId: string) => TimedMarkerContainer;
  readonly queryTargets: (
    query: CompiledTargetQuery,
    context: CombatOperationContext,
  ) => readonly RuntimeTargetRef[];
  readonly globalScaledClock: TimedMarkerClock;
  readonly globalCooldowns?: GlobalCooldowns;
}

export class TimedMarkerOperationExecutor {
  /** 新建标记的当前分支对象缓存；恢复项必须通过 ownerId 从装配根解析。 */
  readonly #ownerBindings = new Map<string, TimedMarkerContainer>();

  constructor(readonly dependencies: TimedMarkerOperationDependencies) {}

  execute(
    step: OperationFor<'timedMarkers'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'setGlobalCooldown') {
      if (context === undefined)
        throw new Error('setGlobalCooldown requires a combat operation context');
      const first = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(step.parameters.target, context),
      );
      const characterId = first === undefined ? undefined : runtimeTargetEntityId(first);
      if (characterId === undefined) return true;
      const cooldowns = this.dependencies.globalCooldowns;
      if (cooldowns === undefined) throw new Error('global cooldown runtime is not configured');
      cooldowns.set(
        characterId,
        step.parameters.markerId,
        resolveActionValueOperand(step.parameters.durationSeconds, context.blackboard),
      );
      return true;
    }
    if (context === undefined) {
      throw new Error('createTimedMarker requires a combat operation context');
    }
    const targets = [...this.dependencies.queryTargets(step.parameters.targets, context)];
    if (targets.length === 0) return false;
    const created = step.parameters.autoFinishByAction
      ? requireOperationState(data, step.kind).markers
      : undefined;
    if (created) {
      // 非空执行只替换句柄，不移除上次创建的标记。
      for (const previous of created) this.#ownerBindings.delete(previous.sourceTargetId);
      created.length = 0;
    }
    for (const entity of targets) {
      const ownerId = runtimeTargetEntityId(entity);
      if (ownerId === undefined) continue;
      const target = this.#resolveOwner(ownerId);
      // 原生逐个有效目标读取 ID 和时长，不能提升到目标查询或遍历之前。
      const markerId = resolveMarkerId(step.parameters.markerId, context);
      const duration = resolveActionValueOperand(
        step.parameters.durationSeconds,
        context.blackboard,
      );
      const global = step.parameters.timeDomain === 'globalScaled';
      const handle = target.add(
        markerId,
        duration,
        global ? this.dependencies.globalScaledClock : target.clock,
        global ? 'globalScaled' : 'default',
      );
      if (created) {
        const reference = { ownerId: target.ownerId, sourceTargetId: handle.sourceTargetId };
        created.push(reference);
        this.#ownerBindings.set(handle.sourceTargetId, target);
      }
    }
    return true;
  }

  end(
    step: OperationFor<'timedMarkers'>,
    _context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind !== 'createTimedMarker' || !step.parameters.autoFinishByAction) return;
    const { markers } = requireOperationState(data, step.kind);
    for (const marker of markers) {
      (this.#ownerBindings.get(marker.sourceTargetId) ?? this.#resolveOwner(marker.ownerId)).remove(
        marker.sourceTargetId,
      );
      this.#ownerBindings.delete(marker.sourceTargetId);
    }
    markers.length = 0;
  }

  evaluate(condition: ConditionFor<'timedMarkers'>, context?: CombatOperationContext): boolean {
    if (condition.kind === 'globalCooldownPresent') {
      if (!context) throw new Error('globalCooldownPresent requires an action context');
      const target = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(condition.target, context),
      );
      const id = target === undefined ? undefined : runtimeTargetEntityId(target);
      if (id === undefined) return false;
      const cooldowns = this.dependencies.globalCooldowns;
      if (!cooldowns) throw new Error('global cooldown runtime is not configured');
      const exists = cooldowns.has(id, condition.markerId);
      return condition.returnTrueIfNotExists ? !exists : exists;
    }
    if (!context) throw new Error('timedMarkerPresent requires an action context');
    const target = firstRuntimeEntityTarget(
      this.dependencies.queryTargets(condition.target, context),
    );
    const id = target === undefined ? undefined : runtimeTargetEntityId(target);
    if (id === undefined) return false;
    const exists = this.#resolveOwner(id).has(resolveMarkerId(condition.markerId, context));
    return condition.returnTrueIfNotExists ? !exists : exists;
  }

  #resolveOwner(ownerId: string): TimedMarkerContainer {
    return this.dependencies.resolveEventTarget(ownerId);
  }
}

function resolveMarkerId(
  operand: CompiledStringInput,
  context: CombatOperationContext | undefined,
): string {
  const expression = stringInputExpression(operand);
  if (typeof expression === 'string') return expression;
  const value = context?.blackboard.getString(expression.blackboardKey);
  if (value === undefined || value.length === 0) {
    throw new Error(`marker id blackboard '${expression.blackboardKey}' is missing`);
  }
  return value;
}
