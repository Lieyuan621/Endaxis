import {
  type ActionEntitySelection,
  type ActionTargetQuery,
  type CombatConditionExpression,
  BUFF_FINISH_REASONS,
  SKILL_INTERRUPT_REASONS,
  ABILITY_ENTITY_FINISH_REASONS,
} from '../../../../packages/game-data-contract/src/conditions';
import { GAMEPLAY_TAG_MATCH_TYPES } from '../../../../packages/game-data-contract/src/gameplayTags';
import {
  BUFF_SINGLE_TARGETS,
  COMPARISON_OPERATORS,
  OPERATOR_ROLES,
  SP_GAIN_KINDS,
  SP_GAIN_SOURCES,
} from '../operatorDefinition';
import { ENEMY_RANKS } from '../enemyRank';
import {
  COMBAT_FACTIONS,
  OPERATOR_WEAPON_TYPES,
  COMBAT_OBJECT_TYPES,
} from '../../../../packages/game-data-contract/src/primitives';
import {
  COMBAT_TARGETS_SET,
  DAMAGE_ELEMENTS_SET,
  DAMAGE_TYPES_SET,
  INFLICTION_ELEMENTS_SET,
  NORMAL_SKILL_SUB_TYPES_SET,
  OPERATOR_ATTRIBUTES_SET,
  PHYSICAL_INFLICTION_TYPES_SET,
  SKILL_TYPES_SET,
  TAG_QUERY_TYPES_SET,
  validateActionStringOperand,
  validateActionValueOperand,
  validateDamageTags,
  validateGameplayTags,
  validateLevelValuesOrActionValueOperand,
  validateNonEmptyStringArray,
  validateStringArray,
} from './definitionValues';
import {
  RecordFields,
  type VariantFields,
  fieldsByKind,
  asRecord,
  push,
  booleanValue,
  stringValue,
  integerValue,
  finiteNumber,
  arrayOf,
  oneOf,
  optional,
  type FieldValidator,
  type ValidationIssue,
} from '../../validationFields';

import { validateActionGraphReference } from './actionGraphEntries';

/** 读层数与剩余时间允许使用当前 Buff，按 ID 或标签查找的动作不允许。 */
export function validateBuffLookup(
  value: unknown,
  path: string,
  out: ValidationIssue[],
  usage: 'lookup' | 'read' | 'filter' = 'lookup',
): string | null {
  const query = asRecord(value, path, out);
  if (!query) return null;
  const fields = new RecordFields(query, path, out);
  const kind = fields.oneOf(
    'kind',
    usage === 'read' ? ['id', 'tag', 'environment'] : ['id', 'tag'],
  );
  if (kind === 'id')
    fields.check('buffIds', usage === 'filter' ? validateStringArray : validateNonEmptyStringArray);
  if (kind === 'tag') {
    fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
    fields.check('buffTags', validateGameplayTags);
  }
  return kind;
}

type TargetRule = ((fields: RecordFields, query: Record<string, unknown>) => void) | null;

function targetValidator(rules: Readonly<Record<string, TargetRule>>): FieldValidator {
  const kinds = new Set(Object.keys(rules));
  return (value, path, out) => {
    const query = asRecord(value, path, out);
    if (!query) return;
    const fields = new RecordFields(query, path, out);
    const kind = fields.oneOf('kind', kinds);
    if (kind !== null) rules[kind]?.(fields, query);
  };
}

// 单体引用只能取上下文中的一个实体，不能嵌套一个会产生任意数量目标的查询。
const selections: Record<ActionEntitySelection['kind'], TargetRule> = {
  owner: null,
  source: null,
  inputTarget: null,
  mainCharacter: null,
  context: fields => {
    fields.string('key');
  },
};
export const validateEntitySelection = targetValidator(selections);
export const validateHealerSelection = targetValidator({ ...selections, currentTarget: null });
function owner(fields: RecordFields) {
  fields.check('owner', validateEntitySelection);
}
function tags(fields: RecordFields) {
  fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
  fields.check('tags', validateGameplayTags);
}

const targetRules: Record<ActionTargetQuery['kind'], TargetRule> = {
  ...selections,
  battleMainTarget: null,
  godEntity: null,
  typhoeaArcherySelected: null,
  unfinishedProjectiles: null,
  enemyByTags(fields, query) {
    fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
    fields.check('tags', (v, p, out) => validateGameplayTags(v, p, out, true));
    fields.optionalBooleans('reverse');
    if (query.scope !== undefined) fields.oneOf('scope', ['global']);
  },
  smartTargetByTag(fields) {
    owner(fields);
    tags(fields);
  },
  smartTargetByBuff(fields) {
    owner(fields);
    // 空 ID 列表合法，仍可走技能自身的选敌规则。
    fields.check('buffIds', validateStringArray);
  },
  fixed(fields) {
    fields.oneOf('target', ['enemy', 'caster']);
  },
  characterTeam(fields) {
    fields.boolean('excludeOwner');
    fields.optional('owner', validateEntitySelection);
  },
  exclude(fields) {
    fields.check('targets', validateTargetQuery);
    fields.check('excludeTargets', validateTargetQuery);
  },
  intersection(fields) {
    fields.check('targets', validateTargetQuery);
    fields.check('parentTargets', validateTargetQuery);
  },
  limit(fields, query) {
    fields.check('targets', validateTargetQuery);
    const count = query.count;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      fields.reject('count', 'expected a non-negative safe integer');
  },
  buffFilter(fields) {
    fields.check('targets', validateTargetQuery);
    fields.boolean('requireBuff');
    fields.check('query', (value, path, out) => validateBuffLookup(value, path, out, 'filter'));
  },
  tagFilter(fields) {
    fields.check('targets', validateTargetQuery);
    tags(fields);
  },
  distanceFilter(fields) {
    fields.check('targets', validateTargetQuery);
    fields.check('center', validateTargetQuery);
    fields.oneOf('operator', COMPARISON_OPERATORS);
    fields.check('threshold', validateActionValueOperand);
    fields.boolean('clampToXZ');
  },
  mainTarget: owner,
  abilitySystemSource: owner,
  abilityEntityTarget: owner,
  ownerSoul: owner,
  partBuffSource(fields) {
    fields.check('targets', validateTargetQuery);
  },
  factionHitBox(fields) {
    owner(fields);
    fields.optional('targetFactions', arrayOf(oneOf(COMBAT_FACTIONS)));
    fields.oneOf('factionTarget', ['ally', 'anti']);
    fields.boolean('checkAlive');
    fields.boolean('containsUnmarkable');
    fields.boolean('replacePartsWithMainBodies');
  },
  fixedPoint(fields) {
    owner(fields);
    fields.check('center', validateEntitySelection);
    fields.check('directionTarget', validateEntitySelection);
  },
  ownerSpawned(fields) {
    owner(fields);
    fields.oneOf('objectType', ['abilityEntity', 'all']);
    fields.boolean('sameSourceSkillCast');
  },
};

export const validateTargetQuery = targetValidator(targetRules);

const comparison = oneOf(COMPARISON_OPERATORS);
const compareValue = { operator: comparison, value: validateActionValueOperand };
const optionalOutput = { outputKey: optional(stringValue) };
const compareLayer = { ...compareValue, ...optionalOutput };
const tagQuery = { tagQueryType: oneOf(TAG_QUERY_TYPES_SET), tags: validateGameplayTags };
const compareBuffTags = {
  target: validateTargetQuery,
  compareZeroWhenTargetMissing: booleanValue,
  tagQueryType: oneOf(TAG_QUERY_TYPES_SET),
  buffTags: validateGameplayTags,
  ...compareValue,
};
const skillTypes = arrayOf(oneOf(SKILL_TYPES_SET), 'nonEmpty');
const normalSkillSubType = optional(oneOf(NORMAL_SKILL_SUB_TYPES_SET));
const conditionList = arrayOf(validateCombatCondition, 'nonEmpty');
const attribute = oneOf(OPERATOR_ATTRIBUTES_SET);
const deckOperand: FieldValidator = (value, path, out) => {
  if (typeof value === 'string') attribute(value, path, out);
  else validateActionValueOperand(value, path, out);
};
const conditionBoolean: FieldValidator = (value, path, out) => {
  if (typeof value !== 'boolean') push(out, path, 'expected boolean');
};

/** 条件节点与常量共用一份字段表，操作数和输出字段均按契约校验。 */
const CONDITION_FIELDS = {
  conditionNode: { nodeId: stringValue },
  constant: { value: conditionBoolean },
  checkActionResult: {
    action(value, path, out) {
      validateActionGraphReference(value, path, out, 'expected an action graph reference');
    },
  },
  skillHasHit: {},
  combatActive: {},
  eventDamageSkillCastRecorded: {},
  eventSkillCastMatchesBuffSource: {},
  checkMainCharacter: { target: validateTargetQuery },
  comboSkillPending: { target: validateTargetQuery },
  ownerSpawnedAbilityEntityPresent: { sameSourceSkillCast: optional(booleanValue) },
  characterTypeIn: {
    target: oneOf(['caster', 'buffOwner']),
    characterTypes: arrayOf(oneOf(DAMAGE_ELEMENTS_SET), 'nonEmpty'),
    // 此条件只返回布尔值。输入附带 outputKey 时仍检查键名，不据此写入黑板。
    ...optionalOutput,
  },
  operatorRoleIn: {
    target: validateTargetQuery,
    roles: arrayOf(oneOf(OPERATOR_ROLES), 'nonEmpty'),
  },
  operatorWeaponTypeIn: {
    target: validateTargetQuery,
    weaponTypes: arrayOf(oneOf(OPERATOR_WEAPON_TYPES)),
  },
  targetContains: { parent: validateTargetQuery, child: validateTargetQuery },
  targetsEqual: { first: validateTargetQuery, second: validateTargetQuery },
  enemyRankIn: { target: validateTargetQuery, ranks: arrayOf(oneOf(ENEMY_RANKS)) },
  enemySuperArmorCompare: { target: validateTargetQuery, ...compareValue },
  targetDistance: {
    distance: finiteNumber,
    lessThan: booleanValue,
    includeTargetRadius: booleanValue,
    containsHittableObject: booleanValue,
    source: validateTargetQuery,
    target: validateTargetQuery,
  },
  targetStaggered: { target: oneOf(COMBAT_TARGETS_SET) },
  targetObjectTypeMatch: {
    target: validateTargetQuery,
    objectTypes(value, path, out) {
      if (
        value !== 'all' &&
        (!Array.isArray(value) || !value.every(v => COMBAT_OBJECT_TYPES.some(t => t === v)))
      )
        push(out, path, 'expected readable object types or all');
    },
  },
  healthCompare: {
    target: validateTargetQuery,
    valueType: oneOf(['current', 'ratio']),
    ...compareValue,
  },
  poiseCompare: {
    target: validateTargetQuery,
    returnValueIfMissing: booleanValue,
    ...compareValue,
  },
  probability: { probability: validateActionValueOperand },
  stringEquals: { left: validateActionStringOperand, right: validateActionStringOperand },
  globalBuffCountCompare: { globalBuffId: stringValue, ...compareValue },
  actionValueCompare: {
    left: validateActionValueOperand,
    operator: comparison,
    right: validateActionValueOperand,
  },
  buffBlackboardValueCompare: {
    target: oneOf(BUFF_SINGLE_TARGETS),
    query: validateBuffLookup,
    desiredKey: stringValue,
    outputKey: stringValue,
    ...compareValue,
  },
  entityCountCompare: {
    target: validateTargetQuery,
    containsHittableTarget: booleanValue,
    excludeDeadEntity: booleanValue,
    operator: comparison,
    value(value, path, out) {
      if (!Number.isInteger(value)) push(out, path, 'expected integer');
    },
    ...optionalOutput,
  },
  abilityEntityRemainingDurationCompare: {
    ...compareValue,
    target: validateTargetQuery,
    ...optionalOutput,
  },
  buffStackCompare: { ...compareBuffTags, sameSourceSkillCast: optional(booleanValue) },
  buffTagIdCountCompare: compareBuffTags,
  currentBuffStackCompare: compareValue,
  entityTagMatch: {
    checkPartTags: optional(booleanValue),
    target: validateTargetQuery,
    ...tagQuery,
  },
  buffIdStackCompare: {
    target: validateTargetQuery,
    compareZeroWhenTargetMissing: booleanValue,
    buffIds: validateNonEmptyStringArray,
    operator: comparison,
    value: validateLevelValuesOrActionValueOperand,
    sameSourceSkillCast: optional(booleanValue),
  },
  timedMarkerPresent: {
    returnTrueIfNotExists: booleanValue,
    target: validateTargetQuery,
    markerId: validateActionStringOperand,
  },
  globalCooldownPresent: {
    target: validateTargetQuery,
    returnTrueIfNotExists: booleanValue,
    markerId: stringValue,
  },
  eventProjectilePerfectDodgeCooldownEquals: { value: conditionBoolean },
  eventProjectileIgnoreImmuneLevelCompare: { operator: comparison, value: integerValue },
  eventCustomAbilityNameMatch: { eventName: stringValue, ...optionalOutput },
  eventSpGainMatch: {
    sources: optional(arrayOf(oneOf(SP_GAIN_SOURCES))),
    gainKinds: optional(arrayOf(oneOf(SP_GAIN_KINDS))),
  },
  eventDamageTagsMatch: {
    match: oneOf(GAMEPLAY_TAG_MATCH_TYPES),
    tags: validateDamageTags,
  },
  eventSkillTagsMatch: tagQuery,
  eventTransferredPartTagsMatch: { ...tagQuery, saveToContextKey: optional(stringValue) },
  eventDamageGameplayTagsMatch: {
    match: oneOf(GAMEPLAY_TAG_MATCH_TYPES),
    tags: validateGameplayTags,
  },
  skillDamageTypeIn: { damageTypes: arrayOf(oneOf(DAMAGE_ELEMENTS_SET), 'nonEmpty') },
  eventDamageTypeIn: { damageTypes: arrayOf(oneOf(DAMAGE_TYPES_SET), 'nonEmpty') },
  // 原生 mask=0 合法且恒不匹配，不能把它扩大为全部元素。
  eventInflictionElementIn: {
    elements: arrayOf(oneOf(INFLICTION_ELEMENTS_SET)),
    ...optionalOutput,
  },
  eventPhysicalInflictionTypeIn: {
    types: arrayOf(oneOf(PHYSICAL_INFLICTION_TYPES_SET), 'nonEmpty'),
    ...optionalOutput,
  },
  currentSkillTypeIn: { normalSkillSubType, target: validateTargetQuery, skillTypes },
  eventSkillTypeIn: { normalSkillSubType, skillTypes },
  originSkillTypeIn: { skillTypes },
  skillInterruptReasonIn: { reasons: arrayOf(oneOf(SKILL_INTERRUPT_REASONS)) },
  eventSkillIdIn: { skillIds: validateNonEmptyStringArray },
  eventBuffIdMatch: {
    buffIds: validateNonEmptyStringArray,
    buffIdOutputKey: optional(stringValue),
  },
  eventBuffEndedEarly: {},
  eventBuffFinishReasonIn: { reasons: arrayOf(oneOf(BUFF_FINISH_REASONS)) },
  eventAbilityEntityFinishReasonIn: { reasons: arrayOf(oneOf(ABILITY_ENTITY_FINISH_REASONS)) },
  eventBuffTagsMatch: {
    match: oneOf(TAG_QUERY_TYPES_SET),
    buffTags: validateGameplayTags,
    buffIdOutputKey: optional(stringValue),
  },
  eventConsumedBuffLayerCompare: compareLayer,
  eventBuffEnhanceLayerCompare: compareLayer,
  eventHealTagsMatch: { match: oneOf(TAG_QUERY_TYPES_SET), tags: validateGameplayTags },
  eventOverheal: {
    overHealKey: optional(stringValue),
    finalHealKey: optional(stringValue),
    realHealKey: optional(stringValue),
  },
  not: { condition: validateCombatCondition },
  all: { conditions: conditionList },
  any: { conditions: conditionList },
  deckAttributeCompare: {
    target: validateTargetQuery,
    left: deckOperand,
    operator: comparison,
    right: deckOperand,
  },
} satisfies VariantFields<CombatConditionExpression>;
const validateConditionFields = fieldsByKind(CONDITION_FIELDS, 'unknown condition kind');

/** 节点引用的归属和连线类型由所属图校验。 */
export function validateCombatCondition(
  value: unknown,
  path: string,
  out: ValidationIssue[],
): void {
  validateConditionFields(value, path, out);
}
