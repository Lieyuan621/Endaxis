import type { OperationStepData, DamageCalculationSnapshot } from '../state/actionState';
import { requireOperationState } from '../actions/operationStepData';
import { isPhysicalInflictionDamage, isIgniteDamage } from './damageDecorationGroups';
import type { CompiledTargetQuery } from '../../compiler/compiledGraphData';

import { resolveDirectActionTargets } from '../abilities/targetContextOperationExecutor';
import {
  singleTargetList,
  runtimeTargetEntityId,
  runtimeTargetFromEntityId,
} from '../../game-data/logicalAbilityEntity';
import type { OperationFor, ResolvedCombatStepForKind } from '../../compiler/combatProgram';
import { valueInputBlackboardKey } from '../../compiler/compiledGraphData';
import type { CompiledValueInput } from '../../compiler/compiledGraphData';
import type { ArtsIntensityFactor, CombatSkillCastInfo } from '../state/foundationState';

import type { ActionValueCalculation } from '../state/foundationState';
/**
 * 生命伤害与独立失衡步骤进入玩家主动伤害生命周期的装配点。
 * 调用方必须提供同一命中的属性快照和事件端口；此处顺序具有战斗语义，不能随意拆分或并行。
 */
import {
  copyEnemyPartTransferInfo,
  resolveOperationPartTransferInfo,
} from '../abilities/runtimeTargetContext';
import type {
  PoiseModifierSide,
  PoiseProcessTiming,
} from '../../../../packages/game-data-contract/src/modifiers';
import type { SkillType } from '../../game-data/operatorDefinition';
import {
  limitValueCalculation,
  resolveActionValueOperand,
  resolveSkillSettingFactor,
} from '../actions/actionBlackboard';
import {
  ATTRIBUTE_MODIFIER_IDENTITY,
  attributeModifierValues,
  type CombatAttributeSet,
} from '../attributes/combatAttributes';
import type { CriticalSampleSource } from '../random/criticalSampleSource';
import type { SimulationRandomMode } from '../random/simulationRandom';
import { operationProducer } from '../receipt/combatObjectIdentity';
import type { CombatReceiptSink, CombatObjectRef } from '../receipt/combatReceipt';
import type { CombatVitals } from '../resources/combatVitals';
import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import type { CombatClock } from '../time/combatClock';
import type { AbilityEventPayloadMap } from '../events/combatAbilityEvent';
import { deriveHitId } from '../timeline/deriveHitId';
import {
  attackReceiptAttributes,
  freezeAttackReceiptDetail,
  damageScaleReceiptDetail,
  type AttackReceiptSnapshot,
} from './attackReceiptDetail';
import { calculateBreakingAttackValue } from './breakingAttackDamage';
import { type AppliedDamageModifier, type DamageScaleZone } from './damageScale';
import { classifyDamageTags, injectDamageScaleAttributes } from './damageScaleAttributes';
import { applyHealthDamageWithKillEvents, executeHealthDamage } from './healthDamage';
import { calculatePlayerActiveDamage, resolvePlayerDamageHit } from './playerActiveDamage';
import {
  rawDamageFormulaInput,
  resolvePlayerActiveDamageInput,
  type PlayerDamageNonRandomRuntimeSnapshot,
} from './playerActiveDamageInput';
import {
  PlayerDamageContext,
  type DamageModifierSide,
  type DamageProcessTiming,
  type InstantAttributeModifierRequest,
  type PlayerDamageAttributeSnapshots,
} from './playerDamageContext';
import { executePoiseDamage, type PoiseDamageEvent, type PoiseDamageModifier } from './poiseDamage';
import { PoiseCalculationContext } from './poiseModifiers';
import { reactionDamageKind } from './reactionDamageCritical';

type DamageStep = ResolvedCombatStepForKind<'dealDamage'>;

/** 预检与实际执行共用生命流失能处理的计算参数。 */
export function supportsLifeDrainCalculation(parameters: DamageStep['parameters']): boolean {
  return (
    !parameters.takeAttackSnapshot &&
    parameters.calculation !== 'breakingAttack' &&
    parameters.stagger === undefined &&
    !parameters.instantAttributeModifiers?.length &&
    !parameters.instantDamageScaleModifiers?.length
  );
}
type DamageOperation = OperationFor<'damage'>;

/** 按原来源顺序追加匹配项，不为每个属性拼接、过滤整份明细。 */
function appendAttributeDetails(
  result: AppliedDamageModifier[],
  items: readonly AppliedDamageModifier[] | undefined,
  side: DamageModifierSide,
  attribute: string,
  zone?: DamageScaleZone,
): void {
  if (items === undefined) return;
  for (const item of items) {
    if (item.kind !== 'attribute' || item.side !== side || item.attribute !== attribute) continue;
    result.push(zone === undefined ? item : { ...item, zone });
  }
}

export const PLAYER_DAMAGE_PREPARATION_EVENTS = [
  'beforeDamageAction',
  'beforeCalculateDamage',
] as const;
/** 完整伤害公式前用于冻结属性和完成即时修正的准备事件。 */
export type PlayerDamagePreparationEvent = (typeof PLAYER_DAMAGE_PREPARATION_EVENTS)[number];
type EmitDamagePreparationEvent = <Event extends PlayerDamagePreparationEvent>(
  event: Event,
  payload: AbilityEventPayloadMap[Event],
) => void;

/** 同一次命中的来源方与目标方失衡倍率。 */
export interface PoiseDamageMultipliers {
  readonly attributes?: {
    readonly output: CombatAttributeSet<string>;
    readonly taken: CombatAttributeSet<string>;
  };
  readonly output: number;
  readonly taken: number;
  readonly ignorePoiseImmune?: boolean;
}

/** 玩家伤害执行节点需要由战斗装配层提供的全部状态与事件端口。 */
export interface SharedDamageTransfer {
  readonly partId: string;
  readonly mainBodyId: string;
  readonly damageRatio: number;
  readonly poiseRatio: number;
  readonly vitals: CombatVitals;
  readonly isAlive: () => boolean;
}

export interface PlayerDamageOperationDependencies {
  /** 对应原生目标句柄锁定；死亡但尚未回收的实体仍可能存在。 */
  readonly targetExists?: (target: RuntimeTargetRef) => boolean;
  /** 为实际受击实体绑定属性、修正器和账本，保持当前技能/来源身份。 */
  readonly resolveTargetDependencies?: (
    targetId: string,
    current: PlayerDamageOperationDependencies,
    step: DamageOperation,
  ) => PlayerDamageOperationDependencies;
  /** 按真实攻击者绑定整套属性、修正器和事件端口，不改变当前动作的执行身份。 */
  readonly resolveAttackerDependencies?: (sourceId: string) => PlayerDamageOperationDependencies;
  readonly queryTargets?: CombatOperationExecutor['queryTargets'];
  /** LifeDrain 读取真实动作来源与目标，不采样普通玩家对敌人伤害的乘区。 */
  readonly lifeDrain?: {
    readonly resolveVitals: (entityId: string) => CombatVitals;
    readonly readAttribute: (entityId: string, attribute: string) => number;
    readonly emitPreparationEvent: EmitDamagePreparationEvent;
    readonly emitSourceEvent: Parameters<typeof executeHealthDamage>[0]['emitSourceEvent'];
    readonly emitTargetEvent: Parameters<typeof executeHealthDamage>[0]['emitTargetEvent'];
    readonly absorbDamage: (entityId: string, value: number) => number;
  };
  /** 主动技能的默认命中选择；Buff 和显式目标不使用此策略。 */
  readonly resolveDefaultDamageTarget?: () => RuntimeTargetRef | undefined;
  readonly resolveSharedDamageTransfer?: (
    target: RuntimeTargetRef,
  ) => SharedDamageTransfer | undefined;
  readonly sourceOperatorId: string;
  /** 独立 Buff 伤害保留创建时的技能身份，不伪造技能运行上下文或写入其黑板。 */
  readonly skillCastInfo?: CombatSkillCastInfo;
  /** 存档中的技能释放身份；伤害回执凭它与具体施放对应。单元测试程序可能缺失。 */
  readonly castId?: string;
  readonly skillId?: string;
  /** 执行程序归属，与继承的 skillCastInfo 独立。 */
  readonly executingSkillId?: string;
  /** 非主动技能的可审计来源，不用于生成轴上技能 castId。 */
  readonly sourceActionId?: string;
  /** 只用于把本次公式已经确定的技能分类写入伤害详情回执。 */
  readonly skillType?: SkillType;
  readonly targetId: string;
  readonly targetVitals: CombatVitals;
  readonly isTargetAlive?: (targetId: string) => boolean;
  readonly canTargetDie?: (targetId: string) => boolean;
  readonly clock: CombatClock;
  readonly receipt: CombatReceiptSink;
  readonly captureAttributeSnapshots: (
    step: DamageStep,
    defender?: PlayerDamageAttributeSnapshots['defender'],
  ) => PlayerDamageAttributeSnapshots;
  readonly damageAttributes?: {
    readonly attacker: Pick<CombatAttributeSet<string>, 'revision'>;
    readonly defender: Pick<CombatAttributeSet<string>, 'revision'>;
  };
  readonly criticalSamples: CriticalSampleSource;
  /** false 表示原生动作明确禁止暴击；暴击率为零不能代替这项许可。 */
  readonly canCritical?: boolean;
  /** 期望模式把伤害写成数学期望，并确定触发允许暴击的后续效果，不推进随机流。 */
  readonly randomMode?: SimulationRandomMode;
  readonly attackDetail?: AttackReceiptSnapshot;
  /** 分配本次命中身份并读取覆盖；不改变原始暴击率及原本的随机取样次数。 */
  readonly resolveHitMarks?: (
    producer: CombatObjectRef | undefined,
    ownerId: string,
    targetId: string,
    supportsWeakness: boolean,
  ) =>
    | {
        hitIdentity: string;
        hitCriticalOverride?: boolean;
        canBreakWeakness?: boolean;
        breaksWeakness?: boolean;
        weaknessBreakStagger?: number;
      }
    | undefined;
  readonly emitWeaknessBreak?: Parameters<typeof executeHealthDamage>[0]['onWeaknessBreak'];
  readonly resolveNonRandomRuntimeSnapshot: (
    step: DamageStep,
  ) => PlayerDamageNonRandomRuntimeSnapshot;
  readonly applyDamageModifiers: (
    timing: DamageProcessTiming,
    side: DamageModifierSide,
    context: PlayerDamageContext,
  ) => void;
  readonly clearInstantAttributeModifiers: (side: DamageModifierSide) => void;
  readonly addInstantAttributeModifier: (
    side: DamageModifierSide,
    request: InstantAttributeModifierRequest,
  ) => void;
  readonly emitPreparationEvent: EmitDamagePreparationEvent;
  readonly resolvePoiseMultipliers: (step: DamageOperation) => PoiseDamageMultipliers;
  readonly applyPoiseModifiers?: (
    timing: PoiseProcessTiming,
    side: PoiseModifierSide,
    context: PoiseCalculationContext,
  ) => void;
  readonly isSourceControlled?: () => boolean;
  readonly emitHealthSourceEvent: Parameters<typeof executeHealthDamage>[0]['emitSourceEvent'];
  readonly emitHealthTargetEvent: Parameters<typeof executeHealthDamage>[0]['emitTargetEvent'];
  readonly absorbHealthDamage?: Parameters<typeof executeHealthDamage>[0]['absorbDamage'];
  readonly consumeFinisherEligibility?: () => void;
  readonly emitPoiseSourceEvent: (event: PoiseDamageEvent, modifier: PoiseDamageModifier) => void;
  readonly emitPoiseTargetEvent: (event: PoiseDamageEvent, modifier: PoiseDamageModifier) => void;
  readonly beforePoiseZero?: (modifier: PoiseDamageModifier) => void;
}

/** 执行已确认的标准玩家伤害路径，包括两个修正阶段。 */
export class PlayerDamageOperationExecutor {
  constructor(readonly dependencies: PlayerDamageOperationDependencies) {}

  prepare(
    step: DamageOperation,
    operationContext: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind !== 'dealDamage' || step.parameters.takeAttackSnapshot !== true) return;
    const attacker = this.#attackerExecutor(step, operationContext);
    if (attacker !== this) return attacker.prepare(step, operationContext, data);
    const state = requireOperationState(data, step.kind);
    if (state.snapshot !== undefined) return;
    if (step.parameters.calculation !== undefined && step.parameters.calculation !== 'standard')
      throw new Error('attack snapshot currently requires standard attack-scale damage');
    const attackScale = this.#resolveActionValue(
      step.parameters.attackScale,
      operationContext,
      'snapshot damage scale',
    );
    const attackScaleSourceKey = valueInputBlackboardKey(step.parameters.attackScale);
    const attackScaleCalculation =
      attackScaleSourceKey === undefined
        ? undefined
        : operationContext.blackboard.getValueCalculation(attackScaleSourceKey);
    const attributes = this.dependencies.captureAttributeSnapshots(step).attacker;
    const attackKeys = attackReceiptAttributes(attributes.attackDetail);
    state.snapshot = {
      attackModifiers: structuredClone(
        (attributes.modifierDetails ?? []).filter(
          item =>
            item.kind === 'attribute' &&
            item.side === 'attacker' &&
            attackKeys.includes(item.attribute),
        ),
      ),
      attack: attributes.attack,
      ...(attributes.attackDetail === undefined ? {} : { attackDetail: attributes.attackDetail }),
      attackScale,
      ...(attackScaleSourceKey === undefined ? {} : { attackScaleSourceKey }),
      ...(attackScaleCalculation === undefined
        ? {}
        : { attackScaleCalculation: limitValueCalculation(attackScaleCalculation) }),
      skillSettingFactor: resolveSkillSettingFactor(
        step.parameters.attackScale,
        operationContext.blackboard,
      ),
      baseValue: attributes.attack * attackScale,
    };
  }

  execute(
    step: DamageOperation,
    operationContext?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'dealDamage' && step.parameters.damageType === 'lifeDrain')
      return this.#executeLifeDrain(step, operationContext);
    const attacker = this.#attackerExecutor(step, operationContext);
    if (attacker !== this) return attacker.execute(step, operationContext, data);
    const attackSnapshot =
      step.kind === 'dealDamage' && step.parameters.takeAttackSnapshot === true
        ? requireOperationState(data, step.kind).snapshot
        : undefined;
    if (
      typeof step.parameters.target === 'object' ||
      step.parameters.target === 'actionInputTarget'
    ) {
      if (operationContext === undefined)
        throw new Error('damage query requires an action context');
      const query =
        step.parameters.target === 'actionInputTarget'
          ? { kind: 'inputTarget' as const }
          : step.parameters.target;
      const targets = this.#queryTargets(query, operationContext);
      this.#emitBeforeDamageAction(step, operationContext);
      let succeeded = false;
      for (const target of targets) {
        // 原生只为可锁定的能力系统创建伤害包；空间命中不消费伤害操作数。
        if (runtimeTargetEntityId(target) === undefined) continue;
        succeeded =
          this.#executeTarget(
            step,
            target,
            {
              ...operationContext,
              actionInputTargets: singleTargetList(target),
            },
            attackSnapshot,
          ) || succeeded;
      }
      return step.parameters.alwaysNext !== false || succeeded;
    }
    this.#emitBeforeDamageAction(step, operationContext);
    const target = this.#resolveDamageTarget(step, operationContext);
    return (
      target !== undefined && this.#executeTarget(step, target, operationContext, attackSnapshot)
    );
  }

  #attackerExecutor(
    step: DamageOperation,
    context: CombatOperationContext | undefined,
  ): PlayerDamageOperationExecutor {
    if (step.parameters.attacker === undefined) return this;
    const sourceId =
      step.parameters.attacker === 'actionOwner' ? context?.actionOwnerId : context?.actionSourceId;
    if (sourceId === undefined) throw new Error('damage attacker has no action identity');
    if (sourceId === this.dependencies.sourceOperatorId) return this;
    const bound = this.dependencies.resolveAttackerDependencies?.(sourceId);
    if (bound === undefined || bound.sourceOperatorId !== sourceId)
      throw new Error(`damage attacker '${sourceId}' has no matching damage ports`);
    return new PlayerDamageOperationExecutor({
      ...bound,
      queryTargets: this.dependencies.queryTargets,
      targetExists: this.dependencies.targetExists,
      resolveDefaultDamageTarget: this.dependencies.resolveDefaultDamageTarget,
      castId: this.dependencies.castId,
      skillId: this.dependencies.skillId,
      executingSkillId: this.dependencies.executingSkillId,
      skillType: this.dependencies.skillType,
      skillCastInfo: this.dependencies.skillCastInfo,
      sourceActionId: this.dependencies.sourceActionId,
      resolveHitMarks: this.dependencies.resolveHitMarks,
    });
  }

  /** 伤害包创建、计算前和计算后都要采样。仅在本包内双方属性均未改写时复用。 */
  #snapshotReader(step: DamageStep) {
    const { damageAttributes } = this.dependencies;
    let attackerRevision: number;
    let defenderRevision: number;
    let captured: PlayerDamageAttributeSnapshots | undefined;
    return () => {
      if (!damageAttributes) return this.dependencies.captureAttributeSnapshots(step);
      const { attacker, defender } = damageAttributes;
      if (
        captured &&
        attackerRevision === attacker.revision &&
        defenderRevision === defender.revision
      )
        return captured;
      attackerRevision = attacker.revision;
      defenderRevision = defender.revision;
      captured = this.dependencies.captureAttributeSnapshots(step);
      return captured;
    };
  }

  #emitBeforeDamageAction(
    step: DamageOperation,
    operationContext: CombatOperationContext | undefined,
    emit: EmitDamagePreparationEvent = this.dependencies.emitPreparationEvent,
    sourceId: string = this.dependencies.sourceOperatorId,
  ): void {
    emit('beforeDamageAction', {
      sourceId,
      partTransferInfo: resolveOperationPartTransferInfo(operationContext),
      tags: step.parameters.tags ?? [],
      gameplayTags: step.kind === 'dealDamage' ? (step.parameters.gameplayTags ?? []) : [],
      skillCastInfo: operationContext?.skillCastInfo ?? this.dependencies.skillCastInfo ?? null,
    });
  }

  // 一次命中只选一次目标。切换接收者的属性、事件端口时仍使用该目标和同一份转伤信息。
  #executeTarget(
    step: DamageOperation,
    target: RuntimeTargetRef,
    operationContext: CombatOperationContext | undefined,
    attackSnapshot: DamageCalculationSnapshot | undefined,
  ): boolean {
    const targetId = runtimeTargetEntityId(target);
    const ports = this.dependencies;
    if (targetId === undefined || ports.targetExists?.(target) === false)
      return step.parameters.alwaysNext !== false;
    if (ports.isTargetAlive?.(targetId) === false) return false;

    let transfer: SharedDamageTransfer | undefined;
    if (target.kind !== 'enemy' && target.kind !== 'operator' && targetId !== ports.targetId) {
      transfer = ports.resolveSharedDamageTransfer?.(target);
      if (transfer === undefined)
        throw new Error('damage target requires a supported main-body damage route');
    }
    const receiverId = transfer?.mainBodyId ?? targetId;
    if (receiverId === ports.targetId)
      return this.#applyHit(step, operationContext, transfer, attackSnapshot);
    const bound = ports.resolveTargetDependencies?.(receiverId, ports, step);
    if (bound === undefined || bound.targetId !== receiverId)
      throw new Error(`damage target '${receiverId}' has no matching damage ports`);
    return new PlayerDamageOperationExecutor(bound).#applyHit(
      step,
      operationContext,
      transfer,
      attackSnapshot,
    );
  }

  // 子技能宿主可被后续 CastSkill 复用。已有施放信息时，不能用宿主的旧字段补缺。
  #origin(operation: CombatOperationContext | undefined) {
    const skillCastInfo = operation?.skillCastInfo ?? this.dependencies.skillCastInfo;
    return {
      skillCastInfo,
      castId: skillCastInfo === undefined ? this.dependencies.castId : skillCastInfo.originCastId,
      skillType:
        skillCastInfo === undefined ? this.dependencies.skillType : skillCastInfo.originSkillType,
    };
  }

  #identifyHit(
    step: DamageStep,
    operation: CombatOperationContext | undefined,
    context: PlayerDamageContext,
    castId: string | undefined,
  ) {
    const { sourceId, targetId } = context;
    const producedBy = operationProducer(operation, {
      ownerId: sourceId,
      actionId: this.dependencies.sourceActionId,
    });
    const marks = this.dependencies.resolveHitMarks?.(
      producedBy,
      sourceId,
      targetId,
      step.parameters.tags?.includes('canBreakWeakness') === true,
    );
    const hitId =
      step.hitId ??
      (castId === undefined || step.key === undefined ? undefined : deriveHitId(castId, step.key));
    return { producedBy, marks, hitId };
  }

  #applyHit(
    step: DamageOperation,
    operationContext: CombatOperationContext | undefined,
    transfer: SharedDamageTransfer | undefined,
    attackSnapshot: DamageCalculationSnapshot | undefined,
  ): boolean {
    if (step.kind === 'dealStagger') {
      this.#executePoise(step, operationContext, transfer?.poiseRatio);
      return true;
    }
    const { skillCastInfo, skillType, castId } = this.#origin(operationContext);
    const { damageType, tags = [], gameplayTags = [] } = step.parameters;
    const inheritedTransfer = resolveOperationPartTransferInfo(operationContext);
    const partTransferInfo =
      transfer === undefined
        ? inheritedTransfer
        : copyEnemyPartTransferInfo(inheritedTransfer, transfer.mainBodyId, transfer.partId);
    // 动作前已发通知，此处才记录实际命中。
    if (operationContext?.skillExecution !== undefined)
      operationContext.skillExecution.hasOutputDamageBattle = true;
    this.dependencies.emitPreparationEvent('beforeCalculateDamage', {
      sourceId: this.dependencies.sourceOperatorId,
      partTransferInfo,
      damageType,
      tags,
      gameplayTags,
    });
    const context = new PlayerDamageContext({
      partTransferInfo,
      sourceId: this.dependencies.sourceOperatorId,
      targetId: this.dependencies.targetId,
      damageType,
      targetHealthType: 'normal',
      tags,
      gameplayTags,
      skillCastId: skillCastInfo?.skillCastId,
      skillCastInfo: skillCastInfo ?? null,
      skillId: this.dependencies.skillId,
      skillType,
      ports: {
        captureAttributeSnapshots: this.#snapshotReader(step),
        applyModifiers: (timing, side, damageContext) =>
          this.dependencies.applyDamageModifiers(timing, side, damageContext),
        addInstantAttributeModifier: this.dependencies.addInstantAttributeModifier,
        clearInstantAttributeModifiers: this.dependencies.clearInstantAttributeModifiers,
      },
    });
    try {
      const executingBuff = operationContext?.executingBuff;
      const directModifierSource = {
        sourceId: operationContext?.actionOwnerId ?? this.dependencies.sourceOperatorId,
        sourceActionId: operationContext?.executionActionId ?? this.dependencies.sourceActionId,
        ...(executingBuff === undefined
          ? {}
          : {
              buffId: executingBuff.buffId,
              buff: {
                ownerId: executingBuff.buffOwnerId,
                instanceId: executingBuff.buffInstanceId,
              },
            }),
      };
      for (const modifier of step.parameters.instantAttributeModifiers ?? []) {
        const value = this.#resolveActionValue(
          modifier.value,
          operationContext,
          `instant attribute ${modifier.attribute}`,
        );
        if (value !== ATTRIBUTE_MODIFIER_IDENTITY[modifier.slot])
          context.appliedDamageModifiers.push({
            kind: 'attribute',
            ...directModifierSource,
            side: modifier.targetSide,
            attribute: modifier.attribute,
            slot: modifier.slot,
            value,
          });
        context.addInstantAttributeModifier(modifier.targetSide, {
          attribute: modifier.attribute,
          // 两个最终乘法槽的单位元是 1，不能用全零对象初始化单槽修正。
          values: attributeModifierValues(modifier.slot, value),
          timing: modifier.attributeTiming,
        });
      }
      context.applyModifiers('beforeCalculation');
      const calculationAttackAttributes = context.attackerAttributes;
      const fixedDamage = damageType === 'fixed';
      const attributeDetails: AppliedDamageModifier[] = [];
      const scaleAttributeDetails: AppliedDamageModifier[] = [];
      const recordAttribute = (
        side: DamageModifierSide,
        attribute: string,
        zone?: DamageScaleZone,
      ) => {
        const snapshot =
          side === 'attacker' ? context.attackerAttributes : context.defenderAttributes;
        const list = zone === undefined ? attributeDetails : scaleAttributeDetails;
        appendAttributeDetails(list, snapshot.modifierDetails, side, attribute, zone);
        appendAttributeDetails(list, context.appliedDamageModifiers, side, attribute, zone);
      };
      const calculation = this.#resolveCalculationResult(
        step,
        context,
        operationContext,
        recordAttribute,
        attackSnapshot,
      );
      context.setCalculationResult(calculation.value);
      injectDamageScaleAttributes(
        context.damageScales,
        {
          damageType,
          classifications: classifyDamageTags(tags),
          attacker: context.attackerAttributes,
          defender: context.defenderAttributes,
          defenderStaggered: this.dependencies.targetVitals.hasPoiseBrokenTag,
        },
        fixedDamage ? undefined : (side, zone, attribute) => recordAttribute(side, attribute, zone),
      );
      for (const modifier of step.parameters.instantDamageScaleModifiers ?? []) {
        const addition = this.#resolveActionValue(
          modifier.addition,
          operationContext,
          `instant damage scale ${modifier.side}/${modifier.zone}`,
        );
        if (addition !== 0)
          context.appliedDamageModifiers.push({
            kind: 'damageScale',
            ...directModifierSource,
            side: modifier.side,
            zone: modifier.zone,
            addition,
          });
        context.damageScales.modify(modifier.side, modifier.zone, addition);
      }
      const finalAttackValue = context.resolveFinalAttackValue();
      const runtimeSnapshot = this.dependencies.resolveNonRandomRuntimeSnapshot(step);
      const reactionKind = reactionDamageKind(tags);
      const { producedBy, marks, hitId } = this.#identifyHit(
        step,
        operationContext,
        context,
        castId,
      );
      const canCritical = !fixedDamage && this.dependencies.canCritical !== false;
      const criticalOverride = canCritical ? marks?.hitCriticalOverride : undefined;
      const formulaInput = resolvePlayerActiveDamageInput(
        {
          step,
          finalAttackValue,
          attacker: context.attackerAttributes,
          defender: context.defenderAttributes,
          runtime: {
            ...runtimeSnapshot,
            // DamageEnums：Shatter 属于 IgniteDamageSet，不属于 PhysicalInfliction。
            appliesIgniteDamageMultiplier:
              runtimeSnapshot.appliesIgniteDamageMultiplier || isIgniteDamage(tags),
            appliesPhysicalInflictionDamageMultiplier:
              runtimeSnapshot.appliesPhysicalInflictionDamageMultiplier ||
              isPhysicalInflictionDamage(tags),
            criticalSample:
              this.dependencies.randomMode !== 'expected' &&
              canCritical &&
              context.attackerAttributes.criticalRate > 0.00001
                ? this.dependencies.criticalSamples.nextCriticalSample({
                    expectedSequenceId: this.dependencies.sourceOperatorId,
                    ...(castId === undefined ? {} : { castId }),
                  })
                : 0,
          },
        },
        recordAttribute,
      );
      const {
        result: damageResult,
        nonCriticalDamage,
        criticalDamage,
        criticalExpectationMultiplier,
        expectedDamage,
        triggersCriticalEffects,
      } = resolvePlayerDamageHit(formulaInput, {
        canCritical,
        criticalOverride,
        expected: this.dependencies.randomMode === 'expected',
        transferRatio: transfer?.damageRatio,
      });
      const standardCalculation =
        step.parameters.calculation === undefined || step.parameters.calculation === 'standard';
      const damageScaleMultiplier = fixedDamage ? 1 : context.damageScales.getFinalValue();
      const skillSettingFactor =
        standardCalculation && reactionKind !== undefined
          ? calculation.skillSettingFactor
          : undefined;
      const baseScale = skillSettingFactor?.baseValue ?? calculation.attackScale;
      const multiplierSourceMatches =
        standardCalculation &&
        calculation.attackScale !== undefined &&
        baseScale !== undefined &&
        Math.abs(calculation.attackScale - baseScale) <= 0.00001 * Math.max(1, Math.abs(baseScale));
      const multiplierCalculation =
        calculation.attackScaleCalculation === undefined || baseScale === undefined
          ? undefined
          : multiplierSourceMatches &&
              Math.abs(calculation.attackScaleCalculation.result - baseScale) <=
                0.00001 * Math.max(1, Math.abs(baseScale))
            ? calculation.attackScaleCalculation
            : skillSettingFactor?.baseValue !== undefined
              ? skillSettingBaseCalculation(calculation.attackScaleCalculation, baseScale)
              : undefined;
      const separateScale = skillSettingFactor?.baseValue !== undefined;
      const finisherMultiplier =
        step.parameters.calculation === 'breakingAttack'
          ? context.defenderAttributes.breakingAttackDamageTakenMultiplier
          : 1;
      const receiptAttack = attackSnapshot?.attack ?? calculationAttackAttributes.attack;
      const unscaledCalculationValue = context.baseValue * damageScaleMultiplier;
      const calculationMultiplier =
        Math.abs(unscaledCalculationValue) <= Number.EPSILON
          ? 1
          : finalAttackValue / unscaledCalculationValue;
      const directDamageMultiplier =
        calculationMultiplier *
        damageResult.weaknessShelterMultiplier *
        damageResult.runtimeExtensionMultiplier *
        (transfer?.damageRatio ?? 1);
      const resistancePercentMultiplier =
        step.parameters.damageType === 'true' || fixedDamage
          ? 1
          : Math.max(0, 1 - formulaInput.resistancePercent / 100);
      const attackDetail =
        attackSnapshot === undefined
          ? (calculationAttackAttributes.attackDetail ?? this.dependencies.attackDetail)
          : (attackSnapshot.attackDetail ?? this.dependencies.attackDetail);
      executeHealthDamage({
        partTransferInfo,
        targetCanDie: this.dependencies.canTargetDie?.(this.dependencies.targetId),
        consumeFinisherEligibility: this.dependencies.consumeFinisherEligibility,
        skillMultiplierCalculation: multiplierCalculation,
        producedBy,
        appliedDamageModifiers: [
          ...(attackSnapshot?.attackModifiers ?? []),
          // 属性来源在公式实际读取阶段收集，不把完整属性快照当成本次生效加成。
          ...context.appliedDamageModifiers.filter(item => item.kind !== 'attribute'),
          ...attributeDetails,
          ...scaleAttributeDetails,
        ].filter(item =>
          item.kind === 'damageScale'
            ? !fixedDamage && item.addition !== 0
            : item.kind === 'multiplyValue'
              ? item.multiplier !== 1
              : item.value !== ATTRIBUTE_MODIFIER_IDENTITY[item.slot],
        ),
        skillCastInfo: skillCastInfo ?? null,
        executingSkillId: this.dependencies.executingSkillId,
        sourceId: this.dependencies.sourceOperatorId,
        targetId: this.dependencies.targetId,
        damageType,
        tags,
        gameplayTags,
        result: damageResult,
        triggersCriticalEffects,
        detail: {
          ...(transfer === undefined ? {} : { damageTransferMultiplier: transfer.damageRatio }),
          ...operationContext?.executingBuff,
          ...(this.dependencies.sourceActionId === undefined
            ? {}
            : { sourceActionId: this.dependencies.sourceActionId }),
          ...(skillType === undefined ? {} : { skillType }),
          ...(step.parameters.calculation === 'definite'
            ? {}
            : {
                attack: receiptAttack,
                ...freezeAttackReceiptDetail(receiptAttack, attackDetail),
              }),
          ...(attackSnapshot === undefined
            ? {}
            : {
                usesAttackSnapshot: true,
                currentAttack: context.attackerAttributes.attack,
              }),
          baseDamage: separateScale
            ? receiptAttack * baseScale!
            : finisherMultiplier === 0
              ? context.baseValue
              : context.baseValue / finisherMultiplier,
          ...(separateScale
            ? {
                artsIntensityMultiplier: skillSettingFactor!.multiplier,
                ...(skillSettingFactor!.intensity === undefined
                  ? {}
                  : { artsIntensity: skillSettingFactor!.intensity }),
                additionalScaleMultiplier: skillSettingFactor!.additionalMultiplier ?? 1,
              }
            : {}),
          ...(finisherMultiplier === 1 ? {} : { finisherMultiplier }),
          ...(reactionKind === undefined ? {} : { reactionDamageKind: reactionKind }),
          ...marks,
          ...(marks ? { hitCriticalOverride: criticalOverride ?? null } : {}),
          ...(calculationAttackAttributes.level === undefined
            ? {}
            : { sourceLevel: calculationAttackAttributes.level }),
          finalAttackValue,
          standardCalculation,
          ...(standardCalculation && baseScale !== undefined
            ? { skillMultiplierPercent: baseScale * 100 }
            : {}),
          ...(multiplierSourceMatches && calculation.attackScaleSourceKey !== undefined
            ? { skillMultiplierSourceKey: calculation.attackScaleSourceKey }
            : {}),
          calculationMultiplier,
          damageScaleMultiplier,
          ...damageScaleReceiptDetail(fixedDamage ? undefined : context.damageScales),
          canCritical,
          criticalRate: canCritical ? context.attackerAttributes.criticalRate : 0,
          criticalDamageIncrease: context.attackerAttributes.criticalDamageIncrease,
          criticalExpectationMultiplier,
          nonCriticalDamage,
          criticalDamage,
          expectedDamage,
          enemyDefense: context.defenderAttributes.defense,
          enemyResistancePercent: formulaInput.resistancePercent,
          ...(context.defenderAttributes.baseResistancePercent === undefined
            ? {}
            : { enemyBaseResistancePercent: context.defenderAttributes.baseResistancePercent }),
          damageTakenMultiplier: formulaInput.damageTakenMultiplier,
          weaknessDamageMultiplier: formulaInput.weaknessDamageMultiplier,
          shelterDamageMultiplier: formulaInput.shelterDamageMultiplier,
          directDamageMultiplier,
          ...(formulaInput.appliesIgniteDamageMultiplier ||
          formulaInput.appliesPhysicalInflictionDamageMultiplier
            ? {
                levelCoefficient:
                  damageResult.igniteMultiplier * damageResult.physicalInflictionMultiplier,
              }
            : {}),
          resistancePercentMultiplier,
        },
        target: this.dependencies.targetVitals,
        clock: this.dependencies.clock,
        receipt: this.dependencies.receipt,
        castId,
        stepKey: step.key,
        hitId,
        weaknessBreakStagger: marks?.weaknessBreakStagger,
        onWeaknessBreak: this.dependencies.emitWeaknessBreak,
        emitSourceEvent: this.dependencies.emitHealthSourceEvent,
        emitTargetEvent: this.dependencies.emitHealthTargetEvent,
        absorbDamage: this.dependencies.absorbHealthDamage,
      });

      // 原生主体 Apply 完成后、下一伤害单元前同步仍存活部位。使用公式最终值，
      // 不使用主体护盾吸收后的值或 actualDamage，也不再发布一次普通命中回执/事件。
      if (transfer?.isAlive()) {
        applyHealthDamageWithKillEvents(
          transfer.vitals,
          {
            sourceId: this.dependencies.sourceOperatorId,
            targetId: transfer.partId,
            damageType,
            tags,
            gameplayTags,
            result: damageResult,
            skillCastInfo: skillCastInfo ?? null,
            executingSkillId: this.dependencies.executingSkillId,
          },
          this.dependencies.emitHealthSourceEvent,
        );
      }

      this.#executePoise(step, operationContext, transfer?.poiseRatio);
      return true;
    } finally {
      context.dispose();
    }
  }

  #executeLifeDrain(
    step: DamageStep,
    operationContext: CombatOperationContext | undefined,
  ): boolean {
    const ports = this.dependencies.lifeDrain;
    if (ports === undefined || operationContext === undefined)
      throw new Error('life-drain damage requires entity and action context ports');
    if (!supportsLifeDrainCalculation(step.parameters))
      throw new Error('unsupported life-drain calculation or processors');
    const sourceId =
      step.parameters.attacker === 'actionOwner'
        ? operationContext.actionOwnerId
        : step.parameters.attacker === 'actionSource'
          ? operationContext.actionSourceId
          : this.dependencies.sourceOperatorId;
    if (sourceId === undefined) throw new Error('life-drain attacker has no action identity');
    const query =
      typeof step.parameters.target === 'object'
        ? step.parameters.target
        : step.parameters.target === 'actionInputTarget'
          ? { kind: 'inputTarget' as const }
          : { kind: 'fixed' as const, target: 'enemy' as const };
    const targets = this.#queryTargets(query, operationContext);
    const { skillCastInfo, skillType, castId } = this.#origin(operationContext);
    this.#emitBeforeDamageAction(step, operationContext, ports.emitPreparationEvent, sourceId);
    let succeeded = false;
    for (const target of targets) {
      const targetId = runtimeTargetEntityId(target);
      if (targetId !== undefined && this.dependencies.isTargetAlive?.(targetId) === false) continue;
      // 与普通伤害共用原生实体锁定边界：空间目标不进入计算，也不读取操作数。
      if (targetId === undefined || this.dependencies.targetExists?.(target) === false) continue;
      const vitals = ports.resolveVitals(targetId);
      ports.emitPreparationEvent('beforeCalculateDamage', {
        sourceId,
        partTransferInfo: resolveOperationPartTransferInfo(operationContext),
        damageType: 'lifeDrain',
        tags: step.parameters.tags ?? [],
        gameplayTags: step.parameters.gameplayTags ?? [],
      });
      const context = new PlayerDamageContext({
        sourceId,
        targetId,
        damageType: 'lifeDrain',
        targetHealthType: 'normal',
        tags: step.parameters.tags ?? [],
        gameplayTags: step.parameters.gameplayTags,
        skillCastId: skillCastInfo?.skillCastId,
        skillCastInfo: skillCastInfo ?? null,
        skillId: this.dependencies.skillId,
        skillType,
      });
      const calculation = this.#resolveCalculationResult(
        step,
        context,
        operationContext,
        () => {},
        undefined,
        attribute =>
          ports.readAttribute(
            step.parameters.calculation === 'attribute' &&
              step.parameters.attributeSource === 'target'
              ? targetId
              : sourceId,
            attribute,
          ),
      );
      context.setCalculationResult(calculation.value);
      const result = calculatePlayerActiveDamage(
        rawDamageFormulaInput('lifeDrain', context.resolveFinalAttackValue()),
      );
      if (operationContext.skillExecution !== undefined)
        operationContext.skillExecution.hasOutputDamageBattle = true;
      const { producedBy, marks, hitId } = this.#identifyHit(
        step,
        operationContext,
        context,
        castId,
      );
      executeHealthDamage({
        targetCanDie: this.dependencies.canTargetDie?.(targetId),
        producedBy,
        sourceId,
        targetId,
        damageType: 'lifeDrain',
        tags: context.tags ?? [],
        gameplayTags: context.gameplayTags,
        skillCastInfo: skillCastInfo ?? null,
        executingSkillId: this.dependencies.executingSkillId,
        result,
        target: vitals,
        clock: this.dependencies.clock,
        receipt: this.dependencies.receipt,
        stepKey: step.key,
        castId,
        hitId,
        detail: {
          ...operationContext.executingBuff,
          sourceActionId: this.dependencies.sourceActionId,
          baseDamage: calculation.value,
          finalAttackValue: context.value,
          nonCriticalDamage: result.value,
          criticalDamage: result.value,
          expectedDamage: result.value,
          canCritical: false,
          ...marks,
          ...(marks ? { hitCriticalOverride: null } : {}),
        },
        weaknessBreakStagger: marks?.weaknessBreakStagger,
        onWeaknessBreak: this.dependencies.emitWeaknessBreak,
        emitSourceEvent: ports.emitSourceEvent,
        emitTargetEvent: ports.emitTargetEvent,
        absorbDamage: (_type, value) => ports.absorbDamage(targetId, value),
      });
      succeeded = true;
    }
    return step.parameters.alwaysNext !== false || succeeded;
  }

  /** 只选择原生基础值计算分支；所有分支完成后仍共享同一伤害修正和最终公式。 */
  #resolveCalculationResult(
    step: DamageStep,
    context: PlayerDamageContext,
    operationContext: CombatOperationContext | undefined,
    recordAttribute: (side: DamageModifierSide, attribute: string) => void,
    snapshot: DamageCalculationSnapshot | undefined,
    readRawAttribute?: (attribute: string) => number,
  ): {
    readonly value: number;
    readonly attackScale?: number;
    readonly skillSettingFactor?: ArtsIntensityFactor;
    readonly attackScaleSourceKey?: string;
    readonly attackScaleCalculation?: ActionValueCalculation;
  } {
    if (step.parameters.calculation === 'definite') {
      if (step.parameters.calculationValue === undefined)
        throw new Error('definite damage requires calculationValue');
      const value = this.#resolveActionValue(
        step.parameters.calculationValue,
        operationContext,
        'definite damage value',
      );
      const scale =
        step.parameters.calculationValueScale === undefined
          ? 1
          : Math.fround(
              this.#resolveActionValue(
                step.parameters.calculationValueScale,
                operationContext,
                'definite damage scale',
              ),
            );
      return { value: value * scale };
    }
    if (step.parameters.takeAttackSnapshot === true) {
      if (snapshot === undefined) throw new Error('attack snapshot was not prepared');
      return {
        value: snapshot.baseValue,
        attackScale: snapshot.attackScale,
        attackScaleSourceKey: snapshot.attackScaleSourceKey,
        attackScaleCalculation: snapshot.attackScaleCalculation,
        skillSettingFactor: snapshot.skillSettingFactor,
      };
    }
    const skillSettingFactor =
      operationContext === undefined
        ? undefined
        : resolveSkillSettingFactor(step.parameters.attackScale, operationContext.blackboard);
    const attackScale = this.#resolveActionValue(
      step.parameters.attackScale,
      operationContext,
      'dynamic damage scale',
    );
    const attackScaleSourceKey = valueInputBlackboardKey(step.parameters.attackScale);
    const attackScaleCalculation =
      attackScaleSourceKey === undefined
        ? undefined
        : operationContext?.blackboard.getValueCalculation(attackScaleSourceKey);
    if (step.parameters.calculation === 'attribute') {
      const attributeValue =
        readRawAttribute === undefined
          ? (step.parameters.attributeSource === 'target'
              ? context.defenderAttributes
              : context.attackerAttributes
            ).calculationAttributeValue
          : readRawAttribute(step.parameters.calculationAttribute ?? '');
      if (attributeValue === undefined) {
        throw new Error(
          `damage calculation attribute '${step.parameters.calculationAttribute ?? ''}' is missing`,
        );
      }
      const addition = this.#resolveActionValue(
        step.parameters.calculationAddition ?? 0,
        operationContext,
        'dynamic damage calculation addition',
      );
      if (step.parameters.calculationAttribute !== undefined)
        recordAttribute(
          step.parameters.attributeSource === 'target' ? 'defender' : 'attacker',
          step.parameters.calculationAttribute,
        );
      return { value: attributeValue * attackScale + addition, attackScale };
    }
    if (readRawAttribute !== undefined)
      return { value: readRawAttribute('Atk') * attackScale, attackScale };
    for (const attribute of attackReceiptAttributes(context.attackerAttributes.attackDetail))
      recordAttribute('attacker', attribute);
    if (step.parameters.calculation !== 'breakingAttack') {
      return {
        value: context.attackerAttributes.attack * attackScale,
        attackScale,
        skillSettingFactor,
        attackScaleSourceKey,
        attackScaleCalculation,
      };
    }
    return {
      value: calculateBreakingAttackValue({
        attack: context.attackerAttributes.attack,
        targetDamageTakenMultiplier: context.defenderAttributes.breakingAttackDamageTakenMultiplier,
        calculationMultiplier: step.parameters.calculationMultiplier ?? 1,
        attackScale,
      }),
      attackScale,
    };
  }

  #queryTargets(
    query: CompiledTargetQuery,
    context: CombatOperationContext,
  ): readonly RuntimeTargetRef[] {
    const targets =
      resolveDirectActionTargets(query, context, this.dependencies.sourceOperatorId) ??
      this.dependencies.queryTargets?.(query, context);
    if (targets === undefined) throw new Error('damage requires a target query port');
    return targets;
  }

  #resolveDamageTarget(
    step: DamageOperation,
    context: CombatOperationContext | undefined,
  ): RuntimeTargetRef | undefined {
    if (step.parameters.target === 'enemy') {
      if (context && this.dependencies.queryTargets)
        return this.#queryTargets({ kind: 'fixed', target: 'enemy' }, context)[0];
      return this.dependencies.resolveDefaultDamageTarget
        ? this.dependencies.resolveDefaultDamageTarget()
        : runtimeTargetFromEntityId(this.dependencies.targetId);
    }
    const target =
      step.parameters.target === undefined
        ? this.dependencies.resolveDefaultDamageTarget === undefined
          ? runtimeTargetFromEntityId(this.dependencies.targetId)
          : this.dependencies.resolveDefaultDamageTarget()
        : context?.actionInputTargets?.[0];
    if (target === undefined && step.parameters.target !== undefined)
      throw new Error('damage requires a current target');
    return target;
  }

  #executePoise(
    step: DamageOperation,
    context: CombatOperationContext | undefined,
    transferRatio?: number,
  ): void {
    const value = step.kind === 'dealStagger' ? step.parameters.value : step.parameters.stagger;
    if (value === undefined) return;
    if (
      step.kind === 'dealDamage' &&
      step.parameters.staggerOnlyWhenCasterControlled &&
      !this.dependencies.isSourceControlled?.()
    )
      return;
    const scale =
      step.kind === 'dealStagger'
        ? step.parameters.valueMultiplier
        : step.parameters.staggerMultiplier;
    const amount = this.#resolveActionValue(value, context, 'dynamic stagger value');
    const calculationValue =
      scale === undefined
        ? amount
        : amount *
          Math.fround(this.#resolveActionValue(scale, context, 'dynamic stagger multiplier'));
    const multipliers = this.dependencies.resolvePoiseMultipliers(step);
    const poiseContext = new PoiseCalculationContext(
      this.dependencies.sourceOperatorId,
      this.dependencies.targetId,
      step.parameters.tags ?? [],
      multipliers.output,
      multipliers.taken,
      multipliers.attributes,
    );
    for (const timing of ['beforeCalculation', 'afterCalculation'] as const) {
      this.dependencies.applyPoiseModifiers?.(timing, 'attacker', poiseContext);
      this.dependencies.applyPoiseModifiers?.(timing, 'defender', poiseContext);
    }
    executePoiseDamage({
      sourceId: this.dependencies.sourceOperatorId,
      targetId: this.dependencies.targetId,
      target: this.dependencies.targetVitals,
      calculationValue,
      ...(transferRatio === undefined ? {} : { partTransferMultiplier: transferRatio }),
      outputMultiplier: poiseContext.outputMultiplier,
      takenMultiplier: poiseContext.takenMultiplier,
      ignorePoiseImmune: multipliers.ignorePoiseImmune,
      clock: this.dependencies.clock,
      receipt: this.dependencies.receipt,
      emitSourceEvent: this.dependencies.emitPoiseSourceEvent,
      emitTargetEvent: this.dependencies.emitPoiseTargetEvent,
      beforePoiseZero: this.dependencies.beforePoiseZero,
    });
  }

  #resolveActionValue(
    value: number | CompiledValueInput,
    operationContext: CombatOperationContext | undefined,
    missingContextMessage: string,
  ): number {
    if (typeof value === 'number') return value;
    if (operationContext === undefined)
      throw new Error(`${missingContextMessage} requires an action blackboard`);
    return resolveActionValueOperand(value, operationContext.blackboard);
  }
}

/** 技艺强度已单列显示时，只追溯技能表原值，不把强化后的倍率冒充基础倍率。 */
function skillSettingBaseCalculation(
  calculation: ActionValueCalculation,
  baseScale: number,
): ActionValueCalculation | undefined {
  if (
    calculation.sourceKind === 'skillSetting' &&
    Math.abs(calculation.left - baseScale) <= 0.00001 * Math.max(1, Math.abs(baseScale))
  ) {
    return {
      operation: 'multiply',
      left: baseScale,
      right: 1,
      result: baseScale,
      sourceKind: 'skillSetting',
      sourceColumn: calculation.sourceColumn,
    };
  }
  return (
    (calculation.leftCalculation === undefined
      ? undefined
      : skillSettingBaseCalculation(calculation.leftCalculation, baseScale)) ??
    (calculation.rightCalculation === undefined
      ? undefined
      : skillSettingBaseCalculation(calculation.rightCalculation, baseScale))
  );
}
