import type { OperationFor, CompiledSkillCooldownProgram } from '../../compiler/combatProgram';
import type { CompiledStepParameters } from '../../compiler/compiledGraphData.ts';

import { resolveActionValueOperand } from '../actions/actionBlackboard';
import { COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';
import type { CombatOperationContext, CombatOperationExecutor } from './skillRuntime';
import type { SkillCooldown } from './skillCooldown';
import type { SkillCooldownSnapshot } from '../state/abilityState';
import type { NativeSkillType } from '../../game-data/operatorDefinition';

/** 按施术者与技能身份修改共享账本；来源别名不会导致同一技能重复结算。 */
export function adjustMatchingSkillCooldowns(
  ledgers: ReadonlyMap<
    string,
    {
      readonly program: Pick<CompiledSkillCooldownProgram, 'operatorId' | 'skillId' | 'skillType'>;
      readonly skillIds: ReadonlySet<string>;
      readonly cooldown: SkillCooldown;
    }
  >,
  operatorId: string,
  skill: CompiledStepParameters['adjustSkillCooldown']['skill'],
  operation: 'reduce' | 'set',
  basis: 'baseDurationRatio' | 'absoluteFrames',
  value: number,
  record: (skillId: string, snapshot: SkillCooldownSnapshot) => void,
  nativeSkillTypeForSkill: (skillId: string) => NativeSkillType,
): number {
  const matchedKeys = new Set<string>();
  let changed = 0;
  for (const { program, skillIds, cooldown } of ledgers.values()) {
    if (
      program.operatorId !== operatorId ||
      (skill.kind === 'type'
        ? ![...skillIds].some(id => {
            const nativeType = nativeSkillTypeForSkill(id);
            switch (skill.skillType) {
              case 'basicAttack':
                return nativeType === 'attack';
              case 'battleSkill':
                return nativeType === 'normalSkill';
              case 'comboSkill':
                return nativeType === 'comboSkill';
              case 'ultimate':
                return nativeType === 'ultimateSkill';
              case 'finisher':
                return nativeType === 'breakingAttack';
              case 'dodge':
                return nativeType === 'dodge';
              case 'plungingAttack':
                return false;
            }
          })
        : program.skillId !== skill.skillId && !skillIds.has(skill.skillId))
    )
      continue;
    if (matchedKeys.has(program.skillId)) continue;
    matchedKeys.add(program.skillId);
    const didChange =
      operation === 'reduce'
        ? basis === 'baseDurationRatio'
          ? cooldown.reduceByPeriodRatio(value)
          : cooldown.reduceByFrames(value)
        : basis === 'baseDurationRatio'
          ? cooldown.setByPeriodRatio(value)
          : cooldown.setRemainingFrames(value);
    if (!didChange) continue;
    changed++;
    record(program.skillId, cooldown.snapshot);
  }
  return changed;
}

export interface SkillCooldownOperationExecutorOptions {
  readonly queryTargets?: CombatOperationExecutor['queryTargets'];
  readonly reduceByPeriodRatio: (
    skill: CompiledStepParameters['adjustSkillCooldown']['skill'],
    ratio: number,
    targetId?: string,
  ) => number;
  readonly reduceByAbsoluteFrames: (
    skill: CompiledStepParameters['adjustSkillCooldown']['skill'],
    frames: number,
    targetId?: string,
  ) => number;
  readonly setByPeriodRatio: (
    skill: CompiledStepParameters['adjustSkillCooldown']['skill'],
    ratio: number,
    targetId?: string,
  ) => number;
  readonly setByAbsoluteFrames: (
    skill: CompiledStepParameters['adjustSkillCooldown']['skill'],
    frames: number,
    targetId?: string,
  ) => number;
}

/** 执行以施法者技能类型为范围的原生立即冷却修改。 */
export class SkillCooldownOperationExecutor {
  constructor(readonly options: SkillCooldownOperationExecutorOptions) {}

  execute(step: OperationFor<'cooldowns'>, context?: CombatOperationContext): boolean {
    if (context === undefined) {
      throw new Error('adjustSkillCooldown requires a combat operation context');
    }
    const value = resolveActionValueOperand(step.parameters.value, context.blackboard);
    const { operation, basis, skill } = step.parameters;
    const targets =
      step.parameters.target === 'caster'
        ? [undefined]
        : this.options.queryTargets?.(step.parameters.target, context);
    if (targets === undefined) throw new Error('adjustSkillCooldown requires target queries');
    for (const target of targets) {
      if (target !== undefined && target.kind !== 'operator')
        throw new Error('adjustSkillCooldown target requires an operator skill ledger');
      const targetId = target?.operatorId;
      if (operation === 'reduce' && basis === 'baseDurationRatio') {
        this.options.reduceByPeriodRatio(skill, value, targetId);
      } else if (operation === 'reduce' && basis === 'absoluteSeconds') {
        this.options.reduceByAbsoluteFrames(skill, value * COMBAT_FRAMES_PER_SECOND, targetId);
      } else if (operation === 'set' && basis === 'baseDurationRatio') {
        this.options.setByPeriodRatio(skill, value, targetId);
      } else if (operation === 'set' && basis === 'absoluteSeconds') {
        this.options.setByAbsoluteFrames(skill, value * COMBAT_FRAMES_PER_SECOND, targetId);
      } else {
        throw new Error(`unsupported skill cooldown adjustment '${operation}/${basis}'`);
      }
    }
    return true;
  }
}
