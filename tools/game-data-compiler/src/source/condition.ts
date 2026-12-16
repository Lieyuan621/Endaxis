import { defineActionParser } from './actionParser.ts';
import { parseWeaponTypeMask } from './weaponType.ts';
import type { BuffFinishReason } from '../../../../packages/game-data-contract/src/conditions.ts';
import { readDirectionType } from './targetEnums.ts';
import {
  listOf,
  nativeActionName,
  readOptionalReferenceKey,
  requireArray,
  requireBoolean,
  requireActionRecord,
  requireExactFields,
  requireInteger,
  requireNonEmptyString,
  requireNumber,
  requireRecord,
  requireString,
} from './primitives.ts';
import { projectNativeDamageElement } from './damageElement.ts';
import { readBuffStackQuery, type BuffStackParameters } from './buffFindSettings.ts';
import { readTargetSource } from './targetEnums.ts';
import {
  readAtbObtainMethod,
  readAtbObtainType,
  readCompareType,
  readDamageDecorateMaskCheckType,
  readSkillType,
  readNormalSkillSubTypeFilter,
} from './nativeEnums.ts';
import {
  parseScalarSource,
  parseStringScalarSource,
  type BlackboardLevelValues,
  type ScalarSource,
} from './scalar.ts';
import {
  parseTagIdsSource,
  parseGameplayTagListSource,
  parseTagQuerySource,
  projectNativeTagQueryType,
  type TagQueryType,
} from './tagQuery.ts';
import { parseTargetReferenceSource, type TargetReferenceSource } from './target.ts';
import type {
  DamageElement,
  OperatorRole,
  PhysicalInflictionType,
} from '../../../../packages/game-data-contract/src/primitives.ts';
import { parseCheckCustomAbilityEventSource } from './customAbilityEventActions.ts';

interface ConditionIdentity {
  readonly sourceType: string;
}

export type AttackTypeMaskSource = string | number;

function parseAttackTypeMaskSource(value: unknown, path: string): AttackTypeMaskSource {
  return typeof value === 'number'
    ? requireInteger(value, path)
    : requireNonEmptyString(value, path);
}

function finishReasons<const T extends string>(names: Readonly<Record<string, T>>, label: string) {
  return listOf((value, path) => {
    const key = requireString(value, path);
    const reason = Object.hasOwn(names, key) ? names[key] : undefined;
    if (reason === undefined) throw new Error(`${path}: unknown ${label} '${key}'`);
    return reason;
  });
}

function readProfessionRoles(value: unknown, path: string): readonly OperatorRole[] {
  const roles = requireNonEmptyString(value, path)
    .split(',')
    .map(role => projectProfessionRole(role.trim(), path));
  if (new Set(roles).size !== roles.length)
    throw new Error(`${path}: duplicate profession category`);
  return roles;
}

function readDamageTypeMask(value: unknown, path: string): readonly string[] {
  const mask = requireNonEmptyString(value, path)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  if (!mask.length) throw new Error(`${path}: empty mask`);
  return mask;
}

function readDodgeDirection(value: unknown, path: string) {
  const direction = requireNonEmptyString(value, path);
  if (direction !== 'Forward' && direction !== 'Backward')
    throw new Error(`${path}: unsupported perfect-dodge direction ${direction}`);
  return direction;
}

const buffLayerFields = {
  comparison: ['compareType', requireNonEmptyString],
  value: ['num', parseScalarSource],
  outputKey: ['storeKey', readOptionalReferenceKey],
} as const;
const readStringValue = (value: unknown, path: string) => parseStringScalarSource(value, path);
const skillTypes = listOf(readSkillType);

/** 有固定动作字段的条件。只包含条件本身的槽位和多版本载荷在下方单独处理。 */
const conditionActions = {
  CheckDamageTransferredSource: defineActionParser('damageTransferredSource', {
    tagQuery: parseTagQuerySource,
    /** 匹配成功时保存部位目标；失败不清空原目标组。 */
    contextKey: readOptionalReferenceKey,
  }),
  CheckBuffFinishReason: defineActionParser('buffFinishReason', {
    reasons: [
      'reasonList',
      finishReasons<BuffFinishReason>(
        {
          LifeTime: 'lifetime',
          Ignite: 'ignite',
          Early: 'early',
          Dispelled: 'dispelled',
          Absorbed: 'absorbed',
          Other: 'other',
        },
        'Buff finish reason',
      ),
    ],
  }),
  CheckAbilityEntityFinishReason: defineActionParser('abilityEntityFinishReason', {
    reasons: [
      'reasonList',
      finishReasons(
        {
          Other: 'other',
          LifeTime: 'lifetime',
          StackEvicted: 'stackEvicted',
          SourceDied: 'sourceDied',
          TargetDied: 'targetDied',
          SoulMainBodyDied: 'soulMainBodyDied',
        },
        'finish reason',
      ),
    ],
  }),
  CheckProjectileInPerfectDodgeCd: defineActionParser('projectilePerfectDodgeCooldown', {
    isInCooldown: ['isInCd', requireBoolean],
  }),
  CheckProjectileIgnoreImmuneLevel: defineActionParser('projectileIgnoreImmuneLevel', {
    comparison: ['checkType', requireNonEmptyString],
    level: ['ignoreImmuneLevel', parseProjectileIgnoreImmuneLevel],
  }),
  CheckPerfectDodgeDirection: defineActionParser('perfectDodgeDirection', {
    direction: ['dirType', readDodgeDirection],
  }),
  CheckDamageIgnoreImmuneLevel: defineActionParser('damageIgnoreImmuneLevel', {
    comparison: ['checkType', requireNonEmptyString],
    level: ['ignoreImmuneLevel', requireInteger],
  }),
  CheckCustomAbilityEvent: parseCheckCustomAbilityEventSource,
  // 只读取移动输入，不写黑板。
  CheckHasMoveInput: defineActionParser('moveInput', {}),
  // 仅查询镜头是否空闲、选择跟随强度。
  CheckSkillCameraMotionFree: defineActionParser('skillCameraMotionFree', {
    editPrefabName: requireString,
    cameraAnimationKey: ['cameraAnimKey', requireNonEmptyString],
  }),
  CheckComboSkillCameraAlphaSetting: defineActionParser('comboCameraAlphaSetting', {
    desiredSetting: ['desiredAlphaSetting', requireNonEmptyString],
  }),
  CheckSquadInFight: defineActionParser('squadInFight', {
    inverted: ['invertCondition', requireBoolean],
  }),
  CheckDungeonCategory: defineActionParser('dungeonCategory', {
    needDetailedConfig: requireBoolean,
    dungeonCategories: ['dungeonCategoryList', listOf(requireNonEmptyString)],
    returnTrueWhenInList: requireBoolean,
  }),
  CompareString: defineActionParser('stringCompare', {
    left: ['valueA', readStringValue],
    right: ['valueB', readStringValue],
  }),
  CheckGlobalBuffStackNum: defineActionParser('globalBuffCount', {
    globalBuffId: ['buffId', requireString],
    comparison: ['compareType', readCompareType],
    value: parseScalarSource,
  }),
  CheckWeaponTypeCondition: defineActionParser('weaponType', {
    target: ['checkTarget', parseTargetReferenceSource],
    weaponTypes: parseWeaponTypeMask,
  }),
  CheckProfession: defineActionParser('profession', {
    target: ['checkTarget', parseTargetReferenceSource],
    roles: ['professionCategories', readProfessionRoles],
  }),
  CheckSkillGameplayTag: defineActionParser('skillGameplayTag', {
    queryType: ['checkType', projectNativeTagQueryType],
    tagIds: ['gameplayTagList', parseGameplayTagListSource],
  }),
  CheckSkillDamageType: defineActionParser('skillDamageType', {
    damageTypes: [
      'damageTypeList',
      listOf((value, path) => projectNativeDamageElement(requireString(value, path), path)),
    ],
  }),
  CheckSkillId: defineActionParser('skillId', {
    skillIds: ['skillIdList', listOf(readStringValue)],
  }),
  CheckSkillInterruptReason: defineActionParser('skillInterruptReason', {
    reasons: ['reasonList', listOf(requireNonEmptyString)],
  }),
  // 事件携带的来源技能类型，普通攻击还受三位类型掩码约束。
  CheckOriginSkillType: defineActionParser('originSkillType', {
    skillTypes: ['skillTypeList', skillTypes],
    attackTypeMask: parseAttackTypeMaskSource,
  }),
  CheckObtainAtbType: defineActionParser('obtainAtbType', {
    checkObtainType: requireBoolean,
    obtainTypes: ['obtainTypeList', listOf(readAtbObtainType)],
    checkObtainMethod: requireBoolean,
    obtainMethods: ['obtainMethodList', listOf(readAtbObtainMethod)],
  }),
  // parent 目标集合是否包含 child 集合中的全部目标。
  CheckTargetContains: defineActionParser('targetContains', {
    parent: ['parentTargetSettings', parseTargetReferenceSource],
    child: ['childTargetSettings', parseTargetReferenceSource],
  }),
  // 查询客户端相机视口，无黑板写回。
  CheckTargetInScreen: defineActionParser('targetInScreen', {
    target: ['targetSettings', parseTargetReferenceSource],
  }),
  CheckDamageTypeMask: defineActionParser('damageTypeMask', {
    damageTypes: ['damageTypeMask', readDamageTypeMask],
  }),
  CheckHasDamageSkillCastId: defineActionParser('damageSkillCastRecorded', {}),
  CheckDamageTag: defineActionParser('damageGameplayTag', {
    queryType: projectNativeTagQueryType,
    tagIds: ['tags', parseTagIdsSource],
  }),
  CheckConsumeBuffLayer: defineActionParser('consumeBuffLayer', buffLayerFields),
  CheckBuffEnhanceChangedLayer: defineActionParser('buffEnhanceLayer', buffLayerFields),
  CheckComboSkillPending: defineActionParser('comboSkillPending', {
    owner: parseTargetReferenceSource,
  }),
  CheckSkillCastId: defineActionParser('skillCastId', {}),
};

function hasConditionAction(type: string): type is keyof typeof conditionActions {
  return Object.hasOwn(conditionActions, type);
}
type ConditionAction = ReturnType<(typeof conditionActions)[keyof typeof conditionActions]>;

export type NativeConditionSource = ConditionIdentity &
  (
    | ConditionAction
    | { readonly kind: 'constant'; readonly value: boolean }
    | {
        /** AbilitySystem 被动条件；这里只保留比较结构，不在来源层读取或计算生命比例。 */
        readonly kind: 'currentHpRatio';
        readonly comparison: string;
        readonly value: ScalarSource;
      }
    | {
        readonly kind: 'floatCompare';
        readonly comparison: string;
        readonly left: ScalarSource;
        readonly right: ScalarSource;
      }
    | {
        readonly kind: 'mainOperator';
        readonly target: TargetReferenceSource;
      }
    | {
        readonly kind: 'distance';
        readonly source: TargetReferenceSource;
        readonly target: TargetReferenceSource;
        readonly distance: number;
        readonly lessThan: boolean;
        readonly includeTargetRadius: boolean;
        readonly containsHittableObject: boolean;
      }
    | {
        readonly kind: 'entityCount';
        readonly target?: TargetReferenceSource;
        readonly targetSource: string;
        readonly targetGroupKey: string;
        readonly minimumCount: number;
        readonly comparison: string;
        readonly containsHittableTarget: boolean;
        readonly excludeDeadEntity: boolean;
        readonly storeKey: string;
      }
    | BuffStackConditionSource
    | {
        readonly kind: 'entityTag';
        readonly target: TargetReferenceSource;
        readonly tagQueryType: TagQueryType;
        readonly tagIds: readonly number[];
      }
    | {
        readonly kind: 'timedMarker';
        readonly target: TargetReferenceSource;
        readonly markerId: string;
        readonly blackboardKey: string;
        readonly useBlackboardKey: boolean;
        readonly returnTrueIfNotExists: boolean;
      }
    | {
        readonly kind: 'health';
        readonly target: TargetReferenceSource;
        readonly comparison: string;
        readonly isRatio: boolean;
        readonly value: ScalarSource;
      }
    | { readonly kind: 'probability'; readonly value: ScalarSource }
    | {
        readonly kind: 'skillType';
        readonly checkTargetCurrentSkill?: boolean;
        readonly normalSkillSubTypeFilter?: 'Any' | 'Normal' | 'AdditionalNormalSkill';
        readonly skillOwner?: TargetReferenceSource;
        readonly mustBeforeExclusiveTime?: boolean;
        readonly skillTypes: readonly string[];
        readonly attackTypeMask?: AttackTypeMaskSource;
      }
    | {
        readonly kind: 'targetIdentity';
        readonly first: TargetReferenceSource;
        readonly second: TargetReferenceSource;
      }
    | {
        readonly kind: 'objectTypeMatch';
        readonly target: TargetReferenceSource;
        readonly objectTypeMask: string | number;
      }
    | { readonly kind: 'damageType'; readonly damageType: DamageElement }
    | {
        readonly kind: 'inflictionType';
        readonly elements: readonly string[];
        readonly savedKey: string;
      }
    | {
        /** 物理异常事件上下文的 0..3 类型位集；非空 savedKey 尚未进入运行投影。 */
        readonly kind: 'physicalInflictionType';
        readonly types: readonly PhysicalInflictionType[];
        readonly savedKey: string;
      }
    | {
        readonly kind: 'deckAttributeCompare';
        readonly target: TargetReferenceSource;
        readonly leftAttribute: string;
        readonly leftValue: ScalarSource;
        readonly comparison: string;
        readonly rightAttribute: string;
        readonly rightValue: ScalarSource;
      }
    | {
        readonly kind: 'abilityEntityDuration';
        readonly target: TargetReferenceSource;
        readonly comparison: string;
        readonly value: ScalarSource;
        readonly saveCurrentDuration: boolean;
        readonly outputKey: string;
      }
    | {
        readonly kind: 'damageDecorateMask';
        readonly checkType: string;
        readonly mask: number;
      }
    | {
        readonly kind: 'healTag';
        readonly queryType: TagQueryType;
        readonly tagIds: readonly number[];
      }
    | {
        readonly kind: 'overHeal';
        readonly overHealKey: string;
        readonly finalHealKey: string;
        readonly realHealKey: string;
      }
    | {
        readonly kind: 'contextBuff';
        readonly matcher:
          | {
              readonly kind: 'id';
              readonly buffIds: readonly (
                | { readonly kind: 'constant'; readonly value: string }
                | { readonly kind: 'blackboard'; readonly key: string }
              )[];
            }
          | {
              readonly kind: 'tag';
              readonly queryType: TagQueryType;
              readonly buffTagIds: readonly number[];
            };
        readonly buffIdOutputKey?: string;
      }
    | {
        readonly kind: 'globalCooldown';
        readonly target: TargetReferenceSource;
        readonly buffId: string;
      }
    | { readonly kind: 'skillHasHit' }
    | {
        readonly kind: 'enemyRank';
        readonly target: TargetReferenceSource;
        readonly rankMask: number;
      }
    | {
        readonly kind: 'superArmor';
        readonly target: TargetReferenceSource;
        readonly comparison: string;
        readonly value: ScalarSource;
      }
    | {
        readonly kind: 'twoDirectionAngle';
        readonly dir1Source: TargetReferenceSource;
        readonly dir1Target: TargetReferenceSource;
        readonly dir1DirectionType: ReturnType<typeof readDirectionType>;
        readonly dir2Source: TargetReferenceSource;
        readonly dir2Target: TargetReferenceSource;
        readonly dir2DirectionType: ReturnType<typeof readDirectionType>;
        readonly comparison: string;
        readonly value: ScalarSource;
      }
    | {
        readonly kind: 'targetAngle';
        readonly origin: TargetReferenceSource;
        readonly target: TargetReferenceSource;
        readonly angleType: string;
        readonly angle: ScalarSource;
      }
    | {
        readonly kind: 'poise';
        readonly target: TargetReferenceSource;
        readonly returnValueIfMissing: boolean;
        readonly comparison: string;
        readonly value: ScalarSource;
      }
  );

export interface BuffStackConditionSource extends BuffStackParameters {
  readonly kind: 'buffStack';
  readonly target: TargetReferenceSource;
  readonly buffCheckType: string;
  readonly comparison: string;
  readonly value: ScalarSource;
}

/**
 * 解析一个原生条件叶子。该函数不产生 `supported` 判断，也不执行单敌人场景折叠。
 * 尚未迁移的条件会携带原生类型和字段路径明确失败。
 */
export function parseConditionLeafSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
): NativeConditionSource {
  const condition = requireRecord(value, path);
  const sourceType = typeof condition.$type === 'string' ? nativeActionName(condition.$type) : '';
  if (sourceType === 'CheckCurHpRatio') {
    requireExactFields(condition, new Set(['$type', 'compareType', 'value']), path);
    return {
      kind: 'currentHpRatio',
      sourceType,
      comparison: readCompareType(condition.compareType, `${path}.compareType`),
      value: parseScalarSource(condition.value, `${path}.value`, inheritedBlackboard),
    };
  }
  const result = tryParseConditionActionSource(sourceType, condition, path, inheritedBlackboard);
  if (result) return result;
  throw new Error(`${path}: condition parser has not migrated ${JSON.stringify(sourceType)}`);
}

/** 动作序列与被动条件共用这里的解析规则。未识别的动作由调用方按读取范围处理。 */
export function tryParseConditionActionSource(
  sourceType: string,
  condition: Record<string, unknown>,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
): NativeConditionSource | null {
  if (hasConditionAction(sourceType)) {
    const read = conditionActions[sourceType];
    return { sourceType, ...read(condition, path, inheritedBlackboard) };
  }
  switch (sourceType) {
    case 'ReturnFalseAction':
      requireActionRecord(condition, [], path);
      return { kind: 'constant', sourceType, value: false };
    case 'CompareFloat':
      return {
        kind: 'floatCompare',
        sourceType,
        comparison: readCompareType(condition.compare, `${path}.compare`),
        left: parseScalarSource(condition.valueA, `${path}.valueA`, inheritedBlackboard),
        right: parseScalarSource(condition.valueB, `${path}.valueB`, inheritedBlackboard),
      };
    case 'CheckMainCharacterCondition':
      return parseMainOperator(condition, path, sourceType);
    case 'CheckDistanceCondition':
      return {
        kind: 'distance',
        sourceType,
        source: parseTargetReferenceSource(condition.source, `${path}.source`),
        target: parseTargetReferenceSource(condition.target, `${path}.target`),
        distance: requireNumber(condition.distance, `${path}.distance`),
        lessThan: requireBoolean(condition.lessThan, `${path}.lessThan`),
        includeTargetRadius: requireBoolean(
          condition.includeTargetRadius,
          `${path}.includeTargetRadius`,
        ),
        containsHittableObject: requireBoolean(
          condition.containsHittableObj,
          `${path}.containsHittableObj`,
        ),
      };
    case 'CheckEntityNum':
      return parseEntityCount(condition, path, sourceType);
    case 'CheckBuffStackNum':
    case 'CheckBuffStackNumAdvanced':
    case 'CheckBuffStackNumByTag': {
      const { checkType, ...query } = readBuffStackQuery(condition, path, sourceType);
      return {
        kind: 'buffStack',
        sourceType,
        target: parseTargetReferenceSource(condition.checkTarget, `${path}.checkTarget`),
        buffCheckType: checkType,
        ...query,
        comparison: readCompareType(condition.compareType, `${path}.compareType`),
        value: parseScalarSource(condition.value, `${path}.value`, inheritedBlackboard),
      };
    }
    case 'CheckTagMatch':
    // CheckPartTagMatch 直接检查句柄指向的实体；保留 sourceType，不能在来源层
    // 将其改成主体查询；投影用 checkPartTags 区分普通标签查询的部位转发。
    case 'CheckPartTagMatch':
      return parseEntityTag(condition, path, sourceType);
    case 'CheckTimedMarkerCondition':
      return parseTimedMarker(condition, path, sourceType);
    case 'CheckHp':
      return parseHealth(condition, path, sourceType, inheritedBlackboard);
    case 'Probablity':
      return {
        kind: 'probability',
        sourceType,
        value: parseScalarSource(condition.prob, `${path}.prob`, inheritedBlackboard),
      };
    case 'CheckSkillType':
      requireActionRecord(
        condition,
        [
          'checkTargetCurSkill',
          ...('normalSkillSubTypeFilter' in condition ? ['normalSkillSubTypeFilter'] : []),
          'skillOwner',
          'mustBeforeExclusiveTime',
          'skillTypeList',
          'attackTypeMask',
        ],
        path,
      );
      return {
        kind: 'skillType',
        sourceType,
        checkTargetCurrentSkill: requireBoolean(
          condition.checkTargetCurSkill,
          `${path}.checkTargetCurSkill`,
        ),
        ...('normalSkillSubTypeFilter' in condition
          ? {
              normalSkillSubTypeFilter: readNormalSkillSubTypeFilter(
                condition.normalSkillSubTypeFilter,
                `${path}.normalSkillSubTypeFilter`,
              ),
            }
          : {}),
        skillOwner: parseTargetReferenceSource(condition.skillOwner, `${path}.skillOwner`),
        mustBeforeExclusiveTime: requireBoolean(
          condition.mustBeforeExclusiveTime,
          `${path}.mustBeforeExclusiveTime`,
        ),
        skillTypes: skillTypes(condition.skillTypeList, `${path}.skillTypeList`),
        attackTypeMask: parseAttackTypeMaskSource(
          condition.attackTypeMask,
          `${path}.attackTypeMask`,
        ),
      };
    case 'CheckTargetsEqual':
      return {
        kind: 'targetIdentity',
        sourceType,
        first: parseTargetReferenceSource(
          condition.firstTargetSettings,
          `${path}.firstTargetSettings`,
        ),
        second: parseTargetReferenceSource(
          condition.secondTargetSettings,
          `${path}.secondTargetSettings`,
        ),
      };
    case 'CheckObjectTypeMatch': {
      // 部位按所属本体类型判定时需要保留部位归属，当前来源中的干员连携未启用该选项。
      if ('treatPartAsOriginalType' in condition && condition.treatPartAsOriginalType !== false) {
        throw new Error(
          `${path}.treatPartAsOriginalType: body-part type resolution is not supported`,
        );
      }
      const mask = condition.objectTypeMask;
      if ((typeof mask !== 'string' && typeof mask !== 'number') || typeof mask === 'boolean') {
        throw new Error(`${path}.objectTypeMask: expected flags`);
      }
      return {
        kind: 'objectTypeMatch',
        sourceType,
        target: parseTargetReferenceSource(condition.target, `${path}.target`),
        objectTypeMask: mask,
      };
    }
    case 'CheckDamageType':
      return parseDamageType(condition, path, sourceType);
    case 'CheckSpellInflictionType':
      return parseInflictionType(condition, path, sourceType);
    case 'CheckPhysicalInflictionType':
      return {
        kind: 'physicalInflictionType',
        sourceType,
        types: parsePhysicalInflictionMask(condition.mask, `${path}.mask`),
        savedKey: readOptionalReferenceKey(condition.savedKey, `${path}.savedKey`),
      };
    case 'CompareDeckAttr':
      return parseDeckAttribute(condition, path, sourceType, inheritedBlackboard);
    case 'CheckAbilityEntityCurDuration':
      return {
        kind: 'abilityEntityDuration',
        sourceType,
        target: parseTargetReferenceSource(condition.abilityEntity, `${path}.abilityEntity`),
        comparison: requireNonEmptyString(condition.compareType, `${path}.compareType`),
        value: parseScalarSource(condition.value, `${path}.value`, inheritedBlackboard),
        saveCurrentDuration: requireBoolean(condition.saveCurDuration, `${path}.saveCurDuration`),
        outputKey: requireString(condition.bbKey, `${path}.bbKey`),
      };
    case 'CheckDamageDecorateMask':
      return {
        kind: 'damageDecorateMask',
        sourceType,
        checkType: readDamageDecorateMaskCheckType(condition.checkType, `${path}.checkType`),
        mask: requireInteger(condition.mask, `${path}.mask`),
      };
    case 'CheckHealTag': {
      const query = parseTagQuerySource(condition.query, `${path}.query`);
      return { kind: 'healTag', sourceType, queryType: query.queryType, tagIds: query.tagIds };
    }
    case 'CheckOverHeal':
      return {
        kind: 'overHeal',
        sourceType,
        overHealKey: requireString(condition.overHealKey, `${path}.overHealKey`),
        finalHealKey: requireString(condition.finalHealKey, `${path}.finalHealKey`),
        realHealKey: requireString(condition.realHealKey, `${path}.realHealKey`),
      };
    case 'CheckBuffIdInContext':
    case 'CheckBuffIdInContextAdvanced':
      return parseContextBuff(condition, path, sourceType);
    case 'CheckGlobalCDTimerAction': {
      return {
        kind: 'globalCooldown',
        sourceType,
        target: parseTargetReferenceSource(condition.target, `${path}.target`),
        buffId: requireNonEmptyString(condition.buffId, `${path}.buffId`),
      };
    }
    case 'CheckSkillHasHit':
      return { kind: 'skillHasHit', sourceType };
    case 'CheckEnemyRank':
      return {
        kind: 'enemyRank',
        sourceType,
        target: parseTargetReferenceSource(condition.target, `${path}.target`),
        rankMask: parseEnemyRankMask(condition.enemyRankSet, `${path}.enemyRankSet`),
      };
    case 'CheckSuperArmor':
      return {
        kind: 'superArmor',
        sourceType,
        target: parseTargetReferenceSource(condition.checkTarget, `${path}.checkTarget`),
        comparison: requireNonEmptyString(condition.compareType, `${path}.compareType`),
        value: parseScalarSource(condition.value, `${path}.value`, inheritedBlackboard),
      };
    case 'CheckTwoDirectionAngle':
      return parseTwoDirectionAngle(condition, path, sourceType, inheritedBlackboard);
    case 'CheckTargetAngle':
      return {
        kind: 'targetAngle',
        sourceType,
        origin: parseTargetReferenceSource(condition.origin, `${path}.origin`),
        target: parseTargetReferenceSource(condition.target, `${path}.target`),
        angleType: requireNonEmptyString(condition.angleType, `${path}.angleType`),
        angle: parseScalarSource(condition.angle, `${path}.angle`, inheritedBlackboard),
      };
    case 'CheckPoiseValue':
      return {
        kind: 'poise',
        sourceType,
        target: parseTargetReferenceSource(condition.poiseOwner, `${path}.poiseOwner`),
        returnValueIfMissing: requireBoolean(
          condition.returnValueIfDontHavePoise,
          `${path}.returnValueIfDontHavePoise`,
        ),
        comparison: requireNonEmptyString(condition.compare, `${path}.compare`),
        value: parseScalarSource(condition.value, `${path}.value`, inheritedBlackboard),
      };
    default:
      return null;
  }
}

/** 原生 ProjectileIgnoreImmuneLevel 的三个顺序枚举值。 */
function parseProjectileIgnoreImmuneLevel(value: unknown, path: string): number {
  if (typeof value === 'number') return requireInteger(value, path);
  const name = requireNonEmptyString(value, path);
  const level = {
    Default: 0,
    IgnorePerfectDodgeListener: 1,
    IgnoreDashImmune: 2,
  }[name];
  if (level === undefined) throw new Error(`${path}: unsupported projectile immune level ${name}`);
  return level;
}

function projectProfessionRole(value: string, path: string): OperatorRole {
  const roles: Readonly<Record<string, OperatorRole>> = {
    Guard: 'guard',
    Caster: 'caster',
    Defender: 'defender',
    Vanguard: 'vanguard',
    Supporter: 'supporter',
    Assault: 'striker',
  };
  const role = roles[value];
  if (role === undefined) throw new Error(`${path}: unknown ProfessionCategory '${value}'`);
  return role;
}

function parsePhysicalInflictionMask(
  value: unknown,
  path: string,
): readonly PhysicalInflictionType[] {
  const names = requireNonEmptyString(value, path)
    .split(',')
    .map(item => item.trim());
  const mapping = {
    Airborne: 'airborne',
    KnockDown: 'knockDown',
    Fracture: 'fracture',
    Crush: 'crush',
  } as const satisfies Readonly<Record<string, PhysicalInflictionType>>;
  return names.map(name => {
    const type = mapping[name as keyof typeof mapping];
    if (type === undefined) throw new Error(`${path}: unknown physical infliction flag '${name}'`);
    return type;
  });
}

function parseMainOperator(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
): NativeConditionSource {
  return {
    kind: 'mainOperator',
    sourceType,
    target: parseTargetReferenceSource(condition.checkTarget, `${path}.checkTarget`),
  };
}

function parseEntityCount(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
): NativeConditionSource {
  const target = requireRecord(condition.checkTarget, `${path}.checkTarget`);
  const parsedTarget =
    'selectorOwner' in target
      ? parseTargetReferenceSource(condition.checkTarget, `${path}.checkTarget`)
      : undefined;
  return {
    kind: 'entityCount',
    sourceType,
    ...(parsedTarget === undefined ? {} : { target: parsedTarget }),
    targetSource: readTargetSource(target.targetSource, `${path}.checkTarget.targetSource`),
    targetGroupKey: readOptionalReferenceKey(
      target.targetGroupKey,
      `${path}.checkTarget.targetGroupKey`,
    ),
    minimumCount: requireInteger(condition.minNum, `${path}.minNum`),
    comparison: readCompareType(condition.compareType, `${path}.compareType`),
    containsHittableTarget: requireBoolean(
      condition.containsHittableTarget,
      `${path}.containsHittableTarget`,
    ),
    excludeDeadEntity: requireBoolean(condition.excludeDeadEntity, `${path}.excludeDeadEntity`),
    storeKey: readOptionalReferenceKey(condition.storeKey, `${path}.storeKey`),
  };
}

function parseEntityTag(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
): NativeConditionSource {
  const target = requireRecord(condition.checkTarget, `${path}.checkTarget`);
  const query = parseTagQuerySource(condition.query, `${path}.query`);
  return {
    kind: 'entityTag',
    sourceType,
    target: parseTargetReferenceSource(target, `${path}.checkTarget`),
    tagQueryType: query.queryType,
    tagIds: query.tagIds,
  };
}

function parseTimedMarker(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
): NativeConditionSource {
  return {
    kind: 'timedMarker',
    sourceType,
    target: parseTargetReferenceSource(condition.checkTarget, `${path}.checkTarget`),
    markerId: requireString(condition.id, `${path}.id`),
    blackboardKey:
      condition.useBlackboardKey === false && condition.blackboardKey === null
        ? ''
        : requireString(condition.blackboardKey, `${path}.blackboardKey`),
    useBlackboardKey: requireBoolean(condition.useBlackboardKey, `${path}.useBlackboardKey`),
    returnTrueIfNotExists: requireBoolean(
      condition.returnTrueIfNotExists,
      `${path}.returnTrueIfNotExists`,
    ),
  };
}

function parseHealth(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
  inheritedBlackboard: BlackboardLevelValues,
): NativeConditionSource {
  return {
    kind: 'health',
    sourceType,
    target: parseTargetReferenceSource(condition.hpOwner, `${path}.hpOwner`),
    comparison: requireNonEmptyString(condition.compare, `${path}.compare`),
    isRatio: requireBoolean(condition.isRatio, `${path}.isRatio`),
    value: parseScalarSource(condition.value, `${path}.value`, inheritedBlackboard),
  };
}

function parseDamageType(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
): NativeConditionSource {
  const nativeType = requireNonEmptyString(condition.damageType, `${path}.damageType`);
  const damageType = projectNativeDamageElement(nativeType, `${path}.damageType`);
  return { kind: 'damageType', sourceType, damageType };
}

function parseInflictionType(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
): NativeConditionSource {
  // 同版本 CheckSpellInflictionEnum 位集；0 合法，All=15。MemoryPack 为数字，JSON 可命名。
  const mask = condition.mask;
  const numeric =
    typeof mask === 'number'
      ? mask
      : typeof mask === 'string' && /^\d+$/.test(mask.trim())
        ? Number(mask)
        : null;
  const names = ['Fire', 'Pulse', 'Cryst', 'Natural'];
  if (numeric !== null && (!Number.isInteger(numeric) || numeric < 0 || numeric > 15))
    throw new Error(`${path}.mask: unsupported value ${JSON.stringify(mask)}`);
  const nativeElements =
    numeric === null
      ? requireNonEmptyString(mask, `${path}.mask`)
          .split(',')
          .map(item => item.trim())
          .flatMap(item => (item === 'All' ? names : [item]))
      : names.filter((_, index) => (numeric & (1 << index)) !== 0);
  const elements = [
    ...new Set(nativeElements.map(item => projectNativeDamageElement(item, `${path}.mask`))),
  ];
  if (elements.includes('physical')) {
    throw new Error(`${path}.mask: unsupported value ${JSON.stringify(condition.mask)}`);
  }
  return {
    kind: 'inflictionType',
    sourceType,
    elements: elements as string[],
    savedKey: readOptionalReferenceKey(condition.savedKey, `${path}.savedKey`),
  };
}

function parseDeckAttribute(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
  inheritedBlackboard: BlackboardLevelValues,
): NativeConditionSource {
  const target = parseTargetReferenceSource(condition.target, `${path}.target`);
  return {
    kind: 'deckAttributeCompare',
    sourceType,
    target,
    leftAttribute: requireNonEmptyString(condition.lhsType, `${path}.lhsType`),
    leftValue: parseScalarSource(condition.lhsValue, `${path}.lhsValue`, inheritedBlackboard),
    comparison: requireNonEmptyString(condition.compare, `${path}.compare`),
    rightAttribute: requireNonEmptyString(condition.rhsType, `${path}.rhsType`),
    rightValue: parseScalarSource(condition.rhsValue, `${path}.rhsValue`, inheritedBlackboard),
  };
}

function parseContextBuff(
  condition: Record<string, unknown>,
  path: string,
  sourceType: 'CheckBuffIdInContext' | 'CheckBuffIdInContextAdvanced',
): NativeConditionSource {
  const advanced = sourceType === 'CheckBuffIdInContextAdvanced';
  if (advanced)
    requireActionRecord(condition, ['checkType', 'buffIdList', 'query', 'blackboardKey'], path);
  const checkType = requireNonEmptyString(condition.checkType, `${path}.checkType`);
  const ids = requireArray(condition.buffIdList, `${path}.buffIdList`);
  const output = readOptionalReferenceKey(condition.blackboardKey, `${path}.blackboardKey`);
  if (checkType !== 'Id' && checkType !== 'Tag')
    throw new Error(`${path}.checkType: unsupported value ${JSON.stringify(checkType)}`);
  // Tag 分支也校验列表，但允许普通 BuffId 的空占位。
  const buffIds = ids.map((raw, index) => {
    const field = `${path}.buffIdList[${index}]`;
    const item = requireRecord(raw, field);
    if (!advanced) {
      const read = checkType === 'Id' ? requireNonEmptyString : requireString;
      return { kind: 'constant' as const, value: read(item.buffId, `${field}.buffId`) };
    }
    requireExactFields(item, new Set(['useBlackboardKey', 'value', 'blackboardKey']), field);
    const useKey = requireBoolean(item.useBlackboardKey, `${field}.useBlackboardKey`);
    const value = requireString(item.value, `${field}.value`);
    const key = requireString(item.blackboardKey, `${field}.blackboardKey`);
    return useKey
      ? { kind: 'blackboard' as const, key: requireNonEmptyString(key, `${field}.blackboardKey`) }
      : { kind: 'constant' as const, value };
  });
  const result = {
    kind: 'contextBuff' as const,
    sourceType,
    ...(output ? { buffIdOutputKey: output } : {}),
  };
  if (checkType === 'Id') return { ...result, matcher: { kind: 'id', buffIds } };
  const { queryType, tagIds } = parseTagQuerySource(condition.query, `${path}.query`);
  return { ...result, matcher: { kind: 'tag', queryType, buffTagIds: tagIds } };
}

function parseEnemyRankMask(value: unknown, path: string): number {
  let result: number;
  if (typeof value === 'number' && Number.isInteger(value)) result = value;
  else if (typeof value === 'string') {
    const bits: Readonly<Record<string, number>> = { Mob: 1, Elite: 2, Boss: 4 };
    const names = value.split(',').map(item => item.trim());
    if (names.length === 0 || names.some(name => !name) || new Set(names).size !== names.length) {
      throw new Error(`${path}: invalid EnemyRankSet names`);
    }
    if (names.some(name => bits[name] === undefined)) {
      throw new Error(`${path}: unknown EnemyRankSet name`);
    }
    result = names.reduce((sum, name) => sum + bits[name]!, 0);
  } else throw new Error(`${path}: expected EnemyRankSet flags`);
  if (result < 0 || (result & ~0b111) !== 0) throw new Error(`${path}: unknown EnemyRankSet bits`);
  return result;
}

function parseTwoDirectionAngle(
  condition: Record<string, unknown>,
  path: string,
  sourceType: string,
  inheritedBlackboard: BlackboardLevelValues,
): NativeConditionSource {
  return {
    kind: 'twoDirectionAngle',
    sourceType,
    dir1Source: parseTargetReferenceSource(condition.dir1Source, `${path}.dir1Source`),
    dir1Target: parseTargetReferenceSource(condition.dir1Target, `${path}.dir1Target`),
    dir1DirectionType: readDirectionType(condition.dir1DirectionType, `${path}.dir1DirectionType`),
    dir2Source: parseTargetReferenceSource(condition.dir2Source, `${path}.dir2Source`),
    dir2Target: parseTargetReferenceSource(condition.dir2Target, `${path}.dir2Target`),
    dir2DirectionType: readDirectionType(condition.dir2DirectionType, `${path}.dir2DirectionType`),
    comparison: requireNonEmptyString(condition.compareType, `${path}.compareType`),
    value: parseScalarSource(condition.value, `${path}.value`, inheritedBlackboard),
  };
}
