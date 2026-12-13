import { defineActionParser } from './actionParser.ts';
import { parseBuffFindSettings } from './condition.ts';
import { parseBuffFindSettingsSource } from './buffActions.ts';
import { readBuffStackNumType } from './buffFindSettings.ts';
import {
  nativeActionName,
  requireActionRecord,
  requireExactFields,
  requireBoolean,
  requireNonEmptyString,
  requireRecord,
  requireString,
} from './primitives.ts';
import { parseTargetReferenceSource, type TargetReferenceSource } from './target.ts';
import { parseTagQuerySource, type TagQueryType } from './tagQuery.ts';
import { parseScalarSource } from './scalar.ts';

/** SaveBuffStackNumAdvanced 的完整查询事实；运行投影只开放已证明的目标和计数类型。 */
export interface BuffStackReadActionSource {
  readonly kind: 'buffStackRead';
  readonly sourceType:
    'SaveBuffStackNum' | 'SaveBuffStackNumAdvanced' | 'SaveBuffStackNumByTag' | 'StoreBuffCount';
  readonly target: TargetReferenceSource;
  readonly checkType: string;
  readonly buffIds: readonly string[];
  readonly tagQueryType: TagQueryType;
  readonly buffTagIds: readonly number[];
  readonly countType: string;
  readonly limitSkillCastId: boolean;
  readonly outputKey: string;
}

/**
 * 1.4.4 的简单 SaveBuffStackNum 是单 ID 的增强层数读取。其唯一生产样本与
 * 原生适配复用 Advanced 的 Id + BuffCount 语义。
 */
export function parseSimpleBuffStackReadActionSource(
  value: unknown,
  path: string,
): BuffStackReadActionSource {
  const action = requireActionRecord(value, ['checkTarget', 'buffId', 'key'], path);
  const sourceType = nativeActionName(requireNonEmptyString(action.$type, `${path}.$type`));
  if (sourceType !== 'SaveBuffStackNum')
    throw new Error(`${path}.$type: expected SaveBuffStackNum`);
  const buffId = requireRecord(action.buffId, `${path}.buffId`);
  requireExactFields(buffId, new Set(['buffId']), `${path}.buffId`);
  return {
    kind: 'buffStackRead',
    sourceType,
    target: parseTargetReferenceSource(action.checkTarget, `${path}.checkTarget`),
    checkType: 'Id',
    buffIds: [requireNonEmptyString(buffId.buffId, `${path}.buffId.buffId`)],
    tagQueryType: 'hasAny',
    buffTagIds: [],
    countType: 'BuffCount',
    limitSkillCastId: false,
    outputKey: requireNonEmptyString(action.key, `${path}.key`),
  };
}

/** StoreBuffCount：当前 Buff 或目标上指定 ID 的累计 enhanceCnt。 */
export function parseStoreBuffCountActionSource(
  value: unknown,
  path: string,
): BuffStackReadActionSource {
  const action = requireActionRecord(
    value,
    ['useCurrentBuff', 'buffOwners', 'buffId', 'blackboardKey'],
    path,
  );
  const useCurrentBuff = requireBoolean(action.useCurrentBuff, `${path}.useCurrentBuff`);
  const buffId = requireString(action.buffId, `${path}.buffId`);
  if (useCurrentBuff ? buffId !== '' : buffId === '')
    throw new Error(`${path}.buffId: does not match useCurrentBuff`);
  return {
    kind: 'buffStackRead',
    sourceType: 'StoreBuffCount',
    target: parseTargetReferenceSource(action.buffOwners, `${path}.buffOwners`),
    checkType: useCurrentBuff ? 'Environment' : 'Id',
    buffIds: useCurrentBuff ? [] : [buffId],
    tagQueryType: 'hasAny',
    buffTagIds: [],
    countType: 'BuffCount',
    limitSkillCastId: false,
    outputKey: requireNonEmptyString(action.blackboardKey, `${path}.blackboardKey`),
  };
}

export interface BuffBlackboardReadActionSource {
  readonly kind: 'buffBlackboardRead';
  readonly target: TargetReferenceSource;
  readonly settings: ReturnType<typeof parseBuffFindSettingsSource>;
  readonly desiredKey: string;
  readonly outputKey: string;
}

/** SaveBuffLifeTime 的已恢复 Environment 查询；结果是当前有限时长 Buff 的剩余秒数。 */
export type BuffLifeTimeReadActionSource = ReturnType<typeof parseBuffLifeTimeReadActionSource>;

export type BuffDurationMutationActionSource = ReturnType<
  typeof parseBuffDurationMutationActionSource
>;

export const parseBuffDurationMutationActionSource = defineActionParser('buffDurationMutation', {
  target: ['targetSettings', parseTargetReferenceSource],
  settings: ['buffSettings', parseBuffFindSettingsSource],
  operation: ['operationType', requireNonEmptyString],
  value: parseScalarSource,
  isFinishedEarly: requireBoolean,
});

export const parseBuffLifeTimeReadActionSource = defineActionParser('buffLifeTimeRead', {
  owner: ['buffOwner', parseTargetReferenceSource],
  settings: ['buffSettings', parseBuffFindSettingsSource],
  outputKey: ['key', requireNonEmptyString],
});

export function parseBuffBlackboardReadActionSource(
  value: unknown,
  path: string,
): BuffBlackboardReadActionSource {
  const action = requireRecord(value, path);
  const byId =
    nativeActionName(requireNonEmptyString(action.$type, `${path}.$type`)) ===
    'GetTargetBuffBBAction';
  requireActionRecord(
    action,
    ['targetSettings', byId ? 'buffId' : 'buffSettings', 'desiredKey', 'blackboardKey'],
    path,
  );
  return {
    kind: 'buffBlackboardRead',
    target: parseTargetReferenceSource(action.targetSettings, `${path}.targetSettings`),
    settings: byId
      ? {
          checkType: 'Id',
          buffIds: [requireNonEmptyString(action.buffId, `${path}.buffId`)],
          tagQuery: { queryType: 'hasAny', tagIds: [] },
        }
      : parseBuffFindSettingsSource(action.buffSettings, `${path}.buffSettings`),
    desiredKey: requireNonEmptyString(action.desiredKey, `${path}.desiredKey`),
    outputKey: requireNonEmptyString(action.blackboardKey, `${path}.blackboardKey`),
  };
}

export function parseBuffStackReadActionSource(
  value: unknown,
  path: string,
): BuffStackReadActionSource {
  const action = requireRecord(value, path);
  const sourceType = nativeActionName(requireNonEmptyString(action.$type, `${path}.$type`));
  if (sourceType !== 'SaveBuffStackNumAdvanced') {
    throw new Error(`${path}.$type: expected SaveBuffStackNumAdvanced`);
  }
  const settings = parseBuffFindSettings(action.buffSettings, `${path}.buffSettings`);
  return {
    kind: 'buffStackRead',
    sourceType,
    target: parseTargetReferenceSource(action.checkTarget, `${path}.checkTarget`),
    checkType: settings.checkType,
    buffIds: settings.buffIds,
    tagQueryType: settings.tagQueryType,
    buffTagIds: settings.buffTagIds,
    countType: readBuffStackNumType(action.buffStackNumType, `${path}.buffStackNumType`),
    limitSkillCastId: requireBoolean(action.limitSkillCastId, `${path}.limitSkillCastId`),
    outputKey: requireNonEmptyString(action.key, `${path}.key`),
  };
}

/** 旧式 SaveBuffStackNumByTag 专用载荷；只归一字段，不在来源层类推计数行为。 */
export function parseTaggedBuffStackReadActionSource(
  value: unknown,
  path: string,
): BuffStackReadActionSource {
  const action = requireActionRecord(
    value,
    ['checkTarget', 'tagQuery', 'key', 'buffStackNumType'],
    path,
  );
  const sourceType = nativeActionName(requireNonEmptyString(action.$type, `${path}.$type`));
  if (sourceType !== 'SaveBuffStackNumByTag')
    throw new Error(`${path}.$type: expected SaveBuffStackNumByTag`);
  const tagQuery = parseTagQuerySource(action.tagQuery, `${path}.tagQuery`);
  return {
    kind: 'buffStackRead',
    sourceType,
    target: parseTargetReferenceSource(action.checkTarget, `${path}.checkTarget`),
    checkType: 'Tag',
    buffIds: [],
    tagQueryType: tagQuery.queryType,
    buffTagIds: tagQuery.tagIds,
    countType: readBuffStackNumType(action.buffStackNumType, `${path}.buffStackNumType`),
    limitSkillCastId: false,
    outputKey: requireNonEmptyString(action.key, `${path}.key`),
  };
}
