import type { OperationStepData } from '../state/actionState';
import { conditionInputExpression, type CompiledCondition } from '../../compiler/compiledGraphData';
import {
  COMBAT_STEP_EXECUTION_ROUTES,
  type CombatOperationDomain,
  type OperationFor,
  type ResolvedCombatOperationStep,
  type ResolvedCombatStepForKind,
} from '../../compiler/combatProgram';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';

/** 组合条件按原顺序短路，叶子条件由对应战斗模块判断。 */
type LeafKind = Exclude<
  CompiledCondition['kind'],
  'conditionNode' | 'all' | 'any' | 'not' | 'checkActionResult'
>;

const conditionOwners = {
  abilityEntityRemainingDurationCompare: 'abilityEntities',
  ownerSpawnedAbilityEntityPresent: 'abilityEntities',
  constant: 'blackboard',
  combatActive: 'blackboard',
  skillHasHit: 'blackboard',
  characterTypeIn: 'blackboard',
  operatorRoleIn: 'blackboard',
  operatorWeaponTypeIn: 'blackboard',
  actionValueCompare: 'blackboard',
  stringEquals: 'blackboard',
  probability: 'blackboard',
  deckAttributeCompare: 'blackboard',
  buffBlackboardValueCompare: 'buffs',
  buffStackCompare: 'buffs',
  buffTagIdCountCompare: 'buffs',
  currentBuffStackCompare: 'buffs',
  entityTagMatch: 'buffs',
  buffIdStackCompare: 'buffs',
  comboSkillPending: 'comboWindows',
  checkMainCharacter: 'control',
  enemyRankIn: 'enemyRank',
  enemySuperArmorCompare: 'enemySuperArmor',
  eventDamageTagsMatch: 'events',
  eventTransferredPartTagsMatch: 'events',
  eventDamageGameplayTagsMatch: 'events',
  eventDamageTypeIn: 'events',
  eventDamageSkillCastRecorded: 'events',
  eventInflictionElementIn: 'events',
  eventPhysicalInflictionTypeIn: 'events',
  eventProjectilePerfectDodgeCooldownEquals: 'events',
  eventBuffFinishReasonIn: 'events',
  eventAbilityEntityFinishReasonIn: 'events',
  eventProjectileIgnoreImmuneLevelCompare: 'events',
  eventSkillTypeIn: 'events',
  skillDamageTypeIn: 'events',
  eventSkillTagsMatch: 'events',
  eventCustomAbilityNameMatch: 'events',
  currentSkillTypeIn: 'events',
  originSkillTypeIn: 'events',
  skillInterruptReasonIn: 'events',
  eventSkillIdIn: 'events',
  eventSkillCastMatchesBuffSource: 'events',
  eventBuffIdMatch: 'events',
  eventBuffEndedEarly: 'events',
  eventBuffTagsMatch: 'events',
  eventHealTagsMatch: 'events',
  eventSpGainMatch: 'events',
  eventConsumedBuffLayerCompare: 'events',
  eventBuffEnhanceLayerCompare: 'events',
  eventOverheal: 'events',
  globalBuffCountCompare: 'globalBuffs',
  targetDistance: 'targets',
  entityCountCompare: 'targets',
  targetObjectTypeMatch: 'targets',
  targetContains: 'targets',
  targetsEqual: 'targets',
  timedMarkerPresent: 'timedMarkers',
  globalCooldownPresent: 'timedMarkers',
  targetStaggered: 'vitals',
  healthCompare: 'vitals',
  poiseCompare: 'vitals',
} as const satisfies Record<LeafKind, string>;

type ConditionDomain = (typeof conditionOwners)[LeafKind];
export type ConditionFor<D extends ConditionDomain> = Extract<
  CompiledCondition,
  {
    kind: {
      [K in LeafKind]: (typeof conditionOwners)[K] extends D ? K : never;
    }[LeafKind];
  }
>;

interface ActionHandler<S extends ResolvedCombatOperationStep = ResolvedCombatOperationStep> {
  prepare?(step: S, context: CombatOperationContext, data?: OperationStepData): void;
  execute(step: S, context?: CombatOperationContext, data?: OperationStepData): boolean;
  end?(step: S, context?: CombatOperationContext, data?: OperationStepData): void;
}

/**
 * 只有执行到相应动作时才装配宿主依赖。快照、执行、结束共用同一实例。
 * 延后的是执行器构造，不能把宿主注册或需要在施放时取值的逻辑挪到工厂内。
 */
export class DeferredCombatAction<
  S extends ResolvedCombatOperationStep,
> implements ActionHandler<S> {
  #handler?: ActionHandler<S>;

  constructor(private readonly create: () => ActionHandler<S>) {}

  prepare(step: S, context: CombatOperationContext, data?: OperationStepData): void {
    (this.#handler ??= this.create()).prepare?.(step, context, data);
  }

  execute(step: S, context?: CombatOperationContext, data?: OperationStepData): boolean {
    return (this.#handler ??= this.create()).execute(step, context, data);
  }

  end(step: S, context?: CombatOperationContext, data?: OperationStepData): void {
    (this.#handler ??= this.create()).end?.(step, context, data);
  }
}

interface ConditionEvaluator<C extends CompiledCondition> {
  evaluate(condition: C, context?: CombatOperationContext): boolean;
}

export type ConditionHandler<D extends ConditionDomain> = ConditionEvaluator<ConditionFor<D>>;

export type CombatOperationHandlers = {
  [D in CombatOperationDomain]: ActionHandler<OperationFor<D>>;
} & {
  [D in ConditionDomain]: ConditionHandler<D>;
};

/** 击倒由物理异常动作触发，与退出控制共用同一受控组件。 */
export type KnockDownAction =
  OperationFor<'knockDown'> | ResolvedCombatStepForKind<'applyPhysicalInfliction'>;

/** 宿主提供归因和属性绑定；伤害、附着和恢复动作各自执行。 */
export type CombatEffectHandlers = Pick<
  CombatOperationHandlers,
  'damage' | 'recovery' | 'infliction'
> & { readonly knockDown: ActionHandler<KnockDownAction> };

/** 未装配的能力仅在被调用时拒绝动作，避免把缺失端口当成操作成功。 */
export const unavailableAction = {
  execute(step: ResolvedCombatOperationStep): never {
    throw new Error(`combat host does not support '${step.kind}'`);
  },
};

/** 每个宿主装配一次处理器。执行、复位和结束按同一张归属表直达对应模块。 */
export function bindCombatOperations(handlers: CombatOperationHandlers) {
  const actions: Record<CombatOperationDomain, ActionHandler> = handlers;
  const conditions: Record<
    ConditionDomain,
    ConditionEvaluator<ConditionFor<ConditionDomain>>
  > = handlers;

  function evaluate(input: CompiledCondition, context?: CombatOperationContext): boolean {
    const condition = conditionInputExpression(input);
    switch (condition.kind) {
      case 'not':
        return !evaluate(condition.condition, context);
      case 'all':
        return condition.conditions.every(child => evaluate(child, context));
      case 'any':
        return condition.conditions.some(child => evaluate(child, context));
      case 'checkActionResult':
        throw new Error('checkActionResult must be evaluated by its action graph invocation');
      default:
        return conditions[conditionOwners[condition.kind]].evaluate(condition, context);
    }
  }

  return {
    prepare: (step, context, data) =>
      actions[COMBAT_STEP_EXECUTION_ROUTES[step.kind]].prepare?.(step, context, data),
    execute: (step, context, data) =>
      actions[COMBAT_STEP_EXECUTION_ROUTES[step.kind]].execute(step, context, data),
    end: (step, context, data) =>
      actions[COMBAT_STEP_EXECUTION_ROUTES[step.kind]].end?.(step, context, data),
    evaluate,
  } satisfies CombatOperationExecutor;
}
