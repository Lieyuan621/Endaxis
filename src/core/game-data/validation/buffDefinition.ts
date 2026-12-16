import {
  BUFF_ABILITY_EVENTS,
  BUFF_STACKING_TYPES,
  type BuffDefinitionProperties,
  type CombatBuffPresentation,
  type SkillBuffDefinition,
  type SkillBuffLifecycleSequences,
} from '../../../../packages/game-data-contract/src/buffs';
import {
  ATTRIBUTE_MODIFIER_SLOTS,
  DAMAGE_MODIFIER_SIDES,
  DAMAGE_SCALE_SIDES,
  DAMAGE_SCALE_ZONES,
} from '../../../../packages/game-data-contract/src/modifiers';
import {
  DAMAGE_TYPES,
  INFLICTION_ELEMENTS,
} from '../../../../packages/game-data-contract/src/primitives';
import { validateActionGraphActions } from './actionPrograms';
import { ActionGraphEntries, validateActionGraphReference } from './actionGraphEntries';
import {
  arrayOf,
  asRecord,
  booleanValue,
  strictFieldsByKind,
  integerValue,
  oneOf,
  optional,
  push,
  positiveInteger,
  strictFields,
  stringValue,
  type FieldValidator,
  type ValidationIssue,
} from '../../validationFields';
import {
  validateGameplayTag,
  validateLiteralBlackboard,
  validateNonEmptyStringArray,
} from './definitionValues';

const presentation = strictFields({
  nameKey: optional(stringValue),
  icon: optional(stringValue),
  visible: optional(booleanValue),
  showInHeadBarCommon: optional(booleanValue),
  showInHeadBarAttached: optional(booleanValue),
  showInSquadIcon: optional(booleanValue),
  iconStyleInSquad: optional(stringValue),
  abnormalColorType: optional(stringValue),
} satisfies Record<keyof CombatBuffPresentation, FieldValidator>);

const nonNegative: FieldValidator = (value, path, out) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    push(out, path, 'expected a non-negative finite number');
};
const nonNegativeInteger: FieldValidator = (value, path, out) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    push(out, path, 'expected a non-negative safe integer');
};
const reference = strictFields({ blackboardKey: stringValue });
const operand: FieldValidator = (value, path, out) => {
  if (!Number.isFinite(value)) reference(value, path, out);
};
const priority = strictFields({ blackboardKey: stringValue, negate: optional(booleanValue) });
const attributeSelector = strictFieldsByKind({
  specific: { key: stringValue },
  main: {},
  secondary: {},
  all: {},
});
const target = oneOf(['owner', 'buffSource']);
const modifierValue = { slot: oneOf(ATTRIBUTE_MODIFIER_SLOTS), value: operand };
const damageSide = oneOf(DAMAGE_MODIFIER_SIDES);
const healSide = oneOf(['healer', 'receiver']);
const beforeCalculation = oneOf(['beforeCalculation']);

function modifiers(enabledSide: FieldValidator, processor: FieldValidator): FieldValidator {
  return optional(
    arrayOf(
      strictFields({
        enabledSide,
        condition: optional(validateActionGraphReference),
        processors: arrayOf(processor),
      }),
    ),
  );
}

const shieldCalculation = strictFields({
  attributeSource: optional(oneOf(['buffOwner', 'buffSource'])),
  attribute: stringValue,
  multiplier: operand,
  addition: operand,
});
const shield = strictFields({
  infinityValue: booleanValue,
  value(value, path, out) {
    if (typeof value === 'object' && value !== null && 'attribute' in value)
      shieldCalculation(value, path, out);
    else operand(value, path, out);
  },
  damageAbsorptions: arrayOf(
    strictFields({ damageType: oneOf(DAMAGE_TYPES), ratio: operand, scale: operand }),
  ),
  absorbCount(value, path, out) {
    if (typeof value === 'number') integerValue(value, path, out);
    else reference(value, path, out);
  },
  absorbAllDamageWhenConsumed: booleanValue,
  removeBuffWhenConsumed: booleanValue,
  priority: oneOf(['normal', 'prioritizeConsume']),
  replaceHitEffect: booleanValue,
});

const element = oneOf(INFLICTION_ELEMENTS);
const tags = optional(arrayOf(validateGameplayTag));
const properties = {
  stackingType: oneOf(BUFF_STACKING_TYPES),
  stackingKey: optional(stringValue),
  affixSkillCastIdentity: optional(oneOf(['sourceSkillCast'])),
  presentation: optional(presentation),
  childPresentations: optional(arrayOf(strictFields({ buffId: stringValue, presentation }))),
  timeClock: optional(oneOf(['default', 'global', 'self'])),
  applyTags: tags,
  extendTags: tags,
  dispelLevel: optional(nonNegativeInteger),
  priority: optional((value, path, out) => {
    if (!Number.isFinite(value)) priority(value, path, out);
  }),
  durationSeconds: optional(operand),
  addingCooldownSeconds: optional(operand),
  ignoreAddingCooldown: optional(booleanValue),
  ignoreTagImmune: optional(booleanValue),
  triggerIntervalSeconds: optional(operand),
  waitFirstTriggerInterval: optional(booleanValue),
  maxTriggerCount: optional((value, path, out) => {
    if (typeof value !== 'number') reference(value, path, out);
    else if (!Number.isSafeInteger(value)) push(out, path, 'expected a safe integer');
  }),
  blackboard: optional(validateLiteralBlackboard),
  attributeModifiers: optional(
    arrayOf(
      strictFields({
        ...modifierValue,
        attribute(value, path, out) {
          if (typeof value === 'string') stringValue(value, path, out);
          else attributeSelector(value, path, out);
        },
        target: optional(target),
        source: optional(oneOf(['converted'])),
      }),
    ),
  ),
  keywordEnhancements: optional(
    arrayOf(
      strictFields({
        triggerBuffIds: validateNonEmptyStringArray,
        operation: oneOf(['assign', 'add', 'multiply']),
        targetKey: stringValue,
        initialValue: operand,
        value: operand,
      }),
    ),
  ),
  damageModifiers: modifiers(
    damageSide,
    strictFieldsByKind({
      damageScale: {
        side: oneOf(DAMAGE_SCALE_SIDES),
        zone: oneOf(DAMAGE_SCALE_ZONES),
        addition: operand,
      },
      instantAttribute: {
        targetSide: damageSide,
        attribute: stringValue,
        values: strictFields(modifierValue),
        attributeTiming: oneOf(['runtime']),
      },
    }),
  ),
  healModifiers: modifiers(
    healSide,
    strictFieldsByKind({
      modifyHealingIncrease: { timing: beforeCalculation, side: healSide, addition: operand },
      modifyCalculationResult: {
        timing: oneOf(['afterCalculation']),
        baseMultiplier: operand,
        multiplierCount: operand,
      },
    }),
  ),
  poiseModifiers: modifiers(
    damageSide,
    strictFieldsByKind({
      modifyPoiseScalar: {
        timing: beforeCalculation,
        side: damageSide,
        values: strictFields(modifierValue),
      },
    }),
  ),
  shields: optional(arrayOf(shield)),
  sustainedProtection: optional(
    strictFields({ target, superArmor: operand, impactResistance: operand }),
  ),
  role: optional(
    strictFieldsByKind({
      elementalAttachment: { element },
      elementalBurst: { element },
      compoundStatus: { consumedElement: element, incomingElement: element },
    }),
  ),
  spellBurst: optional(
    strictFields({
      burstType: stringValue,
      damageType: stringValue,
      skillSettingDataKey: stringValue,
      skillSettingColumn: positiveInteger,
      atkScaleBase: nonNegative,
    }),
  ),
} satisfies Record<keyof BuffDefinitionProperties, FieldValidator>;

const replacements = arrayOf(
  strictFields({
    skillSlotKey: stringValue,
    targetSkillKey: stringValue,
    revertedSkillKey: stringValue,
    inheritOriginSkillCooldownProgress: booleanValue,
    cacheTimeSeconds: optional(nonNegative),
  }),
);

/** 只校验 Buff 自身的字段和入口上下文。图和宏的引用完整性由所属资产一起检查。 */
export function validateBuffDefinition(input: unknown, path: string, out: ValidationIssue[]): void {
  const definition = asRecord(input, path, out);
  if (!definition) return;
  const entries = new ActionGraphEntries();
  const list = optional(arrayOf(entries.action));
  const lifecycle = strictFields({
    start: list,
    enable: list,
    duringEnable: list,
    disable: list,
    beforeEnhance: list,
    trigger: list,
    enhanceChanged: list,
    afterEnhance: list,
    finish: list,
    dispelled: list,
    release: list,
  } satisfies Record<keyof SkillBuffLifecycleSequences, FieldValidator>);

  const fields = {
    ...properties,
    maxStackCount: optional((value, path, out) => {
      if (typeof value === 'number') nonNegativeInteger(value, path, out);
      else reference(value, path, out);
    }),
    scheduledSequences: optional(arrayOf(entries.scheduled)),
    lifecycleSequences: optional(lifecycle),
    abilityEventResponses: optional(
      arrayOf(
        strictFields({
          event: oneOf(BUFF_ABILITY_EVENTS),
          priority: integerValue,
          sequence: entries.action,
        }),
      ),
    ),
    igniteEventResponses: optional(
      arrayOf(
        strictFields({
          igniteType: stringValue,
          finishAfterIgnited: booleanValue,
          sequences: arrayOf(entries.action),
        }),
      ),
    ),
    skillSlotReplacements: optional(replacements),
    actionGraph: optional((graph, path, out) => {
      const resource = asRecord(graph, path, out);
      if (resource !== null) asRecord(resource.main, `${path}.main`, out);
    }),
  } satisfies Record<keyof SkillBuffDefinition, FieldValidator>;
  strictFields({ ...fields, id: optional(stringValue) })(definition, path, out);
  if (definition.actionGraph !== undefined)
    out.push(...validateActionGraphActions(definition.actionGraph, `${path}.actionGraph`, entries));
}

export function validateOwnedBuffs(
  record: Record<string, unknown>,
  path: string,
  issues: ValidationIssue[],
): void {
  if (record.buffDefinitions === undefined) return;
  const definitions = asRecord(record.buffDefinitions, `${path}.buffDefinitions`, issues);
  if (definitions === null) return;
  for (const [id, value] of Object.entries(definitions)) {
    const buffPath = `${path}.buffDefinitions.${id}`;
    if (!id) push(issues, buffPath, 'expected a non-empty Buff ID');
    validateBuffDefinition(value, buffPath, issues);
  }
}
