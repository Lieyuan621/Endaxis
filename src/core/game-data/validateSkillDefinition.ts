/** 技能自身结构的严格校验；动作与能力实体的递归校验归 validation/actionPrograms。 */
import { SKILL_LEVEL_SOURCES } from './operatorDefinition';
import {
  skillTypeFields,
  skillCostFields,
  SKILL_TYPES_SET,
  validateLevelValues,
} from './validation/definitionValues';
import {
  asRecord,
  RecordFields,
  push,
  arrayOf,
  dictionaryOf,
  booleanValue,
  nonNegativeInteger,
  objectFields,
  oneOf,
  optional,
  positiveInteger,
  requireEnum,
  stringValue,
  requireString,
  type ValidationIssue,
} from '../validationFields';
import { validateCombatCondition } from './validation/combatConditions';
import { ActionGraphEntries } from './validation/actionGraphEntries';
import { validateActionGraphActions, validateEventHandler } from './validation/actionPrograms';

const SKILL_LEVEL_SOURCES_SET = new Set<string>(SKILL_LEVEL_SOURCES);

const skillFields = {
  ...skillTypeFields,
  timelineBlockFrames: nonNegativeInteger,
  timelineBlockFollowUpSkillId: optional(stringValue),
  naturalDurationFrames: positiveInteger,
  enhancementStateBuffId: optional(stringValue),
  blackboard: optional(dictionaryOf(validateLevelValues, 'any')),
  defaultTarget: optional(oneOf(['enemy', 'owner'])),
  smartTarget: optional(oneOf(['enemy', 'input', 'trigger'])),
  availability: optional(validateCombatCondition),
  cooldownFrames: optional(validateLevelValues),
  costs: optional(arrayOf(objectFields(skillCostFields))),
};
const validateCurrentSkillTypes = arrayOf(
  oneOf(SKILL_TYPES_SET, 'expected a known skill type'),
  'nonEmpty',
);

/**
 * 严格验证 SkillDefinition 的结构与取值，返回问题列表（空数组表示通过）。
 * 调用方传入不可信 unknown；本模块不修改输入，不产生运行时对象。
 */
export function validateSkillDefinition(value: unknown, path = '$'): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const record = asRecord(value, path, out);
  if (record === null) return out;
  const entries = new ActionGraphEntries();
  if ('buffDefinitions' in record)
    push(
      out,
      `${path}.buffDefinitions`,
      'skills may reference Buffs but cannot own their definitions',
    );

  requireString(record, 'key', path, out);
  requireEnum(record, 'skillType', SKILL_TYPES_SET, path, out);
  if (record.skillType !== 'dodge')
    requireEnum(record, 'levelSource', SKILL_LEVEL_SOURCES_SET, path, out);
  else if (record.levelSource !== undefined)
    push(out, `${path}.levelSource`, 'dodge does not use skill levels');
  const fields = new RecordFields(record, path, out);
  fields.validate(skillFields);
  if (record.costFrame !== undefined || (Array.isArray(record.costs) && record.costs.length > 0))
    fields.check('costFrame', nonNegativeInteger);
  fields.check('exclusiveFrame', nonNegativeInteger);
  fields.check('offsetRecordFrame', nonNegativeInteger);
  fields.optionalBooleans('switchToCenterBeforeCast', 'dontInterruptCombo');
  fields.optional('switchToBuffCast', (value, path, out) => {
    const route = asRecord(value, path, out);
    if (!route) return;
    const routing = new RecordFields(route, path, out);
    if (route.currentSkillTypes !== undefined && !Array.isArray(route.currentSkillTypes))
      routing.reject('currentSkillTypes', 'expected an array');
    else routing.optional('currentSkillTypes', validateCurrentSkillTypes);
    routing.optional('condition', validateCombatCondition);
    if (route.currentSkillTypes === undefined && route.condition === undefined)
      push(out, path, 'expected currentSkillTypes or condition');
    routing.optional('requiresCurrentSkillNotInterruptible', booleanValue);
    if (
      route.requiresCurrentSkillNotInterruptible === true &&
      route.currentSkillTypes === undefined
    )
      routing.reject('requiresCurrentSkillNotInterruptible', 'requires currentSkillTypes');
    routing.optional('asSkillCast', booleanValue);
    routing.check('sequence', entries.action);
  });
  fields.each('scheduledSequences', entries.scheduled);
  if (record.eventHandlers !== undefined)
    fields.each('eventHandlers', (handler, path, out) =>
      validateEventHandler(handler, path, out, entries),
    );
  if (record.actionGraph !== undefined)
    out.push(...validateActionGraphActions(record.actionGraph, `${path}.actionGraph`, entries));
  return out;
}
