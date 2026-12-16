/** 全局效果资产的定义校验；不依赖项目存档或方案启用状态。 */
import { validateOwnedGraphs } from './validation/actionGraphEntries';
import { asRecord, requireString, type ValidationIssue } from '../validationFields';
import { validateBuffDefinition } from './validation/buffDefinition';

/** 校验一条全局效果定义的结构；不解析名称语言键是否存在。 */
export function validateGlobalEffectDefinition(input: unknown, path = '$'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const value = asRecord(input, path, issues);
  if (value === null) return issues;
  requireString(value, 'id', path, issues);
  if (value.nameKey !== undefined) requireString(value, 'nameKey', path, issues);
  if (value.descriptionKey !== undefined) requireString(value, 'descriptionKey', path, issues);
  validateScenarioBuff(value.buff, `${path}.buff`, issues);
  return issues;
}

/** 场景直接配置与全局效果资产共用普通 Buff 校验。 */
export function validateScenarioBuff(
  input: unknown,
  buffPath: string,
  issues: ValidationIssue[],
): void {
  const buff = asRecord(input, buffPath, issues);
  if (buff !== null) {
    validateBuffDefinition(buff, buffPath, issues);
    validateOwnedGraphs(buff, buffPath, issues);
  }
}
