import type { SkillDefinition } from '../../../packages/game-data-contract/src/skills.ts';
import { PLAYER_SKILL_INPUTS } from '../game-data/operatorDefinition';
import type {
  ActionGraphDefinitionRepository,
  ActionGraphImports,
} from './actionGraphDefinitionRepository';
import type { CompileUpgradeEntry } from './compileOperatorUpgrades';
/**
 * 把项目中的干员轨道和技能释放位置编译为战斗运行时可直接装配的程序与输入。
 *
 * 每个技能块先选定技能模板或自定义技能定义，再通过 `compileSkill` 编译；
 * 不再从存档快照读取时间轴。`disabled` 从 `presentation` 读取。
 * 基于干员模板的完整 `customDefinition` 会直接参与编译；只有不携带战斗定义的自由展示块失败。
 */
import type { SkillInputGroup } from '../combat/runtime/combatInputRuntime';
import type {
  CombatOperatorProgram,
  CombatSkillCastProgram,
} from '../combat/runtime/combatRuntimeProgram';
import type { ScheduledSkillInput } from '../combat/state/environmentState';
import type { CommonDefinitionSource } from '../game-data/gameDataRepository';
import type {
  OperatorAttribute,
  OperatorDefinition,
  SkillType,
} from '../game-data/operatorDefinition';
import type { OperatorInstanceDocument, SkillCastDocument } from '../project/schema';
import { compileScenarioSkillInputs } from './compileScenarioInputs';
import type { CompiledSkillProgram, CompiledSkillSlotGroup } from './combatProgram';
import { createIndependentAbilityEntityImportResolver } from './compileCommonAbilityEntityImports';
import type { compileCommonDefinitionSources } from './compileCommonDefinitionSources';
import { compileOperatorComboSkillConditions } from './compileOperatorComboSkillConditions';
import {
  applyOperatorUpgradeSkillPatches,
  compileOperatorInitializationPrograms,
  compileOperatorPassivePrograms,
  compileOperatorUpgradeEventPrograms,
  resolveActiveOperatorUpgrades,
} from './compileOperatorUpgrades';
import { compileIndependentBuffResource, compileSkill } from './compileSkill';
import type { ResolvedOperatorPanel } from './resolveOperatorPanel';
import type { ResolvedScenarioBuild } from './resolveScenarioBuilds';
import {
  resolveEffectiveSkillDefinition,
  resolveSkillExecutionDefinition,
  type ResolvedSkillDefinition,
} from './resolveSkillDefinition';

interface OperatorSkillSource {
  readonly operatorId: string;
  readonly build: OperatorInstanceDocument;
  readonly operator: OperatorDefinition;
  readonly buildAttributes?: Readonly<Record<OperatorAttribute, number>>;
  readonly programs: ActionGraphDefinitionRepository;
  readonly commonAbilityEntityDefinitions?: OperatorDefinition['abilityEntityDefinitions'];
  readonly importsForLevel?: (level: number) => ActionGraphImports;
}

/** 场景时间轴进入运行时装配前的纯编译结果，不包含任何可变战斗状态。 */
export interface CompiledScenarioTimeline {
  readonly operators: readonly CombatOperatorProgram[];
  readonly inputs: readonly ScheduledSkillInput[];
  readonly skillInputGroups?: readonly SkillInputGroup[];
}

function requireSkillLevel(build: OperatorInstanceDocument, levelSource: string): number {
  const level = build.skillLevels[levelSource];
  if (level === undefined) {
    throw new Error(`operator '${build.operatorSlug}' has no '${levelSource}' skill level`);
  }
  return level;
}

function requireDefinitionSkillType(
  skill: Pick<SkillDefinition, 'skillType'>,
  path: string,
): SkillType {
  if (skill.skillType === undefined) throw new Error(`${path} has no per-skill combat type`);
  return skill.skillType;
}

function requireDefinitionLevelSource(
  skill: Pick<SkillDefinition, 'levelSource' | 'key'>,
  operatorSlug: string,
) {
  if (skill.levelSource === undefined) {
    throw new Error(
      `operator '${operatorSlug}' skill '${skill.key}' has no per-skill level source`,
    );
  }
  return skill.levelSource;
}

/** 路由包装器保留施放与支付身份，动作入口统一来自执行体；自定义图优先。 */
function compileResolvedSkillProgram(
  { operatorId, build, operator, programs, importsForLevel }: OperatorSkillSource,
  imports: (level: number) => ActionGraphImports,
  resolved: Pick<ResolvedSkillDefinition, 'definition' | 'custom'>,
): CompiledSkillProgram {
  const definition = resolved.definition;
  const route = operator.routedReplacementSkills?.find(
    replacement => replacement.skillId === definition.key,
  );
  const compile = (skill: SkillDefinition, level: number) =>
    compileSkill({
      operatorId,
      programs,
      resourceImports: programs.requiresResourceImports(skill.actionGraph)
        ? imports(level)
        : importsForLevel?.(level),
      skillGroupKey: '',
      skillType: requireDefinitionSkillType(
        skill,
        `operator '${operator.slug}' skill '${skill.key}'`,
      ),
      skillLevel: level,
      skill,
    });
  const wrapper = compile(
    definition,
    definition.skillType === 'dodge'
      ? 1
      : requireSkillLevel(build, requireDefinitionLevelSource(definition, operator.slug)),
  );
  if (route === undefined) return wrapper;
  const execution = resolveSkillExecutionDefinition(resolved, operator);
  if (execution === definition) return { ...wrapper, executionSkillId: route.executionSkillKey };
  const body = compile(
    execution,
    requireSkillLevel(build, requireDefinitionLevelSource(execution, operator.slug)),
  );
  return {
    ...body,
    skillId: wrapper.skillId,
    skillGroupKey: wrapper.skillGroupKey,
    skillType: wrapper.skillType,
    costs: wrapper.costs,
    ...(wrapper.costFrame === undefined ? {} : { costFrame: wrapper.costFrame }),
    ...(wrapper.cooldownFrames === undefined ? {} : { cooldownFrames: wrapper.cooldownFrames }),
    executionSkillId: route.executionSkillKey,
  };
}

/**
 * 同一构筑的模板只编译一次。施放沿用模板程序和养成修正，只补上技能组与施放身份。
 * 自定义块拥有独立的图和黑板。逐帧输入可指定只编译本次提交的块。
 */
export function compileOperatorSkills(
  source: OperatorSkillSource,
  casts: readonly SkillCastDocument[] = [],
  scope: 'all' | 'casts' = 'all',
) {
  const {
    operator,
    build,
    programs,
    importsForLevel,
    commonAbilityEntityDefinitions,
    buildAttributes,
  } = source;
  rejectDuplicateEntities(operator, commonAbilityEntityDefinitions);
  const localEntities = createIndependentAbilityEntityImportResolver(
    operator.abilityEntityDefinitions,
    programs,
    importsForLevel,
  );
  const imports = (level: number) =>
    programs.mergeResourceImports(importsForLevel?.(level), localEntities(level));
  const active = resolveActiveOperatorUpgrades(build, operator);
  const compiled: CompiledSkillProgram[] = [];
  const templates = new Map<SkillDefinition, number>();
  const select = (resolved: Pick<ResolvedSkillDefinition, 'definition' | 'custom'>) => {
    if (!resolved.custom) {
      const existing = templates.get(resolved.definition);
      if (existing !== undefined) return existing;
      templates.set(resolved.definition, compiled.length);
    }
    return compiled.push(compileResolvedSkillProgram(source, imports, resolved)) - 1;
  };
  if (scope === 'all') for (const definition of operator.skills) select({ definition });
  const definitionCount = compiled.length;
  const placed = casts.flatMap(cast => {
    if (cast.presentation?.disabled) return [];
    if (cast.source.kind === 'custom')
      throw new Error(
        `skill cast '${cast.id}' is a presentation-only custom action without a SkillDefinition`,
      );
    const resolved = resolveEffectiveSkillDefinition(cast, operator);
    return [{ castId: cast.id, index: select(resolved), skillGroupKey: resolved.group.key }];
  });
  const patched = applyOperatorUpgradeSkillPatches(compiled, active, {
    skipUncompiledSkills: scope === 'casts',
    buildAttributes,
  });
  const skillCasts = placed.map(({ castId, index, skillGroupKey }): CombatSkillCastProgram => ({
    castId,
    program: { ...patched[index]!, skillGroupKey },
  }));
  return {
    definitionSkillPrograms: patched.slice(0, definitionCount),
    skillCasts,
    imports,
    localEntities,
    active,
  };
}

function rejectDuplicateEntities(
  operator: OperatorDefinition,
  common: OperatorDefinition['abilityEntityDefinitions'],
): void {
  const duplicates = Object.keys(operator.abilityEntityDefinitions ?? {}).filter(id =>
    Object.hasOwn(common ?? {}, id),
  );
  if (duplicates.length)
    throw new Error(
      `operator '${operator.slug}' duplicates shared AbilityEntity definitions: ${duplicates.join(', ')}`,
    );
}

function compileSkillSlotGroups(
  operator: Pick<OperatorDefinition, 'slug' | 'skillSlots' | 'playerActionRoutes'>,
): readonly CompiledSkillSlotGroup[] {
  if (operator.skillSlots === undefined || operator.playerActionRoutes === undefined)
    throw new Error(
      `operator '${operator.slug}' has no imported CharacterData player-action routing`,
    );
  const routes = operator.playerActionRoutes;
  return operator.skillSlots.map(slot => {
    const matching = PLAYER_SKILL_INPUTS.filter(input => {
      const route = routes[input];
      return route?.kind === 'skillSlot' && route.skillSlotKey === slot.key;
    });
    if (matching.length !== 1)
      throw new Error(
        `operator '${operator.slug}' skill slot '${slot.key}' must have exactly one player action route`,
      );
    return { ...slot, input: matching[0]! };
  });
}

interface ResolvedTimelineTrack extends ResolvedScenarioBuild {
  readonly panel: ResolvedOperatorPanel;
}

export interface GraphScenarioContext {
  readonly programs: ActionGraphDefinitionRepository;
  readonly commonDefinitionSources: readonly CommonDefinitionSource[];
  readonly compiledCommonDefinitions?: ReturnType<typeof compileCommonDefinitionSources>;
  readonly importsForLevel?: (level: number) => ActionGraphImports;
}

export function compileResolvedScenarioTimeline(
  tracks: readonly ResolvedTimelineTrack[],
  commonAbilityEntityDefinitions: OperatorDefinition['abilityEntityDefinitions'],
  context: GraphScenarioContext,
): CompiledScenarioTimeline {
  const common =
    context.compiledCommonDefinitions ??
    context.programs.compileCommonDefinitions(context.commonDefinitionSources);
  const importsForLevel = context.importsForLevel ?? common.importsForLevel;
  const operators: CombatOperatorProgram[] = [];
  for (const { track, operatorInstance, operator, panel } of tracks) {
    const { skillCasts, definitionSkillPrograms, imports, localEntities, active } =
      compileOperatorSkills(
        {
          operatorId: track.id,
          build: operatorInstance,
          operator,
          buildAttributes: panel.attributes,
          programs: context.programs,
          importsForLevel,
          commonAbilityEntityDefinitions,
        },
        track.skillCasts,
      );
    const ownedBuffs = Object.fromEntries(
      Object.entries(operator.buffDefinitions ?? {}).map(([id, definition]) => [
        id,
        compileIndependentBuffResource(definition, id, context.programs, imports(0)),
      ]),
    );
    const duplicateBuffs = Object.keys(ownedBuffs).filter(id =>
      Object.hasOwn(common.buffDefinitions, id),
    );
    if (duplicateBuffs.length)
      throw new Error(
        `operator '${operator.slug}' duplicates shared Buff definitions: ${duplicateBuffs.join(', ')}`,
      );
    const compileUpgrade: CompileUpgradeEntry = (entry, level, path, owner) => {
      if (owner.actionGraph === undefined)
        throw new Error(`${path}: upgrade program requires its owning action graph`);
      return context.programs
        .compile(owner.actionGraph, level, undefined, imports(level))
        .compileEntry(entry, path);
    };
    const pickups = new Map<string, { group: string; skillId: string; sequenceIndex: number }>();
    for (const [group, rule] of Object.entries(operator.timelineInteractions ?? {})) {
      for (const id of rule.entityIds) {
        const child = operator.abilityEntityDefinitions?.[id]?.childSkill;
        if (
          !child ||
          !('scheduledSequences' in child) ||
          child.actionGraph?.main.nodes[rule.auraNode]?.action.kind !== 'aura'
        )
          throw new Error(`Invalid pickup Aura '${rule.auraNode}' for entity '${id}'`);
        const sequenceIndex = child.scheduledSequences.findIndex(
          item => item.sequence.$sequence === rule.auraNode,
        );
        if (sequenceIndex < 0 || pickups.has(id))
          throw new Error(`Invalid pickup binding for '${id}'`);
        pickups.set(id, { group, skillId: child.skillId, sequenceIndex });
      }
    }
    operators.push({
      operatorId: track.id,
      ...(pickups.size ? { pickups } : {}),
      operatorRole: operator.role,
      buffDefinitions: { ...common.buffDefinitions, ...ownedBuffs },
      abilityEntityDefinitions: {
        ...common.abilityEntityDefinitions,
        ...localEntities(0).abilityEntities,
      },
      ...(operator.comboSkillConditions === undefined
        ? {}
        : {
            comboConditionPrograms: compileOperatorComboSkillConditions(
              operator,
              operatorInstance,
              { programs: context.programs, importsForLevel: imports },
            ),
            comboConditionPriority: operator.comboSkillPriority ?? 'default',
          }),
      skillSlotGroups: compileSkillSlotGroups(operator),
      ...(operator.plungingAttack === undefined
        ? {}
        : {
            plungingAttack: {
              startSkillId: operator.plungingAttack.startSkillId,
              endSkillId: operator.plungingAttack.endSkillId,
              startDurationSeconds: operator.plungingAttack.startDurationSeconds,
              endDurationSeconds: operator.plungingAttack.endDurationSeconds,
              ...(operator.plungingAttack.downSpeed === undefined
                ? {}
                : { downSpeed: operator.plungingAttack.downSpeed }),
            },
          }),
      ...(operator.playerActionRoutes === undefined
        ? {}
        : { playerActionRoutes: operator.playerActionRoutes }),
      ...(operator.playerActionModes === undefined
        ? {}
        : { playerActionModes: operator.playerActionModes }),
      initializationPrograms: compileOperatorInitializationPrograms(active, compileUpgrade),
      passivePrograms: compileOperatorPassivePrograms(
        active,
        operator.passiveSkills ?? [],
        operatorInstance.skillLevels,
        compileUpgrade,
      ),
      upgradeEventPrograms: compileOperatorUpgradeEventPrograms(active, compileUpgrade),
      skills: [],
      definitionSkillPrograms,
      ...(skillCasts.length ? { skillCasts } : {}),
    });
  }
  const { inputs, groups: skillInputGroups } = compileScenarioSkillInputs(tracks);
  return {
    operators,
    inputs: skillInputGroups.length
      ? inputs
      : inputs.map(({ declarationOrder: _, ...input }) => input),
    ...(skillInputGroups.length ? { skillInputGroups } : {}),
  };
}
