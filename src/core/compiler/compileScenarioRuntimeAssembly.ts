import { resolveBattleSettings, orderComboOperators } from '../project/battleSettings';
import { enemyTargetInputs } from '../project/scenarioMarkers';
import { compileScenarioMarkerInputs } from './compileScenarioInputs';
import { levelEnemies } from '../project/level';
/** 场景只编译一次，初次运行与切面恢复共享同一份程序。 */
import type {
  CombatOperatorProgram,
  CombatSkillCastProgram,
  CombatRuntimeScenarioOptions,
} from '../combat/runtime/combatRuntimeProgram';
import type { CombatRuntimeAssemblyOptions } from '../combat/runtime/combatRuntimeAssembly';
import type {
  CombatOperatorRuntimeBindings,
  CombatRuntimeOperator,
} from '../combat/runtime/combatRuntimeEnvironment';
import {
  isOperatorControlledAt,
  resolveControlledOperator,
} from '../combat/skills/operatorControlTimeline';
import type { GameDataRepository } from '../game-data/gameDataRepository';
import type { OperatorDefinition } from '../game-data/operatorDefinition';
import { compareCombatNumbers } from '../math/combatNumbers.ts';
import {
  compileMechanics,
  MechanicAdapterRegistry,
  type CompiledMechanics,
} from '../scenarioMechanics/mechanicCompiler';
import { resolveControlTimeline } from '../project/resolveControlTimeline';
import type { ScenarioDocument } from '../project/schema';
import { resolveScenarioInitialFrame } from '../project/skillCastPlacement';
import type { CompiledEquipmentContribution } from './compileEquipment';
import { compileGlobalEffects } from './compileGlobalEffects';
import { compileScenarioEnemyInstances } from './compileScenarioEnemyInstances';
import { compileResolvedScenarioEquipment } from './compileScenarioEquipment';
import {
  compileScenarioResources,
  type CompileScenarioResourcesOptions,
} from './compileScenarioResources';
import { compileOperatorSkills, compileResolvedScenarioTimeline } from './compileScenarioTimeline';
import { resolveOperatorPanel, type ResolvedOperatorPanel } from './resolveOperatorPanel';
import { resolveScenarioBuilds } from './resolveScenarioBuilds';
import { resolveScenarioOperatorResourceRules } from './resolveScenarioResourceRules';

export type ScenarioRuntimeBuildIndex = Pick<
  GameDataRepository,
  'getOperator' | 'getWeapon' | 'getGear' | 'getGearSet' | 'getGlobalEffect'
> &
  Required<Pick<GameDataRepository, 'actionPrograms' | 'getCommonDefinitionSources'>> &
  Partial<
    Pick<
      GameDataRepository,
      | 'getEnemyStage'
      | 'getEnemy'
      | 'getCommonBuffSource'
      | 'getCommonBuffDefinitions'
      | 'getCommonAbilityEntityDefinitions'
      | 'getMechanic'
      | 'getConsumable'
      | 'getConsumables'
    >
  >;

/** 编译完整运行时装配参数所需的显式依赖。 */
export interface CompileScenarioRuntimeAssemblyOptions {
  /** 逐帧会话只编译构筑与固定定义；人工输入由调用方在此起点之后提交。 */
  readonly liveInputStart?: { frame: number; controlledOperatorId?: string | null };
  readonly index: ScenarioRuntimeBuildIndex;
  readonly resources: Omit<CompileScenarioResourcesOptions, 'operators'>;
  /** 以 `OperatorInstanceDocument.id` 为键，不接受未上场干员。 */
  readonly operatorRuntimeBindings?: ReadonlyMap<string, CombatOperatorRuntimeBindings>;
  /** 只有场景实际选择机制时才要求对应 family 的数据适配器。 */
  readonly mechanicAdapters?: MechanicAdapterRegistry;
}

function compileScenarioMechanics(
  scenario: ScenarioDocument,
  options: CompileScenarioRuntimeAssemblyOptions,
): CompiledMechanics {
  const selected = compileMechanics(
    scenario.mechanics,
    {
      getMechanic: id => options.index.getMechanic?.(id) ?? null,
    },
    options.mechanicAdapters ?? new MechanicAdapterRegistry(),
  );
  const global = compileGlobalEffects(scenario.globalConfig, options.index);
  return {
    sources: selected.sources,
    contributions: [...selected.contributions, ...global.contributions],
    buffDefinitions: global.buffDefinitions,
  };
}

export function compileOperatorEntityBlackboardInitialValues(
  operator: OperatorDefinition,
  panel: ResolvedOperatorPanel,
): Readonly<Record<string, number | string>> {
  const initializers = operator.entityBlackboardInitializers ?? [];
  if (
    operator.entityBlackboard !== undefined &&
    (operator.entityBlackboard === null ||
      typeof operator.entityBlackboard !== 'object' ||
      Array.isArray(operator.entityBlackboard))
  ) {
    throw new TypeError(`operator '${operator.slug}'.entityBlackboard must be a value record`);
  }
  const panelValues = {
    level: panel.level,
    // StoreAttributeValue(MaxHp/FinalNonConverted) 与四维使用同一静态面板投影；
    // 动作执行时从实体黑板读取，不能在生成期烘焙具体构筑数值。
    maxHealth: Math.fround(panel.health),
    strength: Math.fround(panel.attributes.strength),
    agility: Math.fround(panel.attributes.agility),
    intellect: Math.fround(panel.attributes.intellect),
    will: Math.fround(panel.attributes.will),
  };
  for (const [key, value] of Object.entries(operator.entityBlackboard ?? {})) {
    if (key.length === 0 || Object.hasOwn(panelValues, key)) {
      throw new Error(
        `operator '${operator.slug}'.entityBlackboard has empty or reserved key '${key}'`,
      );
    }
    if (typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) {
      throw new TypeError(
        `operator '${operator.slug}'.entityBlackboard.${key} must be a finite number or string`,
      );
    }
  }
  const values: Record<string, number | string> = { ...panelValues, ...operator.entityBlackboard };
  const initialized = new Set<string>();
  for (const [index, initializer] of initializers.entries()) {
    if (!initializer.key.startsWith('EntityBB_') || initializer.key.length === 9) {
      throw new Error(
        `operator '${operator.slug}'.entityBlackboardInitializers[${index}].key must be a non-empty EntityBB_ key`,
      );
    }
    if (initialized.has(initializer.key)) {
      throw new Error(
        `operator '${operator.slug}' duplicates entity blackboard initializer '${initializer.key}'`,
      );
    }
    initialized.add(initializer.key);
    const condition = initializer.condition;
    const matched = compareCombatNumbers(
      panel.attributes[condition.left],
      panel.attributes[condition.right],
      condition.operator,
    );
    const value = matched ? initializer.trueValue : initializer.falseValue;
    if (!Number.isFinite(value)) {
      throw new TypeError(
        `operator '${operator.slug}'.entityBlackboardInitializers[${index}] resolved a non-finite value`,
      );
    }
    // 模板初值先安装，后续 Deck 派生写入可覆盖；不能把这类写入误判为重复模板键。
    values[initializer.key] = Math.fround(value);
  }
  return values;
}

/**
 * 编译逐帧输入实际需要的自定义技能块程序。
 * 返回值属于外部输入计划；创建战斗会话时不会把这些尚未提交的释放装进运行时。
 */
export function compileScenarioCustomSkillCastPrograms(
  scenario: ScenarioDocument,
  index: ScenarioRuntimeBuildIndex,
): readonly CombatSkillCastProgram[] {
  const builds = resolveScenarioBuilds(scenario, index);
  const importsForLevel = index.actionPrograms.compileCommonDefinitions(
    index.getCommonDefinitionSources(),
  ).importsForLevel;
  return builds.flatMap(build => {
    const casts = build.track.skillCasts.filter(cast => cast.customDefinition !== undefined);
    if (casts.length === 0) return [];
    const panel = resolveOperatorPanel(build);
    return compileOperatorSkills(
      {
        operatorId: build.track.id,
        build: build.operatorInstance,
        operator: build.operator,
        commonAbilityEntityDefinitions: index.getCommonAbilityEntityDefinitions?.(),
        buildAttributes: panel.attributes,
        programs: index.actionPrograms,
        importsForLevel,
      },
      casts,
      'casts',
    ).skillCasts;
  });
}

function bindOperatorRuntimes(
  operators: readonly CombatOperatorProgram[],
  bindings: ReadonlyMap<string, CombatOperatorRuntimeBindings> | undefined,
): readonly CombatRuntimeOperator[] {
  if (bindings === undefined) return operators;
  const activeOperatorIds = new Set(operators.map(operator => operator.operatorId));
  for (const operatorId of bindings.keys()) {
    if (!activeOperatorIds.has(operatorId)) {
      throw new Error(`runtime bindings reference inactive operator build '${operatorId}'`);
    }
  }

  return operators.map(operator => {
    const runtime = bindings.get(operator.operatorId);
    if (runtime === undefined) return operator;
    // 身份与技能程序始终以编译结果为准，运行环境只能补充实体级运行时对象。
    return { ...runtime, ...operator };
  });
}

export type CompiledScenarioRuntime = CombatRuntimeScenarioOptions &
  Pick<
    CombatRuntimeAssemblyOptions,
    'initialFrame' | 'deferInitialInput' | 'comboSkillOrder' | 'operators'
  >;

/** 编译队伍、敌人、初始资源与输入，运行环境按分支绑定。 */
export function compileScenarioRuntimeAssembly(
  scenario: ScenarioDocument,
  options: CompileScenarioRuntimeAssemblyOptions,
): CompiledScenarioRuntime {
  // 空白的战前准备区不推进模拟。实际输入和实时输入都必须从可编辑范围内开始。
  const initialFrame = options.liveInputStart?.frame ?? resolveScenarioInitialFrame(scenario);
  if (
    !Number.isSafeInteger(initialFrame) ||
    initialFrame < -scenario.battle.prepFrames ||
    initialFrame > 0
  ) {
    throw new RangeError('initial frame must be between the preparation start and frame zero');
  }
  const mechanics = compileScenarioMechanics(scenario, options);
  const mechanicInitializations = mechanics.contributions.map(entry => {
    if (entry.contribution.kind !== 'battleInitializationSequence')
      throw new Error(
        `mechanic '${entry.mechanicId}' produced an event contribution before scenario event installation is assembled`,
      );
    return {
      sourceKind: 'scenarioMechanic' as const,
      key: `mechanic:${entry.selectionId}:${entry.contributionIndex}`,
      initialBlackboard: {},
      sequence: entry.contribution.sequence,
    };
  });
  const builds = resolveScenarioBuilds(scenario, options.index);
  const commonDefinitionSources = options.index.getCommonDefinitionSources();
  const commonDefinitions = options.index.getCommonAbilityEntityDefinitions?.();
  const compiledCommonDefinitions =
    options.index.actionPrograms.compileCommonDefinitions(commonDefinitionSources);
  const importsForLevel = compiledCommonDefinitions.importsForLevel;
  // 轨道按构筑顺序编译。属性计算和战斗使用同一份装备词条及等级。
  const equipment = compileResolvedScenarioEquipment(builds, options.index.actionPrograms);
  const tracks = builds.map((build, i) => ({
    ...build,
    track: options.liveInputStart === undefined ? build.track : { ...build.track, skillCasts: [] },
    panel: resolveOperatorPanel(build, equipment[i]!.contributions),
  }));
  const timeline = compileResolvedScenarioTimeline(tracks, commonDefinitions, {
    programs: options.index.actionPrograms,
    commonDefinitionSources,
    compiledCommonDefinitions,
    importsForLevel,
  });
  const operators = bindOperatorRuntimes(
    timeline.operators.map((operator, operatorIndex) => {
      const build = tracks[operatorIndex]!;
      const { panel, trackIndex } = build;
      const compiledEquipment = equipment[operatorIndex]!;
      const equipmentContributions = compiledEquipment.contributions;
      const equipmentBuffDefinitions = mergeEquipmentBuffDefinitions(
        operator.operatorId,
        { ...operator.buffDefinitions, ...mechanics.buffDefinitions },
        equipmentContributions,
        compiledEquipment.buffDefinitions,
      );
      const equipmentInitializationPrograms = equipmentContributions.flatMap(
        (contribution, contributionIndex) => {
          const anchor =
            contribution.initializationSequence ??
            contribution.enableSequence ??
            contribution.eventHandlers[0]?.sequence;
          if (anchor === undefined) return [];
          return [
            {
              key: equipmentContributionKey(contribution),
              equipmentContributionIndex: contributionIndex,
              ...(contribution.enableSequence === undefined
                ? {}
                : { enableSequence: contribution.enableSequence }),
              sequence: contribution.initializationSequence ?? {
                graph: anchor.graph,
                entry: null,
                callSite: `equipment:${equipmentContributionKey(contribution)}:initialization`,
              },
            },
          ];
        },
      );
      return {
        ...operator,
        ...(build.operator.dodgeSkillId === undefined
          ? {}
          : {
              dodgeProgram: {
                skillId: build.operator.dodgeSkillId,
                dashBuffs: build.operator.dashBuffs ?? [],
              },
            }),
        element: build.operator.element,
        characterTypeId: build.operator.characterTypeId,
        squadSlotIndex: trackIndex,
        operatorRole: build.operator.role,
        weaponType: build.operator.weaponType,
        ...(Object.keys(equipmentBuffDefinitions).length === 0
          ? {}
          : { buffDefinitions: equipmentBuffDefinitions }),
        initializationPrograms: [
          ...(operator.initializationPrograms ?? []),
          ...equipmentInitializationPrograms,
          ...(operatorIndex === 0 ? mechanicInitializations : []),
        ],
        panel,
        initialEntityBlackboard: compileOperatorEntityBlackboardInitialValues(
          build.operator,
          panel,
        ),
        equipmentContributions,
      };
    }),
    options.operatorRuntimeBindings,
  );
  const resources = compileScenarioResources(scenario, {
    ...options.resources,
    operators: resolveScenarioOperatorResourceRules(operators),
  });
  const settings = resolveBattleSettings(scenario.battle);
  const markers =
    options.liveInputStart === undefined ? compileScenarioMarkerInputs(scenario) : undefined;
  const controlTimeline = resolveControlTimeline(
    scenario.tracks,
    markers?.switches ?? [],
    initialFrame,
    options.liveInputStart?.controlledOperatorId,
  );
  const enemyPrograms = compileScenarioEnemyInstances(
    levelEnemies(scenario.level),
    initialFrame,
    options.index,
  );
  return {
    enemyPrograms,
    initialFrame,
    automaticPickup: settings.automaticPickup,
    enemyTargeting: {
      order: [...enemyPrograms.keys()],
      switches: enemyTargetInputs(scenario),
    },
    squadSlotCount: scenario.tracks.length,
    operatorControl: {
      initialOperatorId: resolveControlledOperator(controlTimeline, initialFrame),
      automaticSwitches: settings.automaticControlSwitches,
      scheduledSwitches: markers?.scheduledSwitches ?? [],
    },
    ...(settings.comboSkillPriorityEnabled
      ? {
          comboSkillOrder: orderComboOperators(
            operators,
            scenario.battle.comboSkillPriority?.operatorOrder,
            operator => operator.operatorId,
          ).map(operator => operator.operatorId),
        }
      : {}),
    ...(options.liveInputStart === undefined ? {} : { deferInitialInput: true }),
    resources,
    ...(scenario.battle.enemyAutomaticDeath === undefined
      ? {}
      : { enemyAutomaticDeath: scenario.battle.enemyAutomaticDeath }),
    operators,
    ...(operators.length === 0 && mechanicInitializations.length
      ? {
          sceneInitialization: {
            programs: mechanicInitializations,
            buffDefinitions: {
              ...compiledCommonDefinitions.buffDefinitions,
              ...mechanics.buffDefinitions,
            },
          },
        }
      : {}),
    consumables: options.index.getConsumables?.() ?? [],
    consumableUses: markers?.consumableUses ?? [],
    inputs: timeline.inputs,
    ...(timeline.skillInputGroups === undefined
      ? {}
      : { skillInputGroups: timeline.skillInputGroups }),
    externalEvents: markers?.externalEvents ?? [],
    dodgeInputs: markers?.dodges ?? [],
    isOperatorControlled: (operatorId, frame) =>
      isOperatorControlledAt(controlTimeline, operatorId, frame),
  };
}

function mergeEquipmentBuffDefinitions(
  operatorId: string,
  existing: NonNullable<CombatOperatorProgram['buffDefinitions']>,
  contributions: readonly CompiledEquipmentContribution[],
  weaponBuffs: CombatOperatorProgram['buffDefinitions'],
): NonNullable<CombatOperatorProgram['buffDefinitions']> {
  const merged = { ...existing };
  const collections = [
    { key: 'weapon', definitions: weaponBuffs },
    ...contributions.map(contribution => ({
      key: equipmentContributionKey(contribution),
      definitions: contribution.buffDefinitions,
    })),
  ];
  for (const collection of collections) {
    for (const [buffId, definition] of Object.entries(collection.definitions ?? {})) {
      if (buffId in merged) {
        throw new Error(
          `operator '${operatorId}' equipment '${collection.key}' duplicates Buff definition '${buffId}'`,
        );
      }
      merged[buffId] = definition;
    }
  }
  return merged;
}

function equipmentContributionKey(contribution: CompiledEquipmentContribution): string {
  const source = contribution.source;
  switch (source.kind) {
    case 'gearSet':
      return `gear-set:${source.slug}`;
    case 'gearTrait':
      return `gear-trait:${source.slug}:${source.traitKey}`;
    case 'weaponTrait':
      return `weapon-trait:${source.slug}:${source.traitKey}`;
  }
}
