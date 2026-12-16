/**
 * 从已经完成养成补丁的技能程序和同一构筑面板解析干员资源规则。
 * 该阶段消除应用层手工复制终结技能量上限与回能效率的需要；共享规则仍由游戏规则装配层显式提供。
 */
import type { CombatOperatorProgram } from '../combat/runtime/combatRuntimeProgram';
import type { ResolvedOperatorResourceRules } from './compileScenarioResources';
import type { OperatorDefinition } from '../game-data/operatorDefinition';
import type { OperatorInstanceDocument } from '../project/schema';
import { compileSkillCosts } from './compileSkill';
import { applyOperatorCostPatches, resolveActiveOperatorUpgrades } from './compileOperatorUpgrades';

function resolveMaxUltimateEnergy(operator: {
  readonly operatorId: string;
  readonly skills: readonly Pick<CombatOperatorProgram['skills'][number], 'skillType' | 'costs'>[];
}): number | undefined {
  const values = new Set<number>();
  for (const skill of operator.skills) {
    if (skill.skillType !== 'ultimate') continue;
    for (const cost of skill.costs) {
      if (cost.resource === 'ultimateEnergy') values.add(cost.value);
    }
  }
  if (values.size > 1) {
    throw new Error(
      `operator '${operator.operatorId}' has inconsistent ultimate energy costs: ${[...values].join(', ')}`,
    );
  }
  return values.values().next().value;
}

/** 编辑器只解析费用及其养成修正，不编译动作图；与模拟共用费用解析、补丁和上限判定。 */
export function resolveOperatorMaxUltimateEnergy(
  operator: OperatorDefinition,
  build: OperatorInstanceDocument,
): number | undefined {
  const skills = operator.skills.map(skill => ({
    skillId: skill.key,
    skillType: skill.skillType,
    costs: compileSkillCosts(
      skill,
      skill.levelSource === undefined ? 1 : (build.skillLevels[skill.levelSource] ?? 1),
    ),
  }));
  if (
    !skills.some(
      skill =>
        skill.skillType === 'ultimate' &&
        skill.costs.some(cost => cost.resource === 'ultimateEnergy'),
    )
  )
    return undefined;
  return resolveMaxUltimateEnergy({
    operatorId: operator.slug,
    skills: applyOperatorCostPatches(skills, resolveActiveOperatorUpgrades(build, operator)),
  });
}

/** 新场景从无恢复限制的资源状态开始。 */
export function resolveScenarioOperatorResourceRules(
  operators: readonly CombatOperatorProgram[],
): ReadonlyMap<string, ResolvedOperatorResourceRules> {
  const rules = new Map<string, ResolvedOperatorResourceRules>();
  for (const operator of operators) {
    const { panel, operatorId } = operator;
    if (panel?.operatorId !== operatorId) {
      throw new Error(`operator '${operator.operatorId}' has no resolved panel for resource rules`);
    }
    // 终结技能量上限来自养成后的完整定义，独立于是否放置技能块。
    const maxUltimateEnergy = resolveMaxUltimateEnergy({
      operatorId,
      skills: operator.definitionSkillPrograms ?? operator.skills,
    });
    rules.set(operator.operatorId, {
      ...(maxUltimateEnergy === undefined ? {} : { maxUltimateEnergy }),
      ultimateEnergyGainMultiplier: panel.ultimateEnergyGainEfficiency,
      allowedUltimateEnergyRecoveryTags: null,
    });
  }
  return rules;
}
