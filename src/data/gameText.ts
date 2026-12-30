import { i18n } from '@/i18n';
import { normalizeLocale } from '../i18n/elementPlusLocale';
import { gameLocaleRegistry } from '../i18n/gameLocaleRegistry';
import { weaponPresentationSlugByAsset } from './weaponPresentationSlugs';
import { generatedEnemyStages } from './enemies/generated/stages.generated';
import type { GameTextFamily } from '../i18n/localeResourceLoaders';

const stageEnemyNames = new Map(
  generatedEnemyStages.flatMap(stage =>
    stage.enemies.flatMap(enemy => [
      [enemy.source.enemyId.replaceAll('_', '-'), enemy] as const,
      [enemy.definitionId, enemy] as const,
    ]),
  ),
);

type GameEnumGroup =
  | 'element'
  | 'class'
  | 'weaponType'
  | 'slotType'
  | 'quality'
  | 'attribute'
  | 'operatorUi'
  | 'weaponUi';

function humanizeIdentifier(value: string | null | undefined) {
  if (!value) return '';
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, char => char.toUpperCase());
}

function gameText<F extends GameTextFamily>(family: F, locale?: string | null) {
  return gameLocaleRegistry.getFamily(normalizeLocale(locale ?? i18n.global.locale.value), family);
}

export function getStageName(key: string, locale?: string | null): string {
  // 无难度分档的关卡使用空串，不能回退成键名。
  return gameText('stages', locale)[key] ?? '';
}

export function getStageTitleParts(
  stage: (typeof generatedEnemyStages)[number],
  locale?: string | null,
) {
  const name = getStageName(stage.nameKey, locale);
  const difficulty = getStageName(stage.difficultyNameKey, locale);
  return { name, difficulty: name.trimEnd().endsWith(difficulty) ? '' : difficulty };
}

function readTrimmedText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function formatGameTextValue(value: unknown): string {
  if (typeof value === 'string') return value;
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  if (Number.isInteger(number)) return String(number);
  return number.toFixed(2).replace(/\.?0+$/, '');
}

function getIndexedValues(values: unknown, level: number): unknown[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  const index = Math.max(0, Math.min(values.length - 1, Math.floor(Number(level) || 1) - 1));
  const row = values[index] ?? values[0];
  return Array.isArray(row) ? row : [row];
}

function formatIndexedDescription(template: string, values: unknown[]) {
  if (!values.length) return template;
  return template.replace(/\{(\d+)\}/g, (match, indexText) => {
    const value = values[Number(indexText)];
    const formatted = formatGameTextValue(value);
    return formatted || match;
  });
}

function getOperatorEntry(slug: string, locale?: string | null) {
  return gameText('operators', locale)[slug];
}

function getOperatorCombatSkillEntry(
  slug: string,
  skillKey: string,
  locale?: string | null,
  formKey?: string | null,
) {
  const skill = getOperatorEntry(slug, locale)?.combatSkills?.[skillKey];
  const key = formKey?.trim();
  return { skill, formSkill: key ? skill?.forms?.[key] : undefined };
}

const weaponAssetSlugByPresentation = Object.freeze(
  Object.fromEntries(
    Object.entries(weaponPresentationSlugByAsset).map(([assetSlug, presentationSlug]) => [
      presentationSlug,
      assetSlug,
    ]),
  ) as Readonly<Record<string, string>>,
);

function getWeaponEntry(slug: string, locale?: string | null) {
  const weapons = gameText('weapons', locale);
  return weapons[slug] ?? weapons[weaponAssetSlugByPresentation[slug] ?? ''];
}

function getGearSetEntry(slug: string, locale?: string | null) {
  return gameText('gears', locale).gearsets[slug];
}

function getGameEnumValue(
  group: GameEnumGroup,
  key: string | null | undefined,
  locale?: string | null,
) {
  const sourceKey = String(key || '').trim();
  const compactKey = sourceKey.replace(/\s+/g, '');
  const normalizedKey = compactKey.toLowerCase();
  const table = gameText('terms', locale).enums[group];
  if (!table) return null;
  return (
    readTrimmedText(table[sourceKey]) ??
    readTrimmedText(table[compactKey]) ??
    readTrimmedText(table[normalizedKey]) ??
    Object.entries(table).find(([candidate]) => candidate.toLowerCase() === normalizedKey)?.[1] ??
    null
  );
}

export function getOperatorGameName(slug: string, locale?: string | null) {
  const entry = getOperatorEntry(slug, locale);
  return readTrimmedText(entry?.name) || humanizeIdentifier(slug);
}

export function getConsumableGameName(id: string, locale?: string | null) {
  const entry = gameText('consumables', locale)[id];
  return readTrimmedText(entry?.name) || humanizeIdentifier(id);
}

export function getConsumableGameDescription(id: string, locale?: string | null) {
  const entry = gameText('consumables', locale)[id];
  return readTrimmedText(entry?.description);
}

/** 形态名缺失时保留可读的形态标识。 */
export function getOperatorFormName(
  slug: string,
  formKey: string | null | undefined,
  locale?: string | null,
) {
  const key = String(formKey || '').trim();
  if (!key) return null;
  return readTrimmedText(getOperatorEntry(slug, locale)?.forms?.[key]) || humanizeIdentifier(key);
}

function getTalentText(
  slug: string,
  start: number,
  level: number,
  field: 'name' | 'description',
  locale?: string | null,
) {
  const talents = getOperatorEntry(slug, locale)?.talents;
  const index = start + Math.max(0, Number(level) || 0);
  return readTrimmedText(talents?.[index]?.[field]) ?? readTrimmedText(talents?.[start]?.[field]);
}

export function getOperatorTalentName(
  slug: string,
  flatStartIndex: number,
  levelIndex = 0,
  locale?: string | null,
) {
  const start = Math.max(0, Number(flatStartIndex) || 0);
  return getTalentText(slug, start, levelIndex, 'name', locale) ?? `Talent ${start + 1}`;
}

export function getOperatorTalentDescription(
  slug: string,
  flatStartIndex: number,
  levelIndex = 0,
  locale?: string | null,
) {
  const start = Math.max(0, Number(flatStartIndex) || 0);
  return getTalentText(slug, start, levelIndex, 'description', locale);
}

export function getOperatorPotentialName(
  slug: string,
  potentialIndex: number,
  locale?: string | null,
) {
  const potentials = getOperatorEntry(slug, locale)?.potentials ?? [];
  const safeIndex = Math.max(0, Number(potentialIndex) || 0);
  return readTrimmedText(potentials[safeIndex]?.name) || `Potential ${safeIndex + 1}`;
}

export function getOperatorPotentialDescription(
  slug: string,
  potentialIndex: number,
  locale?: string | null,
) {
  const potentials = getOperatorEntry(slug, locale)?.potentials ?? [];
  const safeIndex = Math.max(0, Number(potentialIndex) || 0);
  return readTrimmedText(potentials[safeIndex]?.description);
}

export function getOperatorCombatSkillName(
  slug: string,
  skillKey: string,
  locale?: string | null,
  fallback?: string | null,
  formKey?: string | null,
) {
  const { skill, formSkill } = getOperatorCombatSkillEntry(slug, skillKey, locale, formKey);
  return (
    readTrimmedText(formSkill?.name) ||
    readTrimmedText(skill?.name) ||
    readTrimmedText(fallback) ||
    humanizeIdentifier(skillKey)
  );
}

export function getOperatorCombatSkillDescription(
  slug: string,
  skillKey: string,
  locale?: string | null,
  formKey?: string | null,
) {
  const { skill, formSkill } = getOperatorCombatSkillEntry(slug, skillKey, locale, formKey);
  return readTrimmedText(formSkill?.description) || readTrimmedText(skill?.description) || '';
}

export function getOperatorCombatSkillDetails(
  slug: string,
  skillKey: string,
  locale: string,
  level: number,
  formKey?: string | null,
): readonly { label: string; value: string }[] {
  const { skill } = getOperatorCombatSkillEntry(slug, skillKey, locale, formKey);
  const details = skill?.details;
  if (!details) return [];
  const rank = Math.max(
    0,
    details.levels.findLastIndex(rank => rank <= level),
  );
  return details.rows
    .filter(row => !row.formKey || row.formKey === formKey)
    .map(row => ({ label: row.label, value: row.values[rank] ?? '' }));
}

export function getOperatorCombatSkillFormKeys(
  slug: string,
  skillKey: string,
  locale?: string | null,
) {
  const { skill } = getOperatorCombatSkillEntry(slug, skillKey, locale);
  return Object.keys(skill?.forms ?? {}).filter(key => key.trim());
}

export function getWeaponGameName(slug: string, locale?: string | null) {
  const entry = getWeaponEntry(slug, locale);
  return readTrimmedText(entry?.name) || humanizeIdentifier(slug);
}

export function getWeaponSkillName(
  slug: string,
  skillKey: 'skill1' | 'skill2' | 'skill3',
  locale?: string | null,
  fallback?: string | null,
) {
  const entry = getWeaponEntry(slug, locale);
  return (
    readTrimmedText(entry?.[skillKey]?.name) ||
    readTrimmedText(fallback) ||
    humanizeIdentifier(skillKey)
  );
}

export function getWeaponSkillDescription(
  slug: string,
  skillKey: 'skill1' | 'skill2' | 'skill3',
  locale?: string | null,
  level?: number | null,
) {
  const entry = getWeaponEntry(slug, locale);
  const description = readTrimmedText(entry?.[skillKey]?.description);
  if (!description || !level) return description;
  return formatIndexedDescription(description, getIndexedValues(entry?.[skillKey]?.values, level));
}

export function getGearPieceGameName(slug: string, locale?: string | null) {
  const entry = gameText('gears', locale).gearpieces[slug];
  return readTrimmedText(entry?.name) || humanizeIdentifier(slug);
}

export function getGearSetGameName(slug: string, locale?: string | null) {
  const entry = getGearSetEntry(slug, locale);
  return readTrimmedText(entry?.setName ?? entry?.name) || humanizeIdentifier(slug);
}

export function getGearSetGameDescription(slug: string, locale?: string | null) {
  return readTrimmedText(getGearSetEntry(slug, locale)?.description);
}

export function getEnemyGameName(slug: string, locale?: string | null): string {
  const stageEnemy = stageEnemyNames.get(slug);
  if (stageEnemy && stageEnemy.source.templateId !== slug) {
    return (
      readTrimmedText(getStageName(stageEnemy.nameKey, locale)) ||
      getEnemyGameName(stageEnemy.source.templateId, locale)
    );
  }
  const names = gameText('enemies', locale);
  const entry = names[slug] ?? names[slug.replaceAll('-', '_')];
  return readTrimmedText(entry?.name) || humanizeIdentifier(slug);
}

export function getGameElementName(key: string, locale?: string | null) {
  return getGameEnumValue('element', key, locale) || humanizeIdentifier(key);
}

export function getGameClassName(key: string, locale?: string | null) {
  return getGameEnumValue('class', key, locale) || humanizeIdentifier(key);
}

export function getGameWeaponTypeName(key: string, locale?: string | null) {
  return getGameEnumValue('weaponType', key, locale) || humanizeIdentifier(key);
}

export function getGameSlotTypeName(key: string, locale?: string | null) {
  return getGameEnumValue('slotType', key, locale) || humanizeIdentifier(key);
}

export function getGameQualityName(key: string, locale?: string | null) {
  return getGameEnumValue('quality', key, locale) || humanizeIdentifier(key);
}

export function getGameAttributeName(key: string, locale?: string | null) {
  return getGameEnumValue('attribute', key, locale) || humanizeIdentifier(key);
}

export function getOperatorUiLabel(
  key: 'promote' | 'promoted' | 'fullyPromoted' | 'promotionUnavailable',
  locale?: string | null,
) {
  return getGameEnumValue('operatorUi', key, locale) || humanizeIdentifier(key);
}

export function getWeaponUiLabel(
  key: 'tuned' | 'fullyTuned' | 'tuningUnavailable',
  locale?: string | null,
) {
  return getGameEnumValue('weaponUi', key, locale) || humanizeIdentifier(key);
}
