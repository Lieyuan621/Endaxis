/**
 * 项目结构校验与版本化游戏数据校验的组合入口。
 * 纯结构校验保持无外部依赖；只有应用层已经装配数据仓库时才调用本模块。
 */
import { validateProjectBuildDefinitionReferences } from '../game-data/buildDefinitionValidation';
import { validateProjectEnemyDefinitionReferences } from '../game-data/enemyDefinitionValidation';
import type { GameDataRepository } from '../game-data/gameDataRepository';
import { validateMechanicSelections } from '../game-data/mechanicValidation';
import type { EndaxisProjectDocument } from './schema';
import { validateProjectDocument, type ValidationIssue, type ValidationResult } from './validation';
import { withProjectDefinitions, getProjectDefinitionLibrary } from './projectDefinitionLibrary';

/**
 * 先对不可信输入做结构校验，再校验当前已建模的 build 与机制定义引用。
 * 结构失败时不会访问仓储，避免校验器读取尚未成立的领域对象。
 */
export function validateProjectWithGameData(
  value: unknown,
  repository: GameDataRepository,
): ValidationResult {
  const structuralResult = validateProjectDocument(value);
  if (!structuralResult.ok) return structuralResult;

  const issues = validateProjectDefinitionReferences(structuralResult.value, repository);
  return issues.length === 0 ? structuralResult : { ok: false, issues };
}

/** 已通过结构校验的项目只需检查外部定义及跨模板引用。 */
export function validateProjectDefinitionReferences(
  project: EndaxisProjectDocument,
  repository: GameDataRepository,
): ValidationIssue[] {
  const projectRepository = withProjectDefinitions(
    repository,
    getProjectDefinitionLibrary(project),
  );
  const issues = validateProjectBuildDefinitionReferences(project, projectRepository);
  issues.push(...validateProjectEnemyDefinitionReferences(project, projectRepository));
  project.scenarios.forEach((scenario, scenarioIndex) => {
    const path = `$.scenarios[${scenarioIndex}]`;
    issues.push(
      ...validateMechanicSelections(scenario.mechanics, projectRepository, `${path}.mechanics`),
    );
    // 关闭的效果也保留引用，模拟及再次启用时均需解析定义。
    scenario.globalConfig.effects?.forEach(({ effectId }, index) => {
      const effect = projectRepository.getGlobalEffect(effectId);
      if (effect?.id !== effectId)
        issues.push({
          path: `${path}.globalConfig.effects[${index}].effectId`,
          message: effect ? 'global effect definition identity mismatch' : 'unknown global effect',
        });
    });
  });
  return issues;
}
