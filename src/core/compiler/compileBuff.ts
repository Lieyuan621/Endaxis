import { buffDefinitionPath } from '../combat/timeline/deriveHitId';
import type {
  CombatBuffDefinitionEntry,
  SkillBuffDefinition,
} from '../../../packages/game-data-contract/src/buffs';
import type { ActionGraphReference } from '../../../packages/game-data-contract/src/actionGraph';
import type {
  ActionGraphDefinitionRepository,
  ActionGraphImports,
} from './actionGraphDefinitionRepository';
import type { ResolvedSkillBuffDefinition } from './combatProgram';
import { createActionGraphCompilation } from './compileActionGraph';
import {
  compileAbilityResponses,
  compileTimelineActions,
  type CompileEntry,
} from './compileProgramEntries';

type Draft<T> = { -readonly [Key in keyof T]: T[Key] };

/** 只解析目录中的静态动作程序，不创建 Buff 或绑定运行时操作。 */
export function compileCatalogBuff(entry: CombatBuffDefinitionEntry): ResolvedSkillBuffDefinition {
  const { id, actionGraph, actions: _actions, ...properties } = entry;
  const requireGraph = () => {
    if (!actionGraph)
      throw new Error(
        `buff '${id}' lifecycle or modifier sequences require their own action graph`,
      );
    return createActionGraphCompilation(actionGraph, 1);
  };
  let graph = entry.lifecycleSequences === undefined ? undefined : requireGraph();
  return compileBuffProgram(
    properties,
    id,
    (reference, path) => (graph ??= requireGraph()).compileEntry(reference, path),
    id,
  );
}

/** 独立 Buff 没有技能等级，所有入口都属于自己的动作图。 */
export function compileIndependentBuffResource(
  definition: SkillBuffDefinition,
  id: string,
  programs: ActionGraphDefinitionRepository,
  importsForLevel?: (level: number) => ActionGraphImports,
): ResolvedSkillBuffDefinition {
  const { actionGraph, ...fields } = definition;
  const path = buffDefinitionPath(id);
  const compileEntry: CompileEntry = actionGraph
    ? programs.compile(actionGraph, 0, importsForLevel?.(0)).compileEntry
    : (_entry, location) => {
        throw new Error(`${location}: executable Buff requires its own action graph`);
      };
  return compileBuffProgram(fields, path, compileEntry);
}

/** 目录与技能共用同一套生命周期入口和条件编译。调用者指定所属动作图和入口路径。 */
function compileBuffProgram(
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
