/**
 * 把构筑中启用的天赋、潜能统一解析为编译期养成计划，并将已支持的修正应用到技能程序。
 * 各编译阶段应复用这里的选择结果；运行时只消费修正后的程序，不再解释养成 DSL。
 */
import type { ActionGraphReference } from '../../../packages/game-data-contract/src/actionGraph';
import type { BuildCondition } from '../../../packages/game-data-contract/src/conditions';
import { isOperatorPassiveAbilityEvent } from '../game-data/definitionGuards.ts';
import type {
  OperatorAttribute,
  OperatorDefinition,
  OperatorPassiveSkillDefinition,
  OperatorUpgradeDefinition,
  UpgradeModifierDefinition,
} from '../game-data/operatorDefinition';
import { compareCombatNumbers } from '../math/combatNumbers.ts';
import type { OperatorInstanceDocument } from '../project/schema';
import type {
  CompiledGraphEntry,
  CompiledOperatorInitializationProgram,
  CompiledOperatorPassiveProgram,
  CompiledOperatorUpgradeEventProgram,
  CompiledSkillProgram,
} from './combatProgram';
import { resolveLevelValue, resolveBlackboardValues } from './compileActionValues';
import { compilePassiveProgram } from './compileProgramEntries';
import { createActionGraphCompilation } from './compileActionGraph';
export type CompileUpgradeEntry = (
  entry: ActionGraphReference,
  level: number,
  path: string,
  owner: OperatorPassiveSkillDefinition | OperatorUpgradeDefinition,
) => CompiledGraphEntry;

export interface ActiveOperatorUpgrade {
  readonly source: 'talent' | 'potential';
  /** Zero-based fixed slot within the source collection. */
  readonly index: number;
  readonly level: number;
  readonly definition: OperatorUpgradeDefinition;
}

/** 解析构筑当前实际启用的养成项；返回顺序固定为天赋声明顺序、潜能解锁顺序。 */
export function resolveActiveOperatorUpgrades(
  build: OperatorInstanceDocument,
  operator: OperatorDefinition,
): readonly ActiveOperatorUpgrade[] {
  const active: ActiveOperatorUpgrade[] = [];
  const knownTalentIndexes = new Set(operator.talents.map((_, index) => String(index)));

  for (const [key, level] of Object.entries(build.talentStates)) {
    if (!knownTalentIndexes.has(key) && level !== 0) {
      throw new RangeError(`operator talent state '${key}' does not exist`);
    }
  }
  operator.talents.forEach((definition, index) => {
    const level = build.talentStates[String(index)] ?? 0;
    if (!Number.isInteger(level) || level < 0 || level > definition.levels) {
      throw new RangeError(
        `operator talent slot ${index + 1} must be an integer between 0 and ${definition.levels}`,
      );
    }
    if (level > 0) active.push({ source: 'talent', index, level, definition });
  });

  const totalPotential = operator.potentials.reduce(
    (sum, definition) => sum + definition.levels,
    0,
  );
  if (
    !Number.isInteger(build.potential) ||
    build.potential < 0 ||
    build.potential > totalPotential
  ) {
    throw new RangeError(`operator potential must be an integer between 0 and ${totalPotential}`);
  }
  let remainingPotential = build.potential;
  for (const [index, definition] of operator.potentials.entries()) {
    if (remainingPotential <= 0) break;
    const level = Math.min(remainingPotential, definition.levels);
    active.push({ source: 'potential', index, level, definition });
    remainingPotential -= level;
  }
  return active;
}

function* activeModifiers(upgrades: readonly ActiveOperatorUpgrade[]) {
  for (const { definition, level, source, index } of upgrades) {
    for (const [i, modifier] of (definition.modifiers ?? []).entries()) {
      yield { modifier, level, path: `${source} '${index}'.modifiers[${i}]` };
    }
  }
}

function matchesBuildCondition(
  condition: BuildCondition | undefined,
  attributes: Readonly<Record<OperatorAttribute, number>> | undefined,
  path: string,
): boolean {
  if (condition === undefined) return true;
  if (attributes === undefined) {
    throw new Error(`${path}.condition requires resolved final build attributes`);
  }
  return compareCombatNumbers(
    attributes[condition.left],
    attributes[condition.right],
    condition.operator,
  );
}

/**
 * 将已启用养成项中的原生常驻被动编译为单等级程序。
 * 声明顺序决定启用顺序；重复 key 会让 Buff 和事件归因不稳定，因此直接拒绝。
 */
export function compileOperatorPassivePrograms(
  upgrades: readonly ActiveOperatorUpgrade[],
  basePassives: readonly OperatorPassiveSkillDefinition[],
  skillLevels: OperatorInstanceDocument['skillLevels'] | undefined,
  compileEntry: CompileUpgradeEntry,
): readonly CompiledOperatorPassiveProgram[] {
  const programs = new Map<string, CompiledOperatorPassiveProgram>();
  function add(passive: OperatorPassiveSkillDefinition, level: number, path: string) {
    if (passive.key.length === 0) throw new Error(`${path}.key must not be empty`);
    if (programs.has(passive.key)) throw new Error(`${path} duplicates passive '${passive.key}'`);
    for (const [index, response] of (passive.abilityEventResponses ?? []).entries()) {
      if (!isOperatorPassiveAbilityEvent(response.event) || !Number.isInteger(response.priority))
        throw new Error(`${path}.abilityEventResponses[${index}]: invalid event or priority`);
    }
    programs.set(
      passive.key,
      compilePassiveProgram(passive, level, 'upgrade', path, (entry, entryPath) =>
        compileEntry(entry, level, entryPath, passive),
      ),
    );
  }
  for (const [index, passive] of basePassives.entries()) {
    const path = `operator.passiveSkills[${index}]`;
    const level = passive.levelSource === undefined ? 1 : skillLevels?.[passive.levelSource];
    if (level === undefined) throw new Error(`${path}.levelSource requires operator skill levels`);
    add(passive, level, path);
  }
  for (const upgrade of upgrades) {
    for (const [index, passive] of (upgrade.definition.passiveSkills ?? []).entries()) {
      add(passive, upgrade.level, `${upgrade.source} '${upgrade.index}'.passiveSkills[${index}]`);
    }
  }
  // 先收齐所有被动，再按养成顺序应用修正。覆盖已有键不会改变被动的启用顺序。
  for (const { modifier, level, path } of activeModifiers(upgrades)) {
    if (modifier.kind !== 'patchPassiveBlackboard') continue;
    const program = programs.get(modifier.passiveSkillKey);
    if (!program) continue; // 关闭天赋时，潜能仍可存在。
    const value = resolveLevelValue(modifier.value, level, `${path}.value`, 'upgrade');
    if (!Object.hasOwn(program.initialBlackboard, modifier.blackboardKey))
      throw new Error(`${path} references missing passive blackboard '${modifier.blackboardKey}'`);
    programs.set(program.key, {
      ...program,
      initialBlackboard: patchBlackboard(program.initialBlackboard, modifier, value),
    });
  }
  return [...programs.values()];
}

function patchBlackboard(
  values: CompiledSkillProgram['initialBlackboard'],
  modifier: Extract<
    UpgradeModifierDefinition,
    { kind: 'patchSkillBlackboard' | 'patchPassiveBlackboard' }
  >,
  value: number,
) {
  const { blackboardKey, operation } = modifier;
  const previous = Object.hasOwn(values, blackboardKey) ? values[blackboardKey]! : 0;
  const next =
    operation === 'add' ? previous + value : operation === 'multiply' ? previous * value : value;
  return { ...values, [blackboardKey]: Math.fround(next) };
}

/** 将直接附着 Buff 等养成初始化行为编译为独立的一次性程序。 */
export function compileOperatorInitializationPrograms(
  upgrades: readonly ActiveOperatorUpgrade[],
  compileEntry: CompileUpgradeEntry,
): readonly CompiledOperatorInitializationProgram[] {
  return upgrades.flatMap(upgrade => {
    const sequence = upgrade.definition.initializationSequence;
    const attachedBuffs = (upgrade.definition.attachedBuffs ?? []).filter(
      installation =>
        installation.enabledLevels === undefined ||
        installation.enabledLevels.includes(upgrade.level),
    );
    if (sequence !== undefined && (upgrade.definition.attachedBuffs?.length ?? 0) > 0) {
      throw new Error(
        `${upgrade.source} '${upgrade.index}' mixes direct Buff installations with an initialization program`,
      );
    }
    if (sequence === undefined && attachedBuffs.length === 0) return [];
    const path = `${upgrade.source} '${upgrade.index}'`;
    const compiledSequence =
      sequence === undefined
        ? createActionGraphCompilation(
            {
              nodes: Object.fromEntries(
                attachedBuffs.map((installation, index) => [
                  `install:${index}`,
                  {
                    action: {
                      kind: 'applyBuff' as const,
                      parameters: {
                        buffs: [
                          {
                            buffId: installation.buffId,
                            blackboardAssignments: Object.fromEntries(
                              Object.entries(installation.blackboardAssignments ?? {}).map(
                                ([key, value]) => [
                                  key,
                                  {
                                    kind: 'constant' as const,
                                    value: resolveLevelValue(
                                      value,
                                      upgrade.level,
                                      `${path}.attachedBuffs[${index}].blackboardAssignments.${key}`,
                                      'upgrade',
                                    ),
                                  },
                                ],
                              ),
                            ),
                          },
                        ],
                        targets: { kind: 'fixed' as const, target: 'caster' as const },
                        inheritSourceSkillCastInfo: false,
                      },
                    },
                    next: index + 1 < attachedBuffs.length ? `install:${index + 1}` : null,
                  },
                ]),
              ),
            },
            0,
          ).compileEntry({ $sequence: 'install:0' }, `${path}.attachedBuffs`)
        : compileEntry(
            sequence,
            upgrade.level,
            `${path}.initializationSequence`,
            upgrade.definition,
          );
    return [
      {
        key: `${upgrade.source}:${upgrade.index}`,
        sequence: compiledSequence,
      },
    ];
  });
}

type SkillCostProgram = Pick<CompiledSkillProgram, 'skillId' | 'costs'>;
type CostMultiplier = Extract<UpgradeModifierDefinition, { kind: 'multiplySkillCost' }>;

/** 同一槽位可以放置多次，修正应覆盖所有对应的程序。 */
function matchingSkills(
  programs: readonly Pick<CompiledSkillProgram, 'skillId' | 'executionSkillId'>[],
  modifier: Extract<UpgradeModifierDefinition, { skillKey: string }>,
) {
  const useExecution = modifier.kind === 'patchSkillBlackboard' || modifier.kind === 'addSkillStat';
  const indices: number[] = [];
  for (let i = 0; i < programs.length; i++) {
    const { skillId, executionSkillId } = programs[i]!;
    if ((useExecution ? (executionSkillId ?? skillId) : skillId) === modifier.skillKey)
      indices.push(i);
  }
  return indices;
}

// 同一技能可以连续受到多项修正。首次写入才复制程序，未改动的程序保留引用。
function draftSkills<T extends SkillCostProgram>(programs: readonly T[]) {
  const result = programs.slice();
  function edit(index: number): { -readonly [K in keyof T]: T[K] } {
    if (result[index] === programs[index]) result[index] = { ...programs[index]! };
    return result[index]!;
  }
  return { result, edit };
}

function requireTargets(indices: readonly number[], skillKey: string, path: string) {
  if (!indices.length) throw new Error(`${path} references missing skill '${skillKey}'`);
  return indices;
}

function multiplySkillCost(
  edit: (index: number) => { costs: SkillCostProgram['costs'] },
  indices: readonly number[],
  modifier: CostMultiplier,
  path: string,
) {
  const { multiplier, resource, skillKey } = modifier;
  if (!Number.isFinite(multiplier) || multiplier < 0)
    throw new RangeError(`${path}.multiplier must be a non-negative finite number`);
  for (const index of requireTargets(indices, skillKey, path)) {
    const program = edit(index);
    if (!program.costs.some(cost => cost.resource === resource))
      throw new Error(`${path} target '${skillKey}' has no '${resource}' cost`);
    program.costs = program.costs.map(cost =>
      cost.resource === resource ? { ...cost, value: cost.value * multiplier } : cost,
    );
  }
}

/** 面板查询只需要槽位的资源费用，不编译技能的其余行为。 */
export function applyOperatorCostPatches<T extends SkillCostProgram>(
  programs: readonly T[],
  upgrades: readonly ActiveOperatorUpgrade[],
): readonly T[] {
  const { result, edit } = draftSkills(programs);
  for (const { modifier, path } of activeModifiers(upgrades)) {
    if (modifier.kind !== 'multiplySkillCost') continue;
    multiplySkillCost(edit, matchingSkills(programs, modifier), modifier, path);
  }
  return result;
}

/**
 * 按养成声明顺序修正技能程序。费用和冷却跟随槽位，黑板和技能属性跟随实际执行体。
 * 场景只编译已放置的技能时，可以跳过未匹配的修正。完整编译仍检查所有引用。
 */
export function applyOperatorUpgradeSkillPatches(
  programs: readonly CompiledSkillProgram[],
  upgrades: readonly ActiveOperatorUpgrade[],
  options: {
    readonly skipUncompiledSkills?: boolean;
    readonly buildAttributes?: Readonly<Record<OperatorAttribute, number>>;
  } = {},
): readonly CompiledSkillProgram[] {
  const { skipUncompiledSkills, buildAttributes } = options;
  if (!upgrades.length || (skipUncompiledSkills && !programs.length)) return programs;
  const { result, edit } = draftSkills(programs);
  for (const { modifier, level, path } of activeModifiers(upgrades)) {
    switch (modifier.kind) {
      case 'addBuildAttribute':
      case 'modifyBasePanelStat':
      case 'addStaticDamageIncrease':
      case 'addStaticHealingIncrease':
      case 'patchPassiveBlackboard':
        continue;
    }
    if (modifier.kind === 'addConditionalDamage') {
      const { condition } = modifier;
      if (condition.kind !== 'targetStaggered' || condition.target !== 'enemy') {
        throw new Error(
          `${path}.condition only supports targetStaggered for the enemy damage snapshot`,
        );
      }
      const value = resolveLevelValue(modifier.values, level, `${path}.values`, 'upgrade');
      if (!programs.length) throw new Error(`${path} requires at least one compiled skill`);
      for (let i = 0; i < programs.length; i++) {
        const program = edit(i);
        const stats = program.statModifiers;
        program.statModifiers = {
          ...stats,
          damageToStaggeredEnemyIncrease: (stats?.damageToStaggeredEnemyIncrease ?? 0) + value,
        };
      }
      continue;
    }
    const indices = matchingSkills(programs, modifier);
    if (skipUncompiledSkills && !indices.length) continue;
    switch (modifier.kind) {
      case 'multiplySkillCost':
        multiplySkillCost(edit, indices, modifier, path);
        break;
      case 'patchSkillBlackboard': {
        const { minimumUpgradeLevel, maximumUpgradeLevel } = modifier;
        if (
          (minimumUpgradeLevel !== undefined && level < minimumUpgradeLevel) ||
          (maximumUpgradeLevel !== undefined && level > maximumUpgradeLevel)
        )
          break;
        const value = resolveLevelValue(modifier.value, level, `${path}.value`, 'upgrade');
        const targets = requireTargets(indices, modifier.skillKey, path);
        if (!matchesBuildCondition(modifier.condition, buildAttributes, path)) break;
        for (const i of targets) {
          const program = edit(i);
          program.initialBlackboard = patchBlackboard(program.initialBlackboard, modifier, value);
        }
        break;
      }
      case 'addSkillCooldownFrames':
        if (!Number.isInteger(modifier.frames))
          throw new RangeError(`${path}.frames must be an integer frame delta`);
        if (!matchesBuildCondition(modifier.condition, buildAttributes, path)) break;
        for (const i of requireTargets(indices, modifier.skillKey, path)) {
          const program = edit(i);
          if (program.cooldownFrames === undefined)
            throw new Error(`${path} target '${program.skillId}' has no cooldown`);
          const cooldownFrames = program.cooldownFrames + modifier.frames;
          if (cooldownFrames <= 0)
            throw new RangeError(`${path} makes target '${program.skillId}' cooldown non-positive`);
          program.cooldownFrames = cooldownFrames;
        }
        break;
      case 'addSkillStat':
        if (!Number.isFinite(modifier.value)) throw new TypeError(`${path}.value must be finite`);
        for (const i of requireTargets(indices, modifier.skillKey, path)) {
          const program = edit(i);
          program.statModifiers = {
            ...program.statModifiers,
            criticalRate: (program.statModifiers?.criticalRate ?? 0) + modifier.value,
          };
        }
        break;
      default:
        throw new Error(`${path} kind '${modifier.kind}' is not connected to skill compilation`);
    }
  }
  return result;
}

/**
 * 将启用养成项的同步事件动作编译为独立程序；事件监听不伪装成可释放技能。
 */
export function compileOperatorUpgradeEventPrograms(
  upgrades: readonly ActiveOperatorUpgrade[],
  compileEntry: CompileUpgradeEntry,
): readonly CompiledOperatorUpgradeEventProgram[] {
  const programs: CompiledOperatorUpgradeEventProgram[] = [];
  const keys = new Set<string>();
  for (const upgrade of upgrades) {
    for (const [index, handler] of (upgrade.definition.eventHandlers ?? []).entries()) {
      const key = `${upgrade.source}:${upgrade.index}:${index}`;
      if (keys.has(key)) throw new Error(`duplicate operator upgrade event program '${key}'`);
      keys.add(key);
      const path = `${upgrade.source} '${upgrade.index}'.eventHandlers[${index}]`;
      programs.push({
        key,
        event: handler.event,
        initialBlackboard: resolveBlackboardValues(
          handler.blackboard,
          upgrade.level,
          `${path}.blackboard`,
          'upgrade',
        ),
        sequence: compileEntry(
          handler.sequence,
          upgrade.level,
          `${path}.sequence`,
          upgrade.definition,
        ),
      });
    }
  }
  return programs;
}
