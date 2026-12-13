import type { ConditionFor } from '../actions/combatOperationDispatch';
import type { CompiledTargetQuery } from '../../compiler/compiledGraphData';

import {
  firstRuntimeEntityTarget,
  type RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';
import type { CombatOperationContext } from './skillRuntime';

/**
 * 判断给定目标是否为当前主控。
 * 调用方必须提供当前帧查询函数；本层不读取存档，也不假定初始主控轨道。
 */

interface OperatorControlConditionExecutorDependencies {
  readonly isOperatorControlled: (operatorId: string) => boolean;
  readonly queryTargets: (
    query: CompiledTargetQuery,
    context: CombatOperationContext,
  ) => readonly RuntimeTargetRef[];
}

export class OperatorControlConditionExecutor {
  constructor(readonly dependencies: OperatorControlConditionExecutorDependencies) {}

  evaluate(condition: ConditionFor<'control'>, context?: CombatOperationContext): boolean {
    if (context === undefined) throw new Error('checkMainCharacter requires an action context');
    const target = firstRuntimeEntityTarget(
      this.dependencies.queryTargets(condition.target, context),
    );
    return target?.kind === 'operator' && this.dependencies.isOperatorControlled(target.operatorId);
  }
}
