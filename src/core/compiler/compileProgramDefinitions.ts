/** 宿主元数据与程序入口分开编译；所有图宿主共用等级、Buff、实体及调度规则。 */
import type {
  SkillBuffDefinition,
  AbilityEntityDefinition,
  AbilityEntityChildSkillDefinition,
} from '../game-data/operatorDefinition';
import type {
  ResolvedSkillBuffDefinition,
  ResolvedAbilityEntityDefinition,
  CompiledAbilityEntityChildSkillProgram,
  CompiledTimelineAction,
} from './combatProgram';
import {
  compileAbilityResponses,
  compilePassiveProgram,
  compileTimelineActions,
  type CompileEntry,
} from './compileProgramEntries';
import { resolveBlackboardValues, resolveLevelValue } from './compileActionValues';
import { deriveChildSkillCallSite } from '../combat/timeline/deriveHitId';
import type {
  ActionGraphReference,
  ActionGraphResourceDefinition,
} from '../../../packages/game-data-contract/src/actionGraph';

// 编译器只写入新建的蓝图，交给各宿主后保持只读。
type Draft<T> = { -readonly [Key in keyof T]: T[Key] };

/** 为独立资源取得入口编译器，调用方负责缓存；不能用父图解释子资源节点。 */
export type BindProgramResource = (
  graph: ActionGraphResourceDefinition,
  path: string,
  callbackSkills?: ReadonlyMap<string, CompiledAbilityEntityChildSkillProgram>,
) => CompileEntry;

/** 目录与技能共用同一套生命周期入口和条件编译。调用者指定所属动作图和入口路径。 */
export function compileBuffProgram(
  definition: Omit<SkillBuffDefinition, 'actionGraph'>,
  path: string,
  compileBuffEntry: CompileEntry,
  lifecyclePath = `${path}.lifecycleSequences`,
): ResolvedSkillBuffDefinition {
  const {
    scheduledSequences,
    lifecycleSequences,
    abilityEventResponses,
    igniteEventResponses,
    damageModifiers,
    healModifiers,
    poiseModifiers,
    ...fields
  } = definition;
  function compileModifiers<T extends { readonly condition?: ActionGraphReference }>(
    modifiers: readonly T[],
    name: string,
  ) {
    return modifiers.map(({ condition, ...fields }, index) =>
      condition === undefined
        ? fields
        : {
            ...fields,
            condition: compileBuffEntry(condition, `${path}.${name}[${index}].condition`),
          },
    );
  }
  function compileSequences(sequences: readonly ActionGraphReference[], group: string) {
    return sequences.map((sequence, index) => compileBuffEntry(sequence, `${group}[${index}]`));
  }

  const buff: Draft<ResolvedSkillBuffDefinition> = fields;
  if (damageModifiers !== undefined)
    buff.damageModifiers = compileModifiers(damageModifiers, 'damageModifiers');
  if (healModifiers !== undefined)
    buff.healModifiers = compileModifiers(healModifiers, 'healModifiers');
  if (poiseModifiers !== undefined)
    buff.poiseModifiers = compileModifiers(poiseModifiers, 'poiseModifiers');
  if (scheduledSequences !== undefined)
    buff.scheduledSequences = compileTimelineActions(
      scheduledSequences,
      `${path}.scheduledSequences`,
      compileBuffEntry,
    );
  if (lifecycleSequences !== undefined)
    buff.lifecycleSequences = Object.fromEntries(
      Object.entries(lifecycleSequences).map(([key, sequences]) => [
        key,
        compileSequences(sequences, `${lifecyclePath}.${key}`),
      ]),
    );
  if (abilityEventResponses !== undefined)
    buff.abilityEventResponses = compileAbilityResponses(
      abilityEventResponses,
      path,
      compileBuffEntry,
    );
  if (igniteEventResponses !== undefined)
    buff.igniteEventResponses = igniteEventResponses.map(
      ({ igniteType, finishAfterIgnited, sequences }, index) => ({
        igniteType,
        finishAfterIgnited,
        sequences: compileSequences(sequences, `${path}.igniteEventResponses[${index}].sequences`),
      }),
    );
  return buff;
}

export function createProgramDefinitionCompiler(
  skillLevel: number,
  compileEntry: CompileEntry,
  bindResource: BindProgramResource = (_graph, path) => {
    throw new Error(`${path}: independent resource compiler is required`);
  },
  callbackSkills: ReadonlyMap<string, CompiledAbilityEntityChildSkillProgram> = new Map(),
) {
  function resolveSkillBuffDefinition(
    definition: SkillBuffDefinition,
    path: string,
  ): ResolvedSkillBuffDefinition {
    const { actionGraph, ...fields } = definition;
    return compileBuffProgram(
      fields,
      path,
      actionGraph === undefined ? compileEntry : bindResource(actionGraph, path),
    );
  }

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
      entity.childSkill = compileAbilityEntityChildSkill(childSkill, `${path}.childSkill`);
    if (childSkills !== undefined)
      entity.childSkills = Object.fromEntries(
        Object.entries(childSkills).map(([id, child]) => [
          id,
          compileAbilityEntityChildSkill(child, `${path}.childSkills.${JSON.stringify(id)}`),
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
          bindResource(passive.actionGraph, passivePath),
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
    const compileChild = bindResource(childSkill.actionGraph, path, childScope);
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
    buff: resolveSkillBuffDefinition,
    entity: compileAbilityEntityDefinition,
    childSkill: compileAbilityEntityChildSkill,
  };
}
