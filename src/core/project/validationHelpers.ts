import { scalar } from '../validationFields';
import type { JsonObject } from './schema';

/** 仅在解析 JSON 的边界收窄对象，字段仍需逐项检查。 */
export function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 存档中的帧号、等级等整数须能精确表示。 */
export const safeInteger = scalar(
  (value): value is number => Number.isSafeInteger(value),
  'expected an integer',
);
export const nonNegativeSafeInteger = scalar(
  (value): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0,
  'expected a non-negative integer',
);
export const positiveSafeInteger = scalar(
  (value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0,
  'expected a positive integer',
);

export const randomSeed = scalar(
  (v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff,
  'expected a 32-bit unsigned integer',
);
