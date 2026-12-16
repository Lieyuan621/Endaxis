/**
 * 动作的执行宿主、定义归属和原施放可能分属不同对象。先解析来源，再由装配层绑定执行器。
 * 切面只保存来源身份，重新绑定时从当前分支的目录取回对象。
 */
import type {
  CompiledAbilityEntityChildSkillProgram,
  CompiledSkillEffectSource,
  ResolvedCombatStepParameters,
} from '../../compiler/combatProgram';
import { runtimeTargetFromEntityId } from '../../game-data/logicalAbilityEntity';
import type { CallbackSkillPrograms } from '../abilities/callbackSkillPrograms';
import type { BuffLifecycleOperationSource } from '../buffs/buffOperationExecutor';
import type { CombatSkillPrograms } from '../skills/combatSkillPrograms';
import type { CombatSharedState, ReactiveActionOrigin } from '../state/environmentState';
import type { CombatSkillCastInfo } from '../state/foundationState';
import type {
  LogicalAbilityEntityDirectoryState,
  ProjectileActionSource,
  ProjectileCallbackState,
} from '../state/instanceState';
import type { CombatOperatorProgram } from './combatRuntimeProgram';

export interface SkillOperationSource {
  readonly pickup?: { group: string; parameters: ResolvedCombatStepParameters['aura'] };
  readonly operator: CombatOperatorProgram;
  /** 当前时间轴施放身份；定义程序本身始终与单次施放无关。 */
  readonly castId?: string;
  /** 后代技能使用自身程序执行，但回执与事件继续归因发起这条动作链的来源。 */
  readonly sourceActionId: string;
  /** 跨实体 Buff 生命周期仍从创建该定义的原始 AbilitySystem 解析后代资源。 */
  readonly definitionOperator?: CombatOperatorProgram;
  readonly program: CompiledSkillEffectSource;
  readonly getNonReturnedSpCost: () => number;
}

export type ReactiveOperationOwner =
  | CombatOperatorProgram
  | {
      readonly ownerId: string;
      readonly buffDefinitions: NonNullable<CombatOperatorProgram['buffDefinitions']>;
    };

interface ReactiveOperationSource {
  readonly operator: ReactiveOperationOwner;
  readonly sourceActionId: string;
  readonly origin: ReactiveActionOrigin;
}

export type CombatOperationSource = SkillOperationSource | ReactiveOperationSource;

interface SourceDirectory {
  readonly operators: ReadonlyMap<string, CombatOperatorProgram>;
  readonly skills: CombatSkillPrograms;
  readonly entitySkills: CallbackSkillPrograms;
  readonly instances: LogicalAbilityEntityDirectoryState['instances'];
  readonly origins: CombatSharedState['reactiveOperationSources'];
  readonly enemyBirthDefinitions: (ownerId: string) => CombatOperatorProgram['buffDefinitions'];
  readonly sceneDefinitions?: CombatOperatorProgram['buffDefinitions'];
}

export class CombatOperationSources {
  constructor(private readonly directory: SourceDirectory) {}

  /** 只保存已参与战斗的动作来源。宿主退出后，Buff 仍能在当前分支找到原来的处理方式。 */
  remember(ownerId: string, actionId: string, origin: ReactiveActionOrigin): void {
    const origins = this.directory.origins;
    let owned = origins.get(ownerId);
    if (!owned) {
      owned = new Map();
      origins.set(ownerId, owned);
    }
    owned.set(actionId, origin);
  }

  #reactiveSource(ownerId: string, sourceActionId: string): ReactiveOperationSource | undefined {
    const origin = this.directory.origins.get(ownerId)?.get(sourceActionId);
    if (origin === undefined) return undefined;
    if (origin === 'enemyBirth' || origin === 'scene') {
      const buffDefinitions =
        origin === 'enemyBirth'
          ? this.directory.enemyBirthDefinitions(ownerId)
          : this.directory.sceneDefinitions;
      if (!buffDefinitions) throw new Error(`missing ${origin} definitions for '${ownerId}'`);
      return { operator: { ownerId, buffDefinitions }, sourceActionId, origin };
    }
    const operator = this.directory.operators.get(ownerId);
    if (!operator) throw new Error(`missing action owner '${ownerId}'`);
    return { operator, sourceActionId, origin };
  }

  forBuff(source: BuffLifecycleOperationSource): CombatOperationSource {
    const cast = source.skillCastInfo;
    const castId = cast?.originCastId ?? source.sourceActionId;
    const candidates =
      cast?.originCastId !== undefined || cast === null
        ? this.directory.skills.forCast(castId)
        : undefined;
    let program: CompiledSkillEffectSource | undefined;
    if (cast === null)
      program =
        candidates === undefined
          ? this.directory.skills.get(source.definitionOwnerId, source.sourceActionId)
          : candidates.length === 1
            ? candidates[0]
            : undefined;
    else if (cast.originCastId === undefined)
      program = this.directory.skills.get(source.definitionOwnerId, cast.originSkillId);
    else program = candidates?.find(candidate => candidate.skillId === cast.originSkillId);
    // Buff 的创建者可以被动作改成干员，并不一定是实际施法宿主。
    // 独立实体施法按施法身份查找子技能，不能只从 Buff 创建者反推程序。
    if (program === undefined && cast !== null && cast.originCastId === undefined) {
      const target = runtimeTargetFromEntityId(source.sourceId);
      const entity =
        target.kind === 'abilityEntity'
          ? this.directory.instances.get(target.instanceId)
          : undefined;
      const child =
        entity?.childSkills.find(skill => skill.skillId === cast.originSkillId) ??
        this.#findChildSkill(cast);
      const operator = this.directory.operators.get(source.definitionOwnerId);
      if (child !== undefined && operator !== undefined) {
        const childProgram = this.directory.entitySkills.resolve(child.programId, child.skillId);
        program = { skillId: childProgram.skillId, operatorId: operator.operatorId };
      }
    }
    if (program === undefined && cast?.originCastId === undefined) {
      for (const operatorId of [source.sourceId, source.definitionOwnerId, source.ownerId]) {
        const reactive = this.#reactiveSource(operatorId, source.sourceActionId);
        if (reactive) return reactive;
      }
    }
    if (program === undefined) {
      throw new Error(
        `Buff lifecycle references unknown source action '${castId}' (skill '${cast?.originSkillId}', definition owner '${source.definitionOwnerId}', candidates: ${candidates?.map(candidate => candidate.skillId).join(', ') ?? ''})`,
      );
    }
    // 干员宿主上的 Buff 生命周期相对实际宿主执行；敌方与能力实体仍沿用
    // 当前创建来源干员。施法快照只负责定位原程序，不强迫后代 Buff 继续归因原施法者。
    const ownerOperator = this.directory.operators.get(source.ownerId);
    const sourceOperator = this.directory.operators.get(source.sourceId);
    const definitionOperator = this.directory.operators.get(source.definitionOwnerId);
    if (definitionOperator === undefined) {
      throw new Error(
        `Buff lifecycle definition owner '${source.definitionOwnerId}' is not a combat operator`,
      );
    }
    const operationOperator =
      ownerOperator ?? sourceOperator ?? this.directory.operators.get(program.operatorId)!;
    return {
      operator: operationOperator,
      sourceActionId: castId,
      ...(cast?.originCastId === undefined ? {} : { castId: cast.originCastId }),
      // 宿主、Buff 来源和触发施法都可能属于不同干员；定义目录使用实例保存的显式身份。
      definitionOperator,
      program,
      getNonReturnedSpCost: () => cast?.nonReturnedSpCost ?? 0,
    };
  }

  #findChildSkill(cast: CombatSkillCastInfo) {
    for (const instance of this.directory.instances.values()) {
      for (const skill of instance.childSkills) {
        if (
          skill.skillId === cast.originSkillId &&
          skill.host.skill.execution.skillCastId === cast.skillCastId
        )
          return skill;
      }
    }
  }

  forEntitySkill(
    ownerId: string,
    entityId: string,
    program: CompiledAbilityEntityChildSkillProgram,
    origin: CombatSkillCastInfo | null | undefined,
  ): SkillOperationSource {
    const operator = this.directory.operators.get(ownerId);
    if (!operator) throw new Error(`missing action owner '${ownerId}'`);
    const binding = operator.pickups?.get(entityId);
    const sequence =
      binding?.skillId === program.skillId
        ? program.timelineActions[binding.sequenceIndex]?.sequence
        : undefined;
    const action =
      sequence?.entry == null ? undefined : sequence.graph.nodes.get(sequence.entry)?.action;
    return {
      ...(binding && action?.kind === 'aura'
        ? { pickup: { group: binding.group, parameters: action.parameters } }
        : {}),
      operator,
      sourceActionId: origin?.originCastId ?? origin?.originSkillId ?? program.skillId,
      castId: origin?.originCastId,
      getNonReturnedSpCost: () => origin?.nonReturnedSpCost ?? 0,
      program: (origin &&
        this.directory.skills.forInput(ownerId, origin.originSkillId, origin.originCastId)) ?? {
        skillId: program.skillId,
        operatorId: ownerId,
      },
    };
  }

  /** 与分支共享的是键。技能修正和装备贡献仍从当前分支取。 */
  projectileSource(source: CombatOperationSource): ProjectileActionSource {
    const { operator, sourceActionId } = source;
    const ownerId = 'ownerId' in operator ? operator.ownerId : operator.operatorId;
    if ('origin' in source) return { ownerId, sourceActionId };
    const { program, castId } = source;
    return {
      ownerId,
      sourceActionId,
      skill: {
        definitionOwnerId: source.definitionOperator?.operatorId ?? ownerId,
        castId,
        program:
          program.skillType === undefined
            ? { childSkillId: program.skillId }
            : { key: this.directory.skills.bindingKey(program, castId) },
      },
    };
  }

  forProjectile({ launchSource, skillCastInfo }: ProjectileCallbackState): CombatOperationSource {
    if (!launchSource) throw new Error('projectile callback has no launch source');
    const { ownerId, sourceActionId, skill } = launchSource;
    if (!skill) {
      const reactive = this.#reactiveSource(ownerId, sourceActionId);
      if (!reactive)
        throw new Error(`missing projectile action '${sourceActionId}' on '${ownerId}'`);
      return reactive;
    }
    const operator = this.directory.operators.get(ownerId);
    const definitionOperator = this.directory.operators.get(skill.definitionOwnerId);
    if (!operator || !definitionOperator)
      throw new Error(`missing projectile operator for '${sourceActionId}'`);
    return {
      operator,
      definitionOperator,
      sourceActionId,
      castId: skill.castId,
      program:
        'key' in skill.program
          ? this.directory.skills.resolve(skill.program.key).program
          : { operatorId: ownerId, skillId: skill.program.childSkillId },
      getNonReturnedSpCost: () => skillCastInfo?.nonReturnedSpCost ?? 0,
    };
  }
}
