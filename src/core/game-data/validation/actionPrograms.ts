import { validateProjectileAction } from './projectile';
import { validateTimeScaleCurve } from './timeScaleCurve.ts';
import { COMBAT_FACTIONS } from '../../../../packages/game-data-contract/src/primitives';
import {
  DIRECT_COMBAT_EVENT_TRIGGER_EVENTS,
  type CombatStepParameters,
  type CombatEventTrigger,
} from '../../../../packages/game-data-contract/src/actions';
import {
  ACTION_VALUE_CALCULATION_OPERATIONS,
  ACTION_VALUE_OPERATIONS,
  BUFF_SINGLE_TARGETS,
  COMBAT_STEP_KINDS,
  type CombatStepKind,
  DAMAGE_CALCULATIONS,
  OPERATOR_ATTRIBUTES,
  SP_GAIN_KINDS,
  SP_GAIN_SOURCES,
  SKILL_TRIGGER_SCOPES,
  TIME_DILATION_IGNORE_TARGETS,
  TIME_DILATION_ENTITY_TARGETS,
} from '../operatorDefinition';
import {
  ATTRIBUTE_MODIFIER_SLOTS,
  ATTRIBUTE_MODIFIER_TIMINGS,
  DAMAGE_MODIFIER_SIDES,
  DAMAGE_SCALE_SIDES,
  DAMAGE_SCALE_ZONES,
} from '../../../../packages/game-data-contract/src/modifiers';
import {
  BUFF_APPLICATION_SOURCES_SET,
  COMBAT_RESOURCES_SET,
  NATIVE_SKILL_TYPES_SET,
  skillTypeFields,
  skillCostFields,
  COMBAT_TARGETS_SET,
  DAMAGE_TAGS_SET,
  DAMAGE_TYPES_SET,
  INFLICTION_ELEMENTS_SET,
  PHYSICAL_INFLICTION_TYPES_SET,
  SKILL_TYPES_SET,
  TAG_QUERY_TYPES_SET,
  validateActionStringOperand,
  validateActionValueOperand,
  blackboardAssignmentFields,
  validateValueAssignments,
  validateDamageTags,
  DAMAGE_ELEMENTS_SET,
  validateGameplayTag,
  validateGameplayTags,
  validateLevelValues,
  validateLevelValuesOrActionValueOperand,
  validateNonEmptyStringArray,
  validateStringArray,
} from './definitionValues';
import {
  RecordFields,
  dictionaryOf,
  type VariantFields,
  fieldsByKind,
  scalarOrArray,
  type FieldValidator,
  stringValue,
  booleanValue,
  finiteNumber,
  integerValue,
  nonNegativeInteger,
  objectFields,
  optional,
  oneOf,
  arrayOf,
  asRecord,
  push,
  requireEnum,
  requireFiniteNumber,
  requireInteger,
  requireString,
  type ValidationIssue,
} from '../../validationFields';
import {
  validateBuffLookup,
  validateCombatCondition,
  validateEntitySelection,
  validateHealerSelection,
  validateTargetQuery,
} from './combatConditions';
import { validateActionGraph } from '../../action-graph/actionGraphValidation';
import type { ActionGraphDefinition } from '../../../../packages/game-data-contract/src/actionGraph';
import { ActionGraphEntries, validateActionGraphReference } from './actionGraphEntries';
import { validateBuffApplication } from './buffApplication';

const STEP_KINDS = new Set<string>(COMBAT_STEP_KINDS);

const MULTIPLY_ATTRIBUTE_CALCULATION_ATTRIBUTES_SET = new Set<string>([
  ...OPERATOR_ATTRIBUTES,
  'maxHealth',
  'MaxUltimateSp',
]);

const FINISH_REASONS = ['early', 'absorbed', 'other'];

function timeDilationTargets(allowed: readonly string[]): FieldValidator {
  const targetKind = oneOf(allowed, 'unknown time dilation target');
  return arrayOf(
    (value, path, out) => {
      if (typeof value === 'string') targetKind(value, path, out);
      else validateTargetQuery(value, path, out);
    },
    'any',
    'expected array',
  );
}

const validateTimeDilationIgnoredTargets = timeDilationTargets(TIME_DILATION_IGNORE_TARGETS);
const validateTimeDilationEntityTargets = timeDilationTargets(TIME_DILATION_ENTITY_TARGETS);
const validateEntityTagFilters = optional(
  arrayOf(
    objectFields({
      queryType: oneOf(TAG_QUERY_TYPES_SET),
      tags: validateGameplayTags,
    }),
    'any',
    'expected tag filter array',
  ),
);

const validateAbilityEntityTargetQueries = arrayOf((entry, path, out) => {
  const query = asRecord(entry, path, out);
  if (!query) return;
  const kind = requireEnum(query, 'kind', ['current', 'ownerSpawned', 'context'], path, out);
  if (kind === 'context') requireString(query, 'contextKey', path, out);
  else if (kind !== 'current')
    validateEntityTagFilters(query.tagFilters, `${path}.tagFilters`, out);
}, 'nonEmpty');

function validateResourceChangeMetadata(
  parameters: Record<string, unknown>,
  fields: RecordFields,
): void {
  const resource = fields.oneOf('resource', COMBAT_RESOURCES_SET);
  fields.check('source', validateTargetQuery);
  fields.check('targets', validateTargetQuery);
  for (const [key, kinds] of [
    ['spGainKind', SP_GAIN_KINDS],
    ['spGainSource', SP_GAIN_SOURCES],
  ] as const) {
    if (parameters[key] !== undefined && fields.oneOf(key, kinds) !== null && resource !== 'sp')
      fields.reject(key, "is only valid when resource is 'sp'");
  }
  for (const key of [
    'isPercentValue',
    'ignoreUltimateEnergyGainMultiplier',
    'ultimateRecoveryTag',
  ] as const) {
    if (parameters[key] === undefined) continue;
    fields.check(key, key === 'ultimateRecoveryTag' ? validateGameplayTag : booleanValue);
    if (resource !== 'ultimateEnergy')
      fields.reject(key, "is only valid when resource is 'ultimateEnergy'");
  }
}

const positiveFrameCount: FieldValidator = (value, path, out) => {
  const count = finiteNumber(value, path, out);
  if (count !== null && (!Number.isInteger(count) || count < 1))
    push(out, path, 'expected a positive integer');
};

const childSkillFields = {
  skillId: stringValue,
  ...skillTypeFields,
  naturalDurationFrames: positiveFrameCount,
  castResource: objectFields({
    costFrame: nonNegativeInteger,
    cooldownSeconds(value, path, out) {
      const seconds = finiteNumber(value, path, out);
      if (seconds !== null && seconds < 0) push(out, path, 'expected non-negative cooldown');
    },
    maxChargeTime(value, path, out) {
      const count = integerValue(value, path, out);
      if (count !== null && count < 1) push(out, path, 'expected a positive integer');
    },
    cost: objectFields({ ...skillCostFields, availabilityThreshold: validateLevelValues }),
  }),
  blackboard: optional(dictionaryOf(validateLevelValues)),
};

function validateAbilityEntityChildSkill(
  value: unknown,
  path: string,
  out: ValidationIssue[],
  expectedId?: string,
): void {
  const child = asRecord(value, path, out);
  if (!child) return;
  const fields = new RecordFields(child, path, out);
  fields.validate(childSkillFields);
  const entries = new ActionGraphEntries('abilityEntity');
  fields.each('scheduledSequences', entries.scheduled);
  out.push(...validateActionGraphActions(child.actionGraph, `${path}.actionGraph`, entries));
  if (expectedId !== undefined && child.skillId !== expectedId)
    fields.reject('skillId', 'must match the childSkills key');
}

function entityBlackboard(validate: FieldValidator): FieldValidator {
  return (input, path, out) => {
    const board = asRecord(input, path, out);
    if (!board) return;
    for (const [key, item] of Object.entries(board)) {
      if (!key.length) push(out, path, 'contains an empty key');
      validate(item, `${path}.${JSON.stringify(key)}`, out);
    }
  };
}

const passiveBlackboard = entityBlackboard(validateLevelValues);

const validateEntityPassives: FieldValidator = (value, path, out) => {
  const keys = new Set<string>();
  arrayOf((value, path, out) => {
    const passive = asRecord(value, path, out);
    if (!passive) return;
    const fields = new RecordFields(passive, path, out);
    fields.string('key');
    fields.optional('blackboard', passiveBlackboard);
    const entries = new ActionGraphEntries('abilityEntity');
    fields.check('enableSequence', entries.action);
    if (passive.abilityEventResponses !== undefined)
      fields.each(
        'abilityEventResponses',
        objectFields({
          event: oneOf(['addedBuff', 'abilityEntitySelfFinished']),
          priority: integerValue,
          sequence: entries.action,
        }),
      );
    out.push(...validateActionGraphActions(passive.actionGraph, `${path}.actionGraph`, entries));
    if (typeof passive.key !== 'string') return;
    if (keys.has(passive.key)) fields.reject('key', `duplicate key '${passive.key}'`);
    keys.add(passive.key);
  })(value, path, out);
};

/** 能力实体的数值既可直接填写，也可读取黑板。默认值受同样的范围限制。 */
function entityNumber(validate: FieldValidator): FieldValidator {
  return (value, path, out) => {
    if (typeof value === 'number') return validate(value, path, out);
    const operand = asRecord(value, path, out);
    if (!operand) return;
    const fields = new RecordFields(operand, path, out);
    fields.string('blackboardKey');
    fields.check('fallback', validate);
    for (const key of Object.keys(operand))
      if (key !== 'blackboardKey' && key !== 'fallback') fields.reject(key, 'unexpected field');
  };
}

const nonNegativeEntityNumber = entityNumber((value, path, out) => {
  const number = finiteNumber(value, path, out);
  if (number !== null && number < 0) push(out, path, 'expected a non-negative number');
});

const entityFields = {
  faction: optional(oneOf(COMBAT_FACTIONS)),
  soul: optional(
    objectFields({
      halfBlockAngle: optional(finiteNumber),
      asIndividualInExcludeTargetProcessor: optional(booleanValue),
      useMainBodyHp: booleanValue,
      useMainBodyPoise: booleanValue,
      canBeHitIndividually: booleanValue,
      onlyHitByNormalAttack: booleanValue,
      canBeDirectlyBuffed: booleanValue,
      asPrimaryTarget: booleanValue,
      damageTransferType: oneOf(['partAttributes', 'mainBodyAttributes', 'sharedDamage']),
      damageRatio: finiteNumber,
      poiseRatio: finiteNumber,
      soulHpBlackboardKey: stringValue,
      soulDamageRatio: nonNegativeEntityNumber,
      soulPoiseRatio: nonNegativeEntityNumber,
    }),
  ),
  blackboard: optional(
    entityBlackboard((item, path, out) => {
      if (typeof item !== 'string' && !Number.isFinite(item))
        push(out, path, 'expected a finite number or string');
    }),
  ),
  lifetime(value: unknown, path: string, out: ValidationIssue[]) {
    const lifetime = asRecord(value, path, out);
    if (!lifetime) return;
    if (lifetime.kind === 'limited')
      nonNegativeEntityNumber(lifetime.durationSeconds, `${path}.durationSeconds`, out);
    else if (lifetime.kind !== 'infinite')
      push(out, `${path}.kind`, "expected 'limited' or 'infinite'");
  },
  childSkill: optional(validateAbilityEntityChildSkill),
  childSkills: optional((value, path, out) => {
    const children = asRecord(value, path, out);
    if (!children) return;
    const entries = Object.entries(children);
    if (!entries.length) push(out, path, 'expected at least one named child skill');
    for (const [id, child] of entries) {
      if (!id) push(out, path, 'contains an empty skill id');
      validateAbilityEntityChildSkill(child, `${path}.${JSON.stringify(id)}`, out, id);
    }
  }),
};

const entityLifetimeFields = {
  passiveSkills: optional(validateEntityPassives),
  deathReleaseDelaySeconds: optional((value, path, out) => {
    const delay = finiteNumber(value, path, out);
    if (delay !== null && (delay < 0 || delay >= 300))
      push(out, path, 'expected a number in [0, 300)');
  }),
  maxStackingCount: optional(entityNumber(positiveFrameCount)),
};

/** 严格验证可独立保存在干员层级的能力实体蓝图。 */
export function validateAbilityEntityDefinition(value: unknown, path = '$'): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const definition = asRecord(value, path, out);
  if (!definition) return out;
  const fields = new RecordFields(definition, path, out);
  fields.validate(entityFields);
  if (definition.childSkill !== undefined && definition.childSkills !== undefined)
    push(out, path, 'cannot define both childSkill and childSkills');
  fields.validate(entityLifetimeFields);
  return out;
}

const damageTargetFields = {
  attacker: optional(oneOf(['actionOwner', 'actionSource'])),
  alwaysNext: optional(booleanValue),
  target: optional((value, path, out) => {
    if (value !== null && typeof value === 'object') validateTargetQuery(value, path, out);
    else oneOf(['enemy', 'actionInputTarget'])(value, path, out);
  }),
};

function isCombatStepKind(kind: string): kind is CombatStepKind {
  return STEP_KINDS.has(kind);
}

const validateGlobalBuffDefinition = objectFields({
  stackingType: oneOf(['unlimited', 'stack']),
  maxStackCount: optional((value, path, out) => {
    if (nonNegativeInteger(value, path, out) === 0) push(out, path, 'expected positive integer');
  }),
  durationSeconds: optional((value, path, out) => {
    if (typeof value === 'number') finiteNumber(value, path, out);
    else {
      const duration = asRecord(value, path, out);
      if (duration) requireString(duration, 'blackboardKey', path, out);
    }
  }),
  blackboard(value, path, out) {
    const blackboard = asRecord(value, path, out);
    if (!blackboard) return;
    for (const [key, entry] of Object.entries(blackboard))
      if (typeof entry !== 'number' && typeof entry !== 'string' && entry !== null)
        push(out, `${path}.${key}`, 'invalid value');
  },
  sharedSpModifiers: optional(
    arrayOf(
      objectFields({
        attribute: oneOf([
          'spRecovery',
          'gainEfficiency',
          'normalAttackEfficiency',
          'powerAttackEfficiency',
        ]),
        operation: oneOf(['addition', 'multiplier']),
        value: validateActionValueOperand,
        applyToReturnSpGain: booleanValue,
      }),
    ),
  ),
  children: arrayOf(
    objectFields({
      buffId: stringValue,
      blackboardAssignments: validateValueAssignments,
    }),
    'nonEmpty',
  ),
});

const validateSkillSetting = objectFields({
  values(value, path, out) {
    if (!Array.isArray(value) || value.length !== 4)
      return push(out, path, 'expected four columns');
    value.forEach((entry, column) => {
      if (!Number.isFinite(entry)) push(out, `${path}[${column}]`, 'expected finite number');
    });
  },
  column: validateActionValueOperand,
  storeKey: stringValue,
  enhance: optional(
    objectFields({
      target: oneOf(['caster', 'buffOwner', 'buffSource']),
      formula(value, path, out) {
        const formula = asRecord(value, path, out);
        if (!formula) return;
        requireEnum(formula, 'kind', ['linear', 'saturating'], path, out);
        requireFiniteNumber(formula, 'paramA', path, out);
        if (formula.kind === 'saturating') requireFiniteNumber(formula, 'paramB', path, out);
      },
    }),
  ),
});

const instantDamageModifiers = {
  instantAttributeModifiers: optional(
    arrayOf(
      objectFields({
        targetSide: oneOf(DAMAGE_MODIFIER_SIDES),
        attribute: stringValue,
        slot: oneOf(ATTRIBUTE_MODIFIER_SLOTS),
        value: validateActionValueOperand,
        attributeTiming: oneOf(ATTRIBUTE_MODIFIER_TIMINGS),
      }),
      'any',
      'expected array',
    ),
  ),
  instantDamageScaleModifiers: optional(
    arrayOf(
      objectFields({
        side: oneOf(DAMAGE_SCALE_SIDES),
        zone: oneOf(DAMAGE_SCALE_ZONES),
        addition: validateActionValueOperand,
      }),
      'any',
      'expected array',
    ),
  ),
};

const storeNumericValue = {
  useFloor: booleanValue,
  divisor: validateActionValueOperand,
  multiplier: validateActionValueOperand,
  base: validateActionValueOperand,
  targetKey: stringValue,
};

const casterTarget = oneOf(['caster'], "expected 'caster'");

function namedOrQuery(allowed: readonly string[], message?: string): FieldValidator {
  const named = oneOf(allowed, message);
  return (value, path, out) => {
    if (typeof value === 'object') validateTargetQuery(value, path, out);
    else named(value, path, out);
  };
}

/** 只需逐字段校验的动作。参数增删时，契约要求此处为每个字段显式选择校验方式。 */
const STEP_PARAMETER_RULES = {
  spawnAbilityEntity: {
    bornAt: validateTargetQuery,
    source: optional((value, path, out) => {
      if (value !== null && typeof value === 'object') validateTargetQuery(value, path, out);
      else oneOf(['caster', 'currentAbilityEntity'])(value, path, out);
    }),
    abilityEntityId: stringValue,
    childSkillId: optional(stringValue),
    definition: optional((value, path, out) => {
      out.push(...validateAbilityEntityDefinition(value, path));
    }),
    inheritActionBlackboard: optional(booleanValue),
    inheritSourceSkillCastInfo: optional(booleanValue),
    allowMultiInputTarget: optional(booleanValue),
    target: optional((value, path, out) => {
      if (value !== null && typeof value === 'object') validateTargetQuery(value, path, out);
      else if (value !== 'actionInputTarget' && value !== 'currentAbilityEntity')
        oneOf(COMBAT_TARGETS_SET)(value, path, out);
    }),
    overrideDurationSeconds: optional(validateActionValueOperand),
    saveToContextKey: optional(stringValue),
    dieWhenSourceDies: booleanValue,
    dieWhenTargetDies: optional(booleanValue),
    finishByAction: optional(booleanValue),
    ...blackboardAssignmentFields(validateActionValueOperand),
  },
  applyElementalInfliction: {
    source: optional(validateTargetQuery),
    inverseReaction: optional(booleanValue),
    element: oneOf(INFLICTION_ELEMENTS_SET),
    isExtra: booleanValue,
    target: optional(namedOrQuery(['enemy', 'buffOwner'], "expected 'enemy' or 'buffOwner'")),
  },
  modifyCollectedBuffValue: {
    key: stringValue,
    useDirectValue: booleanValue,
    multiplier: validateActionValueOperand,
    addition: validateActionValueOperand,
    directValue: validateActionValueOperand,
  },
  overrideBasicAttackMapping: {
    cacheTimeSeconds: optional(validateActionValueOperand),
    cacheEndByAction: optional(booleanValue),
    clearOffsetTargetSkillIdOnEnd: optional(booleanValue),
    priority: optional(oneOf(['skill'])),
    skillIds(value, path, out) {
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.some(id => typeof id !== 'string' || !id.length)
      )
        push(out, path, 'expected a non-empty list of skill IDs');
    },
  },

  findTargets: {
    continuousIntervalSeconds: optional((value, path, out) => {
      const interval = finiteNumber(value, path, out);
      if (interval !== null && interval <= 0) push(out, path, 'expected a positive number');
    }),
    center: optional(validateTargetQuery),
    saveToContextKey: stringValue,
    owner: validateEntitySelection,
    query: validateTargetQuery,
  },
  findOwnerSpawnedAbilityEntities: {
    objectType: optional(oneOf(['abilityEntity', 'none'], 'expected abilityEntity or none')),
    tagFilters: validateEntityTagFilters,
    saveToContextKey: stringValue,
    owner: validateTargetQuery,
    sameSourceSkillCast: optional(booleanValue),
    maxTargets: optional(nonNegativeInteger),
    circularOrder: optional(
      objectFields({
        indexBlackboardKey: stringValue,
        desiredCount(value, path, out) {
          if (nonNegativeInteger(value, path, out) === 0)
            push(out, path, 'expected a positive integer');
        },
        reverseFlag: finiteNumber,
      }),
    ),
  },
  blowOffEnemy: {
    source: validateTargetQuery,
    targets: validateTargetQuery,
    deadOption: oneOf(['OnlyDead'], 'only OnlyDead is currently supported'),
  },
  pull: {
    targets: validateTargetQuery,
    destination: validateTargetQuery,
    alwaysNext: booleanValue,
    targetType: oneOf(['Enemy', 'Character'], 'expected Enemy or Character'),
  },
  triggerCharacterInflictionEvent: {
    event: oneOf(['afterTakeSpellInfliction', 'beforeTakeSpellAbnormal', 'afterTakeSpellAbnormal']),
    eventSource: oneOf(BUFF_APPLICATION_SOURCES_SET),
    element: oneOf(INFLICTION_ELEMENTS_SET),
  },
  forceSpellStatus: {
    source: optional(validateTargetQuery),
    target: namedOrQuery(['enemy']),
    element: oneOf(INFLICTION_ELEMENTS_SET),
    consumedElement: oneOf(INFLICTION_ELEMENTS_SET),
    consumedLayers: validateActionValueOperand,
    count: validateActionValueOperand,
    isExtra: booleanValue,
  },
  dispelBuffs: {
    targets: validateTargetQuery,
    source: validateTargetQuery,
    level: nonNegativeInteger,
    query: optional(
      objectFields({ tagQueryType: oneOf(TAG_QUERY_TYPES_SET), buffTags: validateGameplayTags }),
    ),
  },
  adjustSkillCooldown: {
    target(value, path, out) {
      if (value !== 'caster') validateTargetQuery(value, path, out);
    },
    skill(value, path, out) {
      const skill = asRecord(value, path, out);
      if (!skill) return;
      if (skill.kind === 'type') requireEnum(skill, 'skillType', SKILL_TYPES_SET, path, out);
      else if (skill.kind === 'id') requireString(skill, 'skillId', path, out);
      else push(out, `${path}.kind`, "expected 'type' or 'id'");
    },
    operation: oneOf(['reduce', 'set'], "expected 'reduce' or 'set'"),
    basis: oneOf(
      ['baseDurationRatio', 'absoluteSeconds'],
      "expected 'baseDurationRatio' or 'absoluteSeconds'",
    ),
    value: validateActionValueOperand,
  },
  holdBuffsById: { target: casterTarget, buffIds: validateNonEmptyStringArray },
  inheritBuffById: {
    target: casterTarget,
    buffId: stringValue,
    inheritToNextSkillIds: validateStringArray,
    finishByAction: booleanValue,
    finishWithNextSkillIfNotInherited: booleanValue,
  },
  restrictUltimateEnergyRecovery: {
    target: validateTargetQuery,
    allowedRecoveryTags(value, path, out) {
      validateGameplayTags(value, path, out, true);
    },
    clearUltimateEnergyOnEnd: booleanValue,
  },
  storeSourceAttributeValue: {
    target: optional(validateTargetQuery),
    attribute(value, path, out) {
      const attribute = asRecord(value, path, out);
      if (!attribute) return;
      const kind = requireString(attribute, 'kind', path, out);
      if (kind === 'specific') requireString(attribute, 'key', path, out);
      else if (!['main', 'secondary', 'all'].includes(kind ?? ''))
        push(out, `${path}.kind`, 'unknown attribute selection kind');
    },
    stage: oneOf(['armedNonConverted', 'finalNonConverted']),
    ...storeNumericValue,
  },
  storeEntityPropertyValue: {
    target(value, path, out) {
      if (value !== 'actionOwner') validateTargetQuery(value, path, out);
    },
    property: oneOf(['currentHealth', 'maxHealth', 'currentPoise']),
    ...storeNumericValue,
  },
  triggerCustomAbilityEvent: {
    eventName: stringValue,
    eventParam(value, path, out) {
      if (typeof value === 'number') finiteNumber(value, path, out);
      else validateActionValueOperand(value, path, out);
    },
    target: namedOrQuery(['caster']),
    source: optional(namedOrQuery(['caster', 'currentAbilityEntity'])),
  },
  readSkillSettingData: { items: arrayOf(validateSkillSetting) },
  copyContextTargets: {
    convertEntitiesToPositions: optional(booleanValue),
    excludeTargets: optional(validateTargetQuery),
    replacePartsWithMainBodies: optional(booleanValue),
    saveToContextKey: stringValue,
    source: validateTargetQuery,
  },
  mergeContextTargets: { saveToContextKey: stringValue, sources: arrayOf(validateTargetQuery) },
  exitControlledState: {},
  pushBack: {
    source: validateTargetQuery,
    targets: validateTargetQuery,
    sourcePoint: validateTargetQuery,
  },
  saveTargetDistance: {
    outputKey: stringValue,
    source: validateTargetQuery,
    target: validateTargetQuery,
  },
  createSpatialPointTargets: {
    origin: optional(validateTargetQuery),
    saveToContextKey: stringValue,
    count: validateActionValueOperand,
  },
  pickContextTarget: {
    sourceContextKey: stringValue,
    saveToContextKey: stringValue,
    index: validateActionValueOperand,
  },
  saveTransferredSource: { source: validateTargetQuery, saveToContextKey: stringValue },
  setAbilityEntityRemainingDuration: {
    target: validateTargetQuery,
    value: validateActionValueOperand,
  },
  interruptCurrentSkill: { targets: validateTargetQuery },
  finishOwner: { targets: validateTargetQuery },
  setAbilityEntityTarget: { targets: validateTargetQuery },
  setCountShieldUi: {
    target: validateTargetQuery,
    remove: booleanValue,
    maximum: validateActionValueOperand,
    current: validateActionValueOperand,
  },
  setCharacterPassiveUiValue: { target: validateTargetQuery, value: validateActionValueOperand },
  startCurrentAbilityEntityChildSkillById: { childSkillId: stringValue },
  applyCharacterInfliction: {
    element: oneOf(INFLICTION_ELEMENTS_SET),
    source: validateTargetQuery,
    target: validateTargetQuery,
    count: validateActionValueOperand,
    directToTriggered: booleanValue,
    ignoreWeakImmune: booleanValue,
    ignoreAddingCooldown: booleanValue,
  },
  triggerSpellBurst: { burstType: oneOf(['Fire', 'Pulse', 'Cryst', 'Natural']) },
  finishParentGlobalBuff: { reason: oneOf(['early', 'other']) },
  finishGlobalBuffsById: {
    globalBuffIds: validateNonEmptyStringArray,
    reason: oneOf(['early', 'other']),
  },
  storeCollectedBuffValue: { key: stringValue, outputKey: stringValue },
  readEventBuffBlackboard: { desiredKey: stringValue, outputKey: stringValue },
  setBuffRemainingDuration: {
    target: validateTargetQuery,
    query: validateBuffLookup,
    operation: oneOf(['assign', 'add', 'multiply']),
    value: validateActionValueOperand,
  },
  setCurrentBuffRemainingDuration: {
    target: optional(oneOf(BUFF_SINGLE_TARGETS)),
    operation: oneOf(['assign', 'add', 'multiply']),
    value: validateActionValueOperand,
  },
  saveDamageSkillCastId: {},
  refreshCurrentBuffAttributeModifiers: {},
  finishBuffsByTag: {
    targets: validateTargetQuery,
    buffSource: optional(validateTargetQuery),
    finishSource: validateTargetQuery,
    tagQueryType: oneOf(TAG_QUERY_TYPES_SET),
    buffTags: validateGameplayTags,
    reason: oneOf(FINISH_REASONS),
    count: optional(validateActionValueOperand),
  },
  finishBuffsById: {
    targets: validateTargetQuery,
    buffSource: optional(validateTargetQuery),
    finishSource: validateTargetQuery,
    buffIds: validateNonEmptyStringArray,
    reason: oneOf(FINISH_REASONS),
    count: optional(validateActionValueOperand),
  },
  skillAffix: {},
  finishCurrentBuff: {
    reason: oneOf(FINISH_REASONS),
    finishSource: oneOf(['actionSource', 'actionOwner', 'none']),
  },
  setCurrentBuffTimePaused: { paused: booleanValue },
  boneAttach: { target: validateTargetQuery, anchor: validateTargetQuery },
  disableNormalSkill: { normalOnly: booleanValue },
  queueComboLock: { durationSeconds: validateActionValueOperand },
  setGlobalCooldown: {
    target: validateTargetQuery,
    markerId: stringValue,
    durationSeconds: validateActionValueOperand,
  },
  createTimedMarker: {
    targets: validateTargetQuery,
    markerId: validateActionStringOperand,
    durationSeconds: validateActionValueOperand,
    autoFinishByAction: booleanValue,
    timeDomain: oneOf(['globalScaled', 'self']),
  },
  changeOriginSkillToEventContextSkill: {},
  terminateAddingBuff: {},
  hideUi: { onlyBlockInput: booleanValue },
  startUltimateTimeDilation: {
    priority: integerValue,
    targetScale: validateActionValueOperand,
    ignoredTargets: validateTimeDilationIgnoredTargets,
    ignoredAbilityEntityTargets: optional(validateAbilityEntityTargetQueries),
  },
  findNextAliveCharacterBySquadSlot: {
    slotIndex: validateActionValueOperand,
    saveToContextKey: stringValue,
  },
  findCharacterBySquadSlot: {
    slotIndex: validateActionValueOperand,
    saveToContextKey: stringValue,
  },
  storeCharacterTypeBySquadSlot: {
    slotIndex: validateActionValueOperand,
    defaultValue: finiteNumber,
    outputKey: stringValue,
  },
  storeSquadSlot: { target: validateTargetQuery, outputKey: stringValue },
  storeProfession: { target: validateTargetQuery, outputKey: stringValue },
  storeCharacterTypeCode: { target: validateTargetQuery, outputKey: stringValue },
  storeCharacterTypeId: {
    target: oneOf(['caster', 'buffOwner', 'buffSource', 'currentTarget', 'enemy']),
    outputKey: stringValue,
  },
  storeCurrentTimelineFrame: { outputKey: stringValue },
  storeEventDamageValue: { value: oneOf(['final', 'real', 'overflow']), outputKey: stringValue },
  storeShieldValue: {
    target: validateTargetQuery,
    value: oneOf(['gained', 'current']),
    outputKey: stringValue,
  },
  modifyActionValue: {
    key: stringValue,
    operation: oneOf(ACTION_VALUE_OPERATIONS),
    value: validateActionValueOperand,
  },
  storeRandomInteger: {
    key: stringValue,
    minimum: validateActionValueOperand,
    maximum: validateActionValueOperand,
  },
  calculateActionValue: {
    key: stringValue,
    operation: oneOf(ACTION_VALUE_CALCULATION_OPERATIONS),
    left: validateActionValueOperand,
    right: validateActionValueOperand,
  },
  recoverDashEnergy: { amount: validateActionValueOperand, canRecoverWhenOverdraft: booleanValue },
  gainSquadUltimateEnergyFromSkillCost: { coefficient: validateLevelValues },
  gainFinisherSp: {
    source: validateTargetQuery,
    target: validateTargetQuery,
    factor: validateActionValueOperand,
  },
  recordPerfectDodge: {},
  invertNextResult: {},
  markCurrentSkillCanDash: {},
  markCurrentSkillCanInterrupt: {},
  reachSkillOperableBoundary: { skillIds: validateStringArray },
  triggerBuffConsumeEvent: {
    buffId: stringValue,
    source: validateTargetQuery,
    owner: validateTargetQuery,
    layers: validateActionValueOperand,
  },
  overrideMultiDashLimit: { dashCount: validateActionValueOperand },
  limitMovementGait: {
    min: oneOf(['Walk', 'Run', 'Sprint']),
    max: oneOf(['Walk', 'Run', 'Sprint']),
  },
  addEntityTags: { targets: validateTargetQuery, tags: validateGameplayTags },
  changePlayerActionMode: { modeId: stringValue, lifetime: oneOf(['finishByAction']) },
  changeNativeSkillType: {
    targetSkillKey: stringValue,
    nativeSkillType: oneOf(NATIVE_SKILL_TYPES_SET),
  },
  startTyphoeaArchery: {
    targetCount: validateActionValueOperand,
    markBuffId: stringValue,
    priorityTagQueryType: oneOf(TAG_QUERY_TYPES_SET),
    priorityTags: validateGameplayTags,
  },
  inheritSkillCastInfoForBasicAttack: {},
  listenForTagQuery: {
    tags: validateGameplayTags,
    tagQueryType: oneOf(TAG_QUERY_TYPES_SET),
    executeOnMatch: booleanValue,
    sequence: validateActionGraphReference,
  },
} satisfies Partial<{
  [K in CombatStepKind]: Record<keyof CombatStepParameters[K], FieldValidator>;
}>;

const intervalSeconds: FieldValidator = (value, path, out) => {
  const interval = finiteNumber(value, path, out);
  if (interval !== null && interval < 0) push(out, path, 'expected a non-negative number');
};
const intervalMode = optional(objectFields({ executeEachFrame: booleanValue, intervalSeconds }));
const repeatModes = {
  nativeChanneling: optional(
    objectFields({
      target: validateTargetQuery,
      catchUpMissedTicks: booleanValue,
      executeEachFrame: booleanValue,
      triggerIntervalSeconds: finiteNumber,
      maxCountPerTarget: integerValue,
      targetTriggerIntervalSeconds: finiteNumber,
    }),
  ),
  nativeTickInterval: intervalMode,
  nativeExecuteInterval: intervalMode,
  nativeTickIntervalV2: optional(
    objectFields({
      executeEachFrame: booleanValue,
      totalTickCount: integerValue,
      totalDurationSeconds: finiteNumber,
      intervalSeconds,
    }),
  ),
} satisfies Record<keyof CombatStepParameters['repeatEachTick'], FieldValidator>;

const switchOptions = arrayOf(
  objectFields({ value: validateActionValueOperand, sequence: validateActionGraphReference }),
);

/** 同一处分派参数和子图入口。入口可用的执行上下文由 ActionGraphEntries 按路径检查。 */
function validateCombatStep(
  record: Record<string, unknown>,
  path: string,
  out: ValidationIssue[],
): void {
  const kind = requireString(record, 'kind', path, out);
  if (kind === null || !isCombatStepKind(kind)) {
    if (kind !== null) push(out, `${path}.kind`, 'unknown combat step kind');
    return;
  }
  if (record.key !== undefined && typeof record.key !== 'string') {
    push(out, `${path}.key`, 'expected a string');
  }

  const parameterPath = `${path}.parameters`;
  const parameters = asRecord(record.parameters, parameterPath, out);
  if (parameters === null) return;
  const fields = new RecordFields(parameters, parameterPath, out);

  switch (kind) {
    case 'findCharacterTeamTargets': {
      fields.string('saveToContextKey');
      const selectionPath = `${parameterPath}.selection`;
      const selection = asRecord(parameters.selection, selectionPath, out);
      if (selection !== null) {
        const selectionKind = requireString(selection, 'kind', selectionPath, out);
        if (
          selectionKind !== null &&
          selectionKind !== 'allOperators' &&
          selectionKind !== 'controlledOperator' &&
          selectionKind !== 'lowestHealthRatioOperator'
        ) {
          push(out, `${selectionPath}.kind`, 'unknown character-team selection');
        }
        const fields = new RecordFields(selection, selectionPath, out);
        for (const [key, subject] of [
          ['excludedContextKey', 'a context group'],
          ['excludeCaster', 'the caster'],
          ['excludeCurrentTarget', 'the current target'],
        ] as const) {
          if (selection[key] === undefined) continue;
          if (key === 'excludedContextKey') fields.string(key);
          else if (selection[key] !== true) fields.reject(key, 'expected true');
          if (selectionKind !== 'lowestHealthRatioOperator')
            fields.reject(key, `only lowestHealthRatioOperator can exclude ${subject}`);
        }
      }
      break;
    }
    case 'forEachContextTarget':
      validateActionGraphReference(record.body, `${path}.body`, out);
      fields.check('targets', validateTargetQuery);
      break;
    case 'dealDamage': {
      fields.validate(damageTargetFields);
      fields.oneOf('damageType', DAMAGE_TYPES_SET);
      if (parameters.calculation !== undefined) {
        fields.oneOf('calculation', DAMAGE_CALCULATIONS);
      }
      fields.check('attackScale', validateLevelValuesOrActionValueOperand);
      if (
        parameters.takeAttackSnapshot !== undefined &&
        typeof parameters.takeAttackSnapshot !== 'boolean'
      )
        fields.reject('takeAttackSnapshot', 'expected boolean');
      if (parameters.calculationMultiplier !== undefined) {
        // 破防倍率与定值倍率是不同的原生计算参数。
        fields.check('calculationMultiplier', validateLevelValues);
        if (parameters.calculation !== 'breakingAttack') {
          fields.reject('calculationMultiplier', "requires calculation 'breakingAttack'");
        }
      }
      if (parameters.calculation === 'attribute') {
        fields.string('calculationAttribute');
        if (parameters.attributeSource !== undefined && parameters.attributeSource !== 'target')
          fields.reject('attributeSource', "expected 'target'");
        fields.optional('calculationAddition', validateLevelValuesOrActionValueOperand);
      } else {
        for (const field of ['calculationAttribute', 'attributeSource', 'calculationAddition']) {
          if (parameters[field] !== undefined)
            fields.reject(field, "requires calculation 'attribute'");
        }
      }
      fields.check('tags', validateDamageTags);
      for (const field of ['calculationValue', 'calculationValueScale'] as const) {
        if (parameters[field] !== undefined) {
          fields.check(field, validateLevelValuesOrActionValueOperand);
          if (parameters.calculation !== 'definite')
            fields.reject(field, "requires calculation 'definite'");
        }
      }
      if (parameters.calculation === 'definite' && parameters.calculationValue === undefined)
        fields.reject('calculationValue', 'required for definite calculation');
      if (parameters.gameplayTags !== undefined) {
        validateGameplayTags(parameters.gameplayTags, `${parameterPath}.gameplayTags`, out, true);
      }
      fields.optional('stagger', validateLevelValuesOrActionValueOperand);
      if (parameters.staggerMultiplier !== undefined) {
        fields.check('staggerMultiplier', validateLevelValuesOrActionValueOperand);
        if (parameters.stagger === undefined) {
          fields.reject('staggerMultiplier', 'requires stagger');
        }
      }
      for (const key of ['staggerBeforeDamage', 'staggerOnlyWhenCasterControlled'] as const) {
        if (parameters[key] === undefined) continue;
        if (typeof parameters[key] !== 'boolean') fields.reject(key, 'expected boolean');
        else if (parameters.stagger === undefined) fields.reject(key, 'requires stagger');
      }
      fields.validate(instantDamageModifiers);
      break;
    }
    case 'dealStagger':
      fields.validate(damageTargetFields);
      fields.optional('tags', validateDamageTags);
      fields.check('value', validateLevelValuesOrActionValueOperand);
      fields.optional('valueMultiplier', validateLevelValuesOrActionValueOperand);
      break;
    case 'recoverPoise':
    case 'heal':
      fields.check('target', validateTargetQuery);
      fields.check('healer', validateHealerSelection);
      fields.optionalBooleans('alwaysNext');
      if (parameters.amount === undefined) {
        if (kind === 'heal' && parameters.attribute === 'MaxUltimateSp')
          fields.reject('attribute', 'unsupported healing calculation attribute');
        if (parameters.attributeSource !== undefined && parameters.attributeSource !== 'target') {
          fields.reject('attributeSource', "expected 'target'");
        }
        fields.oneOf('attribute', MULTIPLY_ATTRIBUTE_CALCULATION_ATTRIBUTES_SET);
        fields.check('multiplier', validateLevelValuesOrActionValueOperand);
        fields.check('addition', validateLevelValuesOrActionValueOperand);
      } else {
        fields.check('amount', validateLevelValuesOrActionValueOperand);
        for (const key of ['attribute', 'attributeSource', 'multiplier', 'addition'] as const) {
          if (parameters[key] !== undefined) {
            fields.reject(key, 'cannot be combined with definite amount');
          }
        }
      }
      if (kind === 'heal')
        validateGameplayTags(parameters.tags, `${parameterPath}.tags`, out, true);
      break;
    case 'aura': {
      validateBuffApplication(parameters, path, out, 'aura');
      validateActionGraphReference(record.onEnter, `${path}.onEnter`, out);
      validateActionGraphReference(record.onExit, `${path}.onExit`, out);
      fields.optional('maxInfluenceCountPerTarget', integerValue);
      break;
    }
    case 'applyBuff': {
      validateBuffApplication(parameters, path, out);
      break;
    }
    case 'createGlobalBuff': {
      fields.string('globalBuffId');
      fields.optional('count', validateActionValueOperand);
      if (parameters.source !== undefined && parameters.source !== 'battle') {
        fields.oneOf('source', BUFF_APPLICATION_SOURCES_SET);
      }
      fields.optionalBooleans('finishByAction');
      fields.optional('blackboardAssignments', validateValueAssignments);
      fields.check('definition', validateGlobalBuffDefinition);
      break;
    }
    case 'applyPhysicalInfliction': {
      fields.check(
        'type',
        oneOf(
          ['fracture', 'crush', 'airborne', 'knockDown'],
          "expected 'fracture', 'crush', 'airborne', or 'knockDown'",
        ),
      );
      fields.check('source', validateTargetQuery);
      fields.check('target', validateTargetQuery);
      fields.boolean('isExtra');
      if (parameters.type === 'crush') {
        fields.check('damageMultiplier', validateActionValueOperand);
        fields.boolean('ignoreHitEffect');
      }
      if (parameters.type === 'airborne' || parameters.type === 'knockDown') {
        fields.check('duration', validateActionValueOperand);
        if (parameters.type === 'airborne') {
          fields.check('height', validateActionValueOperand);
          fields.check('speedFactorMultiplier', finiteNumber);
        }
        fields.boolean('force');
        fields.oneOf('targetFilter', ['aliveOnly', 'skipAll']);
        fields.oneOf('returnWhen', ['always', 'successAndInterrupted', 'success', 'interrupted']);
      }
      break;
    }
    case 'readBuffRemainingDuration':
    case 'readBuffBlackboard':
    case 'readBuffStackCount': {
      // Buff 事件序列可从事件载荷解析 eventTarget；普通技能步骤仍会在运行时缺少
      // 对应事件上下文时失败关闭。这里按公开类型校验单体 Buff 目标，不误缩成战斗目标。
      if (kind === 'readBuffRemainingDuration' || typeof parameters.target === 'object')
        fields.check('target', validateTargetQuery);
      else fields.oneOf('target', BUFF_SINGLE_TARGETS);
      fields.string('outputKey');
      if (kind === 'readBuffBlackboard') {
        fields.string('desiredKey');
      }
      fields.optionalBooleans('sameSourceSkillCast');
      if (kind === 'readBuffStackCount' && parameters.countType !== undefined) {
        fields.oneOf('countType', ['enhance', 'instance']);
      }
      const queryKind = validateBuffLookup(
        parameters.query,
        `${parameterPath}.query`,
        out,
        kind === 'readBuffBlackboard' ? 'lookup' : 'read',
      );
      if (kind === 'readBuffStackCount' && parameters.countType === 'instance') {
        if (queryKind === 'environment')
          fields.reject(
            'countType',
            'environment query only exposes the current Buff enhance count',
          );
        if (parameters.sameSourceSkillCast === true)
          fields.reject(
            'sameSourceSkillCast',
            'instance mode does not support sameSourceSkillCast',
          );
      }
      break;
    }
    case 'igniteBuffs':
      if (typeof parameters.target === 'string') fields.oneOf('target', BUFF_SINGLE_TARGETS);
      else fields.check('target', validateTargetQuery);
      if (typeof parameters.source === 'string')
        fields.oneOf('source', [...BUFF_SINGLE_TARGETS, 'currentBuffSource']);
      else fields.check('source', validateTargetQuery);
      fields.string('igniteType');
      if (parameters.successTargetContextKey !== undefined)
        fields.string('successTargetContextKey');
      break;
    case 'startTimeDilation': {
      const scope = fields.oneOf('scope', ['global', 'entity', 'hitStop']);
      fields.check('durationSeconds', validateActionValueOperand);
      fields.check('priority', integerValue);
      fields.check('curve', validateTimeScaleCurve);
      if (scope === 'hitStop') {
        fields.check('attacker', validateTargetQuery);
        fields.check('targets', validateTargetQuery);
        fields.oneOf('affectType', ['OnlyAttacker', 'OnlyTarget', 'Both']);
        break;
      }
      fields.check('slot', validateGameplayTag);
      fields.boolean('finishByAction');
      if (scope === 'global') {
        fields.check('ignoredTargets', validateTimeDilationIgnoredTargets);
        fields.optional('ignoredAbilityEntityTargets', validateAbilityEntityTargetQueries);
        fields.optional('influenceSkillCooldownSeconds', validateActionValueOperand);
      } else if (scope === 'entity') {
        fields.optional('abilityEntityTargets', validateAbilityEntityTargetQueries);
        fields.check('targets', validateTimeDilationEntityTargets);
        fields.optionalBooleans('ignoreSlotCheck');
      }
      break;
    }
    case 'setIgnoreGlobalTimeScale': {
      if ((parameters.targets === undefined) === (parameters.abilityEntityTargets === undefined))
        push(out, parameterPath, 'expected exactly one target query form');
      fields.optional('targets', validateTargetQuery);
      fields.optional('abilityEntityTargets', validateAbilityEntityTargetQueries);
      fields.boolean('ignore');
      fields.boolean('revertOnEnd');
      break;
    }
    case 'storeEventSpGainAmount':
    case 'storeEventHealValues': {
      const [first, second] =
        kind === 'storeEventSpGainAmount'
          ? (['outputKey', 'realDeltaOutputKey'] as const)
          : (['finalHealOutputKey', 'realHealOutputKey'] as const);
      if (parameters[first] === undefined && parameters[second] === undefined)
        push(out, parameterPath, `requires ${first} or ${second}`);
      fields.optional(first, stringValue);
      fields.optional(second, stringValue);
      break;
    }
    case 'overrideRawAttributes': {
      fields.check('targets', validateTargetQuery);
      if (!Array.isArray(parameters.attributes)) {
        fields.reject('attributes', 'expected array');
        break;
      }
      parameters.attributes.forEach((entry: unknown, index: number) => {
        const entryPath = `${parameterPath}.attributes[${index}]`;
        const record = asRecord(entry, entryPath, out);
        if (!record) {
          push(out, entryPath, 'expected object');
          return;
        }
        requireString(record, 'attribute', entryPath, out);
        validateActionValueOperand(record.value, `${entryPath}.value`, out);
      });
      break;
    }
    case 'setHealthFloor': {
      fields.oneOf('target', ['actionOwner']);
      fields.oneOf('mode', ['absolute', 'maxHealthRatio']);
      fields.check('value', validateActionValueOperand);
      if (record.afterSet !== undefined)
        validateActionGraphReference(record.afterSet, `${path}.afterSet`, out);
      break;
    }
    case 'changeResource':
      fields.check('amount', validateLevelValuesOrActionValueOperand);
      fields.optional('coefficient', validateLevelValuesOrActionValueOperand);
      fields.optionalBooleans('onlyMainOperator');
      validateResourceChangeMetadata(parameters, fields);
      break;
    case 'jumpTimeline':
      fields.check('destinationFrame', nonNegativeInteger);
      validateCombatCondition(record.condition, `${path}.condition`, out);
      break;
    case 'switch':
      fields.check('choice', validateActionValueOperand);
      fields.boolean('alwaysNext');
      switchOptions(record.options, `${path}.options`, out);
      break;
    case 'anyCondition':
      arrayOf(validateCombatCondition)(record.conditions, `${path}.conditions`, out);
      break;
    case 'ifElse':
      fields.boolean('alwaysNext');
      validateCombatCondition(record.condition, `${path}.condition`, out);
      validateActionGraphReference(record.whenTrue, `${path}.whenTrue`, out);
      validateActionGraphReference(record.whenFalse, `${path}.whenFalse`, out);
      break;
    case 'checkCondition':
    case 'conditional':
      fields.check('condition', validateCombatCondition);
      if (kind === 'conditional') {
        fields.optionalBooleans('alwaysNext');
        validateActionGraphReference(record.whenTrue, `${path}.whenTrue`, out);
        if (record.whenFalse !== undefined) {
          validateActionGraphReference(record.whenFalse, `${path}.whenFalse`, out);
        }
      }
      break;
    case 'once':
      fields.optional('delayedTriggerInputKey', stringValue);
      validateActionGraphReference(record.body, `${path}.body`, out);
      break;
    case 'repeatEachTick':
      if (Object.keys(repeatModes).filter(key => parameters[key] !== undefined).length > 1)
        push(out, parameterPath, 'native repeat modes are exclusive');
      fields.validate(repeatModes);
      validateActionGraphReference(record.body, `${path}.body`, out);
      break;
    case 'launchProjectile':
      validateProjectileAction(
        parameters,
        record.callbacks,
        path,
        out,
        validateAbilityEntityChildSkill,
      );
      break;
    case 'openComboWindow':
      for (const key of ['owner', 'target', 'trigger'] as const) {
        if (parameters[key] !== undefined) {
          fields.check(key, validateTargetQuery);
          if (parameters.nextSkillKeyFromSlot !== 'comboSkill')
            fields.reject(key, 'requires current combo slot lookup');
        }
      }
      if (parameters.owner !== undefined && parameters.target === undefined)
        fields.reject('target', 'required for native owner query');
      if (
        (parameters.target !== undefined || parameters.trigger !== undefined) &&
        parameters.owner === undefined
      )
        fields.reject('owner', 'required for native target or trigger query');
      if (parameters.owner !== undefined && parameters.ownerContextKey !== undefined)
        fields.reject('ownerContextKey', 'must be omitted for native owner query');
      if (parameters.ownerContextKey !== undefined) {
        fields.string('ownerContextKey');
        if (parameters.nextSkillKeyFromSlot !== 'comboSkill')
          fields.reject('ownerContextKey', 'requires current combo slot lookup');
      }
      if (parameters.nextSkillKeyFromSlot === 'comboSkill') {
        if (parameters.nextSkillKey !== undefined)
          fields.reject('nextSkillKey', 'must be omitted for slot lookup');
      } else {
        fields.string('nextSkillKey');
        if (parameters.nextSkillKeyFromSlot !== undefined)
          fields.reject('nextSkillKeyFromSlot', "expected 'comboSkill'");
      }
      break;
    case 'physicsCast':
      fields.check('source', validateTargetQuery);
      fields.check('startHeightOffset', finiteNumber);
      fields.check('maxDistance', finiteNumber);
      if (typeof parameters.maxDistance === 'number' && parameters.maxDistance <= 0)
        fields.reject('maxDistance', 'expected positive distance');
      fields.string('saveToContextKey');
      validateActionGraphReference(record.whenHit, `${path}.whenHit`, out);
      validateActionGraphReference(record.whenMiss, `${path}.whenMiss`, out);
      break;
    case 'playAnimation':
      fields.check('durationSeconds', finiteNumber);
      fields.check('blendOutSeconds', finiteNumber);
      fields.boolean('executeOnNormalEndOnly');
      validateActionGraphReference(record.onEnd, `${path}.onEnd`, out);
      break;
    case 'showComboRingQte':
      fields.check('earlyDurationSeconds', validateActionValueOperand);
      fields.check('activeDurationSeconds', validateActionValueOperand);
      validateActionGraphReference(record.triggeredAction, `${path}.triggeredAction`, out);
      break;
    case 'castSkillDuringAction':
      fields.optional('caster', validateTargetQuery);
      fields.check('skillId', validateActionStringOperand);
      fields.check('target', namedOrQuery(['caster', 'enemy', 'actionInputTarget', 'context']));
      fields.boolean('skipApplyCost');
      if (parameters.target === 'context') fields.string('targetContextKey');
      fields.boolean('inheritSourceSkillCastInfo');
      fields.optionalBooleans('interruptCurrentSkillOnlyWhenTargetCastable');
      break;
    case 'changeSkillSlot':
      fields.string('skillSlotKey');
      fields.string('targetSkillKey');
      fields.optionalBooleans('inheritOriginSkillCooldownProgress');
      fields.optional(
        'lifetime',
        oneOf(
          ['infinite', 'finishByAction', 'specificTime'],
          "expected 'infinite', 'finishByAction' or 'specificTime'",
        ),
      );
      if (parameters.lifetime === 'specificTime') {
        fields.check('durationSeconds', validateActionValueOperand);
      } else if (parameters.durationSeconds !== undefined) {
        fields.reject('durationSeconds', 'requires specificTime lifetime');
      }
      if (parameters.revertedSkillKey !== undefined) {
        fields.string('revertedSkillKey');
        if (parameters.lifetime === undefined) {
          fields.reject('revertedSkillKey', 'requires an explicit native replacement lifetime');
        }
      }
      break;
    case 'listenForCombatEvents': {
      const keys = new Set<string>();
      fields.each(
        'responses',
        (item, path, out) => {
          const response = asRecord(item, path, out);
          if (!response) return;
          const fields = new RecordFields(response, path, out);
          const key = fields.string('key');
          if (key !== null) {
            if (keys.has(key)) fields.reject('key', `duplicate response key '${key}'`);
            keys.add(key);
          }
          fields.check('event', validateEventTrigger);
          fields.optional(
            'phase',
            oneOf(['dataAction', 'skill'], "expected 'dataAction' or 'skill'"),
          );
          if (
            response.priority !== undefined &&
            requireInteger(response, 'priority', path, out) !== null &&
            response.phase !== 'dataAction'
          )
            fields.reject('priority', 'requires dataAction phase');
          fields.optional('condition', validateCombatCondition);
          fields.check('sequence', validateActionGraphReference);
        },
        'nonEmpty',
      );
      break;
    }
    default:
      fields.validate(STEP_PARAMETER_RULES[kind]);
  }
}

const scope = oneOf(SKILL_TRIGGER_SCOPES);
const validateEventTrigger = fieldsByKind(
  {
    abilityEvent: { event: oneOf(DIRECT_COMBAT_EVENT_TRIGGER_EVENTS) },
    operatorHit: {},
    operatorHealed: { role: optional(oneOf(['source', 'target'])) },
    buffApplied: {},
    buffOutput: {},
    buffConsumed: { buffIds: optional(validateStringArray) },
    knockDownOutput: {},
    spGained: {
      source: optional(oneOf(SP_GAIN_SOURCES)),
      gainKind: optional(oneOf(SP_GAIN_KINDS)),
    },
    damageTagHit: { tag: oneOf(DAMAGE_TAGS_SET), scope },
    elementalInflictionApplied: {
      elements: scalarOrArray(oneOf(DAMAGE_ELEMENTS_SET, 'unknown damage element')),
      scope,
    },
    physicalInflictionApplied: {
      types: scalarOrArray(
        oneOf(PHYSICAL_INFLICTION_TYPES_SET, 'unknown physical infliction type'),
      ),
      scope,
    },
    skillHit: { skillKey: stringValue, scope },
    enemyDefeated: { scope },
  } satisfies VariantFields<CombatEventTrigger>,
  'unknown event trigger kind',
);

/** 校验独立战斗事件触发器。 */
export function validateCombatEventTriggerDefinition(
  value: unknown,
  path = '$',
): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  validateEventTrigger(value, path, out);
  return out;
}

/** CombatEventHandlerDefinition：事件处理器的完整结构。 */
export function validateEventHandler(
  value: unknown,
  path: string,
  out: ValidationIssue[],
  entries: ActionGraphEntries,
): void {
  const record = asRecord(value, path, out);
  if (record === null) return;
  const fields = new RecordFields(record, path, out);
  fields.string('key');
  fields.check('event', validateEventTrigger);
  fields.optional('condition', validateCombatCondition);
  fields.each('scheduledSequences', entries.scheduled, 'nonEmpty');
}

/** 校验单个图动作及其子入口字段，不展开引用程序；调用上下文留给编译阶段检查。 */
export function validateActionGraphStepDefinition(value: unknown, path: string): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const record = asRecord(value, path, out);
  if (record === null) return out;
  if (record.kind === 'callResource') {
    const resource = asRecord(record.resource, `${path}.resource`, out);
    if (resource !== null) {
      requireString(resource, 'id', `${path}.resource`, out);
      validateActionGraphReference(resource.entry, `${path}.resource.entry`, out);
      out.push(...validateActionGraphActions(resource.actionGraph, `${path}.resource.actionGraph`));
    }
    return out;
  }
  if (record.kind === 'callMacro') {
    requireString(record, 'macroId', path, out);
    if (record.nodeBindings !== undefined) {
      const bindings = asRecord(record.nodeBindings, `${path}.nodeBindings`, out);
      if (bindings !== null)
        for (const [nodeId, identity] of Object.entries(bindings)) {
          if (!nodeId) push(out, `${path}.nodeBindings`, 'contains an empty node identity');
          if (typeof identity !== 'string' || !identity)
            push(
              out,
              `${path}.nodeBindings.${JSON.stringify(nodeId)}`,
              'must be a non-empty string',
            );
        }
    }
    // 实参只查形状；与宏声明的一致性由 actionGraphValidation 负责。
    if (record.arguments !== undefined) {
      const args = asRecord(record.arguments, `${path}.arguments`, out);
      if (args !== null) {
        for (const [name, operand] of Object.entries(args)) {
          if (name.length === 0) push(out, `${path}.arguments`, 'contains an empty key');
          validateActionValueOperand(operand, `${path}.arguments.${JSON.stringify(name)}`, out);
        }
      }
    }
    return out;
  }
  validateCombatStep(record, path, out);
  return out;
}

/** 主图及每张宏图各校验一次，不沿执行引用遍历，避免共享节点重复校验。 */
export function validateActionGraphActions(
  value: unknown,
  path: string,
  entries?: ActionGraphEntries,
): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const resource = asRecord(value, path, out);
  if (resource === null) return out;
  const validateGraph = (value: unknown, path: string): void => {
    try {
      if (value && typeof value === 'object' && 'dataNodes' in value) {
        const graph = value as ActionGraphDefinition;
        validateActionGraph(graph);
        for (const [id, node] of Object.entries(graph.dataNodes ?? {})) {
          const expression = node.expression;
          if (node.type === 'boolean')
            validateCombatCondition(expression, `${path}.dataNodes.${id}`, out);
          else if (node.type === 'string')
            validateActionStringOperand(expression, `${path}.dataNodes.${id}`, out);
          else validateActionValueOperand(expression, `${path}.dataNodes.${id}`, out);
        }
      }
    } catch (error) {
      push(out, path, error instanceof Error ? error.message : String(error));
      return;
    }
    const graph = asRecord(value, path, out);
    if (graph === null) return;
    const nodes = asRecord(graph.nodes, `${path}.nodes`, out);
    if (nodes === null) return;
    for (const [id, value] of Object.entries(nodes)) {
      const nodePath = `${path}.nodes.${JSON.stringify(id)}`;
      const node = asRecord(value, nodePath, out);
      if (node !== null)
        out.push(...validateActionGraphStepDefinition(node.action, `${nodePath}.action`));
    }
  };
  if (!Object.hasOwn(resource, 'main')) {
    validateGraph(resource, path);
    return out;
  }
  validateGraph(resource.main, `${path}.main`);
  const macros = asRecord(resource.macros, `${path}.macros`, out);
  if (macros !== null)
    for (const [id, value] of Object.entries(macros)) {
      const macroPath = `${path}.macros.${JSON.stringify(id)}`;
      const macro = asRecord(value, macroPath, out);
      if (macro !== null) validateGraph(macro.graph, `${macroPath}.graph`);
    }
  entries?.validateContexts(resource, path, out);
  return out;
}
