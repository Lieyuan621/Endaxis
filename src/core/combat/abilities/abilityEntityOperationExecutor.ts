import type { OperationStepData } from '../state/actionState';
import { requireOperationState } from '../actions/operationStepData';
import type { ConditionFor } from '../actions/combatOperationDispatch';
import type {
  OperationFor,
  CompiledAbilityEntityChildSkillProgram,
  ResolvedAbilityEntityDefinition,
} from '../../compiler/combatProgram';
import type {
  CombatSkillCastInfo,
  ActionValueCalculation,
  PostSkillCastRequest,
} from '../state/foundationState';
import {
  firstRuntimeEntityTarget,
  runtimeTargetEntityId,
  runtimeTargetFromEntityId,
} from '../../game-data/logicalAbilityEntity';
import type { TargetContextOperationExecutor } from './targetContextOperationExecutor';
import { valueInputBlackboardKey } from '../../compiler/compiledGraphData.ts';

import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import { ActionBlackboard, resolveActionValueOperand } from '../actions/actionBlackboard';
import { compareCombatNumbers } from '../../math/combatNumbers.ts';
import type {
  LogicalAbilityEntityRuntime,
  LogicalAbilityEntitySpawnRequest,
} from './logicalAbilityEntityRuntime';
import type {
  CombatOperationContext,
  CombatOperationExecutor,
  LaunchProjectile,
} from '../skills/skillRuntime';
import { AbilityEntityChildSkillRuntime } from './abilityEntityChildSkillRuntime';
import type { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import type { CallbackSkillHostFactory } from './callbackSkillHost';
import { CallbackSkillPrograms } from './callbackSkillPrograms';
import { ProgramIndex } from '../runtime/programIndex';
import { operationProducer } from '../receipt/combatObjectIdentity';

export interface AbilityEntityRuntimeDependencies {
  readonly resolveOperations: (
    program: CompiledAbilityEntityChildSkillProgram,
    origin: CombatSkillCastInfo | undefined,
    entityId: string,
  ) => CombatOperationExecutor;
  readonly semanticEvents?: CombatSemanticEventRuntime;
  readonly launchProjectile?: LaunchProjectile;
  readonly finishProjectile?: (target: RuntimeTargetRef) => boolean;
  readonly createCallbackSkillHost?: CallbackSkillHostFactory;
  readonly installPassiveSkills?: (
    entity: RuntimeTargetRef,
    definition: ResolvedAbilityEntityDefinition,
  ) => void;
  readonly prepareSoul?: (
    target: RuntimeTargetRef,
    definition: NonNullable<ResolvedAbilityEntityDefinition['soul']>,
  ) => NonNullable<LogicalAbilityEntitySpawnRequest['soul']>;
  readonly initializeSoul?: (
    entity: RuntimeTargetRef,
    definition: ResolvedAbilityEntityDefinition,
  ) => void;
  readonly programs?: CallbackSkillPrograms;
}

/** 将能力实体 DSL 步骤接到本场战斗唯一的逻辑实例目录。 */
export class AbilityEntityOperationExecutor {
  readonly #operatorId: string;
  readonly #entities: LogicalAbilityEntityRuntime;
  readonly #targets: Pick<TargetContextOperationExecutor, 'queryTargets'> &
    Partial<Pick<TargetContextOperationExecutor, 'filterTargetsByTags'>>;
  readonly #childRuntimeDependencies?: AbilityEntityRuntimeDependencies;
  readonly #resolveDefinition?: (
    abilityEntityId: string,
  ) => ResolvedAbilityEntityDefinition | undefined;
  readonly #childSkillPrograms: CallbackSkillPrograms;

  constructor(
    operatorId: string,
    entities: LogicalAbilityEntityRuntime,
    targets: Pick<TargetContextOperationExecutor, 'queryTargets'> &
      Partial<Pick<TargetContextOperationExecutor, 'filterTargetsByTags'>>,
    childRuntimeDependencies?: AbilityEntityRuntimeDependencies,
    resolveDefinition?: (abilityEntityId: string) => ResolvedAbilityEntityDefinition | undefined,
    readonly definitions = new ProgramIndex<ResolvedAbilityEntityDefinition>(
      'ability entity definition',
    ),
  ) {
    this.#operatorId = operatorId;
    this.#entities = entities;
    this.#targets = targets;
    this.#childRuntimeDependencies = childRuntimeDependencies;
    this.#resolveDefinition = resolveDefinition;
    this.#childSkillPrograms = childRuntimeDependencies?.programs ?? new CallbackSkillPrograms();
  }

  /** CastSkill 登记实体自己的技能并写公共请求槽，不在动作执行栈内启动技能。 */
  requestSkillCast(
    entity: RuntimeTargetRef,
    request: Omit<PostSkillCastRequest, 'skillId'> & { readonly nativeSkillId: string },
    context: CombatOperationContext,
  ): void {
    const program = this.#requireChildSkill(entity, request.nativeSkillId);
    this.#entities.ensureChildSkill(entity, program.skillId, (owner, blackboard) =>
      this.#createChildRuntime(program, owner, blackboard, context, false),
    );
    const { nativeSkillId: _, ...input } = request;
    this.#entities.childSkillHosts(entity).ability.requestPostSkillCast({
      ...input,
      skillId: program.skillId,
      resolveSkillSlot: false,
    });
  }

  execute(
    step: OperationFor<'abilityEntities'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'findOwnerSpawnedAbilityEntities') {
      if (context?.targetContext === undefined) {
        throw new Error('AbilityEntity query requires a combat target context');
      }
      const owner = firstRuntimeEntityTarget(
        this.#targets.queryTargets(step.parameters.owner, context),
      );
      if (owner === undefined) return false;
      const sourceSkillCastId = step.parameters.sameSourceSkillCast
        ? context.skillCastInfo?.skillCastId
        : undefined;
      if (step.parameters.sameSourceSkillCast && sourceSkillCastId === undefined)
        throw new Error('AbilityEntity same-cast query requires inherited skill-cast info');
      let targets =
        step.parameters.objectType === 'none'
          ? []
          : this.#entities.findOwnerSpawned({
              ownerId: runtimeTargetEntityId(owner)!,
              ...(sourceSkillCastId === undefined ? {} : { sourceSkillCastId }),
            });
      if (step.parameters.tagFilters?.length) {
        if (!this.#targets.filterTargetsByTags)
          throw new Error('AbilityEntity query requires tag filtering');
        targets = this.#targets.filterTargetsByTags(targets, step.parameters.tagFilters);
      }

      const circularOrder = step.parameters.circularOrder;
      if (circularOrder !== undefined) {
        if (targets.length !== circularOrder.desiredCount) {
          targets = [];
        } else {
          const indexed = new Array<RuntimeTargetRef | undefined>(targets.length);
          let valid = true;
          for (const target of targets) {
            const index = this.#entities
              .entityBlackboard(target)
              .getNumber(circularOrder.indexBlackboardKey);
            if (
              index === undefined ||
              !Number.isInteger(index) ||
              index < 0 ||
              index >= targets.length ||
              indexed[index] !== undefined
            ) {
              valid = false;
              break;
            }
            indexed[index] = target;
          }
          if (valid) {
            // 所有实例在零空间模型中共点；原生最近槽位回退的首个稳定起点为索引 0。
            const direction = circularOrder.reverseFlag < 0 ? 1 : -1;
            targets = indexed.map((_, offset) => {
              const index = (direction * offset + indexed.length) % indexed.length;
              return indexed[index]!;
            });
          }
        }
      }
      if (step.parameters.maxTargets !== undefined) {
        targets = targets.slice(0, step.parameters.maxTargets);
      }
      context.targetContext.set(step.parameters.saveToContextKey, targets);
      return true;
    }
    if (step.kind === 'setAbilityEntityRemainingDuration') {
      if (!context) throw new Error('AbilityEntity duration assignment requires an action context');
      const target = firstRuntimeEntityTarget(
        this.#targets.queryTargets(step.parameters.target, context),
      );
      // 原生 _ApplyDurationToTarget 先检查目标及实体控制器，之后才读取数值。
      // 单目标模式不能越过首个非能力实体，继续寻找其他可赋值目标。
      if (target?.kind !== 'abilityEntity') return true;
      this.#entities.setRemainingDuration(
        target,
        resolveActionValueOperand(step.parameters.value, context.blackboard),
      );
      return true;
    }
    if (step.kind === 'setAbilityEntityTarget') {
      if (!context) throw new Error('AbilityEntity target assignment requires an action context');
      const owner =
        context.actionOwnerId === undefined
          ? undefined
          : runtimeTargetFromEntityId(context.actionOwnerId);
      if (owner?.kind !== 'abilityEntity' || !this.#entities.isActive(owner)) return false;
      this.#entities.setTargets(
        owner,
        this.#targets.queryTargets(step.parameters.targets, context),
      );
      return true;
    }
    if (step.kind === 'finishOwner') {
      if (!context) throw new Error('FinishOwner requires an action context');
      const targets = [...this.#targets.queryTargets(step.parameters.targets, context)];
      for (const target of targets) {
        if (this.#childRuntimeDependencies?.finishProjectile?.(target)) continue;
        if (target.kind !== 'abilityEntity')
          throw new Error('FinishOwner currently requires an ability entity target');
        if (this.#entities.isActive(target)) this.#entities.kill(target, 'explicit');
      }
      return true;
    }
    if (step.kind === 'startCurrentAbilityEntityChildSkillById') {
      if (context?.currentTarget === undefined) {
        throw new Error('AbilityEntity child skill start requires a current Context target');
      }
      const childSkill = this.#requireChildSkill(
        context.currentTarget,
        step.parameters.childSkillId,
      );
      this.#entities.startChildSkill(
        context.currentTarget,
        childSkill.skillId,
        (entity, entityBlackboard) =>
          this.#createChildRuntime(childSkill, entity, entityBlackboard, context),
      );
      return true;
    }
    if (context === undefined) {
      throw new Error('spawnAbilityEntity requires a combat operation context');
    }
    const parameters = step.parameters;
    const owned = parameters.finishByAction
      ? requireOperationState(data, step.kind).entities
      : undefined;
    const inheritSourceSkillCastInfo = parameters.inheritSourceSkillCastInfo !== false;
    const definition =
      parameters.definition ?? this.#resolveDefinition?.(parameters.abilityEntityId);
    if (definition === undefined) {
      throw new Error(`AbilityEntity definition '${parameters.abilityEntityId}' does not exist`);
    }
    const bornTargets = [...this.#targets.queryTargets(parameters.bornAt, context)];
    const explicitAssignments = Object.fromEntries(
      Object.entries(parameters.blackboardAssignments ?? {}).map(([key, operand]) => [
        key,
        resolveActionValueOperand(operand, context.blackboard),
      ]),
    );
    const stringAssignments = parameters.stringBlackboardAssignments ?? {};
    const inheritedValues = parameters.inheritActionBlackboard ? context.blackboard.snapshot() : {};
    const assignments = {
      ...inheritedValues,
      ...explicitAssignments,
      ...stringAssignments,
    };
    const valueCalculations: Record<string, ActionValueCalculation> = {};
    for (const [key, value] of Object.entries(inheritedValues)) {
      if (Object.hasOwn(explicitAssignments, key) || Object.hasOwn(stringAssignments, key))
        continue;
      const calculation = context.blackboard.getValueCalculation(key);
      if (typeof value === 'number' && calculation?.result === value)
        valueCalculations[key] = calculation;
    }
    for (const [key, operand] of Object.entries(parameters.blackboardAssignments ?? {})) {
      if (Object.hasOwn(stringAssignments, key)) continue;
      const sourceKey = valueInputBlackboardKey(operand);
      const value = explicitAssignments[key];
      const calculation =
        sourceKey === undefined ? undefined : context.blackboard.getValueCalculation(sourceKey);
      if (typeof value === 'number' && calculation?.result === value)
        valueCalculations[key] = calculation;
    }
    const resolveDefinitionNumber = (
      value: number | { readonly blackboardKey: string; readonly fallback: number },
    ): number => {
      if (typeof value === 'number') return value;
      const assigned = assignments[value.blackboardKey];
      return typeof assigned === 'number' ? assigned : value.fallback;
    };
    const casterSource: RuntimeTargetRef = { kind: 'operator', operatorId: this.#operatorId };
    const currentAbilityEntitySource =
      context.actionOwnerAbilityEntity ??
      (context.currentTarget?.kind === 'abilityEntity' ? context.currentTarget : undefined);
    if (parameters.source === 'currentAbilityEntity' && currentAbilityEntitySource === undefined) {
      throw new Error('spawnAbilityEntity requires its current AbilityEntity source');
    }
    // 来源身份同时决定直接父子查询和死亡联动，不能用归属干员替代。
    const source =
      parameters.source === 'currentAbilityEntity' ? currentAbilityEntitySource! : casterSource;
    const childSkill = this.#resolveSpawnChildSkill(definition, parameters.childSkillId);
    if (childSkill !== undefined && this.#childRuntimeDependencies === undefined) {
      throw new Error('spawnAbilityEntity child skill runtime is not configured');
    }
    const resolveTargets = (): readonly RuntimeTargetRef[] =>
      parameters.target === undefined
        ? []
        : typeof parameters.target === 'object'
          ? this.#targets.queryTargets(parameters.target, context)
          : parameters.target === 'enemy'
            ? this.#targets.queryTargets({ kind: 'battleMainTarget' }, context)
            : parameters.target === 'actionInputTarget'
              ? (context.actionInputTargets ?? [])
              : parameters.target === 'currentAbilityEntity'
                ? context.currentTarget
                  ? [context.currentTarget]
                  : []
                : [casterSource];
    if (parameters.target === 'currentAbilityEntity' && context.currentTarget === undefined) {
      throw new Error('spawnAbilityEntity currentAbilityEntity target requires a current target');
    }
    const overrideDurationSeconds =
      parameters.overrideDurationSeconds === undefined
        ? undefined
        : resolveActionValueOperand(parameters.overrideDurationSeconds, context.blackboard);
    const spawnedTargets: RuntimeTargetRef[] = [];
    // 出生目标在执行开始时确定；子技能修改同名目标组不改变本次遍历。
    for (let bornIndex = 0; bornIndex < bornTargets.length; bornIndex++) {
      const resolvedSource =
        typeof parameters.source === 'object'
          ? firstRuntimeEntityTarget(this.#targets.queryTargets(parameters.source, context))
          : source;
      if (resolvedSource === undefined)
        throw new Error('spawnAbilityEntity requires a valid source ability system');
      const targets = resolveTargets();
      const target = targets[0];
      let soul: LogicalAbilityEntitySpawnRequest['soul'];
      if (definition.soul !== undefined) {
        if (target === undefined) throw new Error('Soul spawn requires an explicit target');
        if (
          !this.#childRuntimeDependencies?.prepareSoul ||
          !this.#childRuntimeDependencies.initializeSoul
        )
          throw new Error('Soul spawn requires ability-system initialization');
        soul = this.#childRuntimeDependencies.prepareSoul(target, definition.soul);
      }
      const entity = this.#entities.spawn({
        ...(soul === undefined ? {} : { soul }),
        initialize: entity => {
          if (definition.soul !== undefined)
            this.#childRuntimeDependencies!.initializeSoul!(entity, definition);
          else this.#childRuntimeDependencies?.installPassiveSkills?.(entity, definition);
        },
        definitionProgramId: this.definitions.register(definition),
        producedBy: operationProducer(context),
        ...(!inheritSourceSkillCastInfo
          ? { skillCastInfo: null }
          : context.skillCastInfo === undefined
            ? {}
            : { skillCastInfo: context.skillCastInfo }),
        abilityEntityId: parameters.abilityEntityId,
        definition: {
          ...(definition.bornTags === undefined ? {} : { bornTags: definition.bornTags }),
          ...(definition.faction === undefined ? {} : { faction: definition.faction }),
          ...(definition.blackboard === undefined ? {} : { blackboard: definition.blackboard }),
          lifetime:
            definition.lifetime.kind === 'infinite'
              ? definition.lifetime
              : {
                  kind: 'limited',
                  durationSeconds: resolveDefinitionNumber(definition.lifetime.durationSeconds),
                },
          ...(definition.deathReleaseDelaySeconds === undefined
            ? {}
            : { deathReleaseDelaySeconds: definition.deathReleaseDelaySeconds }),
          ...(definition.maxStackingCount === undefined
            ? {}
            : { maxStackingCount: resolveDefinitionNumber(definition.maxStackingCount) }),
          ...(childSkill === undefined ? {} : { childSkill: { skillId: childSkill.skillId } }),
        },
        ownerId: this.#operatorId,
        source: resolvedSource,
        ...(!inheritSourceSkillCastInfo || context.skillCastInfo === undefined
          ? {}
          : { sourceSkillCastId: context.skillCastInfo.skillCastId }),
        ...(target === undefined ? {} : { target }),
        targets,
        allowMultiInputTarget: parameters.allowMultiInputTarget ?? false,
        ...(overrideDurationSeconds === undefined ? {} : { overrideDurationSeconds }),
        dieWhenSourceDies: parameters.dieWhenSourceDies,
        dieWhenTargetDies: parameters.dieWhenTargetDies,
        ...(Object.keys(assignments).length === 0 ? {} : { blackboardAssignments: assignments }),
        ...(Object.keys(valueCalculations).length === 0
          ? {}
          : { blackboardValueCalculations: valueCalculations }),
        ...(childSkill === undefined
          ? {}
          : {
              createChildRuntime: (entity, entityBlackboard) =>
                this.#createChildRuntime(
                  childSkill,
                  entity,
                  entityBlackboard,
                  context,
                  inheritSourceSkillCastInfo,
                ),
            }),
      });
      if (parameters.saveToContextKey !== undefined) spawnedTargets.push(entity);
      owned?.push(entity);
    }
    if (parameters.saveToContextKey !== undefined) {
      if (context.targetContext === undefined)
        throw new Error('spawnAbilityEntity context output requires a target context');
      context.targetContext.set(parameters.saveToContextKey, spawnedTargets);
    }
    return true;
  }

  #requireChildSkill(
    entity: RuntimeTargetRef,
    skillId: string,
  ): CompiledAbilityEntityChildSkillProgram {
    // 施法者和创建者可能使用不同等级的同名定义。独立创建且未登记程序的实体才按名称查找。
    const { definitionProgramId, abilityEntityId } = this.#entities.read(entity);
    const definition =
      definitionProgramId === undefined
        ? this.#resolveDefinition?.(abilityEntityId)
        : this.definitions.resolve(definitionProgramId);
    if (!definition)
      throw new Error(`AbilityEntity definition '${abilityEntityId}' does not exist`);
    const program = this.#resolveSpawnChildSkill(definition, skillId);
    if (!program) throw new Error(`AbilityEntity child skill '${skillId}' does not exist`);
    return program;
  }

  #resolveSpawnChildSkill(
    definition: ResolvedAbilityEntityDefinition,
    requestedSkillId: string | undefined,
  ): CompiledAbilityEntityChildSkillProgram | undefined {
    if (requestedSkillId !== undefined) {
      if (definition.childSkill?.skillId === requestedSkillId) return definition.childSkill;
      const selected = definition.childSkills?.[requestedSkillId];
      if (selected !== undefined) return selected;
      // 原生 OnSpawn 的 TryCastSkill 失败不撤销实体出生，也不选择其他子技能。
      return undefined;
    }
    // childSkills 是可按 ID 调用的技能集合，不从集合中推断出生技能。
    return definition.childSkill;
  }

  end(
    step: OperationFor<'abilityEntities'>,
    _context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind !== 'spawnAbilityEntity' || !step.parameters.finishByAction) return;
    const { entities } = requireOperationState(data, step.kind);
    for (const entity of entities) {
      if (this.#entities.isActive(entity)) this.#entities.finish(entity, 'ownerFinished');
    }
    entities.length = 0;
  }

  evaluate(condition: ConditionFor<'abilityEntities'>, context?: CombatOperationContext): boolean {
    if (condition.kind === 'ownerSpawnedAbilityEntityPresent') {
      const sourceSkillCastId = condition.sameSourceSkillCast
        ? context?.skillCastInfo?.skillCastId
        : undefined;
      if (condition.sameSourceSkillCast && sourceSkillCastId === undefined) {
        throw new Error('AbilityEntity same-cast presence check requires SkillCastInfo');
      }
      return (
        this.#entities.findOwnerSpawned({
          ownerId: this.#operatorId,
          ...(sourceSkillCastId === undefined ? {} : { sourceSkillCastId }),
        }).length > 0
      );
    }
    if (context === undefined)
      throw new Error('AbilityEntity duration comparison requires a context');
    const target = firstRuntimeEntityTarget(this.#targets.queryTargets(condition.target, context));
    if (target === undefined || !this.#entities.isActive(target)) return false;
    const remaining = this.#entities.read(target).remainingDurationSeconds;
    const seconds = Math.fround(remaining ?? -1);
    const matches = compareCombatNumbers(
      // 原生无限期实体调用 PeriodicTimer.MarkInvalid，remainingTime 为 -1。
      seconds,
      Math.fround(resolveActionValueOperand(condition.value, context.blackboard)),
      condition.operator,
      'double',
    );
    if (matches && condition.outputKey !== undefined)
      context.blackboard.assignDynamic(condition.outputKey, seconds);
    return matches;
  }

  #createChildRuntime(
    program: CompiledAbilityEntityChildSkillProgram,
    entity: RuntimeTargetRef,
    entityBlackboard: ActionBlackboard,
    context: CombatOperationContext,
    inheritSourceSkillCastInfo = true,
  ): AbilityEntityChildSkillRuntime {
    if (this.#childRuntimeDependencies === undefined) {
      throw new Error('AbilityEntity child skill runtime is not configured');
    }
    if (entity.kind !== 'abilityEntity') {
      throw new Error('AbilityEntity child skill requires an ability-entity runtime target');
    }
    // 程序共享，动作持有的运行态归每个子技能实例，不能靠复制步骤对象区分实例。
    const programId = this.#childSkillPrograms.register(program);
    const controller = this.#entities.read(entity);
    const inheritedSkillCastInfo = inheritSourceSkillCastInfo ? context.skillCastInfo : undefined;
    const runtime = new AbilityEntityChildSkillRuntime(program, {
      entity,
      controller,
      entityBlackboard,
      operations: this.#childRuntimeDependencies.resolveOperations(
        program,
        inheritedSkillCastInfo,
        controller.abilityEntityId,
      ),
      skillHostGroup: this.#entities.childSkillHosts(entity),
      semanticEvents: this.#childRuntimeDependencies.semanticEvents,
      launchProjectile: this.#childRuntimeDependencies.launchProjectile,
      createCallbackSkillHost: this.#childRuntimeDependencies.createCallbackSkillHost,
      inheritedSkillCastInfo,
      addAbilityChildBuff: child => this.#entities.addChildBuff(entity, child),
      programId,
    });
    const owner = this.#entities.runtimeState.instances.get(entity.instanceId);
    if (owner === undefined) throw new Error('AbilityEntity child skill owner is missing');
    owner.childSkills.push(runtime.runtimeState);
    return runtime;
  }
}
