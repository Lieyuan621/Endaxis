import { defineActionParser } from './actionParser.ts';
import {
  parseBuffFindSettingsSource,
  readBuffStackQuery,
  type BuffStackParameters,
} from './buffFindSettings.ts';
import {
  nativeActionName,
  requireActionRecord,
  requireBoolean,
  requireNonEmptyString,
  requireRecord,
  requireString,
} from './primitives.ts';
import { parseTargetReferenceSource, type TargetReferenceSource } from './target.ts';
import { parseScalarSource } from './scalar.ts';

/** SaveBuffStackNumAdvanced 的完整查询事实；运行投影只开放已证明的目标和计数类型。 */
export interface BuffStackReadActionSource extends BuffStackParameters {
  readonly kind: 'buffStackRead';
  readonly sourceType:
    'SaveBuffStackNum' | 'SaveBuffStackNumAdvanced' | 'SaveBuffStackNumByTag' | 'StoreBuffCount';
  readonly target: TargetReferenceSource;
  readonly checkType: string;
  readonly outputKey: string;
}

function stackReader(
  sourceType: 'SaveBuffStackNum' | 'SaveBuffStackNumAdvanced' | 'SaveBuffStackNumByTag',
  fields?: readonly string[],
) {
  return (value: unknown, path: string): BuffStackReadActionSource => {
    const action = fields ? requireActionRecord(value, fields, path) : requireRecord(value, path);
    if (nativeActionName(requireNonEmptyString(action.$type, `${path}.$type`)) !== sourceType)
      throw new Error(`${path}.$type: expected ${sourceType}`);
    return {
      kind: 'buffStackRead',
      sourceType,
      target: parseTargetReferenceSource(action.checkTarget, `${path}.checkTarget`),
      ...readBuffStackQuery(action, path, sourceType),
      outputKey: requireNonEmptyString(action.key, `${path}.key`),
    };
  };
}

export const parseSimpleBuffStackReadActionSource = stackReader('SaveBuffStackNum', [
  'checkTarget',
  'buffId',
  'key',
]);
export const parseTaggedBuffStackReadActionSource = stackReader('SaveBuffStackNumByTag', [
  'checkTarget',
  'tagQuery',
  'key',
  'buffStackNumType',
]);
export const parseBuffStackReadActionSource = stackReader('SaveBuffStackNumAdvanced');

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
