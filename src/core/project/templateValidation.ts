import {
  validateGearDefinition,
  validateGearSetDefinition,
  validateWeaponDefinition,
} from '../game-data/equipmentDefinitionValidation';
import { validateGlobalEffectDefinition } from '../game-data/validateGlobalEffectDefinition';
import { validateOperatorDefinition } from '../game-data/validateOperatorDefinition';
import type { ProjectTemplateKind } from './schema';
import type { ValidationIssue } from '../validationFields';

/** 写入模板与读回项目共用同一份定义校验。模板 ID、名称和来源由项目层另行检查。 */
export const templateValidators = {
  operator: validateOperatorDefinition,
  weapon: validateWeaponDefinition,
  gear: validateGearDefinition,
  gearSet: validateGearSetDefinition,
  globalEffect: validateGlobalEffectDefinition,
} satisfies Record<ProjectTemplateKind, (input: unknown, path: string) => ValidationIssue[]>;
