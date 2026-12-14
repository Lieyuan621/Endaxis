import { readPreference, writePreference } from '../data/browserPreferences';
import { createI18n } from 'vue-i18n';
import { normalizeLocale, type SupportedLocale } from './elementPlusLocale';
import { gameLocaleRegistry } from './gameLocaleRegistry';
import { localeResourceLoaders, type GameTextFamily } from './localeResourceLoaders';

const STORAGE_KEY = 'endaxis_locale';

export function detectLocale(): SupportedLocale {
  const saved = readPreference(STORAGE_KEY);
  if (saved) return normalizeLocale(saved);

  // First visit: Chinese wins wherever it appears in the browser's list, not just when it is
  // first — zh-CN is the source language, so a reader who lists it at all is better served by
  // it than by English. Everyone else gets the English default.
  if (typeof navigator !== 'undefined') {
    const langs = Array.isArray(navigator.languages) ? navigator.languages : [];
    const preferences = langs.length > 0 ? langs : [navigator.language];
    if (preferences.some(lang => normalizeLocale(lang) === 'zh-CN')) return 'zh-CN';
  }

  return 'en';
}

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale: detectLocale(),
  fallbackLocale: 'zh-CN',
  messages: {},
});

export const ALL_GAME_TEXT_FAMILIES = [
  'contingency-contracts',
  'operators',
  'weapons',
  'gears',
  'enemies',
  'stages',
  'consumables',
  'terms',
] as const satisfies readonly GameTextFamily[];

let editorRequested = import.meta.env.DEV;

/** 正式版第一次打开执行追踪时才需要图编辑器文案，之后随语言一起切换。 */
export async function ensureEditorMessages(): Promise<void> {
  const locale = normalizeLocale(i18n.global.locale.value);
  editorRequested = true;
  const editor = await localeResourceLoaders.loadUiLocale(locale, 'asset-editor');
  i18n.global.mergeLocaleMessage(locale, editor);
}

/** 准备并注册文本，选择何时切换语言由调用方决定。 */
export async function installLocaleResources(
  locale: unknown,
  gameTextFamilies: readonly GameTextFamily[] = [],
): Promise<SupportedLocale> {
  const normalized = normalizeLocale(locale);
  const [uiMessages] = await Promise.all([
    localeResourceLoaders.loadUiLocale(normalized),
    Promise.all(
      gameTextFamilies.map(family => gameLocaleRegistry.ensureFamily(normalized, family)),
    ),
  ]);
  // 加载游戏文本时用户可能刚打开追踪窗口，提交这一语言前再检查一次。
  const editor = editorRequested
    ? await localeResourceLoaders.loadUiLocale(normalized, 'asset-editor')
    : undefined;
  i18n.global.setLocaleMessage(normalized, editor ? { ...uiMessages, ...editor } : uiMessages);
  return normalized;
}

let localeRequestId = 0;

/** 资源全部准备成功后再原子切换可见语言；较慢的旧请求不会覆盖更新的选择。 */
export async function setLocale(
  locale: unknown,
  gameTextFamilies: readonly GameTextFamily[] = [],
): Promise<void> {
  const requestId = ++localeRequestId;
  let normalized: SupportedLocale;
  try {
    normalized = await installLocaleResources(locale, gameTextFamilies);
  } catch (error) {
    if (requestId === localeRequestId) throw error;
    return;
  }
  if (requestId !== localeRequestId) return;

  i18n.global.locale.value = normalized;

  writePreference(STORAGE_KEY, normalized);

  if (typeof document !== 'undefined') {
    document.documentElement.lang = normalized;
  }
}
