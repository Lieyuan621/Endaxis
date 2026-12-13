/**
 * locale 资源的异步文件边界。
 *
 * 本模块只负责把 UI locale 与游戏文本 family 定位到独立动态模块；不切换全局语言，
 * 也不向同步 getter 暴露尚未完成的加载。注册与同步读取由 `gameLocaleRegistry` 负责。
 */
import { normalizeLocale, type SupportedLocale } from './elementPlusLocale';

export type GameTextLocale = 'zh' | 'en';
export type GameTextFamily = keyof GameTextFamilyTables;
type Table<T> = Readonly<Record<string, T>>;
export type LocaleTable = Table<unknown>;

interface NamedEntry {
  readonly name: string;
}
interface DescribedEntry extends NamedEntry {
  readonly description: string;
}
interface CombatSkillText extends DescribedEntry {
  readonly forms?: Table<Partial<DescribedEntry>>;
  readonly details?: {
    readonly levels: readonly number[];
    readonly rows: readonly { label: string; values: readonly string[]; formKey?: string }[];
  };
}
interface OperatorText extends NamedEntry {
  readonly forms?: Table<string>;
  readonly combatSkills?: Table<CombatSkillText>;
  readonly talents: readonly DescribedEntry[];
  readonly potentials: readonly DescribedEntry[];
}
type WeaponText = NamedEntry &
  Partial<
    Record<
      'skill1' | 'skill2' | 'skill3',
      DescribedEntry & { readonly values?: readonly unknown[] }
    >
  >;

export interface GearLocaleTables {
  readonly gearpieces: Table<NamedEntry>;
  readonly gearsets: Table<{
    readonly name?: string;
    readonly setName: string;
    readonly description: string;
  }>;
}

export interface TermLocaleTables {
  readonly battleTerms: LocaleTable;
  readonly enums: Table<Table<string>>;
}

export interface GameTextFamilyTables {
  readonly 'contingency-contracts': Table<DescribedEntry>;
  readonly operators: Table<OperatorText>;
  readonly weapons: Table<WeaponText>;
  readonly gears: GearLocaleTables;
  readonly enemies: Table<NamedEntry>;
  readonly stages: Table<string>;
  readonly consumables: Table<DescribedEntry>;
  readonly terms: TermLocaleTables;
}

type LocaleModuleImporter = () => Promise<LocaleTable>;

export interface LocaleResourceModuleMaps {
  readonly ui: Readonly<Record<string, LocaleModuleImporter>>;
  readonly gameText: Readonly<Record<string, LocaleModuleImporter>>;
}

export interface LocaleResourceLoaders {
  loadUiLocale(locale: SupportedLocale, resource?: 'common' | 'asset-editor'): Promise<LocaleTable>;
  loadGameTextFamily<Family extends GameTextFamily>(
    locale: SupportedLocale,
    family: Family,
  ): Promise<GameTextFamilyTables[Family]>;
}

/** 中文 UI 使用中文游戏文本；其他受支持语言使用英文游戏文本。 */
export function resolveGameTextLocale(locale: SupportedLocale): GameTextLocale {
  if (locale === 'zh-CN') return 'zh';
  return 'en';
}

function requireImporter(
  modules: Readonly<Record<string, LocaleModuleImporter>>,
  path: string,
): LocaleModuleImporter {
  const importer = modules[path];
  if (importer === undefined) {
    throw new Error(`locale resource module '${path}' does not exist`);
  }
  return importer;
}

/**
 * 创建一组可隔离测试的资源加载器。UI Promise 在同一 locale 内并发去重；游戏文本的
 * family 去重属于 registry 职责，避免加载层与注册层形成两份状态事实来源。
 */
export function createLocaleResourceLoaders(
  modules: LocaleResourceModuleMaps,
): LocaleResourceLoaders {
  const uiPromises = new Map<string, Promise<LocaleTable>>();
  function loadUiLocale(
    locale: SupportedLocale,
    resource: 'common' | 'asset-editor' = 'common',
  ): Promise<LocaleTable> {
    const path = `./locales/${normalizeLocale(locale)}/${resource}.json`;
    const existing = uiPromises.get(path);
    if (existing !== undefined) return existing;
    const promise = requireImporter(modules.ui, path)().catch(error => {
      uiPromises.delete(path);
      throw error;
    });
    uiPromises.set(path, promise);
    return promise;
  }

  return {
    loadUiLocale,

    loadGameTextFamily<Family extends GameTextFamily>(
      locale: SupportedLocale,
      family: Family,
    ): Promise<GameTextFamilyTables[Family]> {
      const gameLocale = resolveGameTextLocale(locale);
      const basePath = `./game-locales/${gameLocale}`;

      if (family === 'gears') {
        // 两张装备表必须共同成功后才形成一个 family 结果，调用方不会看到半加载状态。
        return Promise.all([
          requireImporter(modules.gameText, `${basePath}/gearpieces.json`)(),
          requireImporter(modules.gameText, `${basePath}/gearsets.json`)(),
        ]).then(
          ([gearpieces, gearsets]) => ({ gearpieces, gearsets }) as GameTextFamilyTables[Family],
        );
      }

      if (family === 'terms') {
        const uiLocale = gameLocale === 'zh' ? 'zh-CN' : 'en';
        return Promise.all([
          requireImporter(modules.gameText, `${basePath}/terms.json`)(),
          loadUiLocale(uiLocale),
        ]).then(([battleTerms, uiMessages]) => {
          const enums = uiMessages.enumTerms;
          if (typeof enums !== 'object' || enums === null || Array.isArray(enums))
            throw new Error(`locale resource '${uiLocale}.enumTerms' does not exist`);
          return { battleTerms, enums } as GameTextFamilyTables[Family];
        });
      }

      const path = `${basePath}/${family}.json`;
      return requireImporter(modules.gameText, path)() as Promise<GameTextFamilyTables[Family]>;
    },
  };
}

// `eager` 保持 false，构建产物只在对应 loader 被调用时请求目标 locale 模块。
const uiLocaleModules = import.meta.glob<LocaleTable>('./locales/*/*.json', {
  eager: false,
  import: 'default',
});
const gameTextLocaleModules = import.meta.glob<LocaleTable>('./game-locales/*/*.json', {
  eager: false,
  import: 'default',
});

export const localeResourceLoaders = createLocaleResourceLoaders({
  ui: uiLocaleModules,
  gameText: gameTextLocaleModules,
});
