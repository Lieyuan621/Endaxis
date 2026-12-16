/** 一个干员的同名技能共享冷却。开场和切面恢复选用相同的定义，计时值来自各自的分支。 */
import type { CompiledSkillCooldownProgram } from '../../compiler/combatProgram';
import type { CombatRuntimeOperator } from './combatRuntimeEnvironment';
import { COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';
import { SkillCooldown } from '../skills/skillCooldown';
import type { SkillCooldownState } from '../state/abilityState';

export interface CombatSkillCooldownConfiguration {
  readonly periodFrames?: number;
  readonly commitFrame?: number;
}

export interface SkillCooldownBinding {
  readonly program: CompiledSkillCooldownProgram;
  readonly skillIds: Set<string>;
  readonly cooldown: SkillCooldown;
  readonly configuration: CombatSkillCooldownConfiguration;
}

function cooldownSkillType(program: CompiledSkillCooldownProgram) {
  return (
    program.nativeSkillType ??
    (program.skillType === 'battleSkill' ? 'normalSkill' : program.skillType)
  );
}

/** 原生 Skill.cooldown：连携先乘后加，战技只加；每次预约时读取当前属性。 */
export function resolveCombatSkillCooldownFrames(
  operator: CombatRuntimeOperator,
  program: CompiledSkillCooldownProgram,
  baseFrames: number,
): number {
  const read = (attribute: string, fallback: number) =>
    operator.buffRuntime?.getAttributeValue?.(attribute) ?? fallback;
  if (cooldownSkillType(program) === 'comboSkill')
    return (
      baseFrames * read('ComboSkillCooldownScalar', 1) +
      read('ComboSkillCooldownFinalAddition', 0) * COMBAT_FRAMES_PER_SECOND
    );
  if (cooldownSkillType(program) === 'normalSkill')
    return baseFrames + read('NormalSkillCooldownAddition', 0) * COMBAT_FRAMES_PER_SECOND;
  return baseFrames;
}

export function resolveCombatSkillCooldownConfiguration(
  operator: CombatRuntimeOperator,
  program: CompiledSkillCooldownProgram,
): CombatSkillCooldownConfiguration {
  if (program.operatorId !== operator.operatorId) {
    throw new Error(
      `skill '${program.skillId}' belongs to '${program.operatorId}', expected '${operator.operatorId}'`,
    );
  }
  const multiplier = resolveCombatSkillCooldownMultiplier(operator, program.skillType);
  return program.cooldownFrames === undefined &&
    cooldownSkillType(program) !== 'normalSkill' &&
    cooldownSkillType(program) !== 'comboSkill'
    ? {}
    : {
        periodFrames: (program.cooldownFrames ?? 0) * multiplier,
        ...(program.costFrame === undefined ? {} : { commitFrame: program.costFrame }),
      };
}

/** 装备等构筑来源的固定倍率；与实际冷却配置、开场属性面板共用。 */
export function resolveCombatSkillCooldownMultiplier(
  operator: Pick<CombatRuntimeOperator, 'operatorId' | 'panel'>,
  skillType: CompiledSkillCooldownProgram['skillType'],
): number {
  const multiplier = (operator.panel?.combatModifiers ?? []).reduce((result, modifier) => {
    if (
      modifier.kind === 'skillCooldownMultiplier' &&
      (Array.isArray(modifier.skillTypes)
        ? modifier.skillTypes.includes(skillType)
        : modifier.skillTypes === skillType)
    ) {
      return result * modifier.value;
    }
    return result;
  }, 1);
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw new RangeError(
      `operator '${operator.operatorId}' has invalid ${skillType} cooldown multiplier ${multiplier}`,
    );
  }
  return multiplier;
}

/** 后续加入的施放必须与同名技能共用计时配置。原生 ID 只作为调整冷却时的查找别名。 */
export function registerCooldownCast(
  operator: CombatRuntimeOperator,
  binding: SkillCooldownBinding,
  program: CompiledSkillCooldownProgram,
): void {
  const next = resolveCombatSkillCooldownConfiguration(operator, program);
  if (
    binding.program.skillType !== program.skillType ||
    binding.configuration.periodFrames !== next.periodFrames ||
    binding.configuration.commitFrame !== next.commitFrame
  )
    throw new Error(
      `skill '${program.skillId}' of '${operator.operatorId}' has inconsistent cooldown configuration`,
    );
  if (program.nativeSkillType !== undefined)
    binding.skillIds.add(program.executionSkillId ?? program.skillId);
}

export function bindOperatorSkillCooldowns(
  operator: CombatRuntimeOperator,
  saved?: ReadonlyMap<string, SkillCooldownState>,
): ReadonlyMap<string, SkillCooldownBinding> {
  // 静态目录确定推进顺序。首个实际定义覆盖同名目录项，其余施放只能复用它。
  const programs = new Map<string, CompiledSkillCooldownProgram>();
  for (const program of operator.skillCooldownPrograms ?? operator.definitionSkillPrograms ?? []) {
    if (program.operatorId !== operator.operatorId)
      throw new Error(`static cooldown '${program.skillId}' belongs to another operator`);
    if (programs.has(program.skillId))
      throw new Error(`duplicate static cooldown '${program.skillId}'`);
    programs.set(program.skillId, program);
  }
  const placed = new Set<string>();
  function select(program: CompiledSkillCooldownProgram) {
    if (placed.has(program.skillId)) return;
    placed.add(program.skillId);
    programs.set(program.skillId, program);
  }
  for (const program of operator.skills) select(program);
  for (const { program } of operator.skillCasts ?? []) select(program);

  if (saved)
    for (const id of saved.keys())
      if (!programs.has(id))
        throw new Error(`restored operator '${operator.operatorId}' has unknown cooldown '${id}'`);
  const result = new Map<string, SkillCooldownBinding>();
  for (const [skillId, program] of programs) {
    const configuration = resolveCombatSkillCooldownConfiguration(operator, program);
    const state = saved?.get(skillId);
    if (saved && !state)
      throw new Error(
        `restored operator '${operator.operatorId}' is missing cooldown '${skillId}'`,
      );
    if (state && (state.timer !== undefined) !== (configuration.periodFrames !== undefined))
      throw new Error(
        `restored cooldown '${operator.operatorId}:${skillId}' does not match its fixed configuration`,
      );
    const cooldown = new SkillCooldown(
      configuration.periodFrames,
      configuration.commitFrame,
      baseFrames => resolveCombatSkillCooldownFrames(operator, program, baseFrames),
      state,
    );
    const skillIds = new Set<string>();
    if (program.nativeSkillType !== undefined) skillIds.add(program.executionSkillId ?? skillId);
    result.set(skillId, { program, cooldown, configuration, skillIds });
  }

  // 同一技能的每次施放都可能带有独立的自定义定义。
  for (const { program } of operator.skillCasts ?? []) {
    const binding = result.get(program.skillId)!;
    if (binding.program !== program) registerCooldownCast(operator, binding, program);
  }
  return result;
}
