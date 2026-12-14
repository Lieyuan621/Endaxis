import type { MechanicSelectionDocument, ScenarioDocument } from '../../core/project/schema';
import {
  contingencyContractMechanicId,
  contractTagForMechanic,
} from '../../data/contingencyContract/contingencyContractCatalog';
import {
  contractInitialVariables,
  resolveContractInitialVariables,
} from '../../data/contingencyContract/definitions';

/** 修改同一指标的所有实例，保留其他场景机制的执行顺序和原有身份。 */
function editSelections(
  scenario: ScenarioDocument,
  requested: ReadonlySet<number>,
  update: (entry: MechanicSelectionDocument, tagId: number) => MechanicSelectionDocument,
): ScenarioDocument {
  const current = scenario.mechanics.selections;
  const missing = new Set(requested);
  const selections = current.map(entry => {
    const tag = contractTagForMechanic(entry.mechanicId);
    if (!tag) return entry;
    missing.delete(tag.tagId);
    return update(entry, tag.tagId);
  });
  if (missing.size) {
    const ids = new Set(current.map(entry => entry.id));
    for (const tagId of missing) {
      const base = `mechanic:contingency-contract:${tagId}`;
      let id = base;
      for (let n = 1; ids.has(id); n++) id = `${base}:${n}`;
      const entry = {
        id,
        mechanicId: contingencyContractMechanicId(tagId),
        enabled: false,
        parameters: {},
      };
      const next = update(entry, tagId);
      if (next !== entry) selections.push(next);
    }
  }
  if (selections.every((entry, i) => entry === current[i])) return scenario;
  return { ...scenario, mechanics: { selections } };
}

/** 停用保留自定义参数。导入分享码只重置本次导入的指标。 */
export function setContingencyContractTags(
  scenario: ScenarioDocument,
  tagIds: readonly number[],
  resetParameterTagIds: readonly number[] = [],
): ScenarioDocument {
  const selected = new Set(tagIds);
  const reset = new Set(resetParameterTagIds);
  return editSelections(scenario, selected, (entry, id) => {
    const enabled = selected.has(id);
    const clear = reset.has(id) && Object.keys(entry.parameters).length > 0;
    if (enabled === entry.enabled && !clear) return entry;
    return { ...entry, enabled, parameters: clear ? {} : entry.parameters };
  });
}

export function editContractInitialVariables(
  scenario: ScenarioDocument,
  tagId: number,
  edit?: { key: string; value: number },
): ScenarioDocument {
  const fields = contractInitialVariables(tagId);
  return editSelections(scenario, new Set([tagId]), (entry, id) => {
    if (id !== tagId) return entry;
    const parameters = { ...entry.parameters };
    if (edit) {
      const field = fields.find(field => field.key === edit.key);
      if (!field || (parameters[edit.key] ?? field.defaultValue) === edit.value) return entry;
      if (edit.value === field.defaultValue) delete parameters[edit.key];
      else parameters[edit.key] = edit.value;
      resolveContractInitialVariables(tagId, parameters);
    } else {
      if (!fields.some(field => Object.hasOwn(parameters, field.key))) return entry;
      for (const field of fields) delete parameters[field.key];
    }
    return { ...entry, parameters };
  });
}
