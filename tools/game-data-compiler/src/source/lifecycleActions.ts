import { defineActionParser } from './actionParser.ts';
import { requireBoolean } from './primitives.ts';
import { parseTargetReferenceSource } from './target.ts';

export type FinishOwnerActionSource = ReturnType<typeof parseFinishOwnerActionSource>;

/**
 * 读取 FinishOwnerAction 的目标和表现开关。实体/普通 AbilitySystem 的结束差异由后续投影处理。
 */
export const parseFinishOwnerActionSource = defineActionParser('finishOwner', {
  owner: parseTargetReferenceSource,
  skipDieDisplay: requireBoolean,
});
