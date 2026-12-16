import { ABILITY_EVENTS } from './operatorDefinition';
import { validateActionGraphReference } from './validation/actionGraphEntries';
import {
  arrayOf,
  asRecord,
  booleanValue,
  oneOf,
  optional,
  uniqueString,
  strictFields,
  stringValue,
  type ValidationIssue,
} from '../validationFields';
import { validateLiteralBlackboard } from './validation/definitionValues';

/** 编辑时允许悬空组引用，实际场景编译时再绑定技能与槽位。 */
export function validateComboSkillConditions(
  value: unknown,
  path = 'comboSkillConditions',
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (value === undefined) return issues;
  const condition = strictFields({
    key: uniqueString(new Set(), 'duplicate combo condition key'),
    skillKey: stringValue,
    event: oneOf(ABILITY_EVENTS),
    immediately: booleanValue,
    initialValues(value, path, out) {
      if (value !== null) validateLiteralBlackboard(value, path, out, true);
    },
    sequence: validateActionGraphReference,
    actionGraph: optional(asRecord),
  });
  arrayOf(condition)(value, path, issues);
  return issues;
}
