import type { ConditionFor, ConditionHandler } from '../actions/combatOperationDispatch';
import type { OperationFor } from '../../compiler/combatProgram';
import { queryGameplayTags, type GameplayTag } from '../tags/gameplayTags';
import type { CompiledCondition } from '../../compiler/compiledGraphData.ts';
import {
  singleTargetList,
  firstRuntimeEntityTarget,
  runtimeTargetEntityId,
  runtimeTargetFromEntityId,
} from '../../game-data/logicalAbilityEntity';
import type {
  DamageType,
  SkillType,
  SkillDefinition,
  DamageTag,
} from '../../game-data/operatorDefinition';
import { readRequiredActionNumber, resolveActionValueOperand } from '../actions/actionBlackboard';
import {
  abilityEventSkillCastInfo,
  buffAbilityEvent,
  characterInflictionAbilityEvent,
  customAbilityEvent,
  damageAbilityEvent,
  healAbilityEvent,
  inflictionAbilityEvent,
  physicalAbilityEvent,
  skillAbilityEvent,
  spellBurstAbilityEvent,
  spGainAbilityEvent,
} from './combatAbilityEvent';
import { compareCombatNumbers } from '../../math/combatNumbers';
import { NATIVE_ELEMENT_VALUES, spellBurstElement } from '../infliction/elementalInfliction';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
interface EventContextDependencies {
  readonly resolveCurrentSkillType?: (
    target: string,
    context?: CombatOperationContext,
  ) => SkillType | undefined;
  /** 按当前技能身份读取定义子类型；非原生战技返回 undefined，不增加事件载荷。 */
  readonly resolveNormalSkillSubType?: (
    target: string,
    context?: CombatOperationContext,
  ) => SkillDefinition['normalSkillSubType'];
  readonly queryTargets?: NonNullable<CombatOperationExecutor['queryTargets']>;
  readonly entityTags?: ConditionHandler<'buffs'>;
}

/** 条件只读取当前事件或当前伤害、治疗、失衡修正上下文，不保留临时引用。 */
export class EventContextConditionExecutor {
  constructor(readonly dependencies: EventContextDependencies = {}) {}

  #matchesNormalSkillSubType(
    expected: SkillDefinition['normalSkillSubType'],
    target: string,
    context?: CombatOperationContext,
  ): boolean {
    if (expected === undefined) return true;
    if (this.dependencies.resolveNormalSkillSubType === undefined)
      throw new Error('normal skill subtype check requires an AbilitySystem resolver');
    const actual = this.dependencies.resolveNormalSkillSubType(target, context);
    return actual === undefined || actual === expected;
  }

  execute(step: OperationFor<'events'>, context?: CombatOperationContext): boolean {
    if (step.kind === 'storeCollectedBuffValue' || step.kind === 'modifyCollectedBuffValue') {
      const event = context?.event;
      if (
        context === undefined ||
        event === undefined ||
        !('event' in event) ||
        (event.event !== 'collectAddedBuffBlackboard' &&
          event.event !== 'collectOutputBuffBlackboard')
      )
        return false;
      const current = event.payload.blackboard.getNumber(step.parameters.key);
      if (current === undefined) return false;
      if (step.kind === 'storeCollectedBuffValue') {
        const previous = context.blackboard.getNumber(step.parameters.outputKey) ?? 0;
        if (Math.abs(Math.fround(previous) - Math.fround(current)) > 0.00001)
          context.blackboard.assignDynamic(step.parameters.outputKey, Math.fround(current));
      } else {
        const read = (input: Parameters<typeof resolveActionValueOperand>[0]) =>
          resolveActionValueOperand(input, context.blackboard);
        const value = step.parameters.useDirectValue
          ? read(step.parameters.directValue)
          : Math.fround(
              Math.fround(Math.fround(current) * Math.fround(read(step.parameters.multiplier))) +
                Math.fround(read(step.parameters.addition)),
            );
        event.payload.blackboard.assignDynamic(step.parameters.key, Math.fround(value));
        event.payload.modifiedKeys.add(step.parameters.key);
      }
      return true;
    }
    if (step.kind === 'changeOriginSkillToEventContextSkill') {
      const event = context?.event && skillAbilityEvent(context.event);
      const info = event?.payload.skillCastInfo;
      if (!info) return false;
      context?.overrideEnvironmentSkillCastInfo?.(info);
      return true;
    }
    if (step.kind === 'terminateAddingBuff') {
      if (!context) throw new Error('terminateAddingBuff requires an action context');
      const event = context.event === undefined ? undefined : buffAbilityEvent(context.event);
      if (
        event?.event === 'beforeAddedBuffBeforeImmune' ||
        event?.event === 'beforeOutputBuffBeforeImmune'
      )
        event.payload.termination.isTerminated = true;
      // 原生没有可取消上下文时仅记录日志，仍返回true。
      return true;
    }
    const id = currentDamageSkillCastId(context);
    if (id === undefined || context?.saveCurrentBuffDamageSkillCastId === undefined) return false;
    context.saveCurrentBuffDamageSkillCastId(id);
    return true;
  }

  evaluate(condition: ConditionFor<'events'>, context?: CombatOperationContext): boolean {
    if (condition.kind === 'eventTransferredPartTagsMatch') {
      const payload = context?.event?.payload;
      const transfer =
        payload && 'partTransferInfo' in payload ? payload.partTransferInfo : undefined;
      if (transfer === undefined) return false;
      const partId = transfer.mainBodyToPart.get(transfer.currentMainBodyId);
      if (partId === undefined) return false;
      const part = runtimeTargetFromEntityId(partId);
      if (!this.dependencies.entityTags)
        throw new Error('transferred part requires an entity tag query');
      const matched = this.dependencies.entityTags.evaluate(
        {
          kind: 'entityTagMatch',
          target: { kind: 'inputTarget' },
          tagQueryType: condition.tagQueryType,
          tags: condition.tags,
        },
        { ...context!, actionInputTargets: singleTargetList(part) },
      );
      if (matched && condition.saveToContextKey !== undefined) {
        if (context?.targetContext === undefined)
          throw new Error('transferred part output requires a target context');
        context.targetContext.set(condition.saveToContextKey, [part]);
      }
      return matched;
    }
    if (condition.kind === 'skillInterruptReasonIn') {
      const event = context?.event === undefined ? undefined : skillAbilityEvent(context.event);
      return (
        event?.event === 'skillInterrupted' && condition.reasons.includes(event.payload.reason)
      );
    }
    if (condition.kind === 'eventSkillTagsMatch') {
      const event = context?.event;
      if (event === undefined || !('event' in event)) return false;
      const skill = skillAbilityEvent(event);
      const source = abilityEventSkillCastInfo(event);
      if (skill === undefined && source == null) return false;
      const tags = skill === undefined ? source?.originSkillTags : skill.payload.skillTags;
      return queryGameplayTags(tags ?? [], condition.tags, condition.tagQueryType, true);
    }
    if (condition.kind === 'skillDamageTypeIn') {
      const eventSkill =
        context?.event === undefined ? undefined : skillAbilityEvent(context.event);
      const element =
        eventSkill === undefined ? context?.executingSkillElement : eventSkill.payload.element;
      if (
        element === undefined &&
        (eventSkill !== undefined || context?.skillCastInfo !== undefined)
      )
        throw new Error('skill element check is not supported for this skill');
      return element !== undefined && condition.damageTypes.includes(element);
    }
    if (condition.kind === 'eventDamageSkillCastRecorded') {
      const id = currentDamageSkillCastId(context);
      return id !== undefined && context?.hasCurrentBuffDamageSkillCastId?.(id) === true;
    }
    const modifierContext = context?.modifierContext;
    const modifier = modifierContext?.kind === 'damage' ? modifierContext.input : undefined;
    if (modifier !== undefined) {
      if (condition.kind === 'eventSkillCastMatchesBuffSource') {
        const getAffix =
          modifierContext?.kind === 'damage' ? modifierContext.getBuffAffixSkillCastId : undefined;
        if (getAffix === undefined) {
          throw new Error(
            'damage modifier skill-cast check requires an explicit Buff affix skill cast identity',
          );
        }
        const expected = getAffix();
        if (
          expected !== null &&
          (!Number.isSafeInteger(expected) || expected < 0 || expected > 0xffffffff)
        ) {
          throw new Error('Buff affix skill cast identity must be a UInt32 or null');
        }
        return expected !== null && expected > 0 && expected === modifier.skillCastId;
      }
      if (
        condition.kind === 'eventDamageTypeIn' ||
        condition.kind === 'eventDamageTagsMatch' ||
        condition.kind === 'eventDamageGameplayTagsMatch'
      ) {
        return matchDamageCondition(condition, modifier);
      }
    }
    if (modifierContext?.kind === 'heal' && condition.kind === 'eventHealTagsMatch') {
      return queryGameplayTags(modifierContext.input.tags, condition.tags, condition.match, true);
    }
    if (modifierContext?.kind === 'poise') {
      if (condition.kind === 'eventDamageTagsMatch')
        return queryGameplayTags(modifierContext.input.tags, condition.tags, condition.match, true);
    }
    // 原生检查遇到其他修正上下文时返回 false，不读取外层事件或中止模拟。
    if (
      modifierContext !== undefined &&
      (condition.kind === 'eventDamageTypeIn' ||
        condition.kind === 'eventDamageTagsMatch' ||
        condition.kind === 'eventDamageGameplayTagsMatch' ||
        condition.kind === 'eventHealTagsMatch' ||
        condition.kind === 'eventSkillCastMatchesBuffSource')
    )
      return false;
    if (condition.kind === 'eventBuffFinishReasonIn') {
      if (context?.buffFinishContext !== undefined)
        return condition.reasons.includes(context.buffFinishContext.reason);
      const event = context?.event;
      if (!event || !('event' in event)) return false;
      if (
        event.event !== 'finishedBuff' &&
        event.event !== 'buffEndsEarly' &&
        event.event !== 'buffEnhanceChanged'
      )
        return false;
      return event.payload.reason !== undefined && condition.reasons.includes(event.payload.reason);
    }
    if (condition.kind === 'eventAbilityEntityFinishReasonIn') {
      const event = context?.event;
      return (
        event !== undefined &&
        'event' in event &&
        (event.event === 'abilityEntityFinished' || event.event === 'abilityEntitySelfFinished') &&
        condition.reasons.includes(event.payload.finishReason)
      );
    }
    if (condition.kind === 'currentSkillTypeIn') {
      if (this.dependencies.resolveCurrentSkillType === undefined) {
        throw new Error('currentSkillTypeIn requires an AbilitySystem resolver');
      }
      if (!context || !this.dependencies.queryTargets)
        throw new Error('current skill query requires action targets');
      const target = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(condition.target, context),
      );
      const id = target === undefined ? undefined : runtimeTargetEntityId(target);
      if (id === undefined) return false;
      const skillType = this.dependencies.resolveCurrentSkillType(id, context);
      return (
        skillType !== undefined &&
        condition.skillTypes.includes(skillType) &&
        this.#matchesNormalSkillSubType(condition.normalSkillSubType, id, context)
      );
    }
    if (condition.kind === 'originSkillTypeIn') {
      const event = context?.event;
      // 按当前事件类型取来源；不回退到条件宿主。
      const carriesOrigin =
        event !== undefined &&
        (('payload' in event &&
          (event.event === 'abilityEntitySpawned' ||
            event.event === 'abilityEntityFinished' ||
            event.event === 'abilityEntitySelfFinished' ||
            buffAbilityEvent(event) !== undefined)) ||
          physicalAbilityEvent(event) !== undefined ||
          inflictionAbilityEvent(event) !== undefined ||
          spellBurstAbilityEvent(event) !== undefined ||
          (damageAbilityEvent(event) !== undefined &&
            'event' in event &&
            (event.event === 'beforeDamageAction' ||
              event.event === 'beforeOutputDamage' ||
              event.event === 'outputDamage' ||
              event.event === 'outputCriticalDamage')));
      if (!carriesOrigin) return false;
      const skillCastInfo =
        context?.event !== undefined && 'payload' in context.event
          ? abilityEventSkillCastInfo(context.event)
          : context?.eventSkillCastInfo;
      if (skillCastInfo === undefined) {
        throw new Error('originSkillTypeIn requires an event source skill cast identity');
      }
      if (skillCastInfo === null) return false;
      return (
        skillCastInfo.originSkillType !== undefined &&
        condition.skillTypes.includes(skillCastInfo.originSkillType)
      );
    }
    if (
      condition.kind === 'eventConsumedBuffLayerCompare' ||
      condition.kind === 'eventBuffEnhanceLayerCompare'
    ) {
      const event = context?.event;
      const layers =
        condition.kind === 'eventBuffEnhanceLayerCompare' &&
        context?.buffFinishContext !== undefined
          ? context.buffFinishContext.layerCount
          : event === undefined || !('payload' in event)
            ? undefined
            : condition.kind === 'eventBuffEnhanceLayerCompare'
              ? event.event === 'buffEnhanceChanged' ||
                event.event === 'buffAbsorbedFrameEnd' ||
                event.event === 'buffConsumedFrameEnd'
                ? event.payload.layerCount
                : undefined
              : event.event === 'buffConsumed' || event.event === 'buffAbsorbed'
                ? event.payload.layers
                : undefined;
      if (layers === undefined || context === undefined) return false;
      const matched = compareCombatNumbers(
        layers,
        resolveActionValueOperand(condition.value, context.blackboard),
        condition.operator,
      );
      if (!matched) return false;
      if (condition.outputKey) {
        const old = Math.fround(readRequiredActionNumber(context.blackboard, condition.outputKey));
        const value = Math.fround(layers);
        if (!(Math.abs(Math.fround(old - value)) <= Math.fround(0.00001))) {
          context.blackboard.assignDynamicUnconditionally(condition.outputKey, value);
        }
      }
      return true;
    }
    if (context?.event === undefined) {
      throw new Error(`${condition.kind} requires a combat event context`);
    }
    if (condition.kind === 'eventProjectilePerfectDodgeCooldownEquals') {
      return (
        'event' in context.event &&
        context.event.event === 'beforeHitByProjectile' &&
        context.event.payload.isInPerfectDodgeCooldown === condition.value
      );
    }
    if (condition.kind === 'eventProjectileIgnoreImmuneLevelCompare') {
      return (
        'event' in context.event &&
        context.event.event === 'beforeHitByProjectile' &&
        compareCombatNumbers(
          context.event.payload.ignoreImmuneLevel,
          condition.value,
          condition.operator,
        )
      );
    }
    if (condition.kind === 'eventSkillTypeIn') {
      const skill = skillAbilityEvent(context.event);
      if (skill === undefined) return false;
      if (skill.payload.skillType === undefined) {
        throw new Error('eventSkillTypeIn requires the current skill player type');
      }
      return (
        condition.skillTypes.includes(skill.payload.skillType) &&
        this.#matchesNormalSkillSubType(condition.normalSkillSubType, 'event', context)
      );
    }
    if (condition.kind === 'eventCustomAbilityNameMatch') {
      const custom = customAbilityEvent(context.event);
      if (custom === undefined || custom.payload.eventName !== condition.eventName) {
        return false;
      }
      if (condition.outputKey !== undefined && condition.outputKey !== '') {
        const old = Math.fround(readRequiredActionNumber(context.blackboard, condition.outputKey));
        const value = Math.fround(custom.payload.eventParam);
        if (!(Math.abs(Math.fround(old - value)) <= Math.fround(0.00001))) {
          context.blackboard.assignDynamicUnconditionally(condition.outputKey, value);
          context.refreshCurrentBuffAttributeModifiers?.();
        }
      }
      return true;
    }
    if (condition.kind === 'eventInflictionElementIn') {
      const event = context.event;
      const burst = spellBurstAbilityEvent(event);
      const element =
        inflictionAbilityEvent(event)?.payload.element ??
        characterInflictionAbilityEvent(event)?.payload.element ??
        (burst === undefined ? undefined : spellBurstElement(burst.payload.burstType));
      if (element === undefined || !condition.elements.includes(element)) return false;
      if (condition.outputKey !== undefined && condition.outputKey !== '') {
        // CheckSpellInflictionType 先严格 GetFloat，再比较 float32 epsilon，最后 AssignDynamic。
        // 不能直接写入：缺声明、direct 遮蔽 entity 及相等时不写都属于可观察语义。
        const old = Math.fround(readRequiredActionNumber(context.blackboard, condition.outputKey));
        const value = NATIVE_ELEMENT_VALUES[element];
        if (!(Math.abs(Math.fround(old - value)) <= Math.fround(0.00001))) {
          context.blackboard.assignDynamicUnconditionally(condition.outputKey, value);
          context.refreshCurrentBuffAttributeModifiers?.();
        }
      }
      return true;
    }
    if (condition.kind === 'eventPhysicalInflictionTypeIn') {
      const type = physicalAbilityEvent(context.event)?.payload.type;
      const matched = type !== undefined && condition.types.includes(type);
      if (matched && condition.outputKey !== undefined) {
        const values = { airborne: 0, knockDown: 1, fracture: 2, crush: 3 } as const;
        const old = Math.fround(readRequiredActionNumber(context.blackboard, condition.outputKey));
        const value = values[type];
        if (!(Math.abs(Math.fround(old - value)) <= Math.fround(0.00001))) {
          context.blackboard.assignDynamicUnconditionally(condition.outputKey, value);
          context.refreshCurrentBuffAttributeModifiers?.();
        }
      }
      return matched;
    }
    if (condition.kind === 'eventSkillIdIn') {
      const skill = skillAbilityEvent(context.event);
      return skill !== undefined && condition.skillIds.includes(skill.payload.skillId);
    }
    if (condition.kind === 'eventSkillCastMatchesBuffSource') {
      // 原生 CheckSkillCastId：Buff 读取 affix 编号，0 直接失败，不回退普通创建来源。
      // 技能动作环境仍读取自身施放编号。
      const isBuff = context.executingBuff !== undefined;
      if (isBuff && context.getCurrentBuffAffixSkillCastId === undefined)
        throw new Error('skill-cast check requires the current Buff affix identity');
      const expected = isBuff
        ? context.getCurrentBuffAffixSkillCastId!()
        : context.skillCastInfo?.skillCastId;
      return (
        expected !== undefined &&
        (!isBuff || expected !== 0) &&
        ('payload' in context.event
          ? abilityEventSkillCastInfo(context.event)
          : context.eventSkillCastInfo
        )?.skillCastId === expected
      );
    }
    if (condition.kind === 'eventBuffIdMatch') {
      const event = eventBuffData(context.event);
      const matched = event !== undefined && condition.buffIds.includes(event.buffId);
      if (matched && condition.buffIdOutputKey !== undefined) {
        context.blackboard.assign({ [condition.buffIdOutputKey]: event.buffId });
      }
      return matched;
    }
    if (condition.kind === 'eventBuffEndedEarly') {
      return (
        'payload' in context.event &&
        (context.event.event === 'finishedBuff' || context.event.event === 'buffEndsEarly') &&
        (context.event.payload.reason === 'ignite' || context.event.payload.reason === 'early')
      );
    }
    if (condition.kind === 'eventBuffTagsMatch') {
      const event = eventBuffData(context.event);
      if (event === undefined) return false;
      const matched = queryGameplayTags(event.buffTags ?? [], condition.buffTags, condition.match);
      if (matched && condition.buffIdOutputKey !== undefined) {
        context.blackboard.assign({ [condition.buffIdOutputKey]: event.buffId });
      }
      return matched;
    }
    if (condition.kind === 'eventHealTagsMatch') {
      const event = context.event;
      const tags = healAbilityEvent(event)?.payload.tags ?? null;
      return tags !== null && queryGameplayTags(tags, condition.tags, condition.match, true);
    }
    if (condition.kind === 'eventSpGainMatch') {
      const event = spGainAbilityEvent(context.event)?.payload;
      return (
        event !== undefined &&
        (condition.sources === undefined || condition.sources.includes(event.source)) &&
        (condition.gainKinds === undefined || condition.gainKinds.includes(event.gainKind))
      );
    }
    if (condition.kind === 'eventOverheal') {
      const event = healAbilityEvent(context.event)?.payload;
      if (event === undefined) return false;
      if (condition.overHealKey) {
        context.blackboard.assignDynamicUnconditionally(
          condition.overHealKey,
          Math.fround(event.requestedHealing - event.actualHealing),
        );
      }
      if (condition.finalHealKey) {
        context.blackboard.assignDynamicUnconditionally(
          condition.finalHealKey,
          Math.fround(event.requestedHealing),
        );
      }
      if (condition.realHealKey) {
        context.blackboard.assignDynamicUnconditionally(
          condition.realHealKey,
          Math.fround(event.actualHealing),
        );
      }
      return event.requestedHealing > event.actualHealing + Math.fround(0.00001);
    }
    const damageEvent = eventDamageProperties(context.event);
    if (damageEvent === null) return false;
    return matchDamageCondition(condition, damageEvent);
  }
}

function matchDamageCondition(
  condition: Extract<
    CompiledCondition,
    {
      kind: 'eventDamageTypeIn' | 'eventDamageTagsMatch' | 'eventDamageGameplayTagsMatch';
    }
  >,
  damage: NonNullable<ReturnType<typeof eventDamageProperties>>,
): boolean {
  if (condition.kind === 'eventDamageTypeIn') {
    return damage.damageType !== undefined && condition.damageTypes.includes(damage.damageType);
  }
  if (condition.kind === 'eventDamageGameplayTagsMatch') {
    const tags = damage.gameplayTags;
    return (
      tags !== undefined &&
      tags.length > 0 &&
      queryGameplayTags(tags, condition.tags, condition.match, true)
    );
  }
  return queryGameplayTags(damage.tags, condition.tags, condition.match, true);
}

/** 只读取现有事件中的 Buff 数据，不重建或规范化通知对象。 */
function eventBuffData(event: NonNullable<CombatOperationContext['event']>) {
  if ('payload' in event) return buffAbilityEvent(event)?.payload;
  return undefined;
}

function eventDamageProperties(event: NonNullable<CombatOperationContext['event']>): {
  readonly tags: readonly DamageTag[];
  readonly gameplayTags?: readonly GameplayTag[];
  readonly damageType?: DamageType;
} | null {
  if ('event' in event && event.event === 'afterKillEntity') return event.payload;
  const damage = damageAbilityEvent(event);
  if (damage !== undefined) return damage.payload;
  return null;
}

/** 原生只读取当前伤害包；不能退回 Buff 创建来源或正在响应的其他技能。 */
function currentDamageSkillCastId(context?: CombatOperationContext): number | undefined {
  if (context?.modifierContext?.kind === 'damage')
    return context.modifierContext.input.skillCastId ?? 0;
  const event = context?.event === undefined ? undefined : damageAbilityEvent(context.event);
  return event === undefined ? undefined : (abilityEventSkillCastInfo(event)?.skillCastId ?? 0);
}
