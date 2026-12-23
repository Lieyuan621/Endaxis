import type {
  AbilityEntityDefinition,
  AbilityEntityChildSkillDefinition,
} from '../game-data/operatorDefinition';
import type {
  ResolvedAbilityEntityDefinition,
  CompiledAbilityEntityChildSkillProgram,
  CompiledTimelineAction,
} from './combatProgram';
import {
  compilePassiveProgram,
  compileTimelineActions,
  type CompileEntry,
} from './compileProgramEntries';
import { resolveBlackboardValues, resolveLevelValue } from './compileActionValues';
import { abilityEntityChildPath, deriveChildSkillCallSite } from '../combat/timeline/deriveHitId';
import type { ActionGraphResourceDefinition } from '../../../packages/game-data-contract/src/actionGraph';

// 编译器只写入新建的蓝图，交给各宿主后保持只读。
type Draft<T> = { -readonly [Key in keyof T]: T[Key] };

/** 为独立资源取得入口编译器，调用方负责缓存；不能用父图解释子资源节点。 */
type BindProgramResource = (
  graph: ActionGraphResourceDefinition,
  callbackSkills?: ReadonlyMap<string, CompiledAbilityEntityChildSkillProgram>,
) => CompileEntry;

/** 被动与子技能各自绑定资源图，投射物回调还可引用外层的子技能。 */
export function createAbilityEntityCompiler(
  skillLevel: number,
  bindResource: BindProgramResource,
  callbackSkills: ReadonlyMap<string, CompiledAbilityEntityChildSkillProgram> = new Map(),
) {
  function compileAbilityEntityDefinition(
    definition: AbilityEntityDefinition,
    path: string,
  ): ResolvedAbilityEntityDefinition {
    const {
      bornTags,
      faction,
      blackboard,
      lifetime,
      soul,
      deathReleaseDelaySeconds,
      maxStackingCount,
      childSkill,
      childSkills,
      passiveSkills,
    } = definition;
    const entity: Draft<ResolvedAbilityEntityDefinition> = { lifetime };
    if (bornTags !== undefined) entity.bornTags = bornTags;
    if (faction !== undefined) entity.faction = faction;
    if (blackboard !== undefined) entity.blackboard = blackboard;
    if (soul !== undefined) entity.soul = soul;
    if (deathReleaseDelaySeconds !== undefined)
      entity.deathReleaseDelaySeconds = deathReleaseDelaySeconds;
    if (maxStackingCount !== undefined) entity.maxStackingCount = maxStackingCount;
    if (childSkill !== undefined)
      entity.childSkill = compileAbilityEntityChildSkill(childSkill, abilityEntityChildPath(path));
    if (childSkills !== undefined)
      entity.childSkills = Object.fromEntries(
        Object.entries(childSkills).map(([id, child]) => [
          id,
          compileAbilityEntityChildSkill(child, abilityEntityChildPath(path, id)),
        ]),
      );
    if (passiveSkills !== undefined)
      entity.passiveSkills = passiveSkills.map((passive, index) => {
        const passivePath = `${path}.passiveSkills[${index}]`;
        return compilePassiveProgram(
          passive,
          skillLevel,
          'skill',
          passivePath,
          bindResource(passive.actionGraph),
        );
      });
    return entity;
  }

  function compileAbilityEntityChildSkill(
    childSkill: AbilityEntityChildSkillDefinition | { readonly $skill: string },
    path: string,
  ): CompiledAbilityEntityChildSkillProgram {
    if ('$skill' in childSkill) {
      const referenced = callbackSkills.get(childSkill.$skill);
      if (!referenced)
        throw new Error(`${path}: unknown enclosing callback skill ${childSkill.$skill}`);
      return referenced;
    }
    if (!Number.isInteger(childSkill.naturalDurationFrames) || childSkill.naturalDurationFrames < 1)
      throw new RangeError(`${path}.naturalDurationFrames must be a positive integer`);
    const { cost } = childSkill.castResource;
    const timelineActions: CompiledTimelineAction[] = [];
    const program: CompiledAbilityEntityChildSkillProgram = {
      skillId: childSkill.skillId,
      skillLevel,
      nativeSkillType: childSkill.nativeSkillType,
      ...(childSkill.skillTags === undefined ? {} : { skillTags: childSkill.skillTags }),
      ...(childSkill.normalSkillSubType === undefined
        ? {}
        : { normalSkillSubType: childSkill.normalSkillSubType }),
      naturalDurationFrames: childSkill.naturalDurationFrames,
      castResource: {
        ...childSkill.castResource,
        cost: {
          resource: cost.resource,
          value: resolveLevelValue(cost.value, skillLevel, `${path}.castResource.cost.value`),
          availabilityThreshold: resolveLevelValue(
            cost.availabilityThreshold,
            skillLevel,
            `${path}.castResource.cost.availabilityThreshold`,
          ),
        },
      },
      initialBlackboard: resolveBlackboardValues(
        childSkill.blackboard,
        skillLevel,
        `${path}.blackboard`,
      ),
      timelineActions,
    };
    const childScope = new Map(callbackSkills);
    childScope.set(childSkill.skillId, program);
    const compileChild = bindResource(childSkill.actionGraph, childScope);
    timelineActions.push(
      ...compileTimelineActions(
        childSkill.scheduledSequences,
        `${deriveChildSkillCallSite(path, childSkill.skillId)}.scheduledSequences`,
        compileChild,
      ),
    );
    return program;
  }

  return {
    entity: compileAbilityEntityDefinition,
    childSkill: compileAbilityEntityChildSkill,
  };
}
