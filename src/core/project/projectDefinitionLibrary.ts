import { resolveGearArtificingLevels } from '../game-data/buildProgression';
import { mapScenarioTracks, replaceTrack } from './scenarioTracks';
import { TRACK_GEAR_SLOTS, type TrackGearSlot } from './trackEquipment';
import type { GameDataBrowser, GameDataRepository } from '../game-data/gameDataRepository';
import type { OperatorDefinition } from '../game-data/operatorDefinition';
import type { GlobalEffectDefinition } from '../game-data/globalEffectDefinition';
import { templateValidators } from './templateValidation';
import { readGraphPresentation } from './graphPresentation';
import { PROJECT_TEMPLATE_COLLECTIONS } from './schema';
import type {
  GearDefinition,
  GearSetDefinition,
  WeaponDefinition,
} from '../game-data/equipmentDefinition';
import type {
  EndaxisProjectDocument,
  ProjectDefinitionLibraryDocument,
  ProjectTemplateDocument,
  ScenarioDocument,
  TrackDocument,
  TrackIndex,
} from './schema';

export const EMPTY_PROJECT_DEFINITION_LIBRARY: ProjectDefinitionLibraryDocument = Object.freeze({
  operators: Object.freeze({}),
  weapons: Object.freeze({}),
  gears: Object.freeze({}),
  gearSets: Object.freeze({}),
});

export type ProjectTemplateEdit =
  | { readonly kind: 'operator'; readonly definition: OperatorDefinition }
  | { readonly kind: 'weapon'; readonly definition: WeaponDefinition }
  | { readonly kind: 'gear'; readonly definition: GearDefinition }
  | { readonly kind: 'gearSet'; readonly definition: GearSetDefinition }
  | { readonly kind: 'globalEffect'; readonly definition: GlobalEffectDefinition };

export type ProjectTemplateDefinition = ProjectTemplateEdit['definition'];
type Template = ProjectTemplateDocument<ProjectTemplateDefinition>;

export function getProjectDefinitionLibrary(
  project: EndaxisProjectDocument,
): ProjectDefinitionLibraryDocument {
  return project.definitionLibrary ?? EMPTY_PROJECT_DEFINITION_LIBRARY;
}

/** 编辑结果进入撤销历史前，按完整的对应类型校验定义。 */
function assertValidDefinition(edit: ProjectTemplateEdit, path: string): void {
  const issues = templateValidators[edit.kind](edit.definition, path);
  if (!issues.length) return;
  const kind =
    edit.kind === 'globalEffect'
      ? 'global effect'
      : edit.kind === 'gearSet'
        ? 'gear set'
        : edit.kind;
  const summary = issues.map(issue => `${issue.path}: ${issue.message}`).join('; ');
  throw new Error(`invalid project ${kind} definition: ${summary}`);
}

type TemplateChange = {
  readonly id: string;
  readonly graphPresentations?: Template['graphPresentations'];
} & (
  | { readonly mode: 'derive'; readonly baseTemplateId: string; readonly name: string }
  | { readonly mode: 'replace'; readonly draftSourceId?: string; readonly name?: string }
);

/** 派生时记录原始资源；覆盖时保留来源及未重新提交的布局。一次写入模板和引用它的配装。 */
export function writeProjectTemplate(
  project: EndaxisProjectDocument,
  edit: ProjectTemplateEdit,
  change: TemplateChange,
): EndaxisProjectDocument {
  const { id } = change;
  const { kind } = edit;
  const library = getProjectDefinitionLibrary(project);
  const collection = PROJECT_TEMPLATE_COLLECTIONS[kind];
  const templates = library[collection];
  const current = templates?.[id];
  const sourceId = edit.kind === 'globalEffect' ? edit.definition.id : edit.definition.slug;
  let name: string;
  if (change.mode === 'derive') {
    const prefix = `project:${kind}:`;
    if (!id.startsWith(prefix) || id.length === prefix.length)
      throw new Error(`project ${kind} template id '${id}' must use the ${prefix} namespace`);
    name = change.name.trim();
    if (!name) throw new Error(`project ${kind} template name must not be empty`);
    if (current) throw new Error(`project ${kind} template '${id}' already exists`);
    if ((kind === 'operator' || kind === 'globalEffect') && sourceId !== change.baseTemplateId)
      throw new Error(`${kind} source '${sourceId}' does not match '${change.baseTemplateId}'`);
    assertValidDefinition(edit, `$.source.${kind}`);
  } else {
    if (!current) throw new Error(`missing project ${kind} template '${id}'`);
    // 派生后继续编辑同一份草稿时，草稿仍使用来源 ID。重新打开已保存的模板则使用项目 ID。
    const fromDraft = change.draftSourceId === sourceId && current.origin?.templateId === sourceId;
    if (sourceId !== id && !fromDraft)
      throw new Error(`project ${kind} definition '${sourceId}' does not match template '${id}'`);
    assertValidDefinition(
      edit,
      `$.definitionLibrary.${collection}[${JSON.stringify(id)}].definition`,
    );
    const displayName = edit.kind === 'globalEffect' ? undefined : edit.definition.displayName;
    name = (change.name ?? displayName)?.trim() || current.name;
  }
  const asset =
    (change.mode === 'derive' || sourceId !== id) &&
    edit.kind !== 'gearSet' &&
    edit.kind !== 'globalEffect'
      ? { assetSlug: edit.definition.assetSlug ?? sourceId }
      : {};
  const definition =
    edit.kind === 'globalEffect'
      ? { ...edit.definition, id }
      : {
          ...edit.definition,
          slug: id,
          ...(change.name !== undefined && { displayName: name }),
          ...asset,
        };
  const template: Template = {
    ...(change.mode === 'derive' ? { origin: { templateId: change.baseTemplateId } } : current),
    id,
    name,
    definition: structuredClone(definition),
    ...(change.graphPresentations && {
      graphPresentations: Object.fromEntries(
        Object.entries(change.graphPresentations).map(([key, value]) => [
          key,
          readGraphPresentation(value),
        ]),
      ),
    }),
  };
  return {
    ...project,
    definitionLibrary: { ...library, [collection]: { ...templates, [id]: template } },
    scenarios:
      change.mode === 'replace' ? reconcileEquipmentBuilds(project, id, edit) : project.scenarios,
  };
}

/** A derived weapon keeps the equipped build while changing only its template identity. */
export function switchTrackToCompatibleWeaponTemplate(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  nextTemplateId: string,
  nextDefinition: WeaponDefinition,
): ScenarioDocument {
  const track = scenario.tracks[trackIndex];
  if (track?.weapon === null || track === null)
    throw new Error(`track ${trackIndex} has no weapon`);
  if (track.weapon.traitLevels.length !== nextDefinition.traits.length) {
    throw new Error(
      `weapon template '${nextTemplateId}' cannot preserve ${track.weapon.traitLevels.length} trait levels with ${nextDefinition.traits.length} traits`,
    );
  }
  return replaceTrack(scenario, trackIndex, {
    ...track,
    weapon: { ...track.weapon, weaponSlug: nextTemplateId },
  });
}

/** 保留未引用该模板的方案对象，避免将无关的只读方案判定为已修改。 */
function updateEquipmentBuilds(
  project: EndaxisProjectDocument,
  update: (track: TrackDocument) => TrackDocument,
): ScenarioDocument[] {
  return project.scenarios.map(scenario => mapScenarioTracks(scenario, update));
}

/** A derived gear template preserves the selected slot and its artificing state. */
export function switchTrackToCompatibleGearTemplate(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  slot: TrackGearSlot,
  nextTemplateId: string,
  nextDefinition: GearDefinition,
): ScenarioDocument {
  const track = scenario.tracks[trackIndex];
  const gear = track?.gears[slot];
  if (track === null || gear == null)
    throw new Error(`track ${trackIndex} slot '${slot}' has no gear`);
  if (gear.artificingLevels.length !== nextDefinition.traits.length) {
    throw new Error(
      `gear template '${nextTemplateId}' cannot preserve ${gear.artificingLevels.length} artificing levels with ${nextDefinition.traits.length} traits`,
    );
  }
  return replaceTrack(scenario, trackIndex, {
    ...track,
    gears: { ...track.gears, [slot]: { ...gear, gearSlug: nextTemplateId } },
  });
}

function reconcileEquipmentBuilds(
  project: EndaxisProjectDocument,
  templateId: string,
  edit: ProjectTemplateEdit,
): ScenarioDocument[] {
  if (edit.kind === 'weapon')
    return updateEquipmentBuilds(project, track => {
      const weapon = track.weapon;
      if (weapon?.weaponSlug !== templateId) return track;
      return {
        ...track,
        weapon: {
          ...weapon,
          traitLevels: edit.definition.traits.map((trait, index) =>
            Math.min(Math.max(weapon.traitLevels[index] ?? 1, 1), trait.levelCount),
          ),
        },
      };
    });
  if (edit.kind !== 'gear') return project.scenarios;
  return updateEquipmentBuilds(project, track => {
    let gears = track.gears;
    for (const slot of TRACK_GEAR_SLOTS) {
      const gear = gears[slot];
      if (gear?.gearSlug !== templateId) continue;
      if (gears === track.gears) gears = { ...gears };
      gears[slot] = {
        ...gear,
        artificingLevels: resolveGearArtificingLevels(edit.definition, gear.artificingLevels),
      };
    }
    return gears === track.gears ? track : { ...track, gears };
  });
}

type ProjectGameData = GameDataRepository & GameDataBrowser;
type LibrarySource = ProjectDefinitionLibraryDocument | (() => ProjectDefinitionLibraryDocument);

function projectDefinitions<T>(templates: Record<string, { definition: T }>): T[] {
  return Object.values(templates).map(template => template.definition);
}

function checkTemplateIds(templates: object, kind: string, find: (id: string) => unknown): void {
  for (const id of Object.keys(templates)) {
    if (find(id) !== null)
      throw new Error(`project ${kind} template '${id}' conflicts with built-in data`);
  }
}

/** 在同一只读视图合并项目模板和内置数据。编辑会话用回调跟随项目切换、撤销和重做。 */
export function withProjectDefinitions(
  base: ProjectGameData,
  source: LibrarySource,
): ProjectGameData;
export function withProjectDefinitions(
  base: GameDataRepository,
  source: LibrarySource,
): GameDataRepository;
export function withProjectDefinitions(
  base: ProjectGameData | GameDataRepository,
  source: LibrarySource,
): GameDataRepository {
  let checked: ProjectDefinitionLibraryDocument | undefined;
  function library(): ProjectDefinitionLibraryDocument {
    const current = typeof source === 'function' ? source() : source;
    if (checked !== current) {
      checkTemplateIds(current.operators, 'operator', id => base.getOperator(id));
      checkTemplateIds(current.weapons, 'weapon', id => base.getWeapon(id));
      checkTemplateIds(current.gears, 'gear', id => base.getGear(id));
      checkTemplateIds(current.gearSets, 'gear set', id => base.getGearSet(id));
      if (current.globalEffects)
        checkTemplateIds(current.globalEffects, 'global effect', id => base.getGlobalEffect(id));
      checked = current;
    }
    return current;
  }
  library();
  // 项目校验保证记录键与定义的 slug 或 id 一致，无需再建一份索引。
  const index: GameDataRepository = {
    ...base,
    getOperator: id => library().operators[id]?.definition ?? base.getOperator(id),
    getWeapon: id => library().weapons[id]?.definition ?? base.getWeapon(id),
    getGear: id => library().gears[id]?.definition ?? base.getGear(id),
    getGearSet: id => library().gearSets[id]?.definition ?? base.getGearSet(id),
    getGlobalEffect: id => library().globalEffects?.[id]?.definition ?? base.getGlobalEffect(id),
  };
  if (!('getOperators' in base)) return index;
  const browser: ProjectGameData = {
    ...index,
    getOperators: () => [...base.getOperators(), ...projectDefinitions(library().operators)],
    getWeapons: () => [...base.getWeapons(), ...projectDefinitions(library().weapons)],
    getGears: () => [...base.getGears(), ...projectDefinitions(library().gears)],
    getGearSets: () => [...base.getGearSets(), ...projectDefinitions(library().gearSets)],
    getEnemies: () => base.getEnemies(),
    getGlobalEffects: () => [
      ...base.getGlobalEffects(),
      ...projectDefinitions(library().globalEffects ?? {}),
    ],
  };
  return browser;
}
