import {
  firstRuntimeEntityTarget,
  runtimeTargetEntityId,
} from '../../game-data/logicalAbilityEntity';

import type { OperationFor } from '../../compiler/combatProgram';
import type { MultiplyAttributeCalculationAttribute } from '../../game-data/operatorDefinition';
import type { CombatReceiptSink } from '../receipt/combatReceipt';
import { resolveActionValueOperand } from '../actions/actionBlackboard';
import type { CombatClock } from '../time/combatClock';
import type { CombatVitals } from '../resources/combatVitals';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import type { HealAbilityEvent } from '../events/combatAbilityEvent';
import { HealCalculationContext } from './healModifiers';
import type {
  HealModifierSide,
  HealProcessTiming,
} from '../../../../packages/game-data-contract/src/modifiers';

type RecoveryStep = OperationFor<'recovery'>;

export interface RecoveryOperationDependencies {
  readonly clock: CombatClock;
  readonly receipt: CombatReceiptSink;
  readonly readAttribute: (
    entityId: string,
    attribute: MultiplyAttributeCalculationAttribute,
  ) => number;
  readonly queryTargets: NonNullable<CombatOperationExecutor['queryTargets']>;
  /** 原生按死亡标记筛选，零血量但存活的目标仍然有效。 */
  readonly isTargetAlive: (entityId: string) => boolean;
  /** 只按实例身份取得账本，不在此处重新选择目标。 */
  readonly resolveVitals: (entityId: string) => CombatVitals;
  readonly applyHealModifiers?: (
    timing: HealProcessTiming,
    side: HealModifierSide,
    context: HealCalculationContext,
  ) => void;
  readonly resolveHealingIncrease?: (side: HealModifierSide, operatorId: string) => number;
  /** 治疗成功后依次发出 output 和 receive，满血时同样触发。 */
  readonly emitSuccessfulHeal?: (event: HealAbilityEvent) => void;
}

/** 治疗与失衡恢复共用选人和基础公式，只有治疗经过加成、修正器与事件。 */
export class RecoveryOperationExecutor {
  constructor(readonly dependencies: RecoveryOperationDependencies) {}

  execute(step: RecoveryStep, context?: CombatOperationContext): boolean {
    if (context === undefined) throw new Error(`${step.kind} requires an action context`);
    let recoveredAny = false;
    for (const receiver of this.dependencies.queryTargets(step.parameters.target, context)) {
      const targetId = runtimeTargetEntityId(receiver);
      if (targetId === undefined) continue;
      if (!this.dependencies.isTargetAlive(targetId)) continue;
      const healer =
        step.parameters.healer.kind === 'currentTarget'
          ? receiver
          : firstRuntimeEntityTarget(
              this.dependencies.queryTargets(step.parameters.healer, context),
            );
      const sourceId = healer === undefined ? undefined : runtimeTargetEntityId(healer);
      if (sourceId === undefined) continue;
      this.#apply(step, context, sourceId, targetId);
      recoveredAny = true;
    }
    return step.parameters.alwaysNext === true || recoveredAny;
  }

  #apply(
    step: RecoveryStep,
    context: CombatOperationContext,
    healerId: string,
    targetId: string,
  ): void {
    const vitals = this.dependencies.resolveVitals(targetId);
    const formula = step.parameters;
    const multiplier =
      formula.amount === undefined
        ? resolveActionValueOperand(formula.multiplier, context.blackboard)
        : 0;
    const addition = resolveActionValueOperand(
      formula.amount ?? formula.addition,
      context.blackboard,
    );
    const attributeValue =
      formula.amount === undefined
        ? this.dependencies.readAttribute(
            formula.attributeSource === 'target' ? targetId : healerId,
            formula.attribute,
          )
        : 0;
    const base = Math.fround(Math.fround(attributeValue * multiplier) + addition);
    if (step.kind === 'recoverPoise') {
      this.#recoverPoise(healerId, targetId, vitals, Math.max(0, base));
      return;
    }

    const calculation = new HealCalculationContext(
      healerId,
      targetId,
      vitals,
      base,
      step.parameters.tags,
      this.dependencies.resolveHealingIncrease?.('healer', healerId) ?? 0,
      this.dependencies.resolveHealingIncrease?.('receiver', targetId) ?? 0,
    );
    this.dependencies.applyHealModifiers?.('beforeCalculation', 'healer', calculation);
    this.dependencies.applyHealModifiers?.('beforeCalculation', 'receiver', calculation);
    this.dependencies.applyHealModifiers?.('afterCalculation', 'healer', calculation);
    this.dependencies.applyHealModifiers?.('afterCalculation', 'receiver', calculation);
    // BattleFormula.CalculateHeal：普通治疗在 AfterCalculation 修正之后，
    // 乘创建 HealPack 时双方属性快照的 1 + output + taken。
    calculation.value *= 1 + calculation.healerOutputIncrease + calculation.receiverTakenIncrease;
    const requested = Math.max(0, calculation.value);
    const result = vitals.heal(requested, result => {
      this.dependencies.receipt.record({
        frame: this.dependencies.clock.frame,
        time: this.dependencies.clock.time,
        event: 'HealingApplied',
        sourceId: healerId,
        targetId,
        data: {
          attribute: formula.attribute ?? 'definite',
          attributeValue,
          multiplier,
          addition,
          tags: JSON.stringify(step.parameters.tags),
          requestedHealing: result.requestedHealing,
          actualHealing: result.actualHealing,
          overhealing: result.overhealing,
          previousHealth: result.previousHealth,
          currentHealth: result.currentHealth,
        },
      });
    });
    const eventBase = {
      sourceId: healerId,
      targetId,
      requestedHealing: result.requestedHealing,
      actualHealing: result.actualHealing,
      overhealing: result.overhealing,
      tags: step.parameters.tags,
    };
    // 原生分别构造两侧 HealContext；每次通知内部原样传递，不共用可被监听器修改的载荷对象。
    this.dependencies.emitSuccessfulHeal?.({ payload: { ...eventBase }, event: 'outputHeal' });
    this.dependencies.emitSuccessfulHeal?.({ payload: { ...eventBase }, event: 'receiveHeal' });
  }

  #recoverPoise(healerId: string, targetId: string, vitals: CombatVitals, value: number): void {
    const previousPoise = vitals.poise;
    const actualDelta = vitals.applyPoiseDelta(value);
    this.dependencies.receipt.record({
      frame: this.dependencies.clock.frame,
      time: this.dependencies.clock.time,
      event: 'PoiseApplied',
      sourceId: healerId,
      targetId,
      data: {
        calculationValue: value,
        calculatedDamage: 0,
        cancelled: false,
        cancelledByImmunity: false,
        poiseImmune: vitals.poiseImmune,
        ignorePoiseImmune: true,
        brokePoise: false,
        requestedDelta: value,
        actualDelta,
        previousPoise,
        currentPoise: vitals.poise,
        inPoiseRecovery: vitals.inPoiseRecovery,
        hasPoiseBrokenTag: vitals.hasPoiseBrokenTag,
      },
    });
  }
}
