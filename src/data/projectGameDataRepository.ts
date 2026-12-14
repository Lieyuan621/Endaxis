/**
 * 为时间轴页面按项目加载正式游戏定义。
 * 进入页面和导入只读项目引用的定义，选择器按类别扩充，旧版转换和资产编辑使用完整目录。
 * 对核心暴露的查询仍是同步接口，异步加载不会进入编译、模拟和投影层。
 */
import type { GameDataBrowser, GameDataRepository } from '../core/game-data/gameDataRepository';
import type {
  GearDefinition,
  GearSetDefinition,
  WeaponDefinition,
} from '../core/game-data/equipmentDefinition';
import type { OperatorDefinition } from '../core/game-data/operatorDefinition';
import { createGameDataRepository, createLoadoutCatalog } from './createGameDataRepository';

type DefinitionModule<T> = Readonly<Record<string, unknown>> & { readonly default?: T };
type TimelineGameDataRepository = GameDataRepository & GameDataBrowser;

const operatorLoaders = import.meta.glob<DefinitionModule<OperatorDefinition>>(
  './operators/*.generated.ts',
);
const weaponLoaders = import.meta.glob<DefinitionModule<WeaponDefinition>>(
  './equipment/generated-weapons/**/*.generated.ts',
);
const gearLoaders = import.meta.glob<DefinitionModule<GearDefinition>>(
  './equipment/generated/**/*.generated.ts',
);
const gearSetLoaders = import.meta.glob<DefinitionModule<GearSetDefinition>>(
  './equipment/generated-gear-sets/*.generated.ts',
);

export interface ProjectGameDataRepository extends TimelineGameDataRepository {
  /** 加入打开的项目所需的构筑定义；返回目录是否发生变化。 */
  ensureProjectDefinitions(project: unknown): Promise<boolean>;
  ensureDefinitions(kind: DefinitionCatalog): Promise<void>;
  hasDefinitions(kind: DefinitionCatalog): boolean;
  /** 加载完整目录；重复调用复用各类别的加载任务。 */
  ensureAllDefinitions(): Promise<void>;
  /** 当前是否已经扩充成完整目录。 */
  hasAllDefinitions(): boolean;
}

export type DefinitionCatalog = 'operators' | 'weapons' | 'gears';

interface ProjectDefinitionReferences {
  readonly operators: Set<string>;
  readonly weapons: Set<string>;
  readonly gears: Set<string>;
  readonly gearSets: Set<string>;
}

function collectProjectDefinitionReferences(value: unknown): ProjectDefinitionReferences {
  const references: ProjectDefinitionReferences = {
    operators: new Set(),
    weapons: new Set(),
    gears: new Set(),
    gearSets: new Set(),
  };
  const seen = new Set<object>();
  const projectGears = new Set<string>();

  const visit = (current: unknown): void => {
    if (current === null || typeof current !== 'object' || seen.has(current)) return;
    seen.add(current);
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    const record = current as Record<string, unknown>;
    if (typeof record.operatorSlug === 'string' && !record.operatorSlug.startsWith('project:'))
      references.operators.add(record.operatorSlug);
    if (typeof record.weaponSlug === 'string' && !record.weaponSlug.startsWith('project:'))
      references.weapons.add(record.weaponSlug);
    if (typeof record.gearSlug === 'string') {
      if (record.gearSlug.startsWith('project:')) projectGears.add(record.gearSlug);
      else references.gears.add(record.gearSlug);
    }
    if (typeof record.gearSetSlug === 'string' && !record.gearSetSlug.startsWith('project:'))
      references.gearSets.add(record.gearSetSlug);
    // Project definitions are materialized in the save; their origins are audit-only.
    for (const [key, nested] of Object.entries(record)) {
      if (key !== 'definitionLibrary') visit(nested);
    }
  };

  visit(value);
  // A materialized project gear can still use a built-in set. Its origin is
  // audit-only, but its gearSetSlug is a live simulation dependency.
  const library = (
    value as {
      definitionLibrary?: { gears?: Record<string, { definition?: { gearSetSlug?: string } }> };
    } | null
  )?.definitionLibrary;
  for (const slug of projectGears) {
    const setSlug = library?.gears?.[slug]?.definition?.gearSetSlug;
    if (setSlug !== undefined && !setSlug.startsWith('project:')) references.gearSets.add(setSlug);
  }
  return references;
}

function loadDefinitions<T extends { readonly slug: string }>(
  loaders: Readonly<Record<string, () => Promise<DefinitionModule<T>>>>,
  slugs: ReadonlySet<string>,
  kind: string,
  find?: (slug: string) => T | null,
): Promise<T[]> {
  const missing = [...slugs].filter(slug => !find?.(slug));
  if (!missing.length) return Promise.resolve([]);
  const entries = Object.entries(loaders);
  return Promise.all(
    missing.map(async slug => {
      const load = entries.find(([path]) => path.endsWith(`/${slug}.generated.ts`))?.[1];
      if (!load) throw new Error(`missing ${kind} definition loader '${slug}'`);
      const module = await load();
      for (const value of Object.values(module)) {
        if (value && typeof value === 'object' && 'slug' in value && value.slug === slug)
          return value as T;
      }
      throw new Error(`${kind} definition module does not export '${slug}'`);
    }),
  );
}

async function loadReferencedDefinitions(
  project: unknown,
  current?: ReturnType<typeof createLoadoutCatalog>,
) {
  const refs = collectProjectDefinitionReferences(project);
  async function loadEquipment() {
    const gears = await loadDefinitions(gearLoaders, refs.gears, 'gear', current?.getGear);
    for (const gear of gears) {
      if (gear.gearSetSlug !== undefined) refs.gearSets.add(gear.gearSetSlug);
    }
    const gearSets = await loadDefinitions(
      gearSetLoaders,
      refs.gearSets,
      'gear set',
      current?.getGearSet,
    );
    return { gears, gearSets };
  }
  const [operators, weapons, equipment] = await Promise.all([
    loadDefinitions(operatorLoaders, refs.operators, 'operator', current?.getOperator),
    loadDefinitions(weaponLoaders, refs.weapons, 'weapon', current?.getWeapon),
    loadEquipment(),
  ]);
  return { operators, weapons, ...equipment };
}

/** 建立可原地扩充的页面仓库，已有项目会话始终持有同一个查询对象。 */
export async function createProjectGameDataRepository(
  project: unknown,
): Promise<ProjectGameDataRepository> {
  const [{ sharedGameData }, selected] = await Promise.all([
    import('./sharedGameData'),
    loadReferencedDefinitions(project),
  ]);
  const fixed = createGameDataRepository(sharedGameData);
  let current = createLoadoutCatalog(selected);
  const loaded = new Set<DefinitionCatalog>();
  const tasks = new Map<DefinitionCatalog, Promise<void>>();
  async function ensureProjectDefinitions(project: unknown): Promise<boolean> {
    if (loaded.size === 3) return false;
    const additions = await loadReferencedDefinitions(project, current);
    // 加载期间其他导入或选择器可能已补齐同一批定义，按提交时的目录去重。
    const operators = additions.operators.filter(
      definition => !current.getOperator(definition.slug),
    );
    const weapons = additions.weapons.filter(definition => !current.getWeapon(definition.slug));
    const gears = additions.gears.filter(definition => !current.getGear(definition.slug));
    const gearSets = additions.gearSets.filter(definition => !current.getGearSet(definition.slug));
    if (!operators.length && !weapons.length && !gears.length && !gearSets.length) return false;
    current = createLoadoutCatalog({
      operators: [...current.getOperators(), ...operators],
      weapons: [...current.getWeapons(), ...weapons],
      gears: [...current.getGears(), ...gears],
      gearSets: [...current.getGearSets(), ...gearSets],
    });
    return true;
  }

  const ensureDefinitions = (kind: DefinitionCatalog): Promise<void> => {
    const existing = tasks.get(kind);
    if (existing) return existing;
    const task = (async () => {
      const additions =
        kind === 'operators'
          ? { operators: (await import('./operators')).operatorDefinitions }
          : kind === 'weapons'
            ? { weapons: (await import('./equipment/weaponDefinitions')).weaponDefinitions }
            : await Promise.all([
                import('./equipment/generated/index.generated'),
                import('./equipment/generated-gear-sets/index.generated'),
              ]).then(([gears, sets]) => ({
                gears: gears.generatedGearDefinitions,
                gearSets: sets.generatedGearSetDefinitions,
              }));
      // Read the current collections after awaiting so concurrent category loads cannot overwrite each other.
      current = createLoadoutCatalog({
        operators: current.getOperators(),
        weapons: current.getWeapons(),
        gears: current.getGears(),
        gearSets: current.getGearSets(),
        ...additions,
      });
      loaded.add(kind);
    })().catch(error => {
      tasks.delete(kind);
      throw error;
    });
    tasks.set(kind, task);
    return task;
  };

  return Object.freeze({
    ...fixed,
    getOperators: () => current.getOperators(),
    getWeapons: () => current.getWeapons(),
    getGears: () => current.getGears(),
    getGearSets: () => current.getGearSets(),
    getOperator: (slug: string) => current.getOperator(slug),
    getWeapon: (slug: string) => current.getWeapon(slug),
    getGear: (slug: string) => current.getGear(slug),
    getGearSet: (slug: string) => current.getGearSet(slug),
    ensureProjectDefinitions,
    ensureDefinitions,
    hasDefinitions: (kind: DefinitionCatalog) => loaded.has(kind),
    ensureAllDefinitions: async () => {
      await Promise.all((['operators', 'weapons', 'gears'] as const).map(ensureDefinitions));
    },
    hasAllDefinitions: () => loaded.size === 3,
  });
}
