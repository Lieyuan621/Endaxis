import {
  type CombatConditionKind,
  BUFF_FINISH_REASONS,
  SKILL_INTERRUPT_REASONS,
  ABILITY_ENTITY_FINISH_REASONS,
} from '../../../../packages/game-data-contract/src/conditions';
import { GAMEPLAY_TAG_MATCH_TYPES } from '../../../../packages/game-data-contract/src/gameplayTags';
import {
  BUFF_SINGLE_TARGETS,
  COMBAT_CONDITION_KINDS,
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
  DefinitionFields,
  requireInteger,
  type SkillDefinitionValidationIssue,
  DAMAGE_ELEMENTS_SET,
  DAMAGE_TYPES_SET,
  INFLICTION_ELEMENTS_SET,
  COMBAT_TARGETS_SET,
  OPERATOR_ATTRIBUTES_SET,
  PHYSICAL_INFLICTION_TYPES_SET,
  SKILL_TYPES_SET,
  NORMAL_SKILL_SUB_TYPES_SET,
  TAG_QUERY_TYPES_SET,
  push,
  asRecord,
  requireString,
  requireBoolean,
  requireFiniteNumber,
  requireEnum,
  validateActionValueOperand,
  validateActionStringOperand,
  validateLevelValuesOrActionValueOperand,
  validateNonEmptyStringArray,
  validateDamageTags,
  validateGameplayTags,
} from './definitionValues';

const CONDITION_KINDS = new Set<string>(COMBAT_CONDITION_KINDS);
function isConditionKind(kind: string): kind is CombatConditionKind {
  return CONDITION_KINDS.has(kind);
}

const ENEMY_RANKS_SET = new Set<string>(ENEMY_RANKS);

const BUFF_CONDITION_TARGETS_SET = new Set<string>([...BUFF_SINGLE_TARGETS, 'actionInputTarget']);

const COMPARISON_OPERATORS_SET = new Set<string>(COMPARISON_OPERATORS);

const HEALTH_VALUE_TYPES_SET = new Set<string>(['current', 'ratio']);

const TAG_QUERY_TYPES_WITH_EXACT_SET = new Set<string>(GAMEPLAY_TAG_MATCH_TYPES);

/**
 * 校验布尔节点的操作及输入字段；节点引用的归属和连线类型由所属图校验。
 */
export function validateCombatCondition(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const record = asRecord(value, path, out);
  if (record === null) return;
  const fields = new DefinitionFields(record, path, out);
  const kind = fields.string('kind');
  if (kind === 'conditionNode') {
    fields.string('nodeId');
    return;
  }
  if (kind === null || !isConditionKind(kind)) {
    if (kind !== null) push(out, `${path}.kind`, 'unknown condition kind');
    return;
  }

  switch (kind) {
    case 'checkActionResult': {
      const action = asRecord(record.action, `${path}.action`, out);
      if (
        action &&
        (Object.keys(action).length !== 1 ||
          !Object.hasOwn(action, '$sequence') ||
          (action.$sequence !== null &&
            (typeof action.$sequence !== 'string' || !action.$sequence)))
      )
        push(out, `${path}.action`, 'expected an action graph reference');
      break;
    }
    case 'eventProjectilePerfectDodgeCooldownEquals':
    case 'constant':
      if (typeof record.value !== 'boolean') push(out, `${path}.value`, 'expected boolean');
      break;
    case 'eventProjectileIgnoreImmuneLevelCompare':
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      requireInteger(record, 'value', path, out);
      break;
    case 'eventCustomAbilityNameMatch':
      fields.string('eventName');
      if (record.outputKey !== undefined) fields.string('outputKey');
      break;
    case 'eventSpGainMatch':
      if (record.sources !== undefined) fields.listOf('sources', SP_GAIN_SOURCES, 'any');
      if (record.gainKinds !== undefined) fields.listOf('gainKinds', SP_GAIN_KINDS, 'any');
      break;
    case 'skillHasHit':
    case 'combatActive':
    case 'eventDamageSkillCastRecorded':
    case 'eventSkillCastMatchesBuffSource':
      break;
    case 'checkMainCharacter':
    case 'comboSkillPending':
      fields.check('target', validateTargetQuery);
      break;
    case 'ownerSpawnedAbilityEntityPresent':
      fields.optionalBooleans('sameSourceSkillCast');
      break;
    case 'characterTypeIn':
      fields.oneOf('target', ['caster', 'buffOwner']);
      fields.listOf('characterTypes', DAMAGE_ELEMENTS_SET);
      if (record.outputKey !== undefined) fields.string('outputKey');
      break;
    case 'operatorRoleIn':
      fields.check('target', validateTargetQuery);
      fields.listOf('roles', OPERATOR_ROLES);
      break;
    case 'operatorWeaponTypeIn':
      fields.check('target', validateTargetQuery);
      fields.listOf('weaponTypes', OPERATOR_WEAPON_TYPES, 'any');
      break;
    case 'targetContains':
      fields.check('parent', validateTargetQuery);
      fields.check('child', validateTargetQuery);
      break;
    case 'targetsEqual':
      fields.check('first', validateTargetQuery);
      fields.check('second', validateTargetQuery);
      break;
    case 'enemyRankIn':
      fields.check('target', validateTargetQuery);
      fields.listOf('ranks', ENEMY_RANKS_SET, 'any');
      break;
    case 'enemySuperArmorCompare':
      fields.check('target', validateTargetQuery);
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      break;
    case 'targetDistance':
      requireFiniteNumber(record, 'distance', path, out);
      for (const field of ['lessThan', 'includeTargetRadius', 'containsHittableObject'])
        fields.boolean(field);
      for (const field of ['source', 'target'])
        validateTargetQuery(record[field], `${path}.${field}`, out);
      break;
    case 'targetStaggered':
      fields.oneOf('target', COMBAT_TARGETS_SET);
      break;
    case 'healthCompare':
      fields.check('target', validateTargetQuery);
      fields.oneOf('valueType', HEALTH_VALUE_TYPES_SET);
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      break;
    case 'poiseCompare':
      fields.check('target', validateTargetQuery);
      fields.boolean('returnValueIfMissing');
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      break;
    case 'probability':
      fields.check('probability', validateActionValueOperand);
      break;
    case 'stringEquals':
      fields.check('left', validateActionStringOperand);
      fields.check('right', validateActionStringOperand);
      break;
    case 'globalBuffCountCompare':
      fields.string('globalBuffId');
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      break;
    case 'actionValueCompare':
      fields.check('left', validateActionValueOperand);
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('right', validateActionValueOperand);
      break;
    case 'buffBlackboardValueCompare': {
      fields.oneOf('target', BUFF_CONDITION_TARGETS_SET);
      const query = asRecord(record.query, `${path}.query`, out);
      if (query !== null) {
        const queryKind = requireEnum(query, 'kind', new Set(['id', 'tag']), `${path}.query`, out);
        if (queryKind === 'id') {
          validateNonEmptyStringArray(query.buffIds, `${path}.query.buffIds`, out);
        } else if (queryKind === 'tag') {
          requireEnum(query, 'tagQueryType', TAG_QUERY_TYPES_SET, `${path}.query`, out);
          validateGameplayTags(query.buffTags, `${path}.query.buffTags`, out);
        }
      }
      fields.string('desiredKey');
      fields.string('outputKey');
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      break;
    }
    case 'entityCountCompare':
      fields.check('target', validateTargetQuery);
      fields.boolean('containsHittableTarget');
      fields.boolean('excludeDeadEntity');
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      if (!Number.isInteger(record.value)) push(out, `${path}.value`, 'expected integer');
      if (record.outputKey !== undefined) fields.string('outputKey');
      break;
    case 'targetObjectTypeMatch':
      fields.check('target', validateTargetQuery);
      if (
        record.objectTypes !== 'all' &&
        (!Array.isArray(record.objectTypes) ||
          !record.objectTypes.every(value => COMBAT_OBJECT_TYPES.some(type => type === value)))
      ) {
        push(out, `${path}.objectTypes`, 'expected readable object types or all');
      }
      break;
    case 'abilityEntityRemainingDurationCompare':
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      fields.check('target', validateTargetQuery);
      if (record.outputKey !== undefined) fields.string('outputKey');
      break;
    case 'buffStackCompare':
      fields.check('target', validateTargetQuery);
      fields.boolean('compareZeroWhenTargetMissing');
      fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
      fields.check('buffTags', validateGameplayTags);
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      fields.optionalBooleans('sameSourceSkillCast');
      break;
    case 'buffTagIdCountCompare':
      fields.check('target', validateTargetQuery);
      fields.boolean('compareZeroWhenTargetMissing');
      fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
      fields.check('buffTags', validateGameplayTags);
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      break;
    case 'currentBuffStackCompare':
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      break;
    case 'entityTagMatch':
      fields.optionalBooleans('checkPartTags');
      fields.check('target', validateTargetQuery);
      fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
      fields.check('tags', validateGameplayTags);
      break;
    case 'buffIdStackCompare':
      fields.check('target', validateTargetQuery);
      fields.boolean('compareZeroWhenTargetMissing');
      fields.check('buffIds', validateNonEmptyStringArray);
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateLevelValuesOrActionValueOperand);
      fields.optionalBooleans('sameSourceSkillCast');
      break;
    case 'timedMarkerPresent':
      fields.boolean('returnTrueIfNotExists');
      fields.check('target', validateTargetQuery);
      fields.check('markerId', validateActionStringOperand);
      break;
    case 'globalCooldownPresent':
      fields.check('target', validateTargetQuery);
      fields.boolean('returnTrueIfNotExists');
      fields.string('markerId');
      break;
    case 'eventDamageTagsMatch':
      fields.oneOf('match', TAG_QUERY_TYPES_WITH_EXACT_SET);
      validateDamageTags(record.tags, `${path}.tags`, out, false);
      break;
    case 'eventSkillTagsMatch':
      fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
      fields.check('tags', validateGameplayTags);
      break;
    case 'eventTransferredPartTagsMatch':
      fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
      fields.check('tags', validateGameplayTags);
      if (record.saveToContextKey !== undefined) fields.string('saveToContextKey');
      break;
    case 'eventDamageGameplayTagsMatch':
      fields.oneOf('match', TAG_QUERY_TYPES_WITH_EXACT_SET);
      fields.check('tags', validateGameplayTags);
      break;
    case 'skillDamageTypeIn':
    case 'eventDamageTypeIn':
      fields.listOf(
        'damageTypes',
        kind === 'skillDamageTypeIn' ? DAMAGE_ELEMENTS_SET : DAMAGE_TYPES_SET,
      );
      break;
    case 'eventInflictionElementIn':
      // 原生 mask=0 合法且恒不匹配；不能把它扩大为全部元素。
      fields.listOf('elements', INFLICTION_ELEMENTS_SET, 'any');
      if (record.outputKey !== undefined) fields.string('outputKey');
      break;
    case 'eventPhysicalInflictionTypeIn': {
      fields.listOf('types', PHYSICAL_INFLICTION_TYPES_SET);
      if (record.outputKey !== undefined) fields.string('outputKey');
      break;
    }
    case 'currentSkillTypeIn':
    case 'eventSkillTypeIn':
    case 'originSkillTypeIn':
      if (kind !== 'originSkillTypeIn' && record.normalSkillSubType !== undefined)
        fields.oneOf('normalSkillSubType', NORMAL_SKILL_SUB_TYPES_SET);
      if (kind === 'currentSkillTypeIn') fields.check('target', validateTargetQuery);
      fields.listOf('skillTypes', SKILL_TYPES_SET);
      break;
    case 'skillInterruptReasonIn':
      fields.listOf('reasons', SKILL_INTERRUPT_REASONS, 'any');
      break;
    case 'eventSkillIdIn':
      fields.check('skillIds', validateNonEmptyStringArray);
      break;
    case 'eventBuffIdMatch':
      fields.check('buffIds', validateNonEmptyStringArray);
      if (record.buffIdOutputKey !== undefined) fields.string('buffIdOutputKey');
      break;
    case 'eventBuffEndedEarly':
      break;
    case 'eventBuffFinishReasonIn':
      fields.listOf('reasons', BUFF_FINISH_REASONS, 'any');
      break;
    case 'eventAbilityEntityFinishReasonIn':
      fields.listOf('reasons', ABILITY_ENTITY_FINISH_REASONS, 'any');
      break;
    case 'eventBuffTagsMatch':
      fields.oneOf('match', TAG_QUERY_TYPES_SET);
      fields.check('buffTags', validateGameplayTags);
      if (record.buffIdOutputKey !== undefined) fields.string('buffIdOutputKey');
      break;
    case 'eventConsumedBuffLayerCompare':
    case 'eventBuffEnhanceLayerCompare':
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      fields.check('value', validateActionValueOperand);
      if (record.outputKey !== undefined) fields.string('outputKey');
      break;
    case 'eventHealTagsMatch':
      fields.oneOf('match', TAG_QUERY_TYPES_SET);
      fields.check('tags', validateGameplayTags);
      break;
    case 'eventOverheal':
      for (const key of ['overHealKey', 'finalHealKey', 'realHealKey'] as const) {
        if (record[key] !== undefined) fields.string(key);
      }
      break;
    case 'not':
      fields.check('condition', validateCombatCondition);
      break;
    case 'all':
    case 'any':
      if (!Array.isArray(record.conditions) || record.conditions.length === 0) {
        push(out, `${path}.conditions`, 'expected a non-empty array');
      } else {
        record.conditions.forEach((condition, index) => {
          validateCombatCondition(condition, `${path}.conditions[${index}]`, out);
        });
      }
      break;
    case 'deckAttributeCompare':
      fields.check('target', validateTargetQuery);
      if (typeof record.left === 'string') fields.oneOf('left', OPERATOR_ATTRIBUTES_SET);
      else fields.check('left', validateActionValueOperand);
      fields.oneOf('operator', COMPARISON_OPERATORS_SET);
      if (typeof record.right === 'string') fields.oneOf('right', OPERATOR_ATTRIBUTES_SET);
      else fields.check('right', validateActionValueOperand);
      break;
    default:
      return kind satisfies never;
  }
}

export function validateTargetQuery(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const query = asRecord(value, path, out);
  if (!query) return;
  requireEnum(
    query,
    'kind',
    new Set([
      'owner',
      'source',
      'inputTarget',
      'context',
      'mainCharacter',
      'battleMainTarget',
      'godEntity',
      'typhoeaArcherySelected',
      'unfinishedProjectiles',
      'enemyByTags',
      'smartTargetByTag',
      'smartTargetByBuff',
      'fixed',
      'characterTeam',
      'exclude',
      'intersection',
      'limit',
      'buffFilter',
      'tagFilter',
      'distanceFilter',
      'mainTarget',
      'abilitySystemSource',
      'abilityEntityTarget',
      'ownerSoul',
      'partBuffSource',
      'factionHitBox',
      'fixedPoint',
      'ownerSpawned',
    ]),
    path,
    out,
  );
  if (query.kind === 'context') requireString(query, 'key', path, out);
  if (query.kind === 'smartTargetByTag') validateTargetQuery(query.owner, `${path}.owner`, out);
  if (query.kind === 'smartTargetByBuff') {
    validateTargetQuery(query.owner, `${path}.owner`, out);
    if (
      !Array.isArray(query.buffIds) ||
      query.buffIds.some(id => typeof id !== 'string' || id.length === 0)
    )
      push(out, `${path}.buffIds`, 'expected non-empty Buff identifiers');
  }
  if (query.kind === 'enemyByTags' || query.kind === 'smartTargetByTag') {
    requireEnum(query, 'tagQueryType', TAG_QUERY_TYPES_SET, path, out);
    validateGameplayTags(query.tags, `${path}.tags`, out, query.kind === 'enemyByTags');
  }
  if (query.kind === 'enemyByTags' && query.scope !== undefined && query.scope !== 'global')
    push(out, `${path}.scope`, 'expected global');
  if (
    query.kind === 'enemyByTags' &&
    query.reverse !== undefined &&
    typeof query.reverse !== 'boolean'
  )
    push(out, `${path}.reverse`, 'expected boolean');
  if (query.kind === 'tagFilter') {
    validateTargetQuery(query.targets, `${path}.targets`, out);
    requireEnum(query, 'tagQueryType', TAG_QUERY_TYPES_SET, path, out);
    validateGameplayTags(query.tags, `${path}.tags`, out);
  }
  if (query.kind === 'fixed') requireEnum(query, 'target', new Set(['enemy', 'caster']), path, out);
  if (query.kind === 'limit') {
    validateTargetQuery(query.targets, `${path}.targets`, out);
    if (typeof query.count !== 'number' || !Number.isSafeInteger(query.count) || query.count < 0)
      out.push({ path: `${path}.count`, message: 'expected a non-negative safe integer' });
  }
  if (query.kind === 'exclude') {
    validateTargetQuery(query.targets, `${path}.targets`, out);
    validateTargetQuery(query.excludeTargets, `${path}.excludeTargets`, out);
  }
  if (query.kind === 'intersection') {
    validateTargetQuery(query.targets, `${path}.targets`, out);
    validateTargetQuery(query.parentTargets, `${path}.parentTargets`, out);
  }
  if (query.kind === 'distanceFilter') {
    validateTargetQuery(query.targets, `${path}.targets`, out);
    validateTargetQuery(query.center, `${path}.center`, out);
    requireEnum(query, 'operator', new Set(COMPARISON_OPERATORS), path, out);
    validateActionValueOperand(query.threshold, `${path}.threshold`, out);
    requireBoolean(query, 'clampToXZ', path, out);
  }
  if (query.kind === 'buffFilter') {
    validateTargetQuery(query.targets, `${path}.targets`, out);
    requireBoolean(query, 'requireBuff', path, out);
    const lookup = asRecord(query.query, `${path}.query`, out);
    if (lookup) {
      requireEnum(lookup, 'kind', new Set(['id', 'tag']), `${path}.query`, out);
      if (lookup.kind === 'id') {
        if (!Array.isArray(lookup.buffIds) || lookup.buffIds.some(id => typeof id !== 'string'))
          push(out, `${path}.query.buffIds`, 'expected string array');
      } else if (lookup.kind === 'tag') {
        requireEnum(lookup, 'tagQueryType', TAG_QUERY_TYPES_SET, `${path}.query`, out);
        validateGameplayTags(lookup.buffTags, `${path}.query.buffTags`, out);
      }
    }
  }
  if (query.kind === 'partBuffSource') validateTargetQuery(query.targets, `${path}.targets`, out);
  if (query.kind === 'characterTeam') {
    requireBoolean(query, 'excludeOwner', path, out);
    if (query.owner !== undefined) validateTargetQuery(query.owner, `${path}.owner`, out);
  }
  if (
    query.kind === 'mainTarget' ||
    query.kind === 'abilitySystemSource' ||
    query.kind === 'abilityEntityTarget' ||
    query.kind === 'ownerSoul' ||
    query.kind === 'factionHitBox' ||
    query.kind === 'ownerSpawned' ||
    query.kind === 'fixedPoint'
  )
    validateTargetQuery(query.owner, `${path}.owner`, out);
  if (query.kind === 'fixedPoint') {
    validateTargetQuery(query.center, `${path}.center`, out);
    validateTargetQuery(query.directionTarget, `${path}.directionTarget`, out);
  }
  if (query.kind === 'factionHitBox') {
    if (
      query.targetFactions !== undefined &&
      (!Array.isArray(query.targetFactions) ||
        query.targetFactions.some(
          value => typeof value !== 'string' || !COMBAT_FACTIONS.some(faction => faction === value),
        ))
    )
      push(out, `${path}.targetFactions`, 'expected an array of combat factions');
    if (query.factionTarget !== 'ally' && query.factionTarget !== 'anti')
      push(out, `${path}.factionTarget`, 'expected ally or anti');
    requireBoolean(query, 'checkAlive', path, out);
    requireBoolean(query, 'containsUnmarkable', path, out);
    requireBoolean(query, 'replacePartsWithMainBodies', path, out);
  }
  if (query.kind === 'ownerSpawned') {
    requireEnum(query, 'objectType', ['abilityEntity', 'all'], path, out);
    requireBoolean(query, 'sameSourceSkillCast', path, out);
  }
}
