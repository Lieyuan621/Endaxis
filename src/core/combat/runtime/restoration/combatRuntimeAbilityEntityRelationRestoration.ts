/**
 * 恢复能力实体持有的被动、子技能和直属子 Buff。
 *
 * 实体目录只保存实例数据。这里按实体所属干员的当前编译结果解析实体定义，并从切面树共享的
 * 子技能程序目录取回固定程序。全部子 Buff 归属和子技能身份通过检查后，才一次性提交对象关系；
 * 过程中不会重新启用被动、启动子技能或发布实体生成事件。
 */
import type { ResolvedAbilityEntityDefinition } from '../../../compiler/combatProgram';
import { type AbilityEntityTargetRef } from '../../../game-data/logicalAbilityEntity';
import type { CallbackSkillPrograms } from '../../abilities/callbackSkillPrograms';
import { AbilityEntityChildSkillRuntime } from '../../abilities/abilityEntityChildSkillRuntime';
import type { CallbackSkillHostFactory } from '../../abilities/callbackSkillHost';
import type { ActionBlackboard } from '../../actions/actionBlackboard';
import type { ProgramIndex } from '../programIndex';
import { createRestoredBuffResolver } from './combatBuffRestoration';
import type { CombatOperationExecutor, LaunchProjectile } from '../../skills/skillRuntime';
import type { AbilityEntityChildSkillState } from '../../state/abilityState';
import type { LogicalAbilityEntityState } from '../../state/instanceState';
import type { CombatOperatorProgram } from '../combatRuntimeAssembly';
import { PassiveSkills, type PassiveSkillBindings } from '../passiveSkills';
import {
  failAfterAbilityHostCleanup,
  runAbilityHostCleanup,
} from '../../abilities/abilityEventHostLifecycle';
import type { RestoredCombatAbilityEntityDirectory } from './combatRuntimeAbilityEntityRestoration';
import type { RestoredCombatRuntimeOperators } from './combatRuntimeOperatorRestoration';
import type { RestoredCombatRuntimeFoundation } from './combatRuntimeRestoreFoundation';

export interface AbilityEntityChildSkillRestoreBindings {
  readonly operations: CombatOperationExecutor;
  readonly launchProjectile?: LaunchProjectile;
  readonly createCallbackSkillHost?: CallbackSkillHostFactory;
}

export interface RestoreCombatRuntimeAbilityEntityRelationsOptions {
  readonly foundation: Pick<RestoredCombatRuntimeFoundation, 'semanticEvents'>;
  readonly entities: RestoredCombatAbilityEntityDirectory;
  readonly operators: Pick<RestoredCombatRuntimeOperators, 'programs'>;
  readonly childSkillPrograms: CallbackSkillPrograms;
  readonly definitionPrograms?: ProgramIndex<ResolvedAbilityEntityDefinition>;
  readonly createPassiveOperations: (
    ownerId: string,
    sourceActionId: string,
  ) => CombatOperationExecutor;
  readonly registerPassive?: PassiveSkillBindings['register'];
  readonly createChildSkillBindings: (input: {
    readonly ownerId: string;
    readonly entity: AbilityEntityTargetRef;
    readonly entityBlackboard: ActionBlackboard;
    readonly state: AbilityEntityChildSkillState;
  }) => AbilityEntityChildSkillRestoreBindings;
}

export interface RestoredCombatRuntimeAbilityEntityRelations {
  readonly passives: ReadonlyMap<number, PassiveSkills>;
  disposePassives(): void;
}

export function bindRestoredCombatRuntimeAbilityEntityRelations(
  options: RestoreCombatRuntimeAbilityEntityRelationsOptions,
): RestoredCombatRuntimeAbilityEntityRelations {
  const definitions = new Map<number, ResolvedAbilityEntityDefinition>();
  const passiveHosts = new Map<number, PassiveSkills>();
  const cleanup = () => [...passiveHosts.values()].reverse().map(host => () => host.dispose());
  const resolveBuff = createRestoredBuffResolver(options.entities.targets);

  try {
    for (const [instanceId, state] of options.entities.runtime.runtimeState.instances) {
      const entity = { kind: 'abilityEntity' as const, instanceId };
      const operator = options.operators.programs.get(state.ownerId);
      const definition =
        operator === undefined
          ? undefined
          : resolveRestoredAbilityEntityDefinition(operator, state, options.definitionPrograms);
      if (definition === undefined) {
        throw new Error(
          `restored AbilityEntity '${instanceId}' definition '${state.abilityEntityId}' does not exist for '${state.ownerId}'`,
        );
      }
      definitions.set(instanceId, definition);
      if (definition.passiveSkills?.length || state.passiveAbilities.size)
        passiveHosts.set(
          instanceId,
          PassiveSkills.restore(
            {
              owner: { entity, skillCastInfo: state.skillCastInfo },
              programs: definition.passiveSkills ?? [],
              entityBlackboard: options.entities.runtime.entityBlackboard(entity),
              semanticEvents: options.foundation.semanticEvents,
              createOperations: source => options.createPassiveOperations(state.ownerId, source),
              register: options.registerPassive,
            },
            state.passiveAbilities,
          ),
        );
    }

    options.entities.runtime.bindRestoredRelations({
      createChildRuntime: (target, entityBlackboard, state) => {
        if (target.kind !== 'abilityEntity') {
          throw new Error('restored AbilityEntity child skill has a non-entity owner');
        }
        const owner = options.entities.runtime.runtimeState.instances.get(target.instanceId);
        const definition = definitions.get(target.instanceId);
        if (owner === undefined || definition === undefined) {
          throw new Error(`restored AbilityEntity '${target.instanceId}' is missing`);
        }
        const program = options.childSkillPrograms.resolve(state.programId, state.skillId);
        if (!definitionContainsChildSkill(definition, state.skillId)) {
          throw new Error(
            `restored AbilityEntity '${target.instanceId}' child skill '${state.skillId}' is not in its definition`,
          );
        }
        const runtimeBindings = options.createChildSkillBindings({
          ownerId: owner.ownerId,
          entity: target,
          entityBlackboard,
          state,
        });
        return new AbilityEntityChildSkillRuntime(
          program,
          {
            entity: target,
            entityBlackboard,
            ...runtimeBindings,
            controller: owner,
            skillHostGroup: options.entities.runtime.childSkillHosts(target),
            semanticEvents: options.foundation.semanticEvents,
            inheritedSkillCastInfo: state.inheritedSkillCastInfo,
            addAbilityChildBuff: child => options.entities.runtime.addChildBuff(target, child),
            programId: state.programId,
          },
          { state, resolveAttachedBuff: resolveBuff },
        );
      },
      resolveChildBuff: resolveBuff,
    });
    for (const host of passiveHosts.values()) host.bindRestoredChildren(resolveBuff);
  } catch (error) {
    failAfterAbilityHostCleanup(error, cleanup());
  }

  return {
    passives: passiveHosts,
    disposePassives() {
      runAbilityHostCleanup(cleanup());
    },
  };
}

/** 恢复创建时的实际定义；独立实体目录未登记程序时，才按显式来源或唯一固定定义查找。 */
export function resolveRestoredAbilityEntityDefinition(
  operator: CombatOperatorProgram,
  state: LogicalAbilityEntityState,
  definitionPrograms?: ProgramIndex<ResolvedAbilityEntityDefinition>,
): ResolvedAbilityEntityDefinition | undefined {
  if (state.definitionProgramId !== undefined) {
    if (!definitionPrograms)
      throw new Error('restored AbilityEntity requires its definition program directory');
    return definitionPrograms.resolve(state.definitionProgramId);
  }
  const programs = [...operator.skills, ...(operator.definitionSkillPrograms ?? [])];
  const origin = state.skillCastInfo;
  if (origin != null) {
    const exact = operator.skillCasts?.find(
      binding =>
        binding.program.skillId === origin.originSkillId && binding.castId === origin.originCastId,
    )?.program;
    const unbound = programs.find(program => program.skillId === origin.originSkillId);
    const definition =
      exact?.abilityEntityDefinitions?.[state.abilityEntityId] ??
      unbound?.abilityEntityDefinitions?.[state.abilityEntityId];
    if (definition !== undefined) return definition;
  }
  const direct = operator.abilityEntityDefinitions?.[state.abilityEntityId];
  if (direct !== undefined) return direct;
  const candidates = programs
    .map(program => program.abilityEntityDefinitions?.[state.abilityEntityId])
    .filter(
      (definition): definition is ResolvedAbilityEntityDefinition => definition !== undefined,
    );
  if (candidates.length === 0) return undefined;
  return candidates.every(candidate => candidate === candidates[0]) ? candidates[0] : undefined;
}

function definitionContainsChildSkill(
  definition: ResolvedAbilityEntityDefinition,
  skillId: string,
): boolean {
  return (
    definition.childSkill?.skillId === skillId ||
    Object.values(definition.childSkills ?? {}).some(skill => skill.skillId === skillId)
  );
}
