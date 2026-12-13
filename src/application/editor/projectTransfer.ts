import { getProjectDefinitionLibrary } from '../../core/project/projectDefinitionLibrary';
import type { EndaxisProjectDocument } from '../../core/project/schema';
import { reservedScenarioIds } from './scenarioInheritance';
import { sameDocumentValue } from './sameDocumentValue';

export type ExportScenarioScope = 'all' | 'current' | { scenarioIds: readonly string[] };

/** 部分方案沿用项目存档格式及原有模板收集规则。 */
export function selectProjectExportScope(
  project: EndaxisProjectDocument,
  scope: ExportScenarioScope,
): EndaxisProjectDocument {
  if (scope === 'all') return project;
  const ids = new Set(scope === 'current' ? [project.activeScenarioId] : scope.scenarioIds);
  const scenarios = project.scenarios.filter(scenario => ids.has(scenario.id));
  if (!scenarios.length || scenarios.length !== ids.size) throw new Error('请选择有效的方案');
  const library = getProjectDefinitionLibrary(project);
  const operators: typeof library.operators = {};
  const weapons: typeof library.weapons = {};
  const gears: typeof library.gears = {};
  const gearSets: typeof library.gearSets = {};
  const globalEffects: NonNullable<typeof library.globalEffects> = {};
  const include = <T>(
    records: Record<string, T> | undefined,
    selected: Record<string, T>,
    id: string | undefined,
  ) => {
    if (!id?.startsWith('project:')) return;
    const template = records?.[id];
    if (template === undefined) throw new Error(`方案引用了不存在的自定义模板：${id}`);
    selected[id] = template;
    return template;
  };
  for (const scenario of scenarios) {
    for (const ref of scenario.globalConfig.effects ?? [])
      include(library.globalEffects, globalEffects, ref.effectId);
    for (const track of scenario.tracks) {
      if (track === null) continue;
      include(library.operators, operators, track.operator?.operatorSlug);
      include(library.weapons, weapons, track.weapon?.weaponSlug);
      for (const slot of Object.values(track.gears)) {
        const gear = include(library.gears, gears, slot?.gearSlug);
        include(library.gearSets, gearSets, gear?.definition.gearSetSlug);
      }
    }
  }
  return {
    ...project,
    scenarios,
    activeScenarioId: ids.has(project.activeScenarioId)
      ? project.activeScenarioId
      : scenarios[0]!.id,
    definitionLibrary: {
      operators,
      weapons,
      gears,
      gearSets,
      ...(Object.keys(globalEffects).length ? { globalEffects } : {}),
    },
  };
}

export class ProjectTemplateMismatch extends Error {
  constructor(readonly templateName: string) {
    super(`Missing or different project template: ${templateName}`);
  }
}

/** 追加不迁移项目资产。即使模板 ID 相同，也不能把源方案静默换成目标项目的另一份定义。 */
export function appendProjectScenarios(
  target: EndaxisProjectDocument,
  source: EndaxisProjectDocument,
  scenarioIds: readonly string[],
  allocateId: () => string,
): EndaxisProjectDocument {
  const selected = selectProjectExportScope(source, { scenarioIds });
  const required = getProjectDefinitionLibrary(selected);
  const available = getProjectDefinitionLibrary(target);
  for (const kind of ['operators', 'weapons', 'gears', 'gearSets', 'globalEffects'] as const) {
    for (const template of Object.values(required[kind] ?? {})) {
      if (!sameDocumentValue(available[kind]?.[template.id]?.definition, template.definition))
        throw new ProjectTemplateMismatch(template.name);
    }
  }
  const scenarios = structuredClone(selected.scenarios);
  const used = reservedScenarioIds(target);
  const ids = new Map<string, string>();
  // 来源未选中的继承父方案也分配隔离身份，避免误指向目标项目里碰巧同 ID 的方案。
  const remap = (id: string) => {
    let mapped = ids.get(id);
    if (mapped !== undefined) return mapped;
    mapped = allocateId();
    if (used.has(mapped)) throw new Error('Duplicate imported scenario ID');
    used.add(mapped);
    ids.set(id, mapped);
    return mapped;
  };
  for (const scenario of scenarios) scenario.id = remap(scenario.id);
  for (const scenario of scenarios) {
    const { inheritance } = scenario;
    if (inheritance)
      scenario.inheritance = {
        ...inheritance,
        sourceScenarioId: remap(inheritance.sourceScenarioId),
      };
  }
  return {
    ...target,
    scenarios: [...target.scenarios, ...scenarios],
    activeScenarioId: scenarios[0]!.id,
  };
}
