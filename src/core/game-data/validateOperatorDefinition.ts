import {
  COMBO_SKILL_PRIORITIES,
  DAMAGE_ELEMENTS,
  OPERATOR_ATTRIBUTES,
  OPERATOR_RARITIES,
  OPERATOR_ROLES,
  OPERATOR_WEAPON_TYPES,
  OPERATION_TYPES,
  PLAYER_SKILL_INPUTS,
} from './operatorDefinition';
import { validateComboSkillConditions } from './validateComboSkillConditions';
import { OPERATOR_PROGRESSION_SLOTS } from './operatorProgressionSlots';
import { isOperatorPassiveAbilityEvent } from './definitionGuards.ts';
import { validateSkillDefinition } from './validateSkillDefinition';
import {
  validateAbilityEntityDefinition,
  validateActionGraphActions,
} from './validation/actionPrograms';
import { validateActionGraphReference, validateOwnedGraphs } from './validation/actionGraphEntries';
import { validateOwnedBuffs } from './validation/buffDefinition';
import {
  validateNonEmptyStringArray,
  validateLevelValues,
  levelBlackboard,
} from './validation/definitionValues';
import {
  arrayOf,
  booleanValue,
  asRecord,
  RecordFields,
  dictionaryOf,
  finiteNumber,
  fieldsByKind,
  integerValue,
  nonNegativeInteger,
  objectFields,
  oneOf,
  optional,
  positiveInteger,
  push,
  recordOf,
  stringValue,
  uniqueString,
  type FieldValidator,
  type ValidationIssue,
} from '../validationFields';

const blackboard = dictionaryOf(validateLevelValues);

const graphActions: FieldValidator = (value, path, out) => {
  out.push(...validateActionGraphActions(value, path));
};

const passiveSkills = arrayOf(
  objectFields({
    key: stringValue,
    buffDefinitions(value, path, out) {
      if (value !== undefined)
        push(out, path, 'skills may reference Buffs but cannot own their definitions');
    },
    actionGraph: graphActions,
    blackboard: optional(blackboard),
    enableSequence: validateActionGraphReference,
    abilityEventResponses: optional(
      arrayOf(
        objectFields({
          event(value, path, out) {
            if (!isOperatorPassiveAbilityEvent(value))
              push(out, path, 'unsupported passive ability event');
          },
          priority: integerValue,
          sequence: validateActionGraphReference,
        }),
      ),
    ),
  }),
);

const upgradeModifier: FieldValidator = (value, path, out) => {
  const modifier = asRecord(value, path, out);
  if (
    !modifier ||
    (modifier.kind !== 'patchSkillBlackboard' && modifier.kind !== 'patchPassiveBlackboard')
  )
    return;
  // 允许引入新的黑板键，不要求该键已经存在。
  if (typeof modifier.blackboardKey !== 'string' || !modifier.blackboardKey.trim())
    push(out, `${path}.blackboardKey`, 'expected a non-empty blackboard key');
  validateLevelValues(modifier.value, `${path}.value`, out);
};

const upgrade: FieldValidator = (value, path, out) => {
  const item = asRecord(value, path, out);
  if (!item) return;
  const levels = positiveInteger(item.levels, `${path}.levels`, out);
  if (
    item.initializationSequence !== undefined &&
    Array.isArray(item.attachedBuffs) &&
    item.attachedBuffs.length
  )
    push(out, path, 'cannot mix initializationSequence with attachedBuffs');
  new RecordFields(item, path, out).validate({
    modifiers: optional(arrayOf(upgradeModifier)),
    actionGraph: optional(graphActions),
    initializationSequence: optional(validateActionGraphReference),
    passiveSkills: optional(passiveSkills),
    eventHandlers: optional(
      arrayOf(
        objectFields({
          blackboard: optional(blackboard),
          sequence: validateActionGraphReference,
        }),
      ),
    ),
    attachedBuffs: optional(
      arrayOf(
        objectFields({
          buffId: stringValue,
          enabledLevels: optional((enabled, path, out) => {
            if (
              levels !== null &&
              (!Array.isArray(enabled) ||
                !enabled.length ||
                new Set(enabled).size !== enabled.length ||
                enabled.some(n => !Number.isInteger(n) || n < 1 || n > levels))
            )
              push(out, path, `expected unique levels within 1..${levels}`);
          }),
          blackboardAssignments: optional(levelBlackboard(levels)),
        }),
      ),
    ),
  });
};

const attributes: FieldValidator = (value, path, out) => {
  const curves = asRecord(value, path, out);
  if (!curves) return;
  let count: number | undefined;
  for (const key of [...OPERATOR_ATTRIBUTES, 'baseAttack', 'baseHealth']) {
    const levels = curves[key],
      field = `${path}.${key}`;
    arrayOf(finiteNumber, 'nonEmpty', 'expected a non-empty level array')(levels, field, out);
    if (!Array.isArray(levels) || levels.length === 0) continue;
    count ??= levels.length;
    if (levels.length !== count) push(out, field, `expected ${count} level values`);
  }
};

const attribute = oneOf(OPERATOR_ATTRIBUTES, 'expected a known operator attribute');
const entityBlackboard = dictionaryOf((item, field, out) => {
  if (typeof item !== 'string') finiteNumber(item, field, out);
});
const pickup = objectFields({
  kind: oneOf(['pickup']),
  nameKey: stringValue,
  icon: stringValue,
  entityIds: validateNonEmptyStringArray,
  auraNode: stringValue,
});
const baseFields = objectFields({
  slug: stringValue,
  gameId: stringValue,
  characterTypeId: optional(stringValue),
  displayName: optional(stringValue),
  assetSlug: optional(stringValue),
  rarity(value, path, out) {
    if (!(OPERATOR_RARITIES as readonly unknown[]).includes(value))
      push(out, path, 'expected a known operator rarity');
  },
  weaponType: oneOf(OPERATOR_WEAPON_TYPES, 'expected a known weapon type'),
  element: oneOf(DAMAGE_ELEMENTS, 'expected a known damage element'),
  role: oneOf(OPERATOR_ROLES, 'expected a known operator role'),
  mainAttribute: attribute,
  secondaryAttribute: attribute,
  defaultPotential: optional(nonNegativeInteger),
  attributes,
  trustAttributeBonus: optional(
    objectFields({
      values: arrayOf(finiteNumber),
      attributes: arrayOf(
        oneOf(
          [...OPERATOR_ATTRIBUTES, 'main', 'secondary'],
          'expected a known operator attribute selector',
        ),
      ),
    }),
  ),
  comboSkillPriority: optional(oneOf(COMBO_SKILL_PRIORITIES, 'expected a native combo priority')),
  passiveSkills: optional(passiveSkills),
  eventHandlers: optional(
    arrayOf(objectFields({ key: stringValue, sequence: validateActionGraphReference })),
  ),
  entityBlackboard: optional(entityBlackboard),
  dashBuffs: optional(arrayOf(objectFields({ buffId: stringValue, blackboard: entityBlackboard }))),
  timelineInteractions: optional(dictionaryOf(pickup)),
  abilityEntityDefinitions: optional((value, path, out) => {
    const entities = asRecord(value, path, out);
    for (const [id, entity] of Object.entries(entities ?? {}))
      out.push(...validateAbilityEntityDefinition(entity, `${path}.${JSON.stringify(id)}`));
  }),
});

function validateSkillLibrary(fields: RecordFields) {
  const skills = new Map<string, Record<string, unknown>>();
  fields.check(
    'skills',
    arrayOf((value, path, out) => {
      out.push(...validateSkillDefinition(value, path));
      const skill = recordOf(value);
      if (!skill || typeof skill.key !== 'string') return;
      if (skills.has(skill.key)) push(out, path, `duplicate skill '${skill.key}'`);
      skills.set(skill.key, skill);
    }),
  );
  const reference: FieldValidator = (id, path, out) => {
    const key = stringValue(id, path, out);
    if (key !== null && !skills.has(key)) push(out, path, `unknown skill '${id}'`);
  };
  const skillIds = arrayOf(reference);
  const slots = new Set<string>();
  fields.optional(
    'skillSlots',
    arrayOf(
      objectFields({
        key: uniqueString(slots, key => `duplicate slot key '${key}'`),
        baseSkillKey: reference,
        replacementSkillKeys: skillIds,
        stableSkillKeys: optional(skillIds),
      }),
    ),
  );
  fields.optional(
    'playerActionModes',
    arrayOf(
      objectFields({
        modeId: stringValue,
        modeLayer: stringValue,
        defaultEnabled: booleanValue,
        normalAttackSkillKeys: optional(skillIds),
        commandMappings: optional(dictionaryOf(objectFields({ skillId: stringValue }))),
      }),
    ),
  );
  const route = fieldsByKind(
    {
      skillSlot: {
        skillSlotKey(value, path, out) {
          const key = stringValue(value, path, out);
          if (key !== null && !slots.has(key)) push(out, path, `unknown skill slot '${key}'`);
        },
      },
      basicAttack: {
        skillKeys: skillIds,
        normalAttackSkillKeys: optional(skillIds),
        defaultSkillKey: optional(reference),
      },
    },
    'unknown player action route',
  );
  fields.optional('playerActionRoutes', (value, path, out) => {
    const routes = asRecord(value, path, out);
    if (!routes) return;
    const inputs = new RecordFields(routes, path, out);
    for (const key of PLAYER_SKILL_INPUTS) inputs.optional(key, route);
  });
  fields.check(
    'skillGroups',
    arrayOf(
      objectFields({
        key: uniqueString(new Set(), key => `duplicate group key '${key}'`),
        operationType: oneOf(OPERATION_TYPES, 'expected a player operation type'),
        skillIds,
        variants: optional(arrayOf(objectFields({ key: stringValue, skillIds }))),
      }),
    ),
  );
  fields.optional(
    'routedReplacementSkills',
    arrayOf(objectFields({ skillId: reference, executionSkillKey: reference })),
  );
  fields.optional('dodgeSkillId', (value, path, out) => {
    reference(value, path, out);
    const skill = typeof value === 'string' && skills.get(value);
    if (skill && (skill.skillType !== 'dodge' || skill.nativeSkillType !== 'dodge'))
      push(out, path, 'expected a dodge skill');
  });
  fields.optional('plungingAttack', (value, path, out) => {
    const plunge = asRecord(value, path, out);
    if (!plunge) return;
    reference(plunge.startSkillId, `${path}.startSkillId`, out);
    reference(plunge.endSkillId, `${path}.endSkillId`, out);
    for (const key of ['startDurationSeconds', 'endDurationSeconds', 'downSpeed']) {
      const n = plunge[key];
      if (key === 'downSpeed' && n === undefined) continue;
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || (key === 'downSpeed' && n === 0))
        push(out, `${path}.${key}`, 'invalid movement parameter');
    }
  });
  fields.optional('comboSkillConditions', (value, path, out) => {
    out.push(...validateComboSkillConditions(value, path));
    if (!Array.isArray(value)) return;
    value.forEach((condition, index) => {
      const key = recordOf(condition)?.skillKey;
      if (typeof key === 'string' && skills.get(key)?.skillType !== 'comboSkill')
        push(out, `${path}[${index}].skillKey`, `unknown combo skill '${key}'`);
    });
  });
}

/** 编辑和载入使用同一份校验。先从技能定义收集身份，再校验技能组、转发、连携等引用。 */
export function validateOperatorDefinition(input: unknown, path = '$'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const definition = asRecord(input, path, issues);
  if (!definition) return issues;
  baseFields(definition, path, issues);
  const fields = new RecordFields(definition, path, issues);
  validateSkillLibrary(fields);
  for (const collection of ['talents', 'potentials'] as const) {
    const items = definition[collection];
    const count = OPERATOR_PROGRESSION_SLOTS[collection];
    if (Array.isArray(items) && items.length !== count)
      fields.reject(collection, `expected exactly ${count} ${collection}`);
    fields.check(collection, arrayOf(upgrade));
  }
  fields.optional('passiveUi', (input, path, out) => {
    const presentation = asRecord(input, path, out);
    if (!presentation) return;
    if (presentation.kind === 'abilityEntityCount') {
      for (const key of ['abilityEntityId', 'icon', 'nameKey']) {
        const value = presentation[key];
        if (typeof value !== 'string' || !value.trim())
          push(out, `${path}.${key}`, 'expected a non-empty string');
      }
      const id = presentation.abilityEntityId;
      if (
        typeof id === 'string' &&
        !Object.hasOwn(recordOf(definition.abilityEntityDefinitions) ?? {}, id)
      )
        push(out, `${path}.abilityEntityId`, 'unknown ability entity');
    }
    for (const [field, value] of Object.entries(presentation)) {
      if (field.endsWith('BuffId') && (typeof value !== 'string' || !value.trim()))
        push(out, `${path}.${field}`, 'expected a non-empty Buff ID');
      if (
        ['maximum', 'activeAt', 'maximumArrows', 'maximumPoints'].includes(field) &&
        value !== undefined &&
        (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      )
        push(out, `${path}.${field}`, 'expected a finite non-negative number');
    }
  });
  validateOwnedBuffs(definition, path, issues);
  validateOwnedGraphs(definition, path, issues);
  return issues;
}
