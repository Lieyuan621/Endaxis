import type { OperationStepData } from '../state/actionState';
import { requireOperationState } from './operationStepData';
import type { ConditionFor } from './combatOperationDispatch';
import type { OperationFor, ResolvedCombatStepParameters } from '../../compiler/combatProgram';
import {
  valueInputBlackboardKey,
  type CompiledTargetQuery,
} from '../../compiler/compiledGraphData';
import {
  firstRuntimeEntityTarget,
  runtimeTargetEntityId,
} from '../../game-data/logicalAbilityEntity';
import { spGainAbilityEvent, healAbilityEvent } from '../events/combatAbilityEvent';
import type {
  ActionValueCalculationOperation,
  ActionValueOperation,
  DamageElement,
  OperatorAttribute,
  OperatorRole,
} from '../../game-data/operatorDefinition';
import {
  resolveActionValueOperand,
  resolveActionStringOperand,
  combineSkillSettingFactors,
  resolveSkillSettingFactor,
} from './actionBlackboard';
import type { ReadSourceAttribute } from '../attributes/combatAttributes';
import { compareCombatNumbers } from '../../math/combatNumbers';
import type {
  CombatOperationContext,
  CombatOperatorIdentity,
  QueryCombatTargets,
} from '../skills/skillRuntime';
import type { ProbabilitySampleSource } from '../random/probabilitySampleSource';

// AbilityActionUtils.CharTypeIdToInt：两个角色属性读取动作共享同一原生编码。
const CHARACTER_TYPE_CODES: Readonly<Record<DamageElement, number>> = {
  heat: 0,
  electric: 1,
  cryo: 2,
  nature: 3,
  physical: 4,
};

// Beyond.GEnums.ProfessionCategory；编号不等于UI职业排列顺序。
const PROFESSION_CODES: Readonly<Record<OperatorRole, number>> = {
  guard: 0,
  defender: 2,
  supporter: 4,
  caster: 5,
  vanguard: 7,
  striker: 8,
};

const PROBABILITY_TOLERANCE = Math.fround(0.00001);

interface ActionBlackboardDependencies {
  readonly probabilitySamples?: ProbabilitySampleSource;
  readonly queryTargets?: QueryCombatTargets;
  readonly casterId?: string;
  readonly readSquadSlot?: (index: number) => string | undefined;
  readonly readOperator?: (entityId: string) => CombatOperatorIdentity | undefined;
  readonly readSourceAttribute?: ReadSourceAttribute;
  /** Buff 内的 StoreCurSkillExecuteFrame 从 Owner AbilitySystem 读取当前技能，而非 Buff 时间。 */
  readonly resolveOwnerCurrentSkillTimelineFrame?: (ownerId: string) => number | undefined;
  /** 原生 Deck 快照来自构筑完成时的静态四维，不随战斗内 Modifier 改变。 */
  readonly readDeckAttributes?: (
    ownerId: string,
  ) => Readonly<Record<OperatorAttribute, number>> | undefined;
  readonly entityProperties?: {
    readonly read: (
      entityId: string,
      property: 'currentHealth' | 'maxHealth' | 'currentPoise',
    ) => number;
    readonly setHealthFloor?: (
      entityId: string,
      mode: 'absolute' | 'maxHealthRatio',
      value: number,
    ) => number;
    readonly removeHealthFloor?: (entityId: string, handle: number) => void;
    readonly pushRawOverride?: (entityId: string, attribute: string, value: number) => number;
    readonly popRawOverride?: (entityId: string, attribute: string, token: number) => void;
  };
}

/** 操作当前宿主的黑板。动态变量和条件均从本次调用的上下文取值。 */
export class ActionBlackboardOperationExecutor {
  constructor(readonly dependencies: ActionBlackboardDependencies = {}) {}

  execute(
    step: OperationFor<'blackboard'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'overrideRawAttributes') {
      if (context === undefined)
        throw new Error('overrideRawAttributes requires an operation context');
      const query = this.dependencies.queryTargets;
      const push = this.dependencies.entityProperties?.pushRawOverride;
      if (!query || !push)
        throw new Error('overrideRawAttributes requires target and attribute writers');
      const { overrides: applied } = requireOperationState(data, step.kind);
      for (const target of query(step.parameters.targets, context)) {
        const entityId = runtimeTargetEntityId(target);
        if (entityId === undefined) continue;
        for (const entry of step.parameters.attributes) {
          const value = Math.fround(resolveActionValueOperand(entry.value, context.blackboard));
          applied.push({
            entityId,
            attribute: entry.attribute,
            token: push(entityId, entry.attribute, value),
          });
        }
      }
      return true;
    }
    if (step.kind === 'storeRandomInteger') {
      if (!context || !this.dependencies.probabilitySamples)
        throw new Error('storeRandomInteger requires an action context and random sample source');
      const bound = (value: typeof step.parameters.minimum) =>
        Math.ceil(
          Math.fround(
            Math.fround(resolveActionValueOperand(value, context.blackboard)) -
              PROBABILITY_TOLERANCE,
          ),
        );
      const minimum = bound(step.parameters.minimum);
      const maximum = bound(step.parameters.maximum);
      if (
        !Number.isInteger(minimum) ||
        !Number.isInteger(maximum) ||
        minimum < -2147483648 ||
        maximum > 2147483647 ||
        minimum > maximum
      )
        throw new RangeError('storeRandomInteger requires ordered Int32 bounds');
      const sample = this.#sample(this.dependencies.probabilitySamples, context);
      if (!Number.isFinite(sample) || sample < 0 || sample >= 1)
        throw new RangeError('storeRandomInteger requires a sample in [0, 1)');
      context.blackboard.assignDynamic(
        step.parameters.key,
        Math.fround(minimum + Math.trunc(sample * (maximum - minimum))),
      );
      return true;
    }
    if (step.kind === 'storeCharacterTypeBySquadSlot') {
      if (!context || !step.parameters.outputKey) return false;
      const index = Math.trunc(
        resolveActionValueOperand(step.parameters.slotIndex, context.blackboard),
      );
      const entityId = this.dependencies.readSquadSlot?.(index);
      const element =
        entityId === undefined ? undefined : this.dependencies.readOperator?.(entityId)?.element;
      // 原生 CharTypeIdToInt 的编号只作为动作黑板数值，不作为领域元素身份。
      context.blackboard.assignDynamic(
        step.parameters.outputKey,
        element === undefined ? step.parameters.defaultValue : CHARACTER_TYPE_CODES[element],
      );
      return true;
    }
    if (
      step.kind === 'storeCharacterTypeCode' ||
      step.kind === 'storeProfession' ||
      step.kind === 'storeSquadSlot'
    ) {
      if (!context || !step.parameters.outputKey) return false;
      const id = this.#firstOperatorId(step.parameters.target, context);
      if (id === undefined) return false;
      const operator = this.dependencies.readOperator?.(id);
      if (!operator) return false;
      let code: number | undefined;
      if (step.kind === 'storeCharacterTypeCode') {
        if (operator.element === undefined) return false;
        code = CHARACTER_TYPE_CODES[operator.element];
      } else if (step.kind === 'storeProfession') {
        if (operator.operatorRole === undefined) return false;
        code = PROFESSION_CODES[operator.operatorRole];
      } else code = operator.squadSlotIndex;
      if (code === undefined) return false;
      context.blackboard.assignDynamic(step.parameters.outputKey, code);
      return true;
    }
    if (step.kind === 'storeCharacterTypeId') {
      if (!context || !step.parameters.outputKey) return false;
      const entityId = this.#characterId(step.parameters.target, context);
      const value =
        entityId === undefined
          ? undefined
          : this.dependencies.readOperator?.(entityId)?.characterTypeId;
      if (value === undefined) return false;
      context.blackboard.assignDynamicUnconditionally(step.parameters.outputKey, value);
      return true;
    }
    if (step.kind === 'storeCurrentTimelineFrame') {
      const hostFrame = context?.getCurrentTimelineFrame?.();
      const ownerFrame =
        hostFrame === undefined && context?.buffOwnerId !== undefined
          ? this.dependencies.resolveOwnerCurrentSkillTimelineFrame?.(context.buffOwnerId)
          : undefined;
      const frame = hostFrame ?? ownerFrame;
      if (frame === undefined) {
        if (
          context?.buffOwnerId !== undefined &&
          this.dependencies.resolveOwnerCurrentSkillTimelineFrame !== undefined
        ) {
          return false;
        }
        throw new Error('storeCurrentTimelineFrame requires a timeline host');
      }
      context!.blackboard.assignDynamic(step.parameters.outputKey, frame);
      return true;
    }
    if (step.kind === 'storeEventSpGainAmount') {
      const event = spGainAbilityEvent(context?.event)?.payload;
      if (event === undefined || !context) {
        throw new Error('storeEventSpGainAmount requires an spGained event context');
      }
      const { outputKey, realDeltaOutputKey } = step.parameters;
      if (outputKey === undefined && realDeltaOutputKey === undefined) {
        throw new Error('storeEventSpGainAmount requires at least one output key');
      }
      if (outputKey !== undefined) {
        context.blackboard.assignDynamic(outputKey, event.requestedAmount);
      }
      if (realDeltaOutputKey !== undefined) {
        context.blackboard.assignDynamic(realDeltaOutputKey, event.amount);
      }
      return true;
    }
    if (step.kind === 'storeEventHealValues') {
      const heal = healAbilityEvent(context?.event);
      if (context === undefined || heal === undefined) {
        throw new Error('storeEventHealValues requires a native healing event context');
      }
      const { finalHealOutputKey, realHealOutputKey } = step.parameters;
      if (finalHealOutputKey === undefined && realHealOutputKey === undefined) {
        throw new Error('storeEventHealValues requires at least one output key');
      }
      if (finalHealOutputKey !== undefined) {
        context.blackboard.assignDynamic(finalHealOutputKey, heal.payload.requestedHealing);
      }
      if (realHealOutputKey !== undefined) {
        context.blackboard.assignDynamic(realHealOutputKey, heal.payload.actualHealing);
      }
      return true;
    }
    if (step.kind === 'storeEventDamageValue') {
      if (context === undefined)
        throw new Error('storeEventDamageValue requires an action context');
      const event = context.event;
      let finalValue = 0;
      if (
        event &&
        (event.event === 'takeDamage' ||
          event.event === 'takeCriticalDamage' ||
          event.event === 'outputDamage' ||
          event.event === 'outputCriticalDamage') &&
        event.payload.result !== undefined
      ) {
        finalValue = event.payload.result.value;
      }
      // 木桩模拟不因剩余生命值截断存储伤害：最终值与实际扣血均读最终值，损失值为零。
      context.blackboard.assignDynamic(
        step.parameters.outputKey,
        step.parameters.value === 'overflow' ? 0 : finalValue,
      );
      return true;
    }
    if (step.kind === 'modifyActionValue') {
      if (context === undefined) {
        throw new Error('modifyActionValue requires a combat operation context');
      }
      const operand = Math.fround(
        resolveActionValueOperand(step.parameters.value, context.blackboard),
      );
      const oldValue = Math.fround(context.blackboard.getNumber(step.parameters.key) ?? 0);
      const previousCalculation = context.blackboard.getValueCalculation(step.parameters.key);
      const sourceKey = valueInputBlackboardKey(step.parameters.value);
      const copiedCalculation =
        sourceKey === undefined ? undefined : context.blackboard.getValueCalculation(sourceKey);
      const detail = combineSkillSettingFactors(
        step.parameters.operation,
        context.blackboard.getArtsIntensityFactor(step.parameters.key),
        resolveSkillSettingFactor(step.parameters.value, context.blackboard),
        oldValue,
        operand,
      );
      context.blackboard.assignDynamic(
        step.parameters.key,
        evaluateActionValueOperation(step.parameters.operation, oldValue, operand),
      );
      context.blackboard.setArtsIntensityFactor(step.parameters.key, detail);
      context.blackboard.setValueCalculation(
        step.parameters.key,
        step.parameters.operation === 'assign'
          ? copiedCalculation
          : {
              operation: step.parameters.operation,
              left: oldValue,
              right: operand,
              result: context.blackboard.getNumber(step.parameters.key)!,
              leftKey: step.parameters.key,
              ...(previousCalculation === undefined
                ? {}
                : { leftCalculation: previousCalculation }),
              ...(sourceKey === undefined
                ? {}
                : {
                    rightKey: sourceKey,
                    ...(copiedCalculation === undefined
                      ? {}
                      : { rightCalculation: copiedCalculation }),
                  }),
            },
      );
      context.refreshCurrentBuffAttributeModifiers?.();
      return true;
    }
    if (step.kind === 'calculateActionValue') {
      if (context === undefined) {
        throw new Error('calculateActionValue requires a combat operation context');
      }
      const left = Math.fround(resolveActionValueOperand(step.parameters.left, context.blackboard));
      const right = Math.fround(
        resolveActionValueOperand(step.parameters.right, context.blackboard),
      );
      const leftKey = valueInputBlackboardKey(step.parameters.left);
      const rightKey = valueInputBlackboardKey(step.parameters.right);
      const leftCalculation =
        leftKey === undefined ? undefined : context.blackboard.getValueCalculation(leftKey);
      const rightCalculation =
        rightKey === undefined ? undefined : context.blackboard.getValueCalculation(rightKey);
      const detail = combineSkillSettingFactors(
        step.parameters.operation,
        resolveSkillSettingFactor(step.parameters.left, context.blackboard),
        resolveSkillSettingFactor(step.parameters.right, context.blackboard),
        left,
        right,
      );
      context.blackboard.assignDynamic(
        step.parameters.key,
        evaluateActionValueCalculation(step.parameters.operation, left, right),
      );
      context.blackboard.setArtsIntensityFactor(step.parameters.key, detail);
      context.blackboard.setValueCalculation(step.parameters.key, {
        operation: step.parameters.operation,
        left,
        right,
        result: context.blackboard.getNumber(step.parameters.key)!,
        ...(leftKey === undefined ? {} : { leftKey }),
        ...(rightKey === undefined ? {} : { rightKey }),
        ...(leftCalculation === undefined ? {} : { leftCalculation }),
        ...(rightCalculation === undefined ? {} : { rightCalculation }),
      });
      context.refreshCurrentBuffAttributeModifiers?.();
      return true;
    }
    if (step.kind === 'storeSourceAttributeValue' || step.kind === 'storeEntityPropertyValue') {
      if (!context) throw new Error(`${step.kind} requires a combat operation context`);
      let value: number;
      if (step.kind === 'storeSourceAttributeValue') {
        const read = this.dependencies.readSourceAttribute;
        if (!read) throw new Error('storeSourceAttributeValue requires a source attribute reader');
        const query = step.parameters.target;
        const id =
          query === undefined
            ? (context.buffSourceId ?? this.dependencies.casterId)
            : this.#firstEntityId(query, context);
        if (id === undefined) return false;
        value = read(id, step.parameters);
      } else {
        const properties = this.dependencies.entityProperties;
        if (!properties)
          throw new Error('storeEntityPropertyValue requires an entity property reader');
        const query = step.parameters.target;
        const id =
          query === 'actionOwner'
            ? (context.actionOwnerId ?? context.buffOwnerId)
            : this.#firstEntityId(query, context);
        if (id === undefined) {
          if (query === 'actionOwner')
            throw new Error('storeEntityPropertyValue actionOwner target requires an action owner');
          return false;
        }
        value = properties.read(id, step.parameters.property);
      }
      const { useFloor, divisor, base, multiplier, targetKey } = step.parameters;
      const { blackboard } = context;
      const scaled = useFloor
        ? Math.floor(value / resolveActionValueOperand(divisor, blackboard))
        : value;
      const result =
        resolveActionValueOperand(base, blackboard) +
        scaled * resolveActionValueOperand(multiplier, blackboard);
      // 原生属性结果写回 float，生命和失衡等实体属性保留账本精度。
      blackboard.assignDynamic(
        targetKey,
        step.kind === 'storeSourceAttributeValue' ? Math.fround(result) : result,
      );
      context.refreshCurrentBuffAttributeModifiers?.();
      return true;
    }
    if (step.kind === 'setHealthFloor') {
      if (context === undefined)
        throw new Error('setHealthFloor requires a combat operation context');
      const setHealthFloor = this.dependencies.entityProperties?.setHealthFloor;
      if (setHealthFloor === undefined) {
        throw new Error('setHealthFloor requires an entity property writer');
      }
      const ownerId = context.actionOwnerId ?? context.buffOwnerId;
      if (ownerId === undefined) throw new Error('setHealthFloor requires an action owner');
      const state = requireOperationState(data, step.kind);
      const existing = state.floor;
      if (existing !== undefined) this.#removeHealthFloor(existing.entityId, existing.handle);
      state.floor = {
        entityId: ownerId,
        handle: setHealthFloor(
          ownerId,
          step.parameters.mode,
          Math.fround(resolveActionValueOperand(step.parameters.value, context.blackboard)),
        ),
      };
      return true;
    }
    if (context === undefined) {
      throw new Error('readSkillSettingData requires a combat operation context');
    }
    for (const item of step.parameters.items) {
      const column = roundToEven(resolveActionValueOperand(item.column, context.blackboard)) - 1;
      if (column < 0 || column >= item.values.length) continue;
      let value = item.values[column]!;
      let artsIntensityFactor: number | undefined;
      let intensity: number | undefined;
      if (item.enhance !== undefined) {
        if (!this.dependencies.readSourceAttribute) {
          throw new Error('enhanced readSkillSettingData requires a source attribute reader');
        }
        const sourceId = this.#characterId(item.enhance.target, context);
        if (sourceId === undefined) {
          throw new Error(
            `readSkillSettingData target '${item.enhance.target}' requires a Buff context`,
          );
        }
        const enhance = this.dependencies.readSourceAttribute(sourceId, {
          attribute: { kind: 'specific', key: 'PhysicalAndSpellInflictionEnhance' },
          stage: 'finalNonConverted',
        });
        const formula = item.enhance.formula;
        intensity = enhance;
        artsIntensityFactor =
          formula.kind === 'linear'
            ? 1 + formula.paramA * enhance
            : 1 + (formula.paramA * enhance) / (formula.paramB + enhance);
        value *= artsIntensityFactor;
      }
      context.blackboard.assignDynamic(item.storeKey, value);
      context.blackboard.setArtsIntensityFactor(item.storeKey, {
        multiplier: artsIntensityFactor ?? 1,
        intensity,
        baseValue: item.values[column],
        ...(item.enhance === undefined
          ? {}
          : { unitEnhancementFactor: item.values.every(entry => entry === 1) }),
      });
      context.blackboard.setValueCalculation(item.storeKey, {
        operation: 'multiply',
        left: item.values[column]!,
        right: artsIntensityFactor ?? 1,
        result: value,
        sourceKind: 'skillSetting',
        sourceColumn: column + 1,
      });
      context.refreshCurrentBuffAttributeModifiers?.();
    }
    return true;
  }

  #characterId(
    target: ResolvedCombatStepParameters['storeCharacterTypeId']['target'],
    context?: CombatOperationContext,
  ) {
    switch (target) {
      case 'caster':
        return this.dependencies.casterId;
      case 'buffOwner':
        return context?.buffOwnerId;
      case 'buffSource':
        return context?.buffSourceId;
      case 'currentTarget':
        return context?.currentTarget?.kind === 'operator'
          ? context.currentTarget.operatorId
          : undefined;
      case 'enemy':
        return undefined;
    }
  }

  #firstEntity(query: CompiledTargetQuery, context: CombatOperationContext) {
    if (!this.dependencies.queryTargets)
      throw new Error('blackboard read requires a target query runtime');
    return firstRuntimeEntityTarget(this.dependencies.queryTargets(query, context));
  }

  #firstEntityId(query: CompiledTargetQuery, context: CombatOperationContext) {
    const target = this.#firstEntity(query, context);
    return target === undefined ? undefined : runtimeTargetEntityId(target);
  }

  /** 原生先取首个实体，再判断角色类型，不能跳过敌人去找后面的角色。 */
  #firstOperatorId(query: CompiledTargetQuery, context: CombatOperationContext) {
    const target = this.#firstEntity(query, context);
    return target?.kind === 'operator' ? target.operatorId : undefined;
  }

  prepare(
    step: OperationFor<'blackboard'>,
    _context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    // 原生 OnReset 与 OnEnd 都撤销本动作已注册的覆盖句柄。
    if (step.kind !== 'overrideRawAttributes') return;
    const { overrides } = requireOperationState(data, step.kind);
    if (!overrides.length) return;
    const pop = this.dependencies.entityProperties?.popRawOverride;
    if (!pop) throw new Error('restored raw overrides require an attribute writer');
    for (const entry of overrides) pop(entry.entityId, entry.attribute, entry.token);
    overrides.length = 0;
  }

  end(
    step: OperationFor<'blackboard'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind === 'overrideRawAttributes') return this.prepare(step, context, data);
    if (step.kind !== 'setHealthFloor') return;
    const state = requireOperationState(data, step.kind);
    if (state.floor !== undefined) {
      this.#removeHealthFloor(state.floor.entityId, state.floor.handle);
      delete state.floor;
    }
  }

  #removeHealthFloor(entityId: string, handle: number): void {
    const remove = this.dependencies.entityProperties?.removeHealthFloor;
    if (remove === undefined) {
      throw new Error('restored health floor requires an entity property remover');
    }
    remove(entityId, handle);
  }

  evaluate(condition: ConditionFor<'blackboard'>, context?: CombatOperationContext): boolean {
    if (condition.kind === 'stringEquals') {
      return (
        resolveActionStringOperand(condition.left, context?.blackboard) ===
        resolveActionStringOperand(condition.right, context?.blackboard)
      );
    }
    if (condition.kind === 'constant') return condition.value;
    if (condition.kind === 'skillHasHit')
      return context?.skillExecution?.hasOutputDamageBattle ?? false;
    if (condition.kind === 'combatActive') return true;
    if (condition.kind === 'characterTypeIn') {
      const entityId = this.#characterId(condition.target, context);
      if (entityId === undefined) {
        throw new Error(`characterTypeIn target '${condition.target}' requires an entity identity`);
      }
      const characterType = this.dependencies.readOperator?.(entityId)?.element;
      if (characterType === undefined) {
        throw new Error(`characterTypeIn requires CharacterTable.charTypeId for '${entityId}'`);
      }
      return condition.characterTypes.includes(characterType);
    }
    if (condition.kind === 'operatorWeaponTypeIn' || condition.kind === 'operatorRoleIn') {
      const read = this.dependencies.readOperator;
      if (!read) throw new Error(`${condition.kind} requires an operator registry`);
      if (!context) throw new Error(`${condition.kind} requires an action context`);
      const id = this.#firstOperatorId(condition.target, context);
      const operator = id === undefined ? undefined : read(id);
      if (condition.kind === 'operatorRoleIn')
        return (
          operator?.operatorRole !== undefined && condition.roles.includes(operator.operatorRole)
        );
      return (
        operator?.weaponType !== undefined && condition.weaponTypes.includes(operator.weaponType)
      );
    }
    if (condition.kind === 'actionValueCompare') {
      if (context === undefined) {
        throw new Error('actionValueCompare requires a combat operation context');
      }
      return compareCombatNumbers(
        resolveActionValueOperand(condition.left, context.blackboard),
        resolveActionValueOperand(condition.right, context.blackboard),
        condition.operator,
      );
    }
    if (condition.kind === 'deckAttributeCompare') {
      if (this.dependencies.readDeckAttributes === undefined) {
        throw new Error('deckAttributeCompare requires an operator registry');
      }
      if (!context) throw new Error('deckAttributeCompare requires an action context');
      const id = this.#firstOperatorId(condition.target, context);
      if (id === undefined) return false;
      const attributes = this.dependencies.readDeckAttributes(id);
      if (attributes === undefined) return false;
      return compareCombatNumbers(
        typeof condition.left === 'string'
          ? attributes[condition.left]
          : Math.fround(resolveActionValueOperand(condition.left, context.blackboard)),
        typeof condition.right === 'string'
          ? attributes[condition.right]
          : Math.fround(resolveActionValueOperand(condition.right, context.blackboard)),
        condition.operator,
        'double',
      );
    }
    if (context === undefined) {
      throw new Error('probability requires a combat operation context');
    }
    const probability = Math.fround(
      resolveActionValueOperand(condition.probability, context.blackboard),
    );
    if (!(probability > PROBABILITY_TOLERANCE)) return false;
    if (this.dependencies.probabilitySamples === undefined) {
      throw new Error('probability requires an explicit probability sample source');
    }
    const sample = this.#sample(this.dependencies.probabilitySamples, context);
    if (!Number.isFinite(sample) || sample < 0 || sample > 1) {
      throw new RangeError('probability sample must be a finite value in [0, 1]');
    }
    return Math.fround(probability + PROBABILITY_TOLERANCE) >= Math.fround(sample);
  }

  #sample(source: ProbabilitySampleSource, context: CombatOperationContext): number {
    const expectedSequenceId = context.buffSourceId ?? this.dependencies.casterId;
    const castId = context.skillCastInfo?.originCastId;
    return source.nextProbabilitySample({
      ...(expectedSequenceId === undefined ? {} : { expectedSequenceId }),
      ...(castId === undefined ? {} : { castId }),
    });
  }
}

function evaluateActionValueCalculation(
  operation: ActionValueCalculationOperation,
  left: number,
  right: number,
): number {
  switch (operation) {
    case 'add':
      return Math.fround(left + right);
    case 'multiply':
      return Math.fround(left * right);
    case 'divide':
      return Math.fround(left / right);
  }
}

const ACTION_VALUE_EPSILON = 0.00001;
const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

function evaluateActionValueOperation(
  operation: ActionValueOperation,
  oldValue: number,
  operand: number,
): number {
  switch (operation) {
    case 'assign':
      return operand;
    case 'add':
      return Math.fround(oldValue + operand);
    case 'multiply':
      return Math.fround(oldValue * operand);
    case 'divide':
      return Math.abs(operand) <= ACTION_VALUE_EPSILON ? 0 : Math.fround(oldValue / operand);
    case 'floor':
      return toUnityInt32(Math.floor(operand + ACTION_VALUE_EPSILON));
    case 'ceil':
      return toUnityInt32(Math.ceil(operand - ACTION_VALUE_EPSILON));
    case 'roundToInt':
      return toUnityInt32(roundToEven(operand));
  }
}

function roundToEven(value: number): number {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) return lower;
  if (fraction > 0.5) return lower + 1;
  return lower % 2 === 0 ? lower : lower + 1;
}

function toUnityInt32(value: number): number {
  if (!Number.isFinite(value) || value < INT32_MIN || value > INT32_MAX) return INT32_MIN;
  return Math.trunc(value);
}
