import type { OperationFor, CompiledSkillCooldownProgram } from '../../compiler/combatProgram';
import type { CompiledStepParameters } from '../../compiler/compiledGraphData.ts';

import { resolveActionValueOperand } from '../actions/actionBlackboard';
import { COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';
import type { QueryCombatTargets, CombatOperationContext } from './skillRuntime';
import type { SkillCooldown } from './skillCooldown';
import type { SkillCooldownSnapshot } from '../state/abilityState';
import type { NativeSkillType, SkillType } from '../../game-data/operatorDefinition';

type CooldownParameters = CompiledStepParameters['adjustSkillCooldown'];
export interface CooldownAdjustment {
  readonly operation: CooldownParameters['operation'];
  readonly basis: 'baseDurationRatio' | 'absoluteFrames';
  readonly value: number;
}

const cooldownSkillTypes: Readonly<Record<SkillType, NativeSkillType | null>> = {
  basicAttack: 'attack',
  battleSkill: 'normalSkill',
  comboSkill: 'comboSkill',
  ultimate: 'ultimateSkill',
  finisher: 'breakingAttack',
  dodge: 'dodge',
  // 下落攻击没有可单独寻址的原生技能类别。
  plungingAttack: null,
};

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
  skill: CooldownParameters['skill'],
  { operation, basis, value }: CooldownAdjustment,
  record: (skillId: string, snapshot: SkillCooldownSnapshot) => void,
  nativeSkillTypeForSkill: (skillId: string) => NativeSkillType,
): number {
  const matchedKeys = new Set<string>();
  let changed = 0;
  for (const { program, skillIds, cooldown } of ledgers.values()) {
    if (program.operatorId !== operatorId || matchedKeys.has(program.skillId)) continue;
    if (skill.kind === 'type') {
      const expected = cooldownSkillTypes[skill.skillType];
      if (!expected || !Array.from(skillIds).some(id => nativeSkillTypeForSkill(id) === expected))
        continue;
    } else if (program.skillId !== skill.skillId && !skillIds.has(skill.skillId)) continue;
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

interface SkillCooldownOperationExecutorOptions {
  readonly queryTargets: QueryCombatTargets;
  readonly adjust: (
    skill: CooldownParameters['skill'],
    adjustment: CooldownAdjustment,
    targetId?: string,
  ) => void;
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
    if (
      (operation !== 'reduce' && operation !== 'set') ||
      (basis !== 'absoluteSeconds' && basis !== 'baseDurationRatio')
    )
      throw new Error(`unsupported skill cooldown adjustment '${operation}/${basis}'`);
    const adjustment: CooldownAdjustment =
      basis === 'absoluteSeconds'
        ? { operation, basis: 'absoluteFrames', value: value * COMBAT_FRAMES_PER_SECOND }
        : { operation, basis, value };
    const targets =
      step.parameters.target === 'caster'
        ? [undefined]
        : this.options.queryTargets(step.parameters.target, context);
    for (const target of targets) {
      if (target !== undefined && target.kind !== 'operator')
        throw new Error('adjustSkillCooldown target requires an operator skill ledger');
      this.options.adjust(skill, adjustment, target?.operatorId);
    }
    return true;
  }
}
