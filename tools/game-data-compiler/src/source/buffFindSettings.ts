import {
  requireArray,
  requireBoolean,
  requireNonEmptyString,
  type SourceRecord,
  requireExactFields,
  requireNativeEnum,
  requireRecord,
  readOptionalReferenceKey,
} from './primitives.ts';
import { parseTagQuerySource, type TagQuerySource, type TagQueryType } from './tagQuery.ts';

// 原生 BuffFindSettings.CheckType，不是所有名为 checkType 的字段。
const CHECK_TYPES = new Map([
  [0, 'Id'],
  [1, 'Tag'],
  [2, 'Environment'],
  [3, 'Context'],
] as const);
const STACK_NUM_TYPES = new Map([
  [0, 'BuffCount'],
  [1, 'BuffIdCount'],
] as const);

/** 原生 BuffStackNumType，与 Buff 查询配套但不是 CheckType 枚举。 */
export function readBuffStackNumType(value: unknown, path: string) {
  return requireNativeEnum(value, STACK_NUM_TYPES, path);
}

export interface BuffFindSettingsSource {
  readonly checkType: string;
  /** 原数组空占位也保留；具体查询消费规则不在编码适配时改变。 */
  readonly buffIds: readonly string[];
  readonly tagQuery: TagQuerySource;
}

export function readBuffFindCheckType(value: unknown, path: string) {
  return requireNativeEnum(value, CHECK_TYPES, path);
}

export function parseBuffFindSettingsSource(value: unknown, path: string): BuffFindSettingsSource {
  const settings = requireRecord(value, path);
  requireExactFields(settings, new Set(['checkType', 'buffIdList', 'tagQuery']), path);
  return {
    checkType: readBuffFindCheckType(settings.checkType, `${path}.checkType`),
    buffIds: requireArray(settings.buffIdList, `${path}.buffIdList`).map((item, index) =>
      readOptionalReferenceKey(item, `${path}.buffIdList[${index}]`),
    ),
    tagQuery: parseTagQuerySource(settings.tagQuery, `${path}.tagQuery`),
  };
}

export interface BuffStackParameters {
  readonly buffIds: readonly string[];
  readonly tagQueryType: TagQueryType;
  readonly buffTagIds: readonly number[];
  readonly countType: string;
  readonly limitSkillCastId: boolean;
}

export function parseBuffFindSettings(
  value: unknown,
  path: string,
): {
  readonly checkType: string;
  readonly buffIds: readonly string[];
  readonly tagQueryType: TagQueryType;
  readonly buffTagIds: readonly number[];
} {
  const settings = parseBuffFindSettingsSource(value, path);
  return {
    checkType: settings.checkType,
    buffIds: settings.buffIds.filter(Boolean),
    tagQueryType: settings.tagQuery.queryType,
    buffTagIds: settings.tagQuery.tagIds,
  };
}

/** 层数比较和黑板写入共享查询字段。仅 Advanced 支持按本次技能施放筛选。 */
export function readBuffStackQuery(
  record: SourceRecord,
  path: string,
  sourceType:
    | 'CheckBuffStackNum'
    | 'CheckBuffStackNumByTag'
    | 'CheckBuffStackNumAdvanced'
    | 'SaveBuffStackNum'
    | 'SaveBuffStackNumByTag'
    | 'SaveBuffStackNumAdvanced',
): BuffStackParameters & { readonly checkType: string } {
  if (sourceType === 'CheckBuffStackNum' || sourceType === 'SaveBuffStackNum') {
    const buff = requireRecord(record.buffId, `${path}.buffId`);
    if (sourceType === 'SaveBuffStackNum')
      requireExactFields(buff, new Set(['buffId']), `${path}.buffId`);
    return {
      checkType: 'Id',
      buffIds: [requireNonEmptyString(buff.buffId, `${path}.buffId.buffId`)],
      tagQueryType: 'hasAny',
      buffTagIds: [],
      countType: 'BuffCount',
      limitSkillCastId: false,
    };
  }
  if (sourceType === 'CheckBuffStackNumByTag' || sourceType === 'SaveBuffStackNumByTag') {
    const query = parseTagQuerySource(record.tagQuery, `${path}.tagQuery`);
    return {
      checkType: 'Tag',
      buffIds: [],
      tagQueryType: query.queryType,
      buffTagIds: query.tagIds,
      countType: readBuffStackNumType(record.buffStackNumType, `${path}.buffStackNumType`),
      limitSkillCastId: false,
    };
  }
  return {
    ...parseBuffFindSettings(record.buffSettings, `${path}.buffSettings`),
    countType: readBuffStackNumType(record.buffStackNumType, `${path}.buffStackNumType`),
    limitSkillCastId: requireBoolean(record.limitSkillCastId, `${path}.limitSkillCastId`),
  };
}
