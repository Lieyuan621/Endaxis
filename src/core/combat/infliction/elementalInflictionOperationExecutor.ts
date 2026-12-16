import type { OperationFor, ResolvedCombatStepForKind } from '../../compiler/combatProgram';

import {
  firstRuntimeEntityTarget,
  runtimeTargetEntityId,
  type RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';

import { operationProducer } from '../receipt/combatObjectIdentity';
import type { CombatObjectRef, CombatReceiptSink } from '../receipt/combatReceipt';
import type { QueryCombatTargets, CombatOperationContext } from '../skills/skillRuntime';
import type { CombatSkillCastInfo } from '../state/foundationState';
import type { CombatClock } from '../time/combatClock';
import {
  resolveElementalInfliction,
  type ElementalInflictionOperation,
  type ElementalInflictionOutcomeKind,
  type ExistingElementalAttachment,
} from './elementalInfliction';
import type { ElementalInflictionBuffIdentity } from './elementalInflictionBuffAdapter';

type InflictionStep = ResolvedCombatStepForKind<'applyElementalInfliction'>;

export const ELEMENTAL_INFLICTION_EVENTS = [
  'beforeOutputInfliction',
  'beforeTakeInfliction',
  'afterOutputInfliction',
  'afterTakeInfliction',
] as const;
/** 元素附着执行阶段向来源方和目标方发布的事件。 */
export type ElementalInflictionEvent = (typeof ELEMENTAL_INFLICTION_EVENTS)[number];

/** 同一次元素附着事件中保持不变的来源、目标和技能信息。 */
export interface ElementalInflictionEventPayload {
  readonly sourceId: string;
  readonly targetId: string;
  readonly skillId: string;
  readonly element: InflictionStep['parameters']['element'];
  readonly isExtra: boolean;
  /** undefined 表示生产端尚未提供来源；null 表示已确认本事件没有来源技能。 */
  readonly skillCastInfo?: CombatSkillCastInfo | null;
}

/** 元素附着执行节点所需的状态读写、事件、回执和后继执行端口。 */
export interface ElementalInflictionOperationDependencies {
  readonly queryTargets?: QueryCombatTargets;
  readonly resolveDefaultTarget?: () => RuntimeTargetRef | undefined;
  readonly resolveInflictionTarget?: (target: RuntimeTargetRef) => RuntimeTargetRef;
  readonly sourceOperatorId: string;
  /** 存档中的技能释放身份；附着回执凭它与具体施放对应。单元测试程序可能缺失。 */
  readonly castId?: string;
  readonly targetId: string;
  readonly hasEnemy: (id: string) => boolean;
  readonly skillId: string;
  readonly clock: CombatClock;
  readonly receipt: CombatReceiptSink;
  readonly getExistingAttachment: (
    sourceId: string,
    targetId: string,
  ) => ExistingElementalAttachment | null;
  readonly applyOperation: (
    operation: ElementalInflictionOperation,
    skillCastInfo: CombatSkillCastInfo | undefined,
    producedBy: CombatObjectRef | undefined,
    sourceId: string,
    targetId: string,
  ) => ElementalInflictionBuffIdentity | void;
  readonly triggerSpellBurst?: (payload: {
    readonly targetId: string;
    readonly burstType: 'Fire' | 'Pulse' | 'Cryst' | 'Natural';
    readonly sourceId: string;
    readonly skillCastInfo?: CombatSkillCastInfo;
  }) => void;
  readonly emitSourceEvent: (
    event: ElementalInflictionEvent,
    payload: ElementalInflictionEventPayload,
  ) => void;
  readonly emitTargetEvent: (
    event: ElementalInflictionEvent,
    payload: ElementalInflictionEventPayload,
  ) => void;
}

/** 在目标解析后、后续命中步骤前执行一次附着。 */
/**
 * 元素附着步骤与目标 Buff 容器、关卡事件之间的装配点。
 * 必须在操作序列给定的位置同步执行，不能由投影层根据伤害结果事后补算。
 */
export class ElementalInflictionOperationExecutor {
  constructor(readonly dependencies: ElementalInflictionOperationDependencies) {}

  execute(step: OperationFor<'infliction'>, context?: CombatOperationContext): boolean {
    if (step.kind === 'triggerSpellBurst') {
      if (this.dependencies.triggerSpellBurst === undefined)
        throw new Error(`spell burst '${step.parameters.burstType}' has no runtime port`);
      this.dependencies.triggerSpellBurst({
        targetId: context?.buffOwnerId ?? this.dependencies.targetId,
        burstType: step.parameters.burstType,
        sourceId: context?.buffSourceId ?? this.dependencies.sourceOperatorId,
        ...(context?.skillCastInfo === undefined ? {} : { skillCastInfo: context.skillCastInfo }),
      });
      return true;
    }
    let sourceId = this.dependencies.sourceOperatorId;
    if (step.parameters.source !== undefined) {
      if (!context || !this.dependencies.queryTargets)
        throw new Error('elemental infliction source requires target bindings');
      const source = firstRuntimeEntityTarget(
        this.dependencies.queryTargets(step.parameters.source, context),
      );
      // 原生来源为空返回成功，并且不继续读取目标。
      if (source === undefined) return true;
      sourceId = runtimeTargetEntityId(source);
    }
    const { target } = step.parameters;
    if (target === 'buffOwner') {
      const ownerId = context?.buffOwnerId;
      if (ownerId === undefined)
        throw new Error("elemental infliction target 'buffOwner' requires a Buff lifecycle owner");
      return this.#apply(step, context, sourceId, ownerId);
    }
    const { queryTargets, resolveDefaultTarget, resolveInflictionTarget, targetId } =
      this.dependencies;
    let targets: readonly RuntimeTargetRef[];
    if (typeof target === 'object') {
      if (!context || !queryTargets)
        throw new Error('elemental infliction target requires target bindings');
      targets = queryTargets(target, context);
    } else if (resolveDefaultTarget) {
      const selected = resolveDefaultTarget();
      if (!selected) return true;
      targets = [selected];
    } else return this.#apply(step, context, sourceId, targetId);
    // 两个部位可以指向同一主体，原生仍按查询顺序施加两次附着。
    for (const candidate of targets) {
      if (candidate.kind === 'spatialPoint') continue;
      const routed = resolveInflictionTarget?.(candidate) ?? candidate;
      if (routed.kind !== 'enemy')
        throw new Error('elemental infliction target is not the bound enemy');
      this.#apply(step, context, sourceId, routed.enemyId);
    }
    return true;
  }
  #apply(
    step: InflictionStep,
    context: CombatOperationContext | undefined,
    sourceId: string,
    targetId: string,
  ): boolean {
    if (!this.dependencies.hasEnemy(targetId))
      throw new Error(`elemental infliction target '${targetId}' is not the bound enemy`);
    const payload: ElementalInflictionEventPayload = {
      sourceId,
      targetId,
      skillId: this.dependencies.skillId,
      element: step.parameters.element,
      isExtra: step.parameters.isExtra,
      ...(context?.skillCastInfo === undefined ? {} : { skillCastInfo: context.skillCastInfo }),
    };
    this.dependencies.emitSourceEvent('beforeOutputInfliction', payload);
    this.dependencies.emitTargetEvent('beforeTakeInfliction', payload);
    const existing = this.dependencies.getExistingAttachment(sourceId, targetId);
    const operations = resolveElementalInfliction(
      step.parameters.element,
      existing,
      step.parameters.inverseReaction,
    );
    const producedBy = operationProducer(context, {
      ownerId: sourceId,
      actionId: this.dependencies.castId ?? this.dependencies.skillId,
    });
    let consumedInstance: ElementalInflictionBuffIdentity | void = undefined;
    let outputInstance: ElementalInflictionBuffIdentity | void = undefined;
    for (const operation of operations) {
      const instance = this.dependencies.applyOperation(
        operation,
        context?.skillCastInfo,
        producedBy,
        sourceId,
        targetId,
      );
      if (operation.kind === 'consumeAttachment') consumedInstance = instance;
      if (operation.kind === 'createCompoundStatus') outputInstance = instance;
    }
    if (consumedInstance && outputInstance) {
      this.dependencies.receipt.record({
        frame: this.dependencies.clock.frame,
        time: this.dependencies.clock.time,
        event: 'ElementalAttachmentConverted',
        ...(producedBy === undefined ? {} : { producedBy }),
        sourceId,
        targetId,
        data: {
          consumedBuffId: consumedInstance.buffId,
          consumedInstanceId: consumedInstance.instanceId,
          outputBuffId: outputInstance.buffId,
          outputInstanceId: outputInstance.instanceId,
          incomingElement: step.parameters.element,
          consumedLayers: existing?.layers ?? 0,
          ...(this.dependencies.castId === undefined ? {} : { castId: this.dependencies.castId }),
        },
      });
    }
    this.dependencies.emitSourceEvent('afterOutputInfliction', payload);
    this.dependencies.emitTargetEvent('afterTakeInfliction', payload);
    const current = this.dependencies.getExistingAttachment(sourceId, targetId);
    const compound = operations.find(operation => operation.kind === 'createCompoundStatus');
    const outcomeKind: ElementalInflictionOutcomeKind = operations.some(
      operation => operation.kind === 'triggerBurst',
    )
      ? 'burst'
      : compound === undefined
        ? 'attachmentOnly'
        : 'compoundStatus';
    this.dependencies.receipt.record({
      frame: this.dependencies.clock.frame,
      time: this.dependencies.clock.time,
      event: 'ElementalInflictionApplied',
      sourceId,
      targetId,
      data: {
        skillId: this.dependencies.skillId,
        ...(this.dependencies.castId === undefined ? {} : { castId: this.dependencies.castId }),
        requestedElement: step.parameters.element,
        isExtra: payload.isExtra,
        previousElement: existing?.element ?? null,
        previousLayers: existing?.layers ?? 0,
        currentElement: current?.element ?? null,
        currentLayers: current?.layers ?? 0,
        outcomeKind,
        ...(compound === undefined
          ? {}
          : {
              consumedElement: compound.consumedElement,
              consumedLayers: compound.consumedLayers,
            }),
        operationKinds: operations.map(operation => operation.kind).join(','),
      },
    });
    return true;
  }
}
