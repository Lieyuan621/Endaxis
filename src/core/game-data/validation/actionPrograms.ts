import { validateProjectileAction } from './projectile';
import { validateTimeScaleCurve } from './timeScaleCurve.ts';
import { COMBAT_FACTIONS } from '../../../../packages/game-data-contract/src/primitives';
import { DIRECT_COMBAT_EVENT_TRIGGER_EVENTS } from '../../../../packages/game-data-contract/src/actions';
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
  DefinitionFields,
  type SkillDefinitionValidationIssue,
  DAMAGE_TYPES_SET,
  DAMAGE_TAGS_SET,
  INFLICTION_ELEMENTS_SET,
  COMBAT_TARGETS_SET,
  PHYSICAL_INFLICTION_TYPES_SET,
  SKILL_TYPES_SET,
  TAG_QUERY_TYPES_SET,
  push,
  asRecord,
  requireString,
  requireFiniteNumber,
  requireNonNegativeInteger,
  requireBoolean,
  requireEnum,
  validateBlackboardAssignments,
  validateLevelValues,
  validateActionValueOperand,
  validateActionStringOperand,
  validateLevelValuesOrActionValueOperand,
  validateNonEmptyStringArray,
  validateDamageTags,
  validateElements,
  validateGameplayTag,
  validateGameplayTags,
  BUFF_APPLICATION_SOURCES_SET,
  requireInteger,
} from './definitionValues';
import { validateCombatCondition, validateTargetQuery } from './combatConditions';
import { validateActionGraph } from '../../action-graph/actionGraphValidation';
import type { ActionGraphDefinition } from '../../../../packages/game-data-contract/src/actionGraph';
import { validateBuffApplication } from './buffApplication';
import {
  NATIVE_SKILL_TYPES_SET,
  NORMAL_SKILL_SUB_TYPES_SET,
  COMBAT_RESOURCES_SET,
} from './definitionValues';

const STEP_KINDS = new Set<string>(COMBAT_STEP_KINDS);

const TIME_DILATION_IGNORE_TARGETS_SET = new Set<string>(TIME_DILATION_IGNORE_TARGETS);

const TIME_DILATION_ENTITY_TARGETS_SET = new Set<string>(TIME_DILATION_ENTITY_TARGETS);

const BUFF_SINGLE_TARGETS_SET = new Set<string>(BUFF_SINGLE_TARGETS);

const MULTIPLY_ATTRIBUTE_CALCULATION_ATTRIBUTES_SET = new Set<string>([
  ...OPERATOR_ATTRIBUTES,
  'maxHealth',
  'MaxUltimateSp',
]);

const DAMAGE_CALCULATIONS_SET = new Set<string>(DAMAGE_CALCULATIONS);

const SP_GAIN_KINDS_SET = new Set<string>(SP_GAIN_KINDS);

const SP_GAIN_SOURCES_SET = new Set<string>(SP_GAIN_SOURCES);

const ACTION_VALUE_OPERATIONS_SET = new Set<string>(ACTION_VALUE_OPERATIONS);

const ACTION_VALUE_CALCULATION_OPERATIONS_SET = new Set<string>(
  ACTION_VALUE_CALCULATION_OPERATIONS,
);

const DAMAGE_SCALE_SIDES_SET = new Set<string>(DAMAGE_SCALE_SIDES);

const DAMAGE_SCALE_ZONES_SET = new Set<string>(DAMAGE_SCALE_ZONES);

const DAMAGE_MODIFIER_SIDES_SET = new Set<string>(DAMAGE_MODIFIER_SIDES);

const ATTRIBUTE_MODIFIER_SLOTS_SET = new Set<string>(ATTRIBUTE_MODIFIER_SLOTS);

const ATTRIBUTE_MODIFIER_TIMINGS_SET = new Set<string>(ATTRIBUTE_MODIFIER_TIMINGS);

const BUFF_FINISH_REASONS_SET = new Set<string>(['early', 'absorbed', 'other']);

const TRIGGER_SCOPES_SET = new Set<string>(SKILL_TRIGGER_SCOPES);

function validateTimeDilationIgnoredTargets(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  if (!Array.isArray(value)) {
    push(out, path, 'expected array');
    return;
  }
  value.forEach((target, index) => {
    const targetPath = `${path}[${index}]`;
    if (typeof target === 'string') {
      if (!TIME_DILATION_IGNORE_TARGETS_SET.has(target))
        push(out, targetPath, 'unknown time dilation target');
    } else validateTargetQuery(target, targetPath, out);
  });
}

function validateAbilityEntityTargetQueries(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): boolean {
  if (!Array.isArray(value) || value.length === 0) {
    push(out, path, 'expected a non-empty array');
    return false;
  }
  value.forEach((entry, index) => {
    const queryPath = `${path}[${index}]`;
    const query = asRecord(entry, queryPath, out);
    if (query === null) return;
    const kind = requireEnum(
      query,
      'kind',
      new Set(['current', 'ownerSpawned', 'context']),
      queryPath,
      out,
    );
    if (kind === 'current') return;
    if (kind === 'context') {
      requireString(query, 'contextKey', queryPath, out);
      return;
    }
    validateEntityTagFilters(query.tagFilters, `${queryPath}.tagFilters`, out);
  });
  return true;
}

function validateEntityTagFilters(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    push(out, path, 'expected tag filter array');
    return;
  }
  value.forEach((entry, index) => {
    const itemPath = `${path}[${index}]`;
    const filter = asRecord(entry, itemPath, out);
    if (!filter) return;
    requireEnum(filter, 'queryType', TAG_QUERY_TYPES_SET, itemPath, out);
    validateGameplayTags(filter.tags, `${itemPath}.tags`, out);
  });
}

/** 可为空但每一项都必须是非空字符串的数组。 */
function validateStringArray(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  if (!Array.isArray(value)) {
    push(out, path, 'expected an array');
    return;
  }
  value.forEach((entry, index) => {
    if (typeof entry !== 'string' || entry.length === 0) {
      push(out, `${path}[${index}]`, 'expected a non-empty string');
    }
  });
}

function validateResourceChangeMetadata(
  record: Record<string, unknown>,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const resource = requireEnum(record, 'resource', COMBAT_RESOURCES_SET, path, out);
  validateTargetQuery(record.source, `${path}.source`, out);
  validateTargetQuery(record.targets, `${path}.targets`, out);

  if (record.spGainKind !== undefined) {
    const kind = requireEnum(record, 'spGainKind', SP_GAIN_KINDS_SET, path, out);
    if (kind !== null && resource !== 'sp') {
      push(out, `${path}.spGainKind`, "is only valid when resource is 'sp'");
    }
  }
  if (record.spGainSource !== undefined) {
    const source = requireEnum(record, 'spGainSource', SP_GAIN_SOURCES_SET, path, out);
    if (source !== null && resource !== 'sp') {
      push(out, `${path}.spGainSource`, "is only valid when resource is 'sp'");
    }
  }
  for (const field of ['isPercentValue', 'ignoreUltimateEnergyGainMultiplier'] as const) {
    if (record[field] !== undefined) {
      requireBoolean(record, field, path, out);
      if (resource !== 'ultimateEnergy') {
        push(out, `${path}.${field}`, "is only valid when resource is 'ultimateEnergy'");
      }
    }
  }
  if (record.ultimateRecoveryTag !== undefined) {
    validateGameplayTag(record.ultimateRecoveryTag, `${path}.ultimateRecoveryTag`, out);
    if (resource !== 'ultimateEnergy') {
      push(out, `${path}.ultimateRecoveryTag`, "is only valid when resource is 'ultimateEnergy'");
    }
  }
}

function validateAbilityEntityChildSkill(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const child = asRecord(value, path, out);
  if (child === null) return;
  out.push(...validateActionGraphActions(child.actionGraph, `${path}.actionGraph`));
  if (child.actionGraph !== undefined && Array.isArray(child.scheduledSequences)) {
    // 实体子技能以宿主实体为当前实体；监听器寿命规则与干员排程一致。
    validateActionGraphContexts(
      child.actionGraph,
      `${path}.actionGraph`,
      child.scheduledSequences.map((sequence, index) => {
        const sequencePath = `${path}.scheduledSequences[${index}]`;
        const row =
          sequence !== null && typeof sequence === 'object' && !Array.isArray(sequence)
            ? (sequence as Record<string, unknown>)
            : null;
        return {
          reference: row === null ? undefined : row.sequence,
          path: sequencePath,
          currentTargetAvailable: true,
          ...(row !== null && row.endFrame === undefined
            ? { missingListenerEndFramePath: `${sequencePath}.endFrame` }
            : {}),
        };
      }),
      out,
    );
  }
  requireString(child, 'skillId', path, out);
  validateEntitySkillCastMetadata(child, path, out);
  if (child.blackboard !== undefined) {
    const blackboard = asRecord(child.blackboard, `${path}.blackboard`, out);
    if (blackboard !== null) {
      for (const [key, item] of Object.entries(blackboard)) {
        if (key.length === 0) push(out, `${path}.blackboard`, 'contains an empty key');
        validateLevelValues(item, `${path}.blackboard.${key}`, out);
      }
    }
  }
  if (!Array.isArray(child.scheduledSequences)) {
    push(out, `${path}.scheduledSequences`, 'expected an array');
  } else {
    child.scheduledSequences.forEach((sequence, index) =>
      validateScheduledSequence(sequence, `${path}.scheduledSequences[${index}]`, out),
    );
  }
}

function validateEntitySkillCastMetadata(
  skill: Record<string, unknown>,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  requireEnum(skill, 'nativeSkillType', NATIVE_SKILL_TYPES_SET, path, out);
  if (skill.skillTags !== undefined)
    validateGameplayTags(skill.skillTags, `${path}.skillTags`, out);
  if (skill.normalSkillSubType !== undefined)
    requireEnum(skill, 'normalSkillSubType', NORMAL_SKILL_SUB_TYPES_SET, path, out);
  const duration = requireFiniteNumber(skill, 'naturalDurationFrames', path, out);
  if (duration !== null && (!Number.isInteger(duration) || duration < 1))
    push(out, `${path}.naturalDurationFrames`, 'expected a positive integer');
  const castPath = `${path}.castResource`;
  const cast = asRecord(skill.castResource, castPath, out);
  if (cast === null) return;
  requireNonNegativeInteger(cast, 'costFrame', castPath, out);
  const cooldown = requireFiniteNumber(cast, 'cooldownSeconds', castPath, out);
  if (cooldown !== null && cooldown < 0)
    push(out, `${castPath}.cooldownSeconds`, 'expected non-negative cooldown');
  const charges = requireInteger(cast, 'maxChargeTime', castPath, out);
  if (charges !== null && charges < 1)
    push(out, `${castPath}.maxChargeTime`, 'expected a positive integer');
  const costPath = `${castPath}.cost`;
  const cost = asRecord(cast.cost, costPath, out);
  if (cost === null) return;
  requireEnum(cost, 'resource', COMBAT_RESOURCES_SET, costPath, out);
  validateLevelValues(cost.value, `${costPath}.value`, out);
  validateLevelValues(cost.availabilityThreshold, `${costPath}.availabilityThreshold`, out);
}

function validateAbilityEntityPassiveSkill(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const passive = asRecord(value, path, out);
  if (passive === null) return;
  out.push(...validateActionGraphActions(passive.actionGraph, `${path}.actionGraph`));
  requireString(passive, 'key', path, out);
  if (passive.blackboard !== undefined) {
    const blackboard = asRecord(passive.blackboard, `${path}.blackboard`, out);
    if (blackboard !== null) {
      for (const [key, item] of Object.entries(blackboard)) {
        if (key.length === 0) push(out, `${path}.blackboard`, 'contains an empty key');
        validateLevelValues(item, `${path}.blackboard.${JSON.stringify(key)}`, out);
      }
    }
  }
  // 能力实体被动以宿主实体作为 currentTarget；无需额外的 Context 迭代。
  validateActionGraphReference(passive.enableSequence, `${path}.enableSequence`, out);
  if (passive.actionGraph !== undefined) {
    const entries: ActionGraphContextEntry[] = [];
    if (passive.enableSequence !== undefined)
      entries.push({
        reference: passive.enableSequence,
        path: `${path}.enableSequence`,
        currentTargetAvailable: true,
      });
    if (Array.isArray(passive.abilityEventResponses))
      passive.abilityEventResponses.forEach((value, index) => {
        const response = asRecord(value, `${path}.abilityEventResponses[${index}]`, []);
        if (response === null) return;
        entries.push({
          reference: response.sequence,
          path: `${path}.abilityEventResponses[${index}].sequence`,
          currentTargetAvailable: true,
        });
      });
    validateActionGraphContexts(passive.actionGraph, `${path}.actionGraph`, entries, out);
  }
  if (passive.abilityEventResponses === undefined) return;
  if (!Array.isArray(passive.abilityEventResponses)) {
    push(out, `${path}.abilityEventResponses`, 'expected an array');
    return;
  }
  passive.abilityEventResponses.forEach((value, index) => {
    const responsePath = `${path}.abilityEventResponses[${index}]`;
    const response = asRecord(value, responsePath, out);
    if (response === null) return;
    if (response.event !== 'addedBuff' && response.event !== 'abilityEntitySelfFinished') {
      push(out, `${responsePath}.event`, "expected 'addedBuff' or 'abilityEntitySelfFinished'");
    }
    requireInteger(response, 'priority', responsePath, out);
    validateActionGraphReference(response.sequence, `${responsePath}.sequence`, out);
  });
}

/** 严格验证可独立保存在干员层级的能力实体蓝图。 */
export function validateAbilityEntityDefinition(
  value: unknown,
  path = '$',
): SkillDefinitionValidationIssue[] {
  const out: SkillDefinitionValidationIssue[] = [];
  const definition = asRecord(value, path, out);
  if (definition === null) return out;
  if (definition.faction !== undefined)
    requireEnum(definition, 'faction', new Set(COMBAT_FACTIONS), path, out);
  if (definition.soul !== undefined) {
    const soulPath = `${path}.soul`;
    const soul = asRecord(definition.soul, soulPath, out);
    if (soul !== null) {
      if (soul.halfBlockAngle !== undefined)
        requireFiniteNumber(soul, 'halfBlockAngle', soulPath, out);
      if (soul.asIndividualInExcludeTargetProcessor !== undefined)
        requireBoolean(soul, 'asIndividualInExcludeTargetProcessor', soulPath, out);
      for (const key of [
        'useMainBodyHp',
        'useMainBodyPoise',
        'canBeHitIndividually',
        'onlyHitByNormalAttack',
        'canBeDirectlyBuffed',
        'asPrimaryTarget',
      ])
        requireBoolean(soul, key, soulPath, out);
      requireEnum(
        soul,
        'damageTransferType',
        new Set(['partAttributes', 'mainBodyAttributes', 'sharedDamage']),
        soulPath,
        out,
      );
      requireFiniteNumber(soul, 'damageRatio', soulPath, out);
      requireFiniteNumber(soul, 'poiseRatio', soulPath, out);
      requireString(soul, 'soulHpBlackboardKey', soulPath, out);
      validateAbilityEntityDefinitionNumber(
        soul.soulDamageRatio,
        `${soulPath}.soulDamageRatio`,
        out,
        false,
      );
      validateAbilityEntityDefinitionNumber(
        soul.soulPoiseRatio,
        `${soulPath}.soulPoiseRatio`,
        out,
        false,
      );
    }
  }
  if (definition.blackboard !== undefined) {
    const blackboard = asRecord(definition.blackboard, `${path}.blackboard`, out);
    if (blackboard !== null) {
      for (const [key, item] of Object.entries(blackboard)) {
        if (key.length === 0) push(out, `${path}.blackboard`, 'contains an empty key');
        if ((typeof item !== 'number' || !Number.isFinite(item)) && typeof item !== 'string') {
          push(
            out,
            `${path}.blackboard.${JSON.stringify(key)}`,
            'expected a finite number or string',
          );
        }
      }
    }
  }
  const lifetimePath = `${path}.lifetime`;
  const lifetime = asRecord(definition.lifetime, lifetimePath, out);
  if (lifetime !== null) {
    if (lifetime.kind !== 'limited' && lifetime.kind !== 'infinite') {
      push(out, `${lifetimePath}.kind`, "expected 'limited' or 'infinite'");
    } else if (lifetime.kind === 'limited') {
      validateAbilityEntityDefinitionNumber(
        lifetime.durationSeconds,
        `${lifetimePath}.durationSeconds`,
        out,
        false,
      );
    }
  }
  if (definition.childSkill !== undefined) {
    validateAbilityEntityChildSkill(definition.childSkill, `${path}.childSkill`, out);
  }
  if (definition.childSkills !== undefined) {
    const childSkills = asRecord(definition.childSkills, `${path}.childSkills`, out);
    if (childSkills !== null) {
      const entries = Object.entries(childSkills);
      if (entries.length === 0) {
        push(out, `${path}.childSkills`, 'expected at least one named child skill');
      }
      for (const [skillId, childSkill] of entries) {
        if (skillId.length === 0) {
          push(out, `${path}.childSkills`, 'contains an empty skill id');
        }
        validateAbilityEntityChildSkill(
          childSkill,
          `${path}.childSkills.${JSON.stringify(skillId)}`,
          out,
        );
        const record = asRecord(childSkill, `${path}.childSkills.${JSON.stringify(skillId)}`, []);
        if (record !== null && record.skillId !== skillId) {
          push(
            out,
            `${path}.childSkills.${JSON.stringify(skillId)}.skillId`,
            'must match the childSkills key',
          );
        }
      }
    }
  }
  if (definition.childSkill !== undefined && definition.childSkills !== undefined) {
    push(out, path, 'cannot define both childSkill and childSkills');
  }
  if (definition.passiveSkills !== undefined) {
    if (!Array.isArray(definition.passiveSkills)) {
      push(out, `${path}.passiveSkills`, 'expected an array');
    } else {
      const keys = new Set<string>();
      definition.passiveSkills.forEach((passive, index) => {
        const passivePath = `${path}.passiveSkills[${index}]`;
        validateAbilityEntityPassiveSkill(passive, passivePath, out);
        const record = asRecord(passive, passivePath, []);
        if (record === null || typeof record.key !== 'string') return;
        if (keys.has(record.key)) push(out, `${passivePath}.key`, `duplicate key '${record.key}'`);
        keys.add(record.key);
      });
    }
  }
  if (definition.deathReleaseDelaySeconds !== undefined) {
    const delay = requireFiniteNumber(definition, 'deathReleaseDelaySeconds', path, out);
    if (delay !== null && (delay < 0 || delay >= 300)) {
      push(out, `${path}.deathReleaseDelaySeconds`, 'expected a number in [0, 300)');
    }
  }
  if (definition.maxStackingCount !== undefined) {
    validateAbilityEntityDefinitionNumber(
      definition.maxStackingCount,
      `${path}.maxStackingCount`,
      out,
      true,
    );
  }
  return out;
}

function validateAbilityEntityDefinitionNumber(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
  positiveInteger: boolean,
): void {
  const validateNumber = (candidate: unknown, candidatePath: string): void => {
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      push(out, candidatePath, 'expected a finite number');
    } else if (positiveInteger ? !Number.isInteger(candidate) || candidate <= 0 : candidate < 0) {
      push(
        out,
        candidatePath,
        positiveInteger ? 'expected a positive integer' : 'expected a non-negative number',
      );
    }
  };
  if (typeof value === 'number') {
    validateNumber(value, path);
    return;
  }
  const operand = asRecord(value, path, out);
  if (operand === null) return;
  if (typeof operand.blackboardKey !== 'string' || operand.blackboardKey.length === 0) {
    push(out, `${path}.blackboardKey`, 'expected a non-empty string');
  }
  validateNumber(operand.fallback, `${path}.fallback`);
  for (const field of Object.keys(operand)) {
    if (field !== 'blackboardKey' && field !== 'fallback') {
      push(out, `${path}.${field}`, 'unexpected field');
    }
  }
}

function validateDamageTarget(
  parameters: Record<string, unknown>,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  if (parameters.attacker !== undefined)
    requireEnum(parameters, 'attacker', new Set(['actionOwner', 'actionSource']), path, out);
  if (parameters.alwaysNext !== undefined) requireBoolean(parameters, 'alwaysNext', path, out);
  if (typeof parameters.target === 'object' && parameters.target !== null)
    validateTargetQuery(parameters.target, `${path}.target`, out);
  else if (parameters.target !== undefined)
    requireEnum(parameters, 'target', new Set(['enemy', 'actionInputTarget']), path, out);
}

function isCombatStepKind(kind: string): kind is CombatStepKind {
  return STEP_KINDS.has(kind);
}

/** 同一处分派参数和子图入口。入口可用的执行上下文由 validateActionGraphContexts 按路径检查。 */
function validateCombatStep(
  record: Record<string, unknown>,
  path: string,
  out: SkillDefinitionValidationIssue[],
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
  const fields = new DefinitionFields(parameters, parameterPath, out);

  switch (kind) {
    case 'findTargets': {
      if (parameters.continuousIntervalSeconds !== undefined) {
        const interval = requireFiniteNumber(
          parameters,
          'continuousIntervalSeconds',
          parameterPath,
          out,
        );
        if (interval !== null && interval <= 0)
          push(out, `${parameterPath}.continuousIntervalSeconds`, 'expected a positive number');
      }
      fields.optional('center', validateTargetQuery);
      fields.string('saveToContextKey');
      fields.check('owner', validateTargetQuery);
      fields.check('query', validateTargetQuery);
      break;
    }
    case 'copyContextTargets': {
      fields.optionalBooleans('convertEntitiesToPositions');
      fields.optional('excludeTargets', validateTargetQuery);
      fields.optionalBooleans('replacePartsWithMainBodies');
      fields.string('saveToContextKey');
      fields.check('source', validateTargetQuery);
      break;
    }
    case 'mergeContextTargets':
      fields.string('saveToContextKey');
      if (!Array.isArray(parameters.sources)) {
        push(out, `${parameterPath}.sources`, 'expected an array');
      } else {
        parameters.sources.forEach((source, index) => {
          const sourcePath = `${parameterPath}.sources[${index}]`;
          validateTargetQuery(source, sourcePath, out);
        });
      }
      break;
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
        if (selection.excludedContextKey !== undefined) {
          requireString(selection, 'excludedContextKey', selectionPath, out);
          if (selectionKind !== 'lowestHealthRatioOperator') {
            push(
              out,
              `${selectionPath}.excludedContextKey`,
              'only lowestHealthRatioOperator can exclude a context group',
            );
          }
        }
        if (selection.excludeCaster !== undefined) {
          if (selection.excludeCaster !== true) {
            push(out, `${selectionPath}.excludeCaster`, 'expected true');
          }
          if (selectionKind !== 'lowestHealthRatioOperator') {
            push(
              out,
              `${selectionPath}.excludeCaster`,
              'only lowestHealthRatioOperator can exclude the caster',
            );
          }
        }
        if (selection.excludeCurrentTarget !== undefined) {
          if (selection.excludeCurrentTarget !== true) {
            push(out, `${selectionPath}.excludeCurrentTarget`, 'expected true');
          }
          if (selectionKind !== 'lowestHealthRatioOperator') {
            push(
              out,
              `${selectionPath}.excludeCurrentTarget`,
              'only lowestHealthRatioOperator can exclude the current target',
            );
          }
        }
      }
      break;
    }
    case 'blowOffEnemy':
      fields.check('source', validateTargetQuery);
      fields.check('targets', validateTargetQuery);
      if (parameters.deadOption !== 'OnlyDead')
        push(out, `${parameterPath}.deadOption`, 'only OnlyDead is currently supported');
      break;
    case 'exitControlledState':
      break;
    case 'pushBack':
      fields.check('source', validateTargetQuery);
      fields.check('targets', validateTargetQuery);
      fields.check('sourcePoint', validateTargetQuery);
      break;
    case 'pull':
      fields.check('targets', validateTargetQuery);
      fields.check('destination', validateTargetQuery);
      fields.boolean('alwaysNext');
      if (parameters.targetType !== 'Enemy' && parameters.targetType !== 'Character')
        push(out, `${parameterPath}.targetType`, 'expected Enemy or Character');
      break;
    case 'saveTargetDistance':
      fields.string('outputKey');
      fields.check('source', validateTargetQuery);
      fields.check('target', validateTargetQuery);
      break;
    case 'createSpatialPointTargets':
      fields.optional('origin', validateTargetQuery);
      fields.string('saveToContextKey');
      fields.check('count', validateActionValueOperand);
      break;
    case 'findOwnerSpawnedAbilityEntities': {
      if (
        parameters.objectType !== undefined &&
        parameters.objectType !== 'abilityEntity' &&
        parameters.objectType !== 'none'
      ) {
        push(out, `${parameterPath}.objectType`, 'expected abilityEntity or none');
      }
      fields.check('tagFilters', validateEntityTagFilters);
      fields.string('saveToContextKey');
      fields.check('owner', validateTargetQuery);

      fields.optionalBooleans('sameSourceSkillCast');
      if (parameters.maxTargets !== undefined) {
        requireNonNegativeInteger(parameters, 'maxTargets', parameterPath, out);
      }
      if (parameters.circularOrder !== undefined) {
        const orderPath = `${parameterPath}.circularOrder`;
        const order = asRecord(parameters.circularOrder, orderPath, out);
        if (order !== null) {
          requireString(order, 'indexBlackboardKey', orderPath, out);
          const desiredCount = requireNonNegativeInteger(order, 'desiredCount', orderPath, out);
          if (desiredCount === 0)
            push(out, `${orderPath}.desiredCount`, 'expected a positive integer');
          requireFiniteNumber(order, 'reverseFlag', orderPath, out);
        }
      }
      break;
    }
    case 'pickContextTarget':
      fields.string('sourceContextKey');
      fields.string('saveToContextKey');
      fields.check('index', validateActionValueOperand);
      break;
    case 'saveTransferredSource':
      fields.check('source', validateTargetQuery);
      fields.string('saveToContextKey');
      break;
    case 'forEachContextTarget':
      validateActionGraphReference(record.body, `${path}.body`, out);
      fields.check('targets', validateTargetQuery);
      break;
    case 'setAbilityEntityRemainingDuration':
      fields.check('target', validateTargetQuery);
      fields.check('value', validateActionValueOperand);
      break;
    case 'interruptCurrentSkill':
    case 'finishOwner':
    case 'setAbilityEntityTarget':
      fields.check('targets', validateTargetQuery);
      break;
    case 'setCountShieldUi':
      fields.check('target', validateTargetQuery);
      fields.boolean('remove');
      fields.check('maximum', validateActionValueOperand);
      fields.check('current', validateActionValueOperand);
      break;
    case 'setCharacterPassiveUiValue':
      fields.check('target', validateTargetQuery);
      fields.check('value', validateActionValueOperand);
      break;
    case 'startCurrentAbilityEntityChildSkillById':
      fields.string('childSkillId');
      break;
    case 'spawnAbilityEntity': {
      fields.check('bornAt', validateTargetQuery);
      if (parameters.source !== undefined) {
        if (typeof parameters.source === 'object' && parameters.source !== null)
          fields.check('source', validateTargetQuery);
        else fields.oneOf('source', ['caster', 'currentAbilityEntity']);
      }
      fields.string('abilityEntityId');
      if (parameters.childSkillId !== undefined) {
        fields.string('childSkillId');
      }
      const definitionPath = `${parameterPath}.definition`;
      const definition =
        parameters.definition === undefined
          ? null
          : asRecord(parameters.definition, definitionPath, out);
      if (definition !== null)
        out.push(...validateAbilityEntityDefinition(definition, definitionPath));
      fields.optionalBooleans(
        'inheritActionBlackboard',
        'inheritSourceSkillCastInfo',
        'allowMultiInputTarget',
      );
      if (parameters.target !== undefined) {
        if (typeof parameters.target === 'object' && parameters.target !== null) {
          fields.check('target', validateTargetQuery);
        } else if (
          parameters.target !== 'actionInputTarget' &&
          parameters.target !== 'currentAbilityEntity'
        ) {
          fields.oneOf('target', COMBAT_TARGETS_SET);
        }
      }
      fields.optional('overrideDurationSeconds', validateActionValueOperand);
      if (parameters.saveToContextKey !== undefined) {
        fields.string('saveToContextKey');
      }
      fields.boolean('dieWhenSourceDies');
      fields.optionalBooleans('dieWhenTargetDies', 'finishByAction');
      validateBlackboardAssignments(parameters, parameterPath, out, validateActionValueOperand);
      break;
    }
    case 'triggerCharacterInflictionEvent':
      fields.oneOf('event', [
        'afterTakeSpellInfliction',
        'beforeTakeSpellAbnormal',
        'afterTakeSpellAbnormal',
      ]);
      fields.oneOf('eventSource', BUFF_APPLICATION_SOURCES_SET);
      fields.oneOf('element', INFLICTION_ELEMENTS_SET);
      break;
    case 'applyCharacterInfliction':
      fields.oneOf('element', INFLICTION_ELEMENTS_SET);
      fields.check('source', validateTargetQuery);
      fields.check('target', validateTargetQuery);
      fields.check('count', validateActionValueOperand);
      fields.boolean('directToTriggered');
      fields.boolean('ignoreWeakImmune');
      fields.boolean('ignoreAddingCooldown');
      break;
    case 'forceSpellStatus':
      fields.optional('source', validateTargetQuery);
      if (typeof parameters.target === 'object') fields.check('target', validateTargetQuery);
      else fields.oneOf('target', ['enemy']);
      fields.oneOf('element', INFLICTION_ELEMENTS_SET);
      fields.oneOf('consumedElement', INFLICTION_ELEMENTS_SET);
      fields.check('consumedLayers', validateActionValueOperand);
      fields.check('count', validateActionValueOperand);
      fields.boolean('isExtra');
      break;
    case 'applyElementalInfliction':
      fields.optional('source', validateTargetQuery);
      fields.optionalBooleans('inverseReaction');
      fields.oneOf('element', INFLICTION_ELEMENTS_SET);
      fields.boolean('isExtra');
      if (
        parameters.target !== undefined &&
        typeof parameters.target !== 'object' &&
        !['enemy', 'buffOwner'].includes(parameters.target as string)
      ) {
        push(out, `${parameterPath}.target`, "expected 'enemy' or 'buffOwner'");
      }
      if (typeof parameters.target === 'object') fields.check('target', validateTargetQuery);
      break;
    case 'triggerSpellBurst':
      fields.oneOf('burstType', ['Fire', 'Pulse', 'Cryst', 'Natural']);
      break;
    case 'dealDamage': {
      validateDamageTarget(parameters, parameterPath, out);
      fields.oneOf('damageType', DAMAGE_TYPES_SET);
      if (parameters.calculation !== undefined) {
        fields.oneOf('calculation', DAMAGE_CALCULATIONS_SET);
      }
      fields.check('attackScale', validateLevelValuesOrActionValueOperand);
      if (
        parameters.takeAttackSnapshot !== undefined &&
        typeof parameters.takeAttackSnapshot !== 'boolean'
      )
        push(out, `${parameterPath}.takeAttackSnapshot`, 'expected boolean');
      if (parameters.calculationMultiplier !== undefined) {
        // 破防倍率与定值倍率是不同的原生计算参数。
        fields.check('calculationMultiplier', validateLevelValues);
        if (parameters.calculation !== 'breakingAttack') {
          push(
            out,
            `${parameterPath}.calculationMultiplier`,
            "requires calculation 'breakingAttack'",
          );
        }
      }
      if (parameters.calculation === 'attribute') {
        fields.string('calculationAttribute');
        if (parameters.attributeSource !== undefined && parameters.attributeSource !== 'target')
          push(out, `${parameterPath}.attributeSource`, "expected 'target'");
        fields.optional('calculationAddition', validateLevelValuesOrActionValueOperand);
      } else {
        for (const field of ['calculationAttribute', 'attributeSource', 'calculationAddition']) {
          if (parameters[field] !== undefined)
            push(out, `${parameterPath}.${field}`, "requires calculation 'attribute'");
        }
      }
      validateDamageTags(parameters.tags, `${parameterPath}.tags`, out, false);
      for (const field of ['calculationValue', 'calculationValueScale'] as const) {
        if (parameters[field] !== undefined) {
          validateLevelValuesOrActionValueOperand(
            parameters[field],
            `${parameterPath}.${field}`,
            out,
          );
          if (parameters.calculation !== 'definite')
            push(out, `${parameterPath}.${field}`, "requires calculation 'definite'");
        }
      }
      if (parameters.calculation === 'definite' && parameters.calculationValue === undefined)
        push(out, `${parameterPath}.calculationValue`, 'required for definite calculation');
      if (parameters.gameplayTags !== undefined) {
        validateGameplayTags(parameters.gameplayTags, `${parameterPath}.gameplayTags`, out, true);
      }
      fields.optional('stagger', validateLevelValuesOrActionValueOperand);
      if (parameters.staggerMultiplier !== undefined) {
        fields.check('staggerMultiplier', validateLevelValuesOrActionValueOperand);
        if (parameters.stagger === undefined) {
          push(out, `${parameterPath}.staggerMultiplier`, 'requires stagger');
        }
      }
      if (
        parameters.staggerOnlyWhenCasterControlled !== undefined &&
        typeof parameters.staggerOnlyWhenCasterControlled !== 'boolean'
      ) {
        push(out, `${parameterPath}.staggerOnlyWhenCasterControlled`, 'expected boolean');
      }
      if (parameters.instantAttributeModifiers !== undefined) {
        if (!Array.isArray(parameters.instantAttributeModifiers)) {
          push(out, `${parameterPath}.instantAttributeModifiers`, 'expected array');
        } else {
          parameters.instantAttributeModifiers.forEach((rawModifier, index) => {
            const modifierPath = `${parameterPath}.instantAttributeModifiers[${index}]`;
            const modifier = asRecord(rawModifier, modifierPath, out);
            if (modifier === null) return;
            requireEnum(modifier, 'targetSide', DAMAGE_MODIFIER_SIDES_SET, modifierPath, out);
            requireString(modifier, 'attribute', modifierPath, out);
            requireEnum(modifier, 'slot', ATTRIBUTE_MODIFIER_SLOTS_SET, modifierPath, out);
            validateActionValueOperand(modifier.value, `${modifierPath}.value`, out);
            requireEnum(
              modifier,
              'attributeTiming',
              ATTRIBUTE_MODIFIER_TIMINGS_SET,
              modifierPath,
              out,
            );
          });
        }
      }
      if (parameters.instantDamageScaleModifiers !== undefined) {
        if (!Array.isArray(parameters.instantDamageScaleModifiers)) {
          push(out, `${parameterPath}.instantDamageScaleModifiers`, 'expected array');
        } else {
          parameters.instantDamageScaleModifiers.forEach((rawModifier, index) => {
            const modifierPath = `${parameterPath}.instantDamageScaleModifiers[${index}]`;
            const modifier = asRecord(rawModifier, modifierPath, out);
            if (modifier === null) return;
            requireEnum(modifier, 'side', DAMAGE_SCALE_SIDES_SET, modifierPath, out);
            requireEnum(modifier, 'zone', DAMAGE_SCALE_ZONES_SET, modifierPath, out);
            validateActionValueOperand(modifier.addition, `${modifierPath}.addition`, out);
          });
        }
      }
      break;
    }
    case 'dealStagger':
      validateDamageTarget(parameters, parameterPath, out);
      if (parameters.tags !== undefined)
        validateDamageTags(parameters.tags, `${parameterPath}.tags`, out, false);
      fields.check('value', validateLevelValuesOrActionValueOperand);
      fields.optional('valueMultiplier', validateLevelValuesOrActionValueOperand);
      break;
    case 'recoverPoise':
    case 'heal':
      fields.check('target', validateTargetQuery);
      const healer = asRecord(parameters.healer, `${parameterPath}.healer`, out);
      if (healer) {
        requireEnum(
          healer,
          'kind',
          new Set(['source', 'owner', 'inputTarget', 'currentTarget', 'context', 'mainCharacter']),
          `${parameterPath}.healer`,
          out,
        );
        if (healer.kind === 'context') requireString(healer, 'key', `${parameterPath}.healer`, out);
      }
      fields.optionalBooleans('alwaysNext');
      if (parameters.amount === undefined) {
        if (kind === 'heal' && parameters.attribute === 'MaxUltimateSp')
          push(out, `${parameterPath}.attribute`, 'unsupported healing calculation attribute');
        if (parameters.attributeSource !== undefined && parameters.attributeSource !== 'target') {
          push(out, `${parameterPath}.attributeSource`, "expected 'target'");
        }
        fields.oneOf('attribute', MULTIPLY_ATTRIBUTE_CALCULATION_ATTRIBUTES_SET);
        fields.check('multiplier', validateLevelValuesOrActionValueOperand);
        fields.check('addition', validateLevelValuesOrActionValueOperand);
      } else {
        fields.check('amount', validateLevelValuesOrActionValueOperand);
        for (const key of ['attribute', 'attributeSource', 'multiplier', 'addition'] as const) {
          if (parameters[key] !== undefined) {
            push(out, `${parameterPath}.${key}`, 'cannot be combined with definite amount');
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
      if (
        parameters.maxInfluenceCountPerTarget !== undefined &&
        !Number.isInteger(parameters.maxInfluenceCountPerTarget)
      )
        push(out, `${parameterPath}.maxInfluenceCountPerTarget`, 'expected an integer');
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
      if (parameters.blackboardAssignments !== undefined) {
        const assignments = asRecord(
          parameters.blackboardAssignments,
          `${parameterPath}.blackboardAssignments`,
          out,
        );
        if (assignments !== null) {
          for (const [key, value] of Object.entries(assignments)) {
            validateActionValueOperand(value, `${parameterPath}.blackboardAssignments.${key}`, out);
          }
        }
      }
      const definition = asRecord(parameters.definition, `${parameterPath}.definition`, out);
      if (definition !== null) {
        requireEnum(
          definition,
          'stackingType',
          new Set(['unlimited', 'stack']),
          `${parameterPath}.definition`,
          out,
        );
        if (definition.maxStackCount !== undefined) {
          const maximum = requireNonNegativeInteger(
            definition,
            'maxStackCount',
            `${parameterPath}.definition`,
            out,
          );
          if (maximum === 0)
            push(out, `${parameterPath}.definition.maxStackCount`, 'expected positive integer');
        }
        if (definition.durationSeconds !== undefined) {
          if (typeof definition.durationSeconds === 'number') {
            requireFiniteNumber(definition, 'durationSeconds', `${parameterPath}.definition`, out);
          } else {
            const duration = asRecord(
              definition.durationSeconds,
              `${parameterPath}.definition.durationSeconds`,
              out,
            );
            if (duration !== null)
              requireString(
                duration,
                'blackboardKey',
                `${parameterPath}.definition.durationSeconds`,
                out,
              );
          }
        }
        const blackboard = asRecord(
          definition.blackboard,
          `${parameterPath}.definition.blackboard`,
          out,
        );
        if (blackboard !== null) {
          for (const [key, value] of Object.entries(blackboard)) {
            if (typeof value !== 'number' && typeof value !== 'string' && value !== null) {
              push(out, `${parameterPath}.definition.blackboard.${key}`, 'invalid value');
            }
          }
        }
        if (definition.sharedSpModifiers !== undefined) {
          if (!Array.isArray(definition.sharedSpModifiers)) {
            push(out, `${parameterPath}.definition.sharedSpModifiers`, 'expected an array');
          } else {
            definition.sharedSpModifiers.forEach((value, index) => {
              const modifierPath = `${parameterPath}.definition.sharedSpModifiers[${index}]`;
              const modifier = asRecord(value, modifierPath, out);
              if (modifier === null) return;
              requireEnum(
                modifier,
                'attribute',
                new Set([
                  'spRecovery',
                  'gainEfficiency',
                  'normalAttackEfficiency',
                  'powerAttackEfficiency',
                ]),
                modifierPath,
                out,
              );
              requireEnum(
                modifier,
                'operation',
                new Set(['addition', 'multiplier']),
                modifierPath,
                out,
              );
              validateActionValueOperand(modifier.value, `${modifierPath}.value`, out);
              requireBoolean(modifier, 'applyToReturnSpGain', modifierPath, out);
            });
          }
        }
        if (!Array.isArray(definition.children) || definition.children.length === 0) {
          push(out, `${parameterPath}.definition.children`, 'expected a non-empty array');
        } else {
          definition.children.forEach((value, index) => {
            const childPath = `${parameterPath}.definition.children[${index}]`;
            const child = asRecord(value, childPath, out);
            if (child === null) return;
            requireString(child, 'buffId', childPath, out);
            const assignments = asRecord(
              child.blackboardAssignments,
              `${childPath}.blackboardAssignments`,
              out,
            );
            if (assignments !== null) {
              for (const [key, operand] of Object.entries(assignments)) {
                validateActionValueOperand(
                  operand,
                  `${childPath}.blackboardAssignments.${key}`,
                  out,
                );
              }
            }
          });
        }
      }
      break;
    }
    case 'finishParentGlobalBuff':
      fields.oneOf('reason', ['early', 'other']);
      break;
    case 'finishGlobalBuffsById':
      if (!Array.isArray(parameters.globalBuffIds) || parameters.globalBuffIds.length === 0) {
        push(out, `${parameterPath}.globalBuffIds`, 'expected a non-empty array');
      } else {
        parameters.globalBuffIds.forEach((id, index) => {
          if (typeof id !== 'string' || id.length === 0) {
            push(out, `${parameterPath}.globalBuffIds[${index}]`, 'expected a non-empty string');
          }
        });
      }
      fields.oneOf('reason', ['early', 'other']);
      break;
    case 'readSkillSettingData':
      if (!Array.isArray(parameters.items)) {
        push(out, `${parameterPath}.items`, 'expected an array');
      } else {
        parameters.items.forEach((value, index) => {
          const itemPath = `${parameterPath}.items[${index}]`;
          const item = asRecord(value, itemPath, out);
          if (item === null) return;
          if (!Array.isArray(item.values) || item.values.length !== 4) {
            push(out, `${itemPath}.values`, 'expected four columns');
          } else {
            item.values.forEach((entry, column) => {
              if (typeof entry !== 'number' || !Number.isFinite(entry)) {
                push(out, `${itemPath}.values[${column}]`, 'expected finite number');
              }
            });
          }
          validateActionValueOperand(item.column, `${itemPath}.column`, out);
          requireString(item, 'storeKey', itemPath, out);
          if (item.enhance !== undefined) {
            const enhance = asRecord(item.enhance, `${itemPath}.enhance`, out);
            if (enhance !== null) {
              requireEnum(
                enhance,
                'target',
                new Set(['caster', 'buffOwner', 'buffSource']),
                `${itemPath}.enhance`,
                out,
              );
              const formula = asRecord(enhance.formula, `${itemPath}.enhance.formula`, out);
              if (formula !== null) {
                requireEnum(
                  formula,
                  'kind',
                  new Set(['linear', 'saturating']),
                  `${itemPath}.enhance.formula`,
                  out,
                );
                requireFiniteNumber(formula, 'paramA', `${itemPath}.enhance.formula`, out);
                if (formula.kind === 'saturating')
                  requireFiniteNumber(formula, 'paramB', `${itemPath}.enhance.formula`, out);
              }
            }
          }
        });
      }
      break;
    case 'applyPhysicalInfliction': {
      if (
        parameters.type !== 'fracture' &&
        parameters.type !== 'crush' &&
        parameters.type !== 'airborne' &&
        parameters.type !== 'knockDown'
      ) {
        push(
          out,
          `${parameterPath}.type`,
          "expected 'fracture', 'crush', 'airborne', or 'knockDown'",
        );
      }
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
          requireFiniteNumber(parameters, 'speedFactorMultiplier', parameterPath, out);
        }
        fields.boolean('force');
        fields.oneOf('targetFilter', ['aliveOnly', 'skipAll']);
        fields.oneOf('returnWhen', ['always', 'successAndInterrupted', 'success', 'interrupted']);
      }
      break;
    }
    case 'storeCollectedBuffValue':
      fields.string('key');
      fields.string('outputKey');
      break;
    case 'modifyCollectedBuffValue':
      fields.string('key');
      fields.boolean('useDirectValue');
      for (const key of ['multiplier', 'addition', 'directValue'])
        validateActionValueOperand(parameters[key], `${parameterPath}.${key}`, out);
      break;
    case 'readEventBuffBlackboard':
      fields.string('desiredKey');
      fields.string('outputKey');
      break;
    case 'setBuffRemainingDuration': {
      fields.check('target', validateTargetQuery);
      const query = asRecord(parameters.query, `${parameterPath}.query`, out);
      if (query?.kind === 'id')
        validateNonEmptyStringArray(query.buffIds, `${parameterPath}.query.buffIds`, out);
      else if (query?.kind === 'tag') {
        requireEnum(query, 'tagQueryType', TAG_QUERY_TYPES_SET, `${parameterPath}.query`, out);
        validateGameplayTags(query.buffTags, `${parameterPath}.query.buffTags`, out);
      } else push(out, `${parameterPath}.query`, 'expected ID or tag query');
      fields.oneOf('operation', ['assign', 'add', 'multiply']);
      fields.check('value', validateActionValueOperand);
      break;
    }
    case 'setCurrentBuffRemainingDuration':
      if (parameters.target !== undefined) fields.oneOf('target', BUFF_SINGLE_TARGETS_SET);
      fields.oneOf('operation', ['assign', 'add', 'multiply']);
      fields.check('value', validateActionValueOperand);
      break;
    case 'saveDamageSkillCastId':
    case 'refreshCurrentBuffAttributeModifiers':
      break;
    case 'readBuffRemainingDuration':
    case 'readBuffBlackboard':
    case 'readBuffStackCount': {
      // Buff 事件序列可从事件载荷解析 eventTarget；普通技能步骤仍会在运行时缺少
      // 对应事件上下文时失败关闭。这里按公开类型校验单体 Buff 目标，不误缩成战斗目标。
      if (kind === 'readBuffRemainingDuration' || typeof parameters.target === 'object')
        fields.check('target', validateTargetQuery);
      else fields.oneOf('target', BUFF_SINGLE_TARGETS_SET);
      fields.string('outputKey');
      if (kind === 'readBuffBlackboard') {
        fields.string('desiredKey');
      }
      fields.optionalBooleans('sameSourceSkillCast');
      if (kind === 'readBuffStackCount' && parameters.countType !== undefined) {
        fields.oneOf('countType', ['enhance', 'instance']);
      }
      const query = asRecord(parameters.query, `${parameterPath}.query`, out);
      if (query === null) break;
      const queryKind = requireString(query, 'kind', `${parameterPath}.query`, out);
      if (queryKind === 'id') {
        validateNonEmptyStringArray(query.buffIds, `${parameterPath}.query.buffIds`, out);
      } else if (queryKind === 'tag') {
        requireEnum(query, 'tagQueryType', TAG_QUERY_TYPES_SET, `${parameterPath}.query`, out);
        validateGameplayTags(query.buffTags, `${parameterPath}.query.buffTags`, out);
      } else if (queryKind === 'environment' && kind === 'readBuffBlackboard') {
        push(out, `${parameterPath}.query.kind`, 'environment is only valid for stack count');
      } else if (queryKind !== 'environment' && queryKind !== null) {
        push(out, `${parameterPath}.query.kind`, "expected 'id', 'tag', or 'environment'");
      }
      if (
        kind === 'readBuffStackCount' &&
        queryKind === 'environment' &&
        parameters.countType === 'instance'
      ) {
        push(
          out,
          `${parameterPath}.countType`,
          'environment query only exposes the current Buff enhance count',
        );
      }
      break;
    }
    case 'dispelBuffs': {
      fields.check('targets', validateTargetQuery);
      fields.check('source', validateTargetQuery);
      requireNonNegativeInteger(parameters, 'level', parameterPath, out);
      if (parameters.query !== undefined) {
        const query = asRecord(parameters.query, `${parameterPath}.query`, out);
        if (query !== null) {
          requireEnum(query, 'tagQueryType', TAG_QUERY_TYPES_SET, `${parameterPath}.query`, out);
          validateGameplayTags(query.buffTags, `${parameterPath}.query.buffTags`, out);
        }
      }
      break;
    }
    case 'finishBuffsByTag':
      fields.check('targets', validateTargetQuery);
      fields.check('finishSource', validateTargetQuery);
      fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
      fields.check('buffTags', validateGameplayTags);
      fields.oneOf('reason', BUFF_FINISH_REASONS_SET);
      fields.optional('count', validateActionValueOperand);
      break;
    case 'finishBuffsById':
      fields.check('targets', validateTargetQuery);
      fields.check('finishSource', validateTargetQuery);
      fields.check('buffIds', validateNonEmptyStringArray);
      fields.oneOf('reason', BUFF_FINISH_REASONS_SET);
      fields.optional('count', validateActionValueOperand);
      break;
    case 'skillAffix':
      break;
    case 'finishCurrentBuff':
      fields.oneOf('reason', BUFF_FINISH_REASONS_SET);
      fields.oneOf('finishSource', ['actionSource', 'actionOwner', 'none']);
      break;
    case 'setCurrentBuffTimePaused':
      fields.boolean('paused');
      break;
    case 'igniteBuffs':
      if (typeof parameters.target === 'string') fields.oneOf('target', BUFF_SINGLE_TARGETS_SET);
      else fields.check('target', validateTargetQuery);
      if (typeof parameters.source === 'string')
        fields.oneOf('source', [...BUFF_SINGLE_TARGETS, 'currentBuffSource']);
      else fields.check('source', validateTargetQuery);
      fields.string('igniteType');
      if (parameters.successTargetContextKey !== undefined)
        fields.string('successTargetContextKey');
      break;
    case 'adjustSkillCooldown':
      if (parameters.target !== 'caster') {
        fields.check('target', validateTargetQuery);
      }
      {
        const skill = asRecord(parameters.skill, `${parameterPath}.skill`, out);
        if (skill !== null) {
          if (skill.kind === 'type') {
            requireEnum(skill, 'skillType', SKILL_TYPES_SET, `${parameterPath}.skill`, out);
          } else if (skill.kind === 'id') {
            requireString(skill, 'skillId', `${parameterPath}.skill`, out);
          } else {
            push(out, `${parameterPath}.skill.kind`, "expected 'type' or 'id'");
          }
        }
      }
      if (parameters.operation !== 'reduce' && parameters.operation !== 'set') {
        push(out, `${parameterPath}.operation`, "expected 'reduce' or 'set'");
      }
      if (parameters.basis !== 'baseDurationRatio' && parameters.basis !== 'absoluteSeconds') {
        push(out, `${parameterPath}.basis`, "expected 'baseDurationRatio' or 'absoluteSeconds'");
      }
      fields.check('value', validateActionValueOperand);
      break;
    case 'holdBuffsById':
      if (parameters.target !== 'caster') {
        push(out, `${parameterPath}.target`, "expected 'caster'");
      }
      fields.check('buffIds', validateNonEmptyStringArray);
      break;
    case 'inheritBuffById':
      if (parameters.target !== 'caster') {
        push(out, `${parameterPath}.target`, "expected 'caster'");
      }
      fields.string('buffId');
      fields.check('inheritToNextSkillIds', validateStringArray);
      fields.boolean('finishByAction');
      fields.boolean('finishWithNextSkillIfNotInherited');
      break;
    case 'restrictUltimateEnergyRecovery':
      fields.check('target', validateTargetQuery);
      validateGameplayTags(
        parameters.allowedRecoveryTags,
        `${parameterPath}.allowedRecoveryTags`,
        out,
        true,
      );
      fields.boolean('clearUltimateEnergyOnEnd');
      break;
    case 'boneAttach':
      fields.check('target', validateTargetQuery);
      fields.check('anchor', validateTargetQuery);
      break;
    case 'disableNormalSkill':
      fields.boolean('normalOnly');
      break;
    case 'queueComboLock':
      fields.check('durationSeconds', validateActionValueOperand);
      break;
    case 'setGlobalCooldown':
      fields.check('target', validateTargetQuery);
      fields.string('markerId');
      fields.check('durationSeconds', validateActionValueOperand);
      break;
    case 'createTimedMarker':
      fields.check('targets', validateTargetQuery);
      fields.check('markerId', validateActionStringOperand);
      fields.check('durationSeconds', validateActionValueOperand);
      fields.boolean('autoFinishByAction');
      fields.oneOf('timeDomain', ['globalScaled', 'self']);
      break;
    case 'startTimeDilation': {
      const scope = fields.oneOf('scope', ['global', 'entity', 'hitStop']);
      fields.check('durationSeconds', validateActionValueOperand);
      requireInteger(parameters, 'priority', parameterPath, out);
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
        if (Array.isArray(parameters.targets)) {
          parameters.targets.forEach((target, index) => {
            const targetPath = `${parameterPath}.targets[${index}]`;
            if (typeof target === 'string') {
              if (!TIME_DILATION_ENTITY_TARGETS_SET.has(target))
                push(out, targetPath, 'unknown time dilation target');
            } else validateTargetQuery(target, targetPath, out);
          });
        } else push(out, `${parameterPath}.targets`, 'expected array');
        fields.optionalBooleans('ignoreSlotCheck');
      }
      break;
    }
    case 'changeOriginSkillToEventContextSkill':
    case 'terminateAddingBuff':
      break;
    case 'hideUi':
      fields.boolean('onlyBlockInput');
      break;
    case 'startUltimateTimeDilation': {
      requireInteger(parameters, 'priority', parameterPath, out);
      fields.check('targetScale', validateActionValueOperand);
      fields.check('ignoredTargets', validateTimeDilationIgnoredTargets);
      fields.optional('ignoredAbilityEntityTargets', validateAbilityEntityTargetQueries);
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
    case 'findNextAliveCharacterBySquadSlot':
    case 'findCharacterBySquadSlot':
      fields.check('slotIndex', validateActionValueOperand);
      fields.string('saveToContextKey');
      break;
    case 'storeCharacterTypeBySquadSlot':
      fields.check('slotIndex', validateActionValueOperand);
      requireFiniteNumber(parameters, 'defaultValue', parameterPath, out);
      fields.string('outputKey');
      break;
    case 'storeSquadSlot':
    case 'storeProfession':
    case 'storeCharacterTypeCode':
      fields.check('target', validateTargetQuery);
      fields.string('outputKey');
      break;
    case 'storeCharacterTypeId':
      fields.oneOf('target', ['caster', 'buffOwner', 'buffSource', 'currentTarget', 'enemy']);
      fields.string('outputKey');
      break;
    case 'storeCurrentTimelineFrame':
      fields.string('outputKey');
      break;
    case 'storeEventSpGainAmount':
      if (parameters.outputKey === undefined && parameters.realDeltaOutputKey === undefined) {
        push(out, parameterPath, 'requires outputKey or realDeltaOutputKey');
        break;
      }
      if (parameters.outputKey !== undefined) {
        fields.string('outputKey');
      }
      if (parameters.realDeltaOutputKey !== undefined) {
        fields.string('realDeltaOutputKey');
      }
      break;
    case 'storeEventHealValues':
      if (
        parameters.finalHealOutputKey === undefined &&
        parameters.realHealOutputKey === undefined
      ) {
        push(out, parameterPath, 'requires finalHealOutputKey or realHealOutputKey');
        break;
      }
      if (parameters.finalHealOutputKey !== undefined) {
        fields.string('finalHealOutputKey');
      }
      if (parameters.realHealOutputKey !== undefined) {
        fields.string('realHealOutputKey');
      }
      break;
    case 'storeEventDamageValue':
      fields.oneOf('value', ['final', 'real', 'overflow']);
      fields.string('outputKey');
      break;
    case 'storeShieldValue':
      fields.check('target', validateTargetQuery);
      fields.oneOf('value', ['gained', 'current']);
      fields.string('outputKey');
      break;
    case 'modifyActionValue':
      fields.string('key');
      fields.oneOf('operation', ACTION_VALUE_OPERATIONS_SET);
      fields.check('value', validateActionValueOperand);
      break;
    case 'storeRandomInteger':
      fields.string('key');
      fields.check('minimum', validateActionValueOperand);
      fields.check('maximum', validateActionValueOperand);
      break;
    case 'calculateActionValue':
      fields.string('key');
      fields.oneOf('operation', ACTION_VALUE_CALCULATION_OPERATIONS_SET);
      fields.check('left', validateActionValueOperand);
      fields.check('right', validateActionValueOperand);
      break;
    case 'storeSourceAttributeValue': {
      fields.optional('target', validateTargetQuery);
      const attribute = asRecord(parameters.attribute, `${parameterPath}.attribute`, out);
      if (attribute !== null) {
        const attributeKind = requireString(attribute, 'kind', `${parameterPath}.attribute`, out);
        if (attributeKind === 'specific') {
          requireString(attribute, 'key', `${parameterPath}.attribute`, out);
        } else if (!['main', 'secondary', 'all'].includes(attributeKind ?? '')) {
          push(out, `${parameterPath}.attribute.kind`, 'unknown attribute selection kind');
        }
      }
      fields.oneOf('stage', ['armedNonConverted', 'finalNonConverted']);
      fields.boolean('useFloor');
      fields.check('divisor', validateActionValueOperand);
      fields.check('multiplier', validateActionValueOperand);
      fields.check('base', validateActionValueOperand);
      fields.string('targetKey');
      break;
    }
    case 'storeEntityPropertyValue': {
      if (parameters.target !== 'actionOwner') fields.check('target', validateTargetQuery);
      fields.oneOf('property', ['currentHealth', 'maxHealth', 'currentPoise']);
      fields.boolean('useFloor');
      fields.check('divisor', validateActionValueOperand);
      fields.check('multiplier', validateActionValueOperand);
      fields.check('base', validateActionValueOperand);
      fields.string('targetKey');
      break;
    }
    case 'overrideRawAttributes': {
      fields.check('targets', validateTargetQuery);
      if (!Array.isArray(parameters.attributes)) {
        push(out, `${parameterPath}.attributes`, 'expected array');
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
      validateResourceChangeMetadata(parameters, parameterPath, out);
      break;
    case 'recoverDashEnergy':
      fields.check('amount', validateActionValueOperand);
      fields.boolean('canRecoverWhenOverdraft');
      break;
    case 'gainSquadUltimateEnergyFromSkillCost':
      fields.check('coefficient', validateLevelValues);
      break;
    case 'gainFinisherSp':
      fields.check('source', validateTargetQuery);
      fields.check('target', validateTargetQuery);
      fields.check('factor', validateActionValueOperand);
      break;
    case 'jumpTimeline':
      requireNonNegativeInteger(parameters, 'destinationFrame', parameterPath, out);
      validateCombatCondition(record.condition, `${path}.condition`, out);
      break;
    case 'recordPerfectDodge':
    case 'invertNextResult':
    case 'markCurrentSkillCanDash':
    case 'markCurrentSkillCanInterrupt':
      break;
    case 'reachSkillOperableBoundary':
      fields.check('skillIds', validateStringArray);
      break;
    case 'switch': {
      fields.check('choice', validateActionValueOperand);
      fields.boolean('alwaysNext');
      const optionsPath = `${path}.options`;
      if (!Array.isArray(record.options)) {
        push(out, optionsPath, 'expected an array');
        return;
      }
      record.options.forEach((option, optionIndex) => {
        const optionPath = `${optionsPath}[${optionIndex}]`;
        const entry = asRecord(option, optionPath, out);
        if (entry === null) return;
        validateActionValueOperand(entry.value, `${optionPath}.value`, out);
        validateActionGraphReference(entry.sequence, `${optionPath}.sequence`, out);
      });
      break;
    }
    case 'anyCondition':
      if (!Array.isArray(record.conditions)) push(out, `${path}.conditions`, 'expected an array');
      else
        record.conditions.forEach((condition, index) =>
          validateCombatCondition(condition, `${path}.conditions[${index}]`, out),
        );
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
      if (parameters.delayedTriggerInputKey !== undefined) fields.string('delayedTriggerInputKey');
      validateActionGraphReference(record.body, `${path}.body`, out);
      break;
    case 'repeatEachTick': {
      if (
        [
          parameters.nativeChanneling,
          parameters.nativeTickInterval,
          parameters.nativeTickIntervalV2,
          parameters.nativeExecuteInterval,
        ].filter(value => value !== undefined).length > 1
      ) {
        push(out, parameterPath, 'native repeat modes are exclusive');
      }
      if (parameters.nativeChanneling !== undefined) {
        const channelingPath = `${parameterPath}.nativeChanneling`;
        const channeling = asRecord(parameters.nativeChanneling, channelingPath, out);
        if (channeling !== null) {
          validateTargetQuery(channeling.target, `${channelingPath}.target`, out);
          requireBoolean(channeling, 'catchUpMissedTicks', channelingPath, out);
          requireBoolean(channeling, 'executeEachFrame', channelingPath, out);
          requireFiniteNumber(channeling, 'triggerIntervalSeconds', channelingPath, out);
          requireInteger(channeling, 'maxCountPerTarget', channelingPath, out);
          requireFiniteNumber(channeling, 'targetTriggerIntervalSeconds', channelingPath, out);
        }
      }
      for (const key of [
        'nativeTickInterval',
        'nativeExecuteInterval',
        'nativeTickIntervalV2',
      ] as const) {
        if (parameters[key] === undefined) continue;
        const tickPath = `${parameterPath}.${key}`;
        const tick = asRecord(parameters[key], tickPath, out);
        if (tick !== null) {
          requireBoolean(tick, 'executeEachFrame', tickPath, out);
          if (key === 'nativeTickIntervalV2') {
            requireInteger(tick, 'totalTickCount', tickPath, out);
            requireFiniteNumber(tick, 'totalDurationSeconds', tickPath, out);
          }
          const interval = requireFiniteNumber(tick, 'intervalSeconds', tickPath, out);
          if (interval !== null && interval < 0) {
            push(out, `${tickPath}.intervalSeconds`, 'expected a non-negative number');
          }
        }
      }
      validateActionGraphReference(record.body, `${path}.body`, out);
      break;
    }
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
          validateTargetQuery(parameters[key], `${parameterPath}.${key}`, out);
          if (parameters.nextSkillKeyFromSlot !== 'comboSkill')
            push(out, `${parameterPath}.${key}`, 'requires current combo slot lookup');
        }
      }
      if (parameters.owner !== undefined && parameters.target === undefined)
        push(out, `${parameterPath}.target`, 'required for native owner query');
      if (
        (parameters.target !== undefined || parameters.trigger !== undefined) &&
        parameters.owner === undefined
      )
        push(out, `${parameterPath}.owner`, 'required for native target or trigger query');
      if (parameters.owner !== undefined && parameters.ownerContextKey !== undefined)
        push(out, `${parameterPath}.ownerContextKey`, 'must be omitted for native owner query');
      if (parameters.ownerContextKey !== undefined) {
        fields.string('ownerContextKey');
        if (parameters.nextSkillKeyFromSlot !== 'comboSkill')
          push(out, `${parameterPath}.ownerContextKey`, 'requires current combo slot lookup');
      }
      if (parameters.nextSkillKeyFromSlot === 'comboSkill') {
        if (parameters.nextSkillKey !== undefined)
          push(out, `${parameterPath}.nextSkillKey`, 'must be omitted for slot lookup');
      } else {
        fields.string('nextSkillKey');
        if (parameters.nextSkillKeyFromSlot !== undefined)
          push(out, `${parameterPath}.nextSkillKeyFromSlot`, "expected 'comboSkill'");
      }
      break;
    case 'physicsCast':
      fields.check('source', validateTargetQuery);
      requireFiniteNumber(parameters, 'startHeightOffset', parameterPath, out);
      requireFiniteNumber(parameters, 'maxDistance', parameterPath, out);
      if (typeof parameters.maxDistance === 'number' && parameters.maxDistance <= 0)
        push(out, `${parameterPath}.maxDistance`, 'expected positive distance');
      fields.string('saveToContextKey');
      validateActionGraphReference(record.whenHit, `${path}.whenHit`, out);
      validateActionGraphReference(record.whenMiss, `${path}.whenMiss`, out);
      break;
    case 'playAnimation':
      requireFiniteNumber(parameters, 'durationSeconds', parameterPath, out);
      requireFiniteNumber(parameters, 'blendOutSeconds', parameterPath, out);
      fields.boolean('executeOnNormalEndOnly');
      validateActionGraphReference(record.onEnd, `${path}.onEnd`, out);
      break;
    case 'showComboRingQte':
      fields.check('earlyDurationSeconds', validateActionValueOperand);
      fields.check('activeDurationSeconds', validateActionValueOperand);
      validateActionGraphReference(record.triggeredAction, `${path}.triggeredAction`, out);
      break;
    case 'triggerBuffConsumeEvent':
      fields.string('buffId');
      fields.check('source', validateTargetQuery);
      fields.check('owner', validateTargetQuery);
      fields.check('layers', validateActionValueOperand);
      break;
    case 'triggerCustomAbilityEvent':
      fields.string('eventName');
      if (typeof parameters.eventParam === 'number')
        requireFiniteNumber(parameters, 'eventParam', parameterPath, out);
      else fields.check('eventParam', validateActionValueOperand);
      if (typeof parameters.target === 'object') {
        fields.check('target', validateTargetQuery);
      } else {
        fields.oneOf('target', ['caster']);
      }
      if (typeof parameters.source === 'object') {
        fields.check('source', validateTargetQuery);
      } else if (parameters.source !== undefined) {
        fields.oneOf('source', ['caster', 'currentAbilityEntity']);
      }
      break;
    case 'castSkillDuringAction':
      fields.optional('caster', validateTargetQuery);
      fields.check('skillId', validateActionStringOperand);
      if (typeof parameters.target === 'object') {
        fields.check('target', validateTargetQuery);
      } else {
        fields.oneOf('target', ['caster', 'enemy', 'actionInputTarget', 'context']);
      }
      fields.boolean('skipApplyCost');
      if (parameters.target === 'context') fields.string('targetContextKey');
      fields.boolean('inheritSourceSkillCastInfo');
      fields.optionalBooleans('interruptCurrentSkillOnlyWhenTargetCastable');
      break;
    case 'changeSkillSlot':
      fields.string('skillSlotKey');
      fields.string('targetSkillKey');
      if (
        parameters.inheritOriginSkillCooldownProgress !== undefined &&
        typeof parameters.inheritOriginSkillCooldownProgress !== 'boolean'
      ) {
        push(out, `${parameterPath}.inheritOriginSkillCooldownProgress`, 'expected a boolean');
      }
      if (
        parameters.lifetime !== undefined &&
        parameters.lifetime !== 'infinite' &&
        parameters.lifetime !== 'finishByAction' &&
        parameters.lifetime !== 'specificTime'
      ) {
        push(
          out,
          `${parameterPath}.lifetime`,
          "expected 'infinite', 'finishByAction' or 'specificTime'",
        );
      }
      if (parameters.lifetime === 'specificTime') {
        fields.check('durationSeconds', validateActionValueOperand);
      } else if (parameters.durationSeconds !== undefined) {
        push(out, `${parameterPath}.durationSeconds`, 'requires specificTime lifetime');
      }
      if (parameters.revertedSkillKey !== undefined) {
        fields.string('revertedSkillKey');
        if (parameters.lifetime === undefined) {
          push(
            out,
            `${parameterPath}.revertedSkillKey`,
            'requires an explicit native replacement lifetime',
          );
        }
      }
      break;
    case 'overrideBasicAttackMapping':
      fields.optional('cacheTimeSeconds', validateActionValueOperand);
      for (const field of ['cacheEndByAction', 'clearOffsetTargetSkillIdOnEnd']) {
        if (parameters[field] !== undefined && typeof parameters[field] !== 'boolean')
          push(out, `${parameterPath}.${field}`, 'expected a boolean');
      }
      if (parameters.priority !== undefined) fields.oneOf('priority', ['skill']);
      if (
        !Array.isArray(parameters.skillIds) ||
        parameters.skillIds.length === 0 ||
        parameters.skillIds.some(id => typeof id !== 'string' || id.length === 0)
      ) {
        push(out, `${parameterPath}.skillIds`, 'expected a non-empty list of skill IDs');
      }
      break;
    case 'overrideMultiDashLimit':
      fields.check('dashCount', validateActionValueOperand);
      break;
    case 'limitMovementGait':
      fields.oneOf('min', ['Walk', 'Run', 'Sprint']);
      fields.oneOf('max', ['Walk', 'Run', 'Sprint']);
      break;
    case 'addEntityTags':
      fields.check('targets', validateTargetQuery);
      fields.check('tags', validateGameplayTags);
      break;
    case 'changePlayerActionMode':
      fields.string('modeId');
      fields.oneOf('lifetime', ['finishByAction']);
      break;
    case 'changeNativeSkillType':
      fields.string('targetSkillKey');
      fields.oneOf('nativeSkillType', NATIVE_SKILL_TYPES_SET);
      break;
    case 'startTyphoeaArchery':
      fields.check('targetCount', validateActionValueOperand);
      fields.string('markBuffId');
      fields.oneOf('priorityTagQueryType', TAG_QUERY_TYPES_SET);
      fields.check('priorityTags', validateGameplayTags);
      break;
    case 'inheritSkillCastInfoForBasicAttack':
      break;
    case 'listenForTagQuery':
      fields.check('tags', validateGameplayTags);
      fields.oneOf('tagQueryType', TAG_QUERY_TYPES_SET);
      fields.boolean('executeOnMatch');
      fields.check('sequence', validateActionGraphReference);
      break;
    case 'listenForCombatEvents':
      if (!Array.isArray(parameters.responses) || parameters.responses.length === 0) {
        push(out, `${parameterPath}.responses`, 'expected a non-empty array');
      } else {
        const keys = new Set<string>();
        parameters.responses.forEach((response, index) => {
          const responsePath = `${parameterPath}.responses[${index}]`;
          const record = asRecord(response, responsePath, out);
          if (record === null) return;
          const key = requireString(record, 'key', responsePath, out);
          if (key !== null) {
            if (keys.has(key)) push(out, `${responsePath}.key`, `duplicate response key '${key}'`);
            keys.add(key);
          }
          validateEventTrigger(record.event, `${responsePath}.event`, out);
          if (
            record.phase !== undefined &&
            record.phase !== 'dataAction' &&
            record.phase !== 'skill'
          ) {
            push(out, `${responsePath}.phase`, "expected 'dataAction' or 'skill'");
          }
          if (record.priority !== undefined) {
            if (typeof record.priority !== 'number' || !Number.isInteger(record.priority)) {
              push(out, `${responsePath}.priority`, 'expected an integer');
            } else if (record.phase !== 'dataAction') {
              push(out, `${responsePath}.priority`, 'requires dataAction phase');
            }
          }
          if (record.condition !== undefined) {
            validateCombatCondition(record.condition, `${responsePath}.condition`, out);
          }
          validateActionGraphReference(record.sequence, `${responsePath}.sequence`, out);
        });
      }
      break;
    default:
      return kind satisfies never;
  }
}

/** ScheduledSequenceDefinition：相对释放帧的调度项。 */
export function validateScheduledSequence(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const record = asRecord(value, path, out);
  if (record === null) return;
  const startFrame = requireNonNegativeInteger(record, 'startFrame', path, out);
  if (record.endFrame !== undefined) {
    const endFrame = requireNonNegativeInteger(record, 'endFrame', path, out);
    if (endFrame !== null && startFrame !== null && endFrame < startFrame) {
      push(out, `${path}.endFrame`, 'must not be less than startFrame');
    }
  }
  validateActionGraphReference(record.sequence, `${path}.sequence`, out);
}

export function validateActionGraphReferenceDefinition(
  value: unknown,
  path = '$',
): SkillDefinitionValidationIssue[] {
  const issues: SkillDefinitionValidationIssue[] = [];
  validateActionGraphReference(value, path, issues);
  return issues;
}

export function validateActionGraphReference(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const record = asRecord(value, path, out);
  if (record === null) return;
  if (
    Object.keys(record).length !== 1 ||
    !Object.hasOwn(record, '$sequence') ||
    (record.$sequence !== null &&
      (typeof record.$sequence !== 'string' || record.$sequence.length === 0))
  )
    push(out, path, 'expected an action graph entry reference');
}

/**
 * CombatEventTrigger 的严格验证，覆盖全部事件 kind。
 */
function validateEventTrigger(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const record = asRecord(value, path, out);
  if (record === null) return;
  const kind = requireString(record, 'kind', path, out);
  if (kind === null) return;
  switch (kind) {
    case 'operatorHit':
      break;
    case 'abilityEvent':
      requireEnum(record, 'event', new Set(DIRECT_COMBAT_EVENT_TRIGGER_EVENTS), path, out);
      break;
    case 'operatorHealed':
      if (record.role !== undefined) {
        requireEnum(record, 'role', new Set(['source', 'target']), path, out);
      }
      break;
    case 'buffApplied':
    case 'buffOutput':
    case 'knockDownOutput':
      break;
    case 'buffConsumed':
      if (record.buffIds !== undefined) {
        if (!Array.isArray(record.buffIds)) {
          push(out, `${path}.buffIds`, 'expected an array');
        } else {
          record.buffIds.forEach((buffId, index) => {
            if (typeof buffId !== 'string' || buffId.length === 0) {
              push(out, `${path}.buffIds[${index}]`, 'expected a non-empty string');
            }
          });
        }
      }
      break;
    case 'spGained':
      if (record.source !== undefined)
        requireEnum(record, 'source', SP_GAIN_SOURCES_SET, path, out);
      if (record.gainKind !== undefined)
        requireEnum(record, 'gainKind', SP_GAIN_KINDS_SET, path, out);
      break;
    case 'damageTagHit':
      requireEnum(record, 'tag', DAMAGE_TAGS_SET, path, out);
      requireEnum(record, 'scope', TRIGGER_SCOPES_SET, path, out);
      break;
    case 'elementalInflictionApplied':
      validateElements(record.elements, `${path}.elements`, out);
      requireEnum(record, 'scope', TRIGGER_SCOPES_SET, path, out);
      break;
    case 'physicalInflictionApplied': {
      const types = Array.isArray(record.types) ? record.types : [record.types];
      types.forEach((type, index) => {
        if (typeof type !== 'string' || !PHYSICAL_INFLICTION_TYPES_SET.has(type)) {
          push(
            out,
            Array.isArray(record.types) ? `${path}.types[${index}]` : `${path}.types`,
            'unknown physical infliction type',
          );
        }
      });
      requireEnum(record, 'scope', TRIGGER_SCOPES_SET, path, out);
      break;
    }
    case 'skillHit':
      requireString(record, 'skillKey', path, out);
      requireEnum(record, 'scope', TRIGGER_SCOPES_SET, path, out);
      break;
    case 'enemyDefeated':
      requireEnum(record, 'scope', TRIGGER_SCOPES_SET, path, out);
      break;
      break;
    default:
      push(out, `${path}.kind`, 'unknown event trigger kind');
      break;
  }
}

/** 校验独立战斗事件触发器。 */
export function validateCombatEventTriggerDefinition(
  value: unknown,
  path = '$',
): SkillDefinitionValidationIssue[] {
  const out: SkillDefinitionValidationIssue[] = [];
  validateEventTrigger(value, path, out);
  return out;
}

/** CombatEventHandlerDefinition：事件处理器的完整结构。 */
export function validateEventHandler(
  value: unknown,
  path: string,
  out: SkillDefinitionValidationIssue[],
): void {
  const record = asRecord(value, path, out);
  if (record === null) return;
  requireString(record, 'key', path, out);
  validateEventTrigger(record.event, `${path}.event`, out);
  if (record.condition !== undefined) {
    validateCombatCondition(record.condition, `${path}.condition`, out);
  }
  if (!Array.isArray(record.scheduledSequences) || record.scheduledSequences.length === 0) {
    push(out, `${path}.scheduledSequences`, 'expected a non-empty array');
  } else {
    record.scheduledSequences.forEach((sequence, index) => {
      validateScheduledSequence(sequence, `${path}.scheduledSequences[${index}]`, out);
    });
  }
}

/** 校验单个图动作及其子入口字段，不展开引用程序；调用上下文留给编译阶段检查。 */
export function validateActionGraphStepDefinition(
  value: unknown,
  path: string,
): SkillDefinitionValidationIssue[] {
  const out: SkillDefinitionValidationIssue[] = [];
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
): SkillDefinitionValidationIssue[] {
  const out: SkillDefinitionValidationIssue[] = [];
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
  return out;
}

/** 入口处的执行上下文：实体迭代上下文按图传播，不能泄漏到同级 next 或其他资源。 */
export interface ActionGraphContextEntry {
  /** 图入口引用（{$sequence}）；形状错误由扁平校验报告，这里只读取。 */
  readonly reference: unknown;
  /** 入口在所属定义中的路径，仅用于定位。 */
  readonly path: string;
  /** 实体子技能/被动等以宿主实体为当前目标；普通技能入口为 false。 */
  readonly currentTargetAvailable: boolean;
  /** 排程入口缺少 endFrame 时，嵌套监听器在此路径报告。 */
  readonly missingListenerEndFramePath?: string;
}

function lenientRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * 从定义的实际入口沿图引用遍历，按访问时的上下文校验实体操作与嵌套监听器寿命。
 * 访问记录包含上下文（及排程路径），同一节点在不同上下文下分别检查；宏在调用点继承
 * 上下文，callResource 与投射物回调是独立资源边界。形状与引用有效性由扁平校验和
 * 契约校验器负责，本 walker 不重复报告。
 */
export function validateActionGraphContexts(
  value: unknown,
  path: string,
  entries: readonly ActionGraphContextEntry[],
  out: SkillDefinitionValidationIssue[],
): void {
  const resource = lenientRecord(value);
  if (resource === null) return;
  const main = lenientRecord(resource.main);
  const mainNodes = main === null ? null : lenientRecord(main.nodes);
  if (mainNodes === null) return;
  const dataByScope = new Map<string, Record<string, unknown>>([
    ['main', lenientRecord(main?.dataNodes) ?? {}],
  ]);
  const macros = new Map<
    string,
    { readonly nodes: Record<string, unknown>; readonly entry: unknown }
  >();
  const macrosRecord = lenientRecord(resource.macros);
  if (macrosRecord !== null)
    for (const [id, macroValue] of Object.entries(macrosRecord)) {
      const macro = lenientRecord(macroValue);
      const graph = macro === null ? null : lenientRecord(macro.graph);
      const nodes = graph === null ? null : lenientRecord(graph.nodes);
      if (nodes !== null) {
        macros.set(id, { nodes, entry: macro!.entry });
        dataByScope.set(`macro:${id}`, lenientRecord(graph?.dataNodes) ?? {});
      }
    }
  interface WalkContext {
    readonly currentTarget: boolean;
    readonly missingEndFramePath?: string;
  }
  const visited = new Set<string>();
  const activeMacros = new Set<string>();
  const walkReference = (
    scope: string,
    graphPath: string,
    nodes: Record<string, unknown>,
    scopeMacros: Map<string, { readonly nodes: Record<string, unknown>; readonly entry: unknown }>,
    reference: unknown,
    context: WalkContext,
  ): void => {
    const ref = lenientRecord(reference);
    if (ref === null) return;
    let cursor: unknown = ref.$sequence;
    while (typeof cursor === 'string') {
      const visitKey = `${scope}|${context.currentTarget ? 1 : 0}|${context.missingEndFramePath ?? ''}|${cursor}`;
      if (visited.has(visitKey)) return;
      visited.add(visitKey);
      const node = lenientRecord(nodes[cursor]);
      if (node === null) return;
      const nodePath = `${graphPath}.nodes.${JSON.stringify(cursor)}.action`;
      const action = lenientRecord(node.action);
      if (action !== null) {
        const parameters = lenientRecord(action.parameters);
        switch (action.kind) {
          case 'startCurrentAbilityEntityChildSkillById':
            if (!context.currentTarget) push(out, nodePath, 'requires a forEachContextTarget body');
            break;
          case 'spawnAbilityEntity':
            if (!context.currentTarget && parameters?.target === 'currentAbilityEntity')
              push(out, nodePath, 'requires a forEachContextTarget body');
            break;
        }
        // 子入口按所属种类的上下文规则递归；同级 next 不继承 forEach 的实体上下文。
        const child = (ref: unknown, next: WalkContext) =>
          walkReference(scope, graphPath, nodes, scopeMacros, ref, next);
        // 数据输入可在消费处调用行为；该行为继承消费者的目标与生命周期上下文。
        const inspectedInputs = new Set<string>();
        const inspectInputs = (value: unknown): void => {
          if (!value || typeof value !== 'object' || 'actionGraph' in value) return;
          const input = lenientRecord(value);
          if (input?.kind === 'conditionNode' && typeof input.nodeId === 'string') {
            if (inspectedInputs.has(input.nodeId)) return;
            inspectedInputs.add(input.nodeId);
            const data = lenientRecord(dataByScope.get(scope)?.[input.nodeId]);
            inspectInputs(data?.expression);
          } else if (input?.kind === 'checkActionResult') child(input.action, context);
          else for (const field of Object.values(value)) inspectInputs(field);
        };
        inspectInputs(action);
        switch (action.kind) {
          case 'ifElse':
            child(action.whenTrue, context);
            child(action.whenFalse, context);
            break;
          case 'conditional':
            child(action.whenTrue, context);
            if (action.whenFalse !== undefined) child(action.whenFalse, context);
            break;
          case 'switch':
            if (Array.isArray(action.options))
              for (const option of action.options) {
                const entry = lenientRecord(option);
                if (entry !== null) child(entry.sequence, context);
              }
            break;
          case 'once':
          case 'repeatEachTick':
            child(action.body, context);
            break;
          case 'physicsCast':
            child(action.whenHit, context);
            child(action.whenMiss, context);
            break;
          case 'playAnimation':
            child(action.onEnd, context);
            break;
          case 'showComboRingQte':
            child(action.triggeredAction, context);
            break;
          case 'aura':
            child(action.onEnter, { ...context, currentTarget: true });
            child(action.onExit, { ...context, currentTarget: true });
            break;
          case 'forEachContextTarget':
            child(action.body, { ...context, currentTarget: true });
            break;
          case 'listenForTagQuery':
            if (context.missingEndFramePath !== undefined)
              push(out, context.missingEndFramePath, 'tag query listeners require an end frame');
            if (parameters !== null) child(parameters.sequence, context);
            break;
          case 'listenForCombatEvents': {
            if (context.missingEndFramePath !== undefined)
              push(out, context.missingEndFramePath, 'combat event listeners require an end frame');
            const responses = parameters === null ? null : parameters.responses;
            if (Array.isArray(responses))
              for (const response of responses) {
                const entry = lenientRecord(response);
                if (entry !== null) child(entry.sequence, context);
              }
            break;
          }
          case 'callMacro': {
            // 宏在调用点继承上下文；宏节点归属宏图命名空间。
            const macroId = action.macroId;
            if (typeof macroId === 'string') {
              const macro = scopeMacros.get(macroId);
              if (macro !== undefined) {
                if (activeMacros.has(macroId)) {
                  push(out, nodePath, `recursive macro call: ${macroId}`);
                  break;
                }
                activeMacros.add(macroId);
                try {
                  walkReference(
                    `macro:${macroId}`,
                    `${path}.macros.${JSON.stringify(macroId)}.graph`,
                    macro.nodes,
                    scopeMacros,
                    macro.entry,
                    context,
                  );
                } finally {
                  activeMacros.delete(macroId);
                }
              }
            }
            break;
          }
          case 'callResource': {
            // 节点在独立资源内解析；同步调用仍使用调用者的执行上下文和排程寿命。
            const resourceRef = lenientRecord(action.resource);
            if (resourceRef !== null)
              validateActionGraphContexts(
                resourceRef.actionGraph,
                `${nodePath}.resource.actionGraph`,
                [
                  {
                    reference: resourceRef.entry,
                    path: `${nodePath}.resource.entry`,
                    currentTargetAvailable: context.currentTarget,
                    ...(context.missingEndFramePath === undefined
                      ? {}
                      : { missingListenerEndFramePath: context.missingEndFramePath }),
                  },
                ],
                out,
              );
            break;
          }
          case 'launchProjectile': {
            // 回调技能是独立资源；宿主是投射物实体，实体上下文合法。
            const callbacks = Array.isArray(action.callbacks) ? action.callbacks : [];
            for (const [callbackIndex, callbackValue] of callbacks.entries()) {
              const callback = lenientRecord(callbackValue);
              const skill = callback === null ? null : lenientRecord(callback.skill);
              const skillGraph = skill === null ? null : lenientRecord(skill.actionGraph);
              const sequences = skill === null ? null : skill.scheduledSequences;
              if (skillGraph !== null && Array.isArray(sequences)) {
                const callbackPath = `${nodePath}.callbacks[${callbackIndex}].skill`;
                validateActionGraphContexts(
                  skillGraph,
                  `${callbackPath}.actionGraph`,
                  sequences.map((sequence, index) => {
                    const sequencePath = `${callbackPath}.scheduledSequences[${index}]`;
                    const row = lenientRecord(sequence);
                    return {
                      reference: row === null ? undefined : row.sequence,
                      path: sequencePath,
                      currentTargetAvailable: true,
                      ...(row !== null && row.endFrame === undefined
                        ? { missingListenerEndFramePath: `${sequencePath}.endFrame` }
                        : {}),
                    };
                  }),
                  out,
                );
              }
            }
            break;
          }
        }
      }
      cursor = node.next;
    }
  };
  for (const entry of entries)
    walkReference('main', `${path}.main`, mainNodes, macros, entry.reference, {
      currentTarget: entry.currentTargetAvailable,
      ...(entry.missingListenerEndFramePath === undefined
        ? {}
        : { missingEndFramePath: entry.missingListenerEndFramePath }),
    });
}

/** 发射时写入实体黑板的赋值。 */
