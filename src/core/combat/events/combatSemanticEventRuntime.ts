import type { AbilityEvent } from '../../../../packages/game-data-contract/src/abilityEvents';
import { conditionInputExpression } from '../../compiler/compiledGraphData';
import type { CompiledCondition } from '../../compiler/compiledGraphData.ts';
/**
 * 战斗语义事件的同步分发中心。
 *
 * 伤害、附着和状态运行时只负责报告已经发生的事实；连携、配装和养成能力在这里按
 * `CombatEventTrigger` 订阅。它不执行条件和动作，也不依赖 UI 或项目存档。
 */
import type {
  CombatEventTrigger,
  SkillTriggerScope,
  UpgradeEvent,
} from '../../game-data/operatorDefinition';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { hasElementalAttachmentTag } from '../infliction/elementalInfliction';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import type {
  AbilityEventPhase,
  AbilityEventSubscriptionReference,
} from '../state/foundationState';
import type { AbilityEventRuntimeActionContext } from './abilityEventActionContext';
import type { TrackedAbilityEventRegistration } from './abilityEventDispatcher';
import { withCombatEventResponseContext } from './abilityEventResponseContext';
import type { AbilityEventPayloadMap, CombatAbilityEvent } from './combatAbilityEvent';

export interface CombatEventSubscription<Name extends AbilityEvent> {
  readonly ownerId: string;
  readonly scope: SkillTriggerScope;
  readonly event: Name;
  readonly phase: AbilityEventPhase;
  readonly priority: number;
  /** 恢复时只绑定已有引用，保留订阅编号与顺序。 */
  readonly subscriptions?: readonly AbilityEventSubscriptionReference[];
}

/** 订阅安装到发布实体原有的分发器，不通过另一次 emit 转发。 */
export type RegisterCombatAbilityEvent = <Name extends AbilityEvent>(
  request: CombatEventSubscription<Name>,
  handle: (
    event: CombatAbilityEvent<Name>,
    actionContext?: AbilityEventRuntimeActionContext,
  ) => void,
) => TrackedAbilityEventRegistration;

export interface CombatSemanticEventContext {
  readonly event: CombatAbilityEvent;
  readonly actionContext?: AbilityEventRuntimeActionContext;
}

/**
 * 与原生 AbilitySystem.TriggerEvent 已确认的派发阶段一致。
 * 阶段顺序属于战斗规则，不能由各功能模块自行决定。
 */
export const COMBAT_EVENT_PHASES = ['callback', 'dataAction', 'skill', 'combo'] as const;
export type CombatEventPhase = (typeof COMBAT_EVENT_PHASES)[number];

interface CombatEventHandlerRegistrationBase {
  readonly ownerOperatorId: string;
  readonly trigger: CombatEventTrigger | UpgradeEvent;
  readonly condition?: CompiledCondition;
  /** 带条件的监听器必须提供与普通动作相同的条件执行链。 */
  readonly createOperations?: (context: CombatSemanticEventContext) => CombatOperationExecutor;
  /** 技能临时监听器复用本次释放黑板；常驻监听器省略时使用事件私有黑板。 */
  readonly createOperationContext?: (context: CombatSemanticEventContext) => CombatOperationContext;
  readonly handle: (
    context: CombatSemanticEventContext,
    getOperations: () => CombatOperationExecutor,
  ) => void;
}

export type CombatEventHandlerRegistration = CombatEventHandlerRegistrationBase &
  (
    | {
        readonly phase: 'dataAction';
        /** 原生数据动作按高优先级先执行；未配置时使用 0。 */
        readonly priority?: number;
      }
    | {
        readonly phase: Exclude<CombatEventPhase, 'dataAction'>;
        readonly priority?: never;
      }
  );

function includesValue<T>(filter: T | readonly T[], value: T): boolean {
  return Array.isArray(filter) ? filter.includes(value) : filter === value;
}

/**
 * 每个触发器只声明一次订阅的事件和作用域，额外条件使用该事件的载荷类型。
 * 新注册与恢复都复用同一筛选，错配时不求值条件，也不创建动作执行器。
 */
function eventSubscription({
  ownerOperatorId: owner,
  trigger,
}: CombatEventHandlerRegistrationBase) {
  const fromOwner = (payload: { readonly sourceId: string }) => payload.sourceId === owner;
  const toOwner = (payload: { readonly targetId: string }) => payload.targetId === owner;

  function listen<Name extends AbilityEvent>(
    event: Name,
    accepts?: (payload: AbilityEventPayloadMap[Name]) => boolean,
    scope: SkillTriggerScope = 'operator',
  ) {
    function hasName(published: CombatAbilityEvent): published is CombatAbilityEvent<Name> {
      return published.event === event;
    }
    return {
      event,
      scope,
      matches: (published: CombatAbilityEvent) =>
        hasName(published) && (!accepts || accepts(published.payload)),
    };
  }

  function fromScope<Name extends AbilityEvent>(
    event: Name,
    scope: SkillTriggerScope,
    filter?: (payload: AbilityEventPayloadMap[Name]) => boolean,
  ) {
    return listen<Name>(
      event,
      payload => (scope === 'team' || fromOwner(payload)) && (!filter || filter(payload)),
      scope,
    );
  }

  switch (trigger.kind) {
    case 'abilityEvent':
      // 订阅所在实体决定通知范围，不能再按载荷的来源或目标筛选。
      return listen(trigger.event);
    case 'buffConsumed':
      return listen(
        'buffConsumed',
        p => fromOwner(p) && (trigger.buffIds === undefined || trigger.buffIds.includes(p.buffId)),
      );
    case 'elementalAttachmentConsumed':
      return listen('buffConsumed', p => fromOwner(p) && hasElementalAttachmentTag(p.buffTags));
    case 'buffApplied':
      return listen('addedBuff', toOwner);
    case 'buffOutput':
      return listen('outputBuff', fromOwner);
    case 'enemyDefeated':
      return fromScope('afterKillEntity', trigger.scope);
    case 'operatorHealed':
      return trigger.role === 'source'
        ? listen('outputHeal', fromOwner)
        : listen('receiveHeal', toOwner);
    case 'operatorHit':
      return listen('takeDamage', toOwner);
    case 'skillHit':
      return fromScope('outputDamage', trigger.scope, p => p.executingSkillId === trigger.skillKey);
    case 'damageTagHit':
      return fromScope('outputDamage', trigger.scope, p => p.tags.includes(trigger.tag));
    case 'physicalInflictionApplied':
      return fromScope(
        'afterOutputPhysicalInfliction',
        trigger.scope,
        p => p.type !== undefined && includesValue(trigger.types, p.type),
      );
    case 'elementalInflictionApplied':
      return fromScope('afterOutputInfliction', trigger.scope, p =>
        includesValue(trigger.elements, p.element),
      );
    case 'knockDownOutput':
      return listen('afterOutputKnockDown', fromOwner);
    case 'spGained':
      return listen(
        'skillSpGained',
        p =>
          fromOwner(p) &&
          (trigger.source === undefined || trigger.source === p.source) &&
          (trigger.gainKind === undefined || trigger.gainKind === p.gainKind),
      );
  }
}

/**
 * 定义侧触发器的订阅层。阶段、优先级、注册顺序与释放统一由 AbilityEventDispatcher 管理。
 * 只筛选原生事件；订阅状态由实体的事件分发器持有。
 */
export class CombatSemanticEventRuntime {
  constructor(private readonly registerAbilityEvent?: RegisterCombatAbilityEvent) {}

  register(
    registration: CombatEventHandlerRegistration,
    subscriptions?: readonly AbilityEventSubscriptionReference[],
  ): TrackedAbilityEventRegistration {
    if (registration.ownerOperatorId.length === 0) {
      throw new TypeError('semantic event owner must not be empty');
    }
    if (registration.condition !== undefined && registration.createOperations === undefined) {
      throw new TypeError('conditional semantic event handler requires an operation executor');
    }
    const stored = { ...registration };
    const native = eventSubscription(stored);
    const execute = (context: CombatSemanticEventContext): void => {
      if (!native.matches(context.event)) return;
      let operations: CombatOperationExecutor | undefined;
      const getOperations = (): CombatOperationExecutor => {
        if (operations !== undefined) return operations;
        if (stored.createOperations === undefined) {
          throw new Error('semantic event handler has no operation executor');
        }
        operations = stored.createOperations(context);
        return operations;
      };
      if (stored.condition !== undefined) {
        const operationContext = stored.createOperationContext?.(context) ?? {
          blackboard: new ActionBlackboard(),
          event: context.event,
        };
        const condition = stored.condition;
        // 投影出的前置条件与响应动作使用同一宿主许可；不能在禁用后仍求值黑板。
        if (operationContext.canExecuteAction?.() === false) return;
        if (
          !withCombatEventResponseContext(operationContext, context, () =>
            getOperations().evaluate(conditionInputExpression(condition), operationContext),
          )
        )
          return;
      }
      stored.handle(context, getOperations);
    };
    if (!this.registerAbilityEvent)
      throw new Error(`${stored.trigger.kind} requires the native ability event subscription port`);
    return this.registerAbilityEvent(
      {
        ownerId: stored.ownerOperatorId,
        event: native.event,
        scope: native.scope,
        phase: stored.phase === 'dataAction' ? 'action' : stored.phase,
        priority: stored.priority ?? 0,
        subscriptions,
      },
      (event, actionContext) => execute({ event, actionContext }),
    );
  }
}
