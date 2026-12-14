import { defineActionParser } from './actionParser.ts';
import {
  requireBoolean,
  requireExactFields,
  requireRecord,
  requireNonNegativeInteger,
} from './primitives.ts';
import { parseTagQuerySource } from './tagQuery.ts';
import { parseTargetReferenceSource } from './target.ts';

export type DispelActionSource = ReturnType<typeof parseDispelActionSource>;

/** 严格保存原生驱散来源、目标、等级与启用位；未启用查询时仍保留残留来源事实。 */
export const parseDispelActionSource = defineActionParser('dispel', {
  dispelSource: parseTargetReferenceSource,
  dispelTargets: parseTargetReferenceSource,
  dispelLevel: parseDispelLevel,
  checkTag: requireBoolean,
  tagQuery: parseTagQuerySource,
});

/** 原生当前唯一命名等级为 Default，也接受资源中的整数枚举值。 */
export function parseDispelLevel(value: unknown, path: string): number {
  return value === 'Default' ? 0 : requireNonNegativeInteger(value, path);
}

export function parseBuffDispelLevel(value: unknown, path: string): number | null {
  const config = requireRecord(value, path);
  requireExactFields(config, new Set(['canBeDispelled', 'dispelledLevel']), path);
  const enabled = requireBoolean(config.canBeDispelled, `${path}.canBeDispelled`);
  const level = parseDispelLevel(config.dispelledLevel, `${path}.dispelledLevel`);
  return enabled ? level : null;
}
