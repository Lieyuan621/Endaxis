import { expect, it } from 'vitest';
import { validateActionGraphStepDefinition } from './actionPrograms';
import { validateCombatCondition } from './combatConditions';
import type { ValidationIssue } from '../../validationFields';

function issues(kind: string, parameters: Record<string, unknown>) {
  return validateActionGraphStepDefinition({ kind, parameters }, 'step').map(issue => issue.path);
}
const owner = { kind: 'owner' };
it('查询的宿主只能选取单个实体，筛选位置保留完整查询', () => {
  const query = { kind: 'smartTargetByBuff', owner, buffIds: [] };
  const params = { owner, query, saveToContextKey: 'output' };
  expect(issues('findTargets', params)).toEqual([]);
  expect(issues('findTargets', { ...params, owner: query })).toEqual([
    'step.parameters.owner.kind',
  ]);
  expect(issues('findTargets', { ...params, query: { ...query, owner: query } })).toEqual([
    'step.parameters.query.owner.kind',
  ]);
  expect(issues('findTargets', { ...params, query: { kind: 'context' } })).toEqual([
    'step.parameters.query.key',
  ]);
  expect(issues('findTargets', { ...params, query: { kind: '__proto__' } })).toEqual([
    'step.parameters.query.kind',
  ]);
});
it('按本次施法筛选只支持统计层数，当前 Buff 能读取层数和剩余时间', () => {
  const lookup = {
    target: 'enemy',
    outputKey: 'result',
    query: { kind: 'id', buffIds: ['a'] },
    sameSourceSkillCast: true,
  };
  expect(issues('readBuffStackCount', lookup)).toEqual([]);
  expect(issues('readBuffStackCount', { ...lookup, countType: 'instance' })).toEqual([
    'step.parameters.sameSourceSkillCast',
  ]);
  const current = { target: owner, outputKey: 'result', query: { kind: 'environment' } };
  expect(issues('readBuffRemainingDuration', current)).toEqual([]);
  expect(issues('readBuffStackCount', current)).toEqual([]);
  expect(issues('readBuffBlackboard', { ...current, desiredKey: 'value' })).toEqual([
    'step.parameters.query.kind',
  ]);
  expect(issues('readBuffStackCount', { ...current, countType: 'instance' })).toEqual([
    'step.parameters.countType',
  ]);
});

it('按来源循环挑选实体时，顺序参数和过滤条件分别报告完整路径', () => {
  const target = {
    owner,
    saveToContextKey: 'targets',
    tagFilters: [{ queryType: 'missing', tags: [] }],
    circularOrder: { indexBlackboardKey: 'index', desiredCount: 0, reverseFlag: false },
  };
  expect(issues('findOwnerSpawnedAbilityEntities', target)).toEqual([
    'step.parameters.tagFilters[0].queryType',
    'step.parameters.tagFilters[0].tags',
    'step.parameters.circularOrder.desiredCount',
    'step.parameters.circularOrder.reverseFlag',
  ]);
});
it('角色组的排除条件只能用于选择生命比例最低的干员', () => {
  const selection = {
    excludedContextKey: 'group',
    excludeCaster: true,
    excludeCurrentTarget: true,
  };
  const select = (kind: string) =>
    issues('findCharacterTeamTargets', {
      saveToContextKey: 'result',
      selection: { ...selection, kind },
    });
  expect(select('lowestHealthRatioOperator')).toEqual([]);
  expect(select('allOperators')).toEqual([
    'step.parameters.selection.excludedContextKey',
    'step.parameters.selection.excludeCaster',
    'step.parameters.selection.excludeCurrentTarget',
  ]);
});
it('条件组合逐项校验，允许空元素掩码，拒绝空技能类型和未知种类', () => {
  const condition = {
    kind: 'all',
    conditions: [
      { kind: 'eventInflictionElementIn', elements: [] },
      { kind: 'eventSkillTypeIn', skillTypes: [] },
      { kind: 'constructor' },
      { kind: 'conditionNode', nodeId: '' },
    ],
  };
  const out: ValidationIssue[] = [];
  validateCombatCondition(condition, 'condition', out);
  expect(out.map(issue => issue.path)).toEqual([
    'condition.conditions[1].skillTypes',
    'condition.conditions[2].kind',
    'condition.conditions[3].nodeId',
  ]);
});
