import { validateTargetQuery } from './combatConditions';
import {
  validateActionStringOperand,
  validateActionValueOperand,
  blackboardAssignmentFields,
  validateLevelValuesOrActionValueOperand,
  validateNonEmptyStringArray,
  validateStringAssignments,
} from './definitionValues';
import {
  asRecord,
  push,
  RecordFields,
  arrayOf,
  objectFields,
  stringValue,
  oneOf,
  optional,
  type ValidationIssue,
} from '../../validationFields';

const buffEntry = objectFields({
  buffId: validateActionStringOperand,
  ...blackboardAssignmentFields(validateLevelValuesOrActionValueOperand),
  copiedBlackboardAssignments: optional(validateStringAssignments),
  keywordEnhancements: optional(
    arrayOf(
      objectFields({
        triggerBuffIds: validateNonEmptyStringArray,
        operation: oneOf(['assign', 'add', 'multiply']),
        value: validateActionValueOperand,
      }),
    ),
  ),
});

/** 安装动作只引用所属对象的 Buff 目录，不持有蓝图。 */
export function validateBuffApplication(
  parameters: Record<string, unknown>,
  path: string,
  out: ValidationIssue[],
  host: 'applyBuff' | 'aura' = 'applyBuff',
): void {
  const fields = new RecordFields(parameters, `${path}.parameters`, out);
  fields.check(
    'buffs',
    arrayOf(buffEntry, host === 'applyBuff' ? 'nonEmpty' : 'any', 'expected a non-empty Buff list'),
  );
  if (parameters.iconDurationSource !== undefined) {
    const sourcePath = `${path}.parameters.iconDurationSource`;
    const source = asRecord(parameters.iconDurationSource, sourcePath, out);
    if (source !== null) {
      if (source.kind !== 'actionOwnerAbilityEntity' && source.kind !== 'actionOwnerTimedMarker')
        push(
          out,
          `${sourcePath}.kind`,
          "expected 'actionOwnerAbilityEntity' or 'actionOwnerTimedMarker'",
        );
      if (
        source.kind === 'actionOwnerTimedMarker' &&
        (typeof source.markerId !== 'string' || source.markerId.length === 0)
      )
        push(out, `${sourcePath}.markerId`, 'expected a non-empty string');
      for (const key of Object.keys(source)) {
        if (key !== 'kind' && !(source.kind === 'actionOwnerTimedMarker' && key === 'markerId'))
          push(out, `${sourcePath}.${key}`, 'unexpected field');
      }
    }
  }
  if ('definition' in parameters)
    fields.reject('definition', 'applyBuff must reference an owner Buff definition');
  fields.check('targets', validateTargetQuery);
  fields.optional('source', validateTargetQuery);
  for (const key of ['target', 'sourceContextKey'])
    if (key in parameters) fields.reject(key, 'use action target queries');
  fields.optional('count', validateActionValueOperand);
  fields.optionalBooleans('inheritSourceSkillCastInfo', 'passTargetGroupsToBuff');
  fields.optional('delayedTriggerInputKey', stringValue);
  fields.optionalBooleans('isExtra', 'finishByAction');
  if (parameters.inheritToNextSkillIds !== undefined) {
    const key = 'inheritToNextSkillIds';
    fields.each(key, stringValue);
    if (Array.isArray(parameters[key]) && !parameters[key].length)
      fields.reject(key, 'expected at least one skill ID');
    if (parameters.finishByAction !== true) fields.reject(key, 'requires finishByAction=true');
  }
  fields.optionalBooleans('asChildBuff');
  fields.optional('lifetimeOwner', oneOf(['currentCastSkill']));
  for (const key of ['durationSeconds', 'effectiveness'])
    if (parameters[key] !== undefined)
      fields.reject(key, 'use the Buff definition and blackboard assignments');
}
