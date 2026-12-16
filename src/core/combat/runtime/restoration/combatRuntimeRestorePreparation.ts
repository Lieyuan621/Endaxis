/**
 * 在创建任何运行时对象前检查整场恢复候选的数据拓扑。
 *
 * 本文件只核对保存图与当前固定程序是否属于同一场战斗，并验证整图复制必须保留的共享引用。
 * 它不复制数据、不创建对象、不执行初始化，也不是可单独使用的整场恢复入口。完整装配会在本检查
 * 通过后，按共享层、环境、实体和跨容器关系的顺序绑定同一份候选数据。
 */
import { indexOperatorSkills, type CombatOperatorProgram } from '../combatRuntimeProgram';
import type { CombatOperatorState, CombatStateGraph } from '../../state/combatState';
import type { SkillRuntimeState } from '../../state/abilityState';
import type { CompiledSkillProgram } from '../../../compiler/combatProgram';
import { type CombatSkillPrograms, skillStateKey } from '../../skills/combatSkillPrograms';
import { requiresEquipmentRuntime } from '../../abilities/equipmentEventRuntime';
import { validateCombatBuffRestore } from './combatRuntimeBuffRestorePreflight';

export interface PreparedCombatSkillRestoreBinding {
  readonly program: CompiledSkillProgram;
  readonly state: SkillRuntimeState;
}

export interface CombatRuntimeRestorePreparation {
  readonly graph: CombatStateGraph;
  readonly programs: ReadonlyMap<string, CombatOperatorProgram>;
  readonly operators: ReadonlyMap<string, CombatOperatorState>;
  readonly skills: ReadonlyMap<string, readonly PreparedCombatSkillRestoreBinding[]>;
}

function requireExactKeys(
  actual: ReadonlyMap<string, unknown>,
  expected: ReadonlySet<string>,
  label: string,
): void {
  for (const key of actual.keys()) {
    if (!expected.has(key)) throw new Error(`restored ${label} has unknown key '${key}'`);
  }
  for (const key of expected) {
    if (!actual.has(key)) throw new Error(`restored ${label} is missing key '${key}'`);
  }
}

function validateOperatorState(program: CombatOperatorProgram, state: CombatOperatorState): void {
  if (state.buffs !== null && state.buffs.entityBlackboard !== state.blackboard) {
    throw new Error(`restored operator '${program.operatorId}' Buffs use another blackboard`);
  }

  requireExactKeys(
    state.passives,
    new Set((program.passivePrograms ?? []).map(passive => passive.key)),
    `operator '${program.operatorId}' passives`,
  );
  for (const [key, passive] of state.passives) {
    if (passive.blackboard.entity !== state.blackboard) {
      throw new Error(
        `restored passive '${program.operatorId}:${key}' uses another entity blackboard`,
      );
    }
  }
  requireExactKeys(
    state.initializations,
    new Set((program.initializationPrograms ?? []).map(initialization => initialization.key)),
    `operator '${program.operatorId}' initializations`,
  );
  requireExactKeys(
    state.comboConditions,
    new Set((program.comboConditionPrograms ?? []).map(condition => condition.key)),
    `operator '${program.operatorId}' combo conditions`,
  );
  for (const [key, condition] of state.comboConditions) {
    if (condition.blackboard.entity !== state.blackboard) {
      throw new Error(
        `restored combo condition '${program.operatorId}:${key}' uses another entity blackboard`,
      );
    }
  }

  const hasEquipmentRuntime = (program.equipmentContributions ?? []).some(requiresEquipmentRuntime);
  if ((state.equipment !== null) !== hasEquipmentRuntime) {
    throw new Error(`restored operator '${program.operatorId}' equipment topology does not match`);
  }
  if (state.equipment !== null) {
    const expectedContributions = new Set(
      (program.equipmentContributions ?? [])
        .map((contribution, index) => ({ contribution, index }))
        .filter(({ contribution }) => requiresEquipmentRuntime(contribution))
        .map(({ index }) => index),
    );
    for (const index of state.equipment.contributions.keys()) {
      if (!expectedContributions.has(index)) {
        throw new Error(
          `restored operator '${program.operatorId}' has unknown equipment contribution '${index}'`,
        );
      }
    }
    for (const index of expectedContributions) {
      if (!state.equipment.contributions.has(index)) {
        throw new Error(
          `restored operator '${program.operatorId}' is missing equipment contribution '${index}'`,
        );
      }
    }
  }
  for (const initialization of program.initializationPrograms ?? []) {
    const saved = state.initializations.get(initialization.key)!;
    if (saved.key !== initialization.key) {
      throw new Error(
        `restored initialization '${program.operatorId}:${initialization.key}' has another key`,
      );
    }
    if (saved.equipmentContributionIndex !== initialization.equipmentContributionIndex) {
      throw new Error(
        `restored initialization '${program.operatorId}:${initialization.key}' has another equipment contribution`,
      );
    }
    if ((saved.enableSequence === null) !== (initialization.enableSequence === undefined)) {
      throw new Error(
        `restored initialization '${program.operatorId}:${initialization.key}' has a different enable sequence`,
      );
    }
    if (initialization.equipmentContributionIndex === undefined) {
      if (saved.blackboard.entity !== undefined) {
        throw new Error(
          `restored initialization '${program.operatorId}:${initialization.key}' unexpectedly uses an entity blackboard`,
        );
      }
    } else {
      const equipmentBlackboard = state.equipment?.contributions.get(
        initialization.equipmentContributionIndex,
      )?.blackboard;
      if (saved.blackboard !== equipmentBlackboard) {
        throw new Error(
          `restored initialization '${program.operatorId}:${initialization.key}' uses another equipment blackboard`,
        );
      }
    }
  }
  if ((state.upgradeEvents !== null) !== (program.upgradeEventPrograms?.length ?? 0) > 0) {
    throw new Error(
      `restored operator '${program.operatorId}' upgrade event topology does not match`,
    );
  }
  if (state.upgradeEvents !== null) {
    const upgradePrograms = program.upgradeEventPrograms ?? [];
    if (
      state.upgradeEvents.programs.length !== upgradePrograms.length ||
      state.upgradeEvents.programs.some((saved, index) => saved.key !== upgradePrograms[index]!.key)
    ) {
      throw new Error(
        `restored operator '${program.operatorId}' upgrade event order does not match`,
      );
    }
  }
}

function validateAbilityEntityBuffTopology(graph: CombatStateGraph): void {
  for (const [instanceId, entity] of graph.instances.abilityEntities.instances) {
    if (instanceId !== entity.instanceId) {
      throw new Error(
        `restored AbilityEntity directory key '${instanceId}' does not match instance '${entity.instanceId}'`,
      );
    }
    if (!entity.buffContainerCreated) {
      if (entity.buffs !== null) {
        throw new Error(`restored AbilityEntity '${instanceId}' has Buff data before creation`);
      }
      continue;
    }
    if (entity.buffs === null) {
      throw new Error(`restored AbilityEntity '${instanceId}' created Buff container has no data`);
    }
    if (entity.buffs.entityBlackboard !== entity.blackboard) {
      throw new Error(`restored AbilityEntity '${instanceId}' Buffs use another blackboard`);
    }
  }
}

/**
 * 按切面中的顺序接回已实例化的施放。尚未发生的施放只留在程序中。
 * 逐帧输入可以增加施放，但它必须属于原有技能并且已登记在当前分支。
 */
function prepareOperatorSkills(
  operator: CombatOperatorProgram,
  state: CombatOperatorState,
  fixedPrograms: CombatSkillPrograms,
) {
  const { operatorId } = operator;
  const configured = indexOperatorSkills(operator);
  const cooldowns = new Set(
    (operator.skillCooldownPrograms ?? operator.definitionSkillPrograms ?? []).map(
      skill => skill.skillId,
    ),
  );
  for (const [key, { program, castId }] of configured) {
    cooldowns.add(program.skillId);
    if (castId === undefined && !state.skills.has(key))
      throw new Error(`restored operator '${operatorId}' is missing skill '${key}'`);
  }
  requireExactKeys(state.cooldowns, cooldowns, `operator '${operatorId}' cooldowns`);
  const bindings: PreparedCombatSkillRestoreBinding[] = [];
  const additional: NonNullable<CombatOperatorProgram['skillCasts']>[number][] = [];
  for (const [key, skill] of state.skills) {
    const fullKey = `${operatorId}\u0000${key}`;
    const { program, castId } = fixedPrograms.resolve(fullKey);
    if (skill.castId !== (castId ?? null))
      throw new Error(`restored operator '${operatorId}' skill '${key}' has another cast identity`);
    const entry = configured.get(key);
    if (!entry) {
      if (
        castId === undefined ||
        program.operatorId !== operatorId ||
        !configured.has(skillStateKey(program.skillId))
      )
        throw new Error(`restored dynamic skill '${fullKey}' uses another definition`);
      additional.push({ castId, program });
    } else if (entry.program !== program) {
      throw new Error(`restored skill '${operatorId}:${key}' uses another program`);
    }
    if (skill.cooldown !== state.cooldowns.get(program.skillId))
      throw new Error(`restored skill '${operatorId}:${key}' uses another cooldown ledger`);
    if (skill.blackboard.entity !== state.blackboard)
      throw new Error(`restored skill '${operatorId}:${key}' uses another entity blackboard`);
    bindings.push({ program, state: skill });
  }
  return {
    bindings,
    program:
      additional.length === 0
        ? operator
        : { ...operator, skillCasts: [...(operator.skillCasts ?? []), ...additional] },
  };
}

/**
 * 对已经由切面树复制出的候选图做只读预检。返回值只整理阶段输入，所有字段仍直接引用候选图。
 */
export function prepareCombatRuntimeRestore(
  graph: CombatStateGraph,
  programs: readonly CombatOperatorProgram[],
  fixedSkillPrograms: CombatSkillPrograms,
): CombatRuntimeRestorePreparation {
  const programsById = new Map<string, CombatOperatorProgram>();
  for (const program of programs) {
    if (programsById.has(program.operatorId)) {
      throw new Error(`duplicate combat operator '${program.operatorId}'`);
    }
    programsById.set(program.operatorId, program);
  }
  const programIds = new Set(programsById.keys());
  requireExactKeys(graph.operators, programIds, 'operator directory');
  requireExactKeys(graph.inputs.control, programIds, 'control operator directory');

  const squadIds = graph.shared.resources.squad.map(member => member.operatorId);
  const expectedOrder = programs.map(program => program.operatorId);
  if (
    squadIds.length !== expectedOrder.length ||
    squadIds.some((operatorId, index) => operatorId !== expectedOrder[index])
  ) {
    throw new Error('restored resource squad order does not match combat operators');
  }
  requireExactKeys(graph.shared.resources.operators, programIds, 'resource operator directory');
  for (const member of graph.shared.resources.squad) {
    if (graph.shared.resources.operators.get(member.operatorId) !== member) {
      throw new Error(`restored resource operator '${member.operatorId}' uses another ledger`);
    }
  }
  const skills = new Map<string, readonly PreparedCombatSkillRestoreBinding[]>();
  for (const operator of programs) {
    const state = graph.operators.get(operator.operatorId)!;
    const { bindings, program } = prepareOperatorSkills(operator, state, fixedSkillPrograms);
    validateOperatorState(program, state);
    skills.set(operator.operatorId, bindings);
    programsById.set(operator.operatorId, program);
  }
  validateAbilityEntityBuffTopology(graph);
  validateCombatBuffRestore(graph);
  return Object.freeze({
    graph,
    programs: programsById,
    operators: graph.operators,
    skills,
  });
}
