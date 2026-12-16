import { isEnemyInstanceId } from '../game-data/logicalAbilityEntity';
import { isHitIdentity } from '../derivedObjectIdentity';
/**
 * 顶层项目校验器使用的场景内部一致性规则。
 * 这里只检查持久化结构和引用关系，不应调用游戏数据或执行战斗规则。
 */
import { TRACK_GEAR_SLOTS } from './trackEquipment';
import { HIT_OVERRIDE_FIELDS } from './hitOverrides';
import { validateScenarioBuff } from '../game-data/validateGlobalEffectDefinition';
import { ENEMY_RANKS } from '../game-data/enemyRank';
import { validateEnemyLifecycle } from './enemyLifecycleValidation';
import {
  isObject,
  nonNegativeSafeInteger,
  positiveSafeInteger,
  randomSeed,
} from './validationHelpers';
import {
  type ValidationIssue,
  type FieldValidator,
  arrayOf,
  listWithUniqueIds,
  RecordFields,
  booleanValue,
  dictionaryOf,
  finiteNumber,
  objectFields,
  oneOf,
  optional,
  push,
  requireString,
  stringValue,
} from '../validationFields';

const enemyRanks = new Set<string>(ENEMY_RANKS);
const validateFiniteNumberRecord = dictionaryOf(finiteNumber, 'any');

function slot(validate: FieldValidator, missing: string): FieldValidator {
  return (value, path, out) => {
    if (value === null) return;
    if (value === undefined) return push(out, path, missing);
    if (!isObject(value)) return push(out, path, 'expected an object or null');
    validate(value, path, out);
  };
}

const validateGearSlot = slot(
  objectFields({
    gearSlug: stringValue,
    artificingLevels: arrayOf(nonNegativeSafeInteger),
  }),
  'missing gear slot',
);

export const validateTrackLoadout = objectFields({
  operator: slot(
    objectFields({
      operatorSlug: stringValue,
      level: positiveSafeInteger,
      promoted: booleanValue,
      potential: nonNegativeSafeInteger,
      trustLevel: nonNegativeSafeInteger,
      skillLevels: validateFiniteNumberRecord,
      talentStates: validateFiniteNumberRecord,
      baseStatOverrides: optional(validateFiniteNumberRecord),
    }),
    'missing operator instance',
  ),
  weapon: slot(
    objectFields({
      weaponSlug: stringValue,
      level: positiveSafeInteger,
      tuned: booleanValue,
      potential: nonNegativeSafeInteger,
      traitLevels: arrayOf(positiveSafeInteger),
    }),
    'missing weapon instance',
  ),
  gears: objectFields(Object.fromEntries(TRACK_GEAR_SLOTS.map(key => [key, validateGearSlot]))),
});

export function validateEnemy(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isObject(value)) {
    issues.push({ path, message: 'expected an object' });
    return;
  }
  if (value.lifecycle !== undefined)
    validateEnemyLifecycle(value.lifecycle, `${path}.lifecycle`, issues);
  if (value.birthEffects !== undefined) {
    const effects = value.birthEffects;
    if (!isObject(effects))
      issues.push({ path: `${path}.birthEffects`, message: 'expected an object' });
    else {
      if (
        !Array.isArray(effects.enabledBuffs) ||
        effects.enabledBuffs.some(key => typeof key !== 'string') ||
        new Set(effects.enabledBuffs).size !== effects.enabledBuffs.length
      )
        issues.push({
          path: `${path}.birthEffects.enabledBuffs`,
          message: 'expected unique enabled birth buff keys',
        });
    }
  }
  if (!isObject(value.source)) {
    issues.push({ path: `${path}.source`, message: 'expected an object' });
  } else if (value.source.kind === 'prefab') {
    requireString(value.source, 'enemyId', `${path}.source`, issues);
    positiveSafeInteger(value.source.level, `${path}.source.level`, issues);
  } else if (value.source.kind === 'stage') {
    if (value.source.spawnId !== undefined)
      requireString(value.source, 'spawnId', `${path}.source`, issues);
    for (const key of ['stageId', 'enemyId', 'templateId'])
      requireString(value.source, key, `${path}.source`, issues);
    positiveSafeInteger(value.source.level, `${path}.source.level`, issues);
  } else if (value.source.kind === 'custom') {
    positiveSafeInteger(value.source.level, `${path}.source.level`, issues);
  } else {
    issues.push({ path: `${path}.source.kind`, message: 'unknown enemy source kind' });
  }
  if (typeof value.rank !== 'string' || !enemyRanks.has(value.rank)) {
    issues.push({ path: `${path}.rank`, message: 'unknown enemy rank' });
  }

  if (!isObject(value.editable)) {
    issues.push({ path: `${path}.editable`, message: 'expected an object' });
  } else {
    for (const field of ['hp', 'defense', 'superArmor', 'finisherMultiplier']) {
      finiteNumber(value.editable[field], `${path}.editable.${field}`, issues);
    }
    validateFiniteNumberRecord(value.editable.resistances, `${path}.editable.resistances`, issues);
    if (!isObject(value.editable.stagger)) {
      issues.push({ path: `${path}.editable.stagger`, message: 'expected an object' });
    } else {
      finiteNumber(value.editable.stagger.maximum, `${path}.editable.stagger.maximum`, issues);
      if (!Array.isArray(value.editable.stagger.knotThresholds)) {
        issues.push({
          path: `${path}.editable.stagger.knotThresholds`,
          message: 'expected an array',
        });
      } else {
        let previous = 0;
        value.editable.stagger.knotThresholds.forEach((threshold, index) => {
          finiteNumber(threshold, `${path}.editable.stagger.knotThresholds[${index}]`, issues);
          if (typeof threshold === 'number' && (threshold <= previous || threshold >= 1)) {
            issues.push({
              path: `${path}.editable.stagger.knotThresholds[${index}]`,
              message: 'thresholds must increase and stay between 0 and 1',
            });
          }
          if (typeof threshold === 'number') previous = threshold;
        });
      }
      for (const field of ['knotBreakDurationFrames', 'brokenDurationFrames']) {
        nonNegativeSafeInteger(
          value.editable.stagger[field],
          `${path}.editable.stagger.${field}`,
          issues,
        );
      }
      finiteNumber(
        value.editable.stagger.finisherSpRecovery,
        `${path}.editable.stagger.finisherSpRecovery`,
        issues,
      );
    }
  }
}

export function validateEnemyInstances(
  value: readonly unknown[],
  pathForIndex: (index: number) => string,
  issues: ValidationIssue[],
): void {
  const identities = new Set<string>();
  value.forEach((instance, index) => {
    const itemPath = pathForIndex(index);
    if (!isObject(instance)) {
      issues.push({ path: itemPath, message: 'expected an object' });
      return;
    }
    if (typeof instance.id !== 'string' || !instance.id.trim())
      issues.push({ path: `${itemPath}.id`, message: 'expected a non-empty enemy instance id' });
    else if (!isEnemyInstanceId(instance.id))
      issues.push({ path: `${itemPath}.id`, message: 'expected enemy or enemy:<instance id>' });
    else if (identities.has(instance.id))
      issues.push({ path: `${itemPath}.id`, message: 'duplicate enemy instance id' });
    else identities.add(instance.id);
    if (instance.name !== undefined && typeof instance.name !== 'string')
      issues.push({ path: `${itemPath}.name`, message: 'expected a string' });
    validateEnemy(instance.enemy, `${itemPath}.enemy`, issues);
  });
}

const battleOptions = {
  random: optional(
    objectFields({
      mode: oneOf(['expected', 'sampled'], 'expected expected or sampled'),
      globalSeed: randomSeed,
    }),
  ),
  automaticControlSwitches: optional(booleanValue),
  automaticPickup: optional(booleanValue),
  comboSkillPriority: optional(
    objectFields({
      enabled: booleanValue,
      operatorOrder(value, path, out) {
        if (
          !Array.isArray(value) ||
          value.length > 4 ||
          value.some(id => typeof id !== 'string' || !id) ||
          new Set(value).size !== value.length
        )
          push(out, path, 'expected up to four distinct operator IDs');
      },
    }),
  ),
};

export function validateBattle(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isObject(value)) {
    issues.push({ path, message: 'expected an object' });
    return;
  }
  if (value.enemyAutomaticDeath !== undefined)
    booleanValue(value.enemyAutomaticDeath, `${path}.enemyAutomaticDeath`, issues);
  nonNegativeSafeInteger(value.prepFrames, `${path}.prepFrames`, issues);
  positiveSafeInteger(value.durationFrames, `${path}.durationFrames`, issues);
  for (const field of HIT_OVERRIDE_FIELDS) {
    const overrides = value[field];
    if (overrides === undefined) continue;
    if (!isObject(overrides)) {
      issues.push({ path: `${path}.${field}`, message: 'expected an object' });
      continue;
    }
    for (const [key, mark] of Object.entries(overrides)) {
      const markPath = `${path}.${field}[${JSON.stringify(key)}]`;
      if (!isHitIdentity(key)) issues.push({ path: markPath, message: 'invalid hit identity' });
      if (field === 'hitWeaknessBreaks' && isObject(mark)) {
        if (typeof mark.stagger !== 'number' || !Number.isFinite(mark.stagger) || mark.stagger < 0)
          issues.push({
            path: `${markPath}.stagger`,
            message: 'expected a finite non-negative number',
          });
      } else booleanValue(mark, markPath, issues);
    }
  }
  new RecordFields(value, path, issues).validate(battleOptions);

  if (value.simulationRange !== undefined) {
    const rangePath = `${path}.simulationRange`;
    if (!isObject(value.simulationRange)) {
      issues.push({ path: rangePath, message: 'expected an object' });
    } else {
      for (const field of ['startFrame', 'endFrame'] as const) {
        const frame = value.simulationRange[field];
        if (frame === undefined) continue;
        const framePath = `${rangePath}.${field}`;
        nonNegativeSafeInteger(frame, framePath, issues);
        if (
          typeof frame === 'number' &&
          typeof value.durationFrames === 'number' &&
          frame > value.durationFrames
        ) {
          issues.push({ path: framePath, message: 'must not exceed battle duration' });
        }
      }
      if (
        typeof value.simulationRange.startFrame === 'number' &&
        typeof value.simulationRange.endFrame === 'number' &&
        value.simulationRange.endFrame < value.simulationRange.startFrame
      ) {
        issues.push({ path: `${rangePath}.endFrame`, message: 'must not precede startFrame' });
      }
    }
  }

  if (!isObject(value.resourceRules)) {
    issues.push({ path: `${path}.resourceRules`, message: 'expected an object' });
  } else {
    for (const field of ['maxSp', 'initialSp', 'spRecoveryPerSecond']) {
      finiteNumber(value.resourceRules[field], `${path}.resourceRules.${field}`, issues);
    }
    if (
      typeof value.resourceRules.maxSp === 'number' &&
      typeof value.resourceRules.initialSp === 'number' &&
      value.resourceRules.initialSp > value.resourceRules.maxSp
    ) {
      issues.push({
        path: `${path}.resourceRules.initialSp`,
        message: 'must not exceed maxSp',
      });
    }
  }
}

export const validateGlobalConfig = objectFields({
  effects: optional(
    listWithUniqueIds('effectId', 'duplicate global effect reference', { enabled: booleanValue }),
  ),
  customBuff: optional(validateScenarioBuff),
});

const mechanicParameters = dictionaryOf((value, path, out) => {
  if (typeof value !== 'boolean' && typeof value !== 'string' && !Number.isFinite(value))
    push(out, path, 'expected a boolean, finite number, or string');
}, 'any');
export const validateMechanics = objectFields({
  selections: listWithUniqueIds('id', 'duplicate mechanic selection id', {
    mechanicId: stringValue,
    enabled: booleanValue,
    parameters: mechanicParameters,
  }),
});
export const validateEditor = objectFields({
  trackHeightWeights(value, path, out) {
    if (!Array.isArray(value) || value.length !== 4)
      return push(out, path, 'expected exactly four weights');
    value.forEach((weight, index) => finiteNumber(weight, `${path}[${index}]`, out));
  },
  prepExpanded: booleanValue,
  initialUltimateEnergyPreset: optional(
    objectFields({
      mode: oneOf(['empty', 'full', 'custom'], 'expected empty, full, or custom'),
      customByTrackId: validateFiniteNumberRecord,
    }),
  ),
});
