import {
  push,
  asRecord,
  type ValidationIssue,
  RecordFields,
  requireString,
  requireFiniteNumber,
  requirePositiveInteger,
} from '../validationFields';
import { validateOwnedBuffs } from './validation/buffDefinition';
/**
 * 武器、装备与套装定义的严格结构校验。
 *
 * 本模块校验只读游戏定义，不校验项目中的用户实例。动态配装能力复用技能系统的事件、
 * 条件和动作序列校验，保证两类数据进入编译器前遵守同一套战斗语言。
 */
import {
  DAMAGE_TYPES,
  OPERATOR_ATTRIBUTES,
  OPERATOR_WEAPON_TYPES,
  SKILL_TYPES,
} from './operatorDefinition';
import {
  EQUIPMENT_DAMAGE_SCALE_TARGETS,
  EQUIPMENT_ABILITY_EVENTS,
  EQUIPMENT_PANEL_STATS,
  EQUIPMENT_TRAIT_DISPLAY_COMPOSITES,
  GEAR_SLOT_TYPES,
  WEAPON_RARITIES,
} from './equipmentDefinition';
import { validateCombatCondition } from './validation/combatConditions';
import { validateLevelValues, levelBlackboard } from './validation/definitionValues';
import { ActionGraphEntries, validateOwnedGraphs } from './validation/actionGraphEntries';
import {
  validateActionGraphActions,
  validateCombatEventTriggerDefinition,
} from './validation/actionPrograms';

const weaponRarities = new Set<unknown>(WEAPON_RARITIES);
const weaponTypes = new Set<unknown>(OPERATOR_WEAPON_TYPES);
const gearSlotTypes = new Set<unknown>(GEAR_SLOT_TYPES);
const panelStats = new Set<unknown>(EQUIPMENT_PANEL_STATS);
const attributes = new Set<unknown>([...OPERATOR_ATTRIBUTES, 'main', 'secondary']);
const damageTypes = new Set<unknown>(DAMAGE_TYPES);
const skillTypes = new Set<unknown>(SKILL_TYPES);
const damageScaleTargets = new Set<unknown>(EQUIPMENT_DAMAGE_SCALE_TARGETS);
const equipmentAbilityEvents = new Set<unknown>(EQUIPMENT_ABILITY_EVENTS);
const equipmentTraitDisplayComposites = new Set<unknown>(EQUIPMENT_TRAIT_DISPLAY_COMPOSITES);

function requireEnum(
  record: Record<string, unknown>,
  key: string,
  allowed: ReadonlySet<unknown>,
  path: string,
  issues: ValidationIssue[],
): void {
  if (!allowed.has(record[key])) push(issues, `${path}.${key}`, 'unexpected value');
}

function validateEnumList(
  value: unknown,
  allowed: ReadonlySet<unknown>,
  path: string,
  issues: ValidationIssue[],
): void {
  const values = Array.isArray(value) ? value : [value];
  if (values.length === 0) {
    push(issues, path, 'expected a value or a non-empty array');
    return;
  }
  values.forEach((entry, index) => {
    if (!allowed.has(entry))
      push(issues, Array.isArray(value) ? `${path}[${index}]` : path, 'unexpected value');
  });
}

function validateModifier(
  value: unknown,
  path: string,
  levelCount: number,
  issues: ValidationIssue[],
  allowSingleValue = false,
): void {
  const record = asRecord(value, path, issues);
  if (record === null) return;
  const kind = requireString(record, 'kind', path, issues);
  validateLevelValues(record.value, `${path}.value`, issues);
  if (
    Array.isArray(record.value) &&
    record.value.length !== levelCount &&
    !(allowSingleValue && record.value.length === 1)
  ) {
    push(issues, `${path}.value`, `expected ${levelCount} level values`);
  }

  switch (kind) {
    case 'attribute':
      requireEnum(record, 'attribute', attributes, path, issues);
      if (record.operation !== 'flat' && record.operation !== 'percent') {
        push(issues, `${path}.operation`, "expected 'flat' or 'percent'");
      }
      break;
    case 'panelStat':
      requireEnum(record, 'stat', panelStats, path, issues);
      break;
    case 'damageBonus':
      validateEnumList(record.damageTypes, damageTypes, `${path}.damageTypes`, issues);
      if (record.skillTypes !== undefined) {
        validateEnumList(record.skillTypes, skillTypes, `${path}.skillTypes`, issues);
      }
      break;
    case 'damageScale':
      requireEnum(record, 'target', damageScaleTargets, path, issues);
      if (
        record.slot !== undefined &&
        record.slot !== 'baseAddition' &&
        record.slot !== 'addition'
      ) {
        push(issues, `${path}.slot`, "expected 'baseAddition' or 'addition'");
      }
      break;
    case 'staticHealingIncrease':
      if (record.target !== 'output' && record.target !== 'taken') {
        push(issues, `${path}.target`, "expected 'output' or 'taken'");
      }
      break;
    case 'skillCooldownMultiplier':
      validateEnumList(record.skillTypes, skillTypes, `${path}.skillTypes`, issues);
      break;
    case null:
      break;
    default:
      push(issues, `${path}.kind`, 'unknown equipment modifier kind');
  }
}

function validateTraitDisplay(
  value: unknown,
  path: string,
  levelCount: number,
  issues: ValidationIssue[],
): void {
  const record = asRecord(value, path, issues);
  if (record === null) return;
  const kind = requireString(record, 'kind', path, issues);
  if (kind === 'modifier') {
    // 原生固定词条只在 displayAttrModifiers 中存基础值；所有精锻档共用该值。
    validateModifier(record.modifier, `${path}.modifier`, levelCount, issues, true);
    return;
  }
  if (kind === 'composite') {
    requireEnum(record, 'composite', equipmentTraitDisplayComposites, path, issues);
    validateLevelValues(record.value, `${path}.value`, issues);
    if (
      Array.isArray(record.value) &&
      record.value.length !== 1 &&
      record.value.length !== levelCount
    ) {
      push(issues, `${path}.value`, `expected one or ${levelCount} display values`);
    }
    return;
  }
  if (kind !== null) push(issues, `${path}.kind`, 'unknown equipment trait display kind');
}

function validateContribution(
  record: Record<string, unknown>,
  path: string,
  levelCount: number,
  issues: ValidationIssue[],
): void {
  if (Object.hasOwn(record, 'initializationBlackboard')) {
    push(issues, `${path}.initializationBlackboard`, 'use the shared contribution blackboard');
  }
  validateContributionModifiers(record, path, levelCount, issues);
  const entries = new ActionGraphEntries();
  const fields = new RecordFields(record, path, issues);
  fields.optional('enableSequence', entries.action);
  fields.optional('initializationSequence', entries.action);

  fields.optional('blackboard', levelBlackboard(levelCount, 'any'));

  const keys = new Set<string>();
  if (record.eventHandlers !== undefined)
    fields.each('eventHandlers', (handler, handlerPath) => {
      const handlerRecord = asRecord(handler, handlerPath, issues);
      if (handlerRecord === null) return;
      const key = requireString(handlerRecord, 'key', handlerPath, issues);
      if (key !== null) {
        if (keys.has(key))
          push(issues, `${handlerPath}.key`, `duplicate event handler key '${key}'`);
        keys.add(key);
      }
      const hasEvent = handlerRecord.event !== undefined;
      const hasAbilityEvent = handlerRecord.abilityEvent !== undefined;
      if (hasEvent === hasAbilityEvent) {
        push(issues, handlerPath, 'expected exactly one of event or abilityEvent');
      } else if (hasEvent) {
        issues.push(
          ...validateCombatEventTriggerDefinition(handlerRecord.event, `${handlerPath}.event`),
        );
      } else {
        requireEnum(handlerRecord, 'abilityEvent', equipmentAbilityEvents, handlerPath, issues);
      }
      if (handlerRecord.condition !== undefined)
        validateCombatCondition(handlerRecord.condition, `${handlerPath}.condition`, issues);
      if (handlerRecord.blackboard !== undefined) {
        push(
          issues,
          `${handlerPath}.blackboard`,
          'blackboard belongs to the equipment contribution, not its event handler',
        );
      }
      entries.action(handlerRecord.sequence, `${handlerPath}.sequence`, issues);
    });
  if (record.actionGraph !== undefined)
    issues.push(...validateActionGraphActions(record.actionGraph, `${path}.actionGraph`, entries));
}

function validateContributionModifiers(
  record: Record<string, unknown>,
  path: string,
  levelCount: number,
  issues: ValidationIssue[],
): void {
  if (record.modifiers !== undefined) {
    if (!Array.isArray(record.modifiers)) {
      push(issues, `${path}.modifiers`, 'expected an array');
    } else {
      record.modifiers.forEach((modifier, index) =>
        validateModifier(modifier, `${path}.modifiers[${index}]`, levelCount, issues),
      );
    }
  }
}

function validateTraits(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
  requireDisplay: boolean,
): void {
  if (!Array.isArray(value)) {
    push(issues, path, 'expected an array');
    return;
  }
  const keys = new Set<string>();
  value.forEach((trait, index) => {
    const traitPath = `${path}[${index}]`;
    const record = asRecord(trait, traitPath, issues);
    if (record === null) return;
    const key = requireString(record, 'key', traitPath, issues);
    if (key !== null) {
      if (keys.has(key)) push(issues, `${traitPath}.key`, `duplicate trait key '${key}'`);
      keys.add(key);
    }
    if (record.skillId !== undefined) {
      if (requireDisplay || typeof record.skillId !== 'string' || record.skillId.length === 0) {
        push(issues, `${traitPath}.skillId`, 'expected a weapon passive SkillData ID');
      }
    }
    const levelCount = requirePositiveInteger(record, 'levelCount', traitPath, issues);
    if (levelCount !== null) {
      if (requireDisplay) {
        validateContributionModifiers(record, traitPath, levelCount, issues);
        validateTraitDisplay(record.display, `${traitPath}.display`, levelCount, issues);
        for (const field of [
          'actionGraph',
          'initializationBlackboard',
          'eventHandlers',
          'buffDefinitions',
          'blackboard',
          'enableSequence',
          'initializationSequence',
        ]) {
          if (Object.hasOwn(record, field)) {
            push(issues, `${traitPath}.${field}`, 'gear traits only contain static modifiers');
          }
        }
      } else {
        if ('buffDefinitions' in record)
          push(
            issues,
            `${traitPath}.buffDefinitions`,
            'skills may reference Buffs but cannot own their definitions',
          );
        validateContribution(record, traitPath, levelCount, issues);
      }
    }
  });
}

/** 校验一把武器的只读定义。 */
export function validateWeaponDefinition(value: unknown, path = '$'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const record = asRecord(value, path, issues);
  if (record === null) return issues;
  requireString(record, 'slug', path, issues);
  requireEnum(record, 'rarity', weaponRarities, path, issues);
  requireEnum(record, 'weaponType', weaponTypes, path, issues);
  if (!Array.isArray(record.baseAttackAtLevelNodes) || record.baseAttackAtLevelNodes.length !== 6) {
    push(issues, `${path}.baseAttackAtLevelNodes`, 'expected six level-node values');
  } else {
    record.baseAttackAtLevelNodes.forEach((entry, index) => {
      if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0) {
        push(
          issues,
          `${path}.baseAttackAtLevelNodes[${index}]`,
          'expected a non-negative finite number',
        );
      }
    });
  }
  validateTraits(record.traits, `${path}.traits`, issues, false);
  validateOwnedBuffs(record, path, issues);
  validateOwnedGraphs(record, path, issues);
  return issues;
}

/** 校验一件装备的只读定义。 */
export function validateGearDefinition(value: unknown, path = '$'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const record = asRecord(value, path, issues);
  if (record === null) return issues;
  if (Object.hasOwn(record, 'actionGraph')) {
    push(issues, `${path}.actionGraph`, 'gear does not own an action graph');
  }
  requireString(record, 'slug', path, issues);
  requireEnum(record, 'slotType', gearSlotTypes, path, issues);
  const levelRequirement = requireFiniteNumber(record, 'levelRequirement', path, issues);
  if (levelRequirement !== null && (!Number.isInteger(levelRequirement) || levelRequirement < 0)) {
    push(issues, `${path}.levelRequirement`, 'expected a non-negative integer');
  }
  const baseDefense = requireFiniteNumber(record, 'baseDefense', path, issues);
  if (baseDefense !== null && baseDefense < 0) {
    push(issues, `${path}.baseDefense`, 'expected a non-negative number');
  }
  if (
    record.gearSetSlug !== undefined &&
    (typeof record.gearSetSlug !== 'string' || record.gearSetSlug.length === 0)
  ) {
    push(issues, `${path}.gearSetSlug`, 'expected a non-empty string');
  }
  validateTraits(record.traits, `${path}.traits`, issues, true);
  return issues;
}

/** 校验一个固定三件触发的套装定义。 */
export function validateGearSetDefinition(value: unknown, path = '$'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const record = asRecord(value, path, issues);
  if (record === null) return issues;
  requireString(record, 'slug', path, issues);
  if (record.skillId !== undefined && (typeof record.skillId !== 'string' || !record.skillId)) {
    push(issues, `${path}.skillId`, 'expected a passive SkillData ID');
  }
  validateContribution(record, path, 1, issues);
  validateOwnedBuffs(record, path, issues);
  validateOwnedGraphs(record, path, issues);
  return issues;
}
