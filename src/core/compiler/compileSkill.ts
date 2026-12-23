import type { SkillDefinition, SkillType } from '../game-data/operatorDefinition';
import type {
  ActionGraphDefinitionRepository,
  ActionGraphImports,
} from './actionGraphDefinitionRepository';
import type { CompiledSkillProgram } from './combatProgram';
import { compileTimelineActions, type CompileEntry } from './compileProgramEntries';
import { resolveLevelValue, resolveBlackboardValues } from './compileActionValues';

export interface CompileSkillInput {
  readonly operatorId: string;
  readonly skillType: SkillType;
  readonly skillLevel: number;
  readonly skill: SkillDefinition;
  readonly programs: ActionGraphDefinitionRepository;
  readonly resourceImports?: ActionGraphImports;
}

/** 仅解析等级化费用，供资源上限展示与完整技能编译共用。 */
export function compileSkillCosts(skill: Pick<SkillDefinition, 'costs'>, skillLevel: number) {
  return (skill.costs ?? []).map((cost, index) => ({
    resource: cost.resource,
    value: resolveLevelValue(cost.value, skillLevel, `costs[${index}].value`),
  }));
}

export function compileSkill(input: CompileSkillInput): CompiledSkillProgram {
  const { skill, skillLevel } = input;
  const compilation = input.programs.compile(skill.actionGraph, skillLevel, input.resourceImports);
  const compileEntry: CompileEntry = (entry, path) =>
    compilation.compileEntry(entry, `${skill.key}:${path}`);
  const { switchToBuffCast } = skill;
  if (!Number.isInteger(skillLevel) || skillLevel <= 0) {
    throw new RangeError('skillLevel must be a positive integer');
  }
  if (!Number.isInteger(skill.timelineBlockFrames) || skill.timelineBlockFrames < 0) {
    throw new RangeError(`skill '${skill.key}' must use non-negative integer timelineBlockFrames`);
  }
  if (
    skill.naturalDurationFrames !== undefined &&
    (!Number.isInteger(skill.naturalDurationFrames) || skill.naturalDurationFrames <= 0)
  ) {
    throw new RangeError(`skill '${skill.key}' must use positive integer naturalDurationFrames`);
  }
  if (skill.eventHandlers?.length) {
    throw new Error(`skill '${skill.key}' uses legacy eventHandlers without a listener interval`);
  }
  const costs = compileSkillCosts(skill, skillLevel);
  const initialBlackboard = resolveBlackboardValues(skill.blackboard, skillLevel, 'blackboard');
  if (
    skill.smartTarget !== undefined &&
    skill.smartTarget !== 'enemy' &&
    skill.smartTarget !== 'input' &&
    skill.smartTarget !== 'trigger'
  )
    throw new Error(`skill '${skill.key}' has unsupported smartTarget`);
  const cooldownFrames =
    skill.cooldownFrames === undefined
      ? undefined
      : resolveLevelValue(skill.cooldownFrames, skillLevel, 'cooldownFrames');
  if (costs.length > 1) {
    throw new Error(`skill '${skill.key}' has multiple costs, but native CastData has one cost`);
  }
  if (
    switchToBuffCast !== undefined &&
    switchToBuffCast.asSkillCast !== true &&
    (costs.some(cost => cost.value !== 0) || cooldownFrames !== undefined)
  ) {
    throw new Error(
      `skill '${skill.key}' uses the strict zero-cost SwitchToAddBuff runtime subset`,
    );
  }
  if (costs.some(cost => cost.value < 0)) {
    throw new RangeError(`skill '${skill.key}' cost must not be negative`);
  }
  if (costs.length > 0 && skill.costFrame === undefined) {
    throw new Error(`skill '${skill.key}' has costs but no recovered costFrame`);
  }
  if (
    skill.costFrame !== undefined &&
    (!Number.isInteger(skill.costFrame) || skill.costFrame < 0)
  ) {
    throw new RangeError(`skill '${skill.key}' must use a non-negative integer costFrame`);
  }
  if (cooldownFrames !== undefined && (!Number.isInteger(cooldownFrames) || cooldownFrames <= 0)) {
    throw new RangeError(`skill '${skill.key}' must use positive integer cooldownFrames`);
  }
  function compileBuffCast({
    currentSkillTypes,
    requiresCurrentSkillNotInterruptible,
    condition,
    asSkillCast,
    sequence,
  }: NonNullable<SkillDefinition['switchToBuffCast']>) {
    return {
      ...(currentSkillTypes === undefined ? {} : { currentSkillTypes }),
      ...(requiresCurrentSkillNotInterruptible === undefined
        ? {}
        : { requiresCurrentSkillNotInterruptible }),
      ...(condition === undefined ? {} : { condition: compilation.compileCondition(condition) }),
      asSkillCast: asSkillCast === true,
      sequence: compileEntry(sequence, 'switchToBuffCast.sequence'),
    };
  }
  return {
    operatorId: input.operatorId,
    skillId: skill.key,
    skillType: input.skillType,
    nativeSkillType: skill.nativeSkillType,
    ...(skill.skillTags === undefined ? {} : { skillTags: skill.skillTags }),
    ...(skill.normalSkillSubType === undefined
      ? {}
      : { normalSkillSubType: skill.normalSkillSubType }),
    skillLevel,
    ...(skill.skillType === 'dodge' ? {} : { element: skill.element ?? 'physical' }),
    initialBlackboard,
    ...(skill.defaultTarget === undefined ? {} : { defaultTarget: skill.defaultTarget }),
    ...(skill.smartTarget === undefined ? {} : { smartTarget: skill.smartTarget }),
    timelineBlockFrames: skill.timelineBlockFrames,
    ...(skill.timelineBlockFollowUpSkillId === undefined
      ? {}
      : { timelineBlockFollowUpSkillId: skill.timelineBlockFollowUpSkillId }),
    naturalDurationFrames: skill.naturalDurationFrames,
    exclusiveFrame: skill.exclusiveFrame,
    offsetRecordFrame: skill.offsetRecordFrame,
    ...(skill.dontInterruptCombo ? { dontInterruptCombo: true } : {}),
    ...(skill.switchToCenterBeforeCast ? { switchToCenterBeforeCast: true } : {}),
    ...(cooldownFrames === undefined ? {} : { cooldownFrames }),
    ...(skill.costFrame === undefined ? {} : { costFrame: skill.costFrame }),
    costs,
    ...(switchToBuffCast === undefined
      ? {}
      : { switchToBuffCast: compileBuffCast(switchToBuffCast) }),
    timelineActions: compileTimelineActions(
      skill.scheduledSequences,
      'scheduledSequences',
      compileEntry,
    ),
  };
}
