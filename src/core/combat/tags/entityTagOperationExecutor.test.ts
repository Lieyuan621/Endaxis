import { expect, it } from 'vitest';
import { CombatAttributeSet } from '../attributes/combatAttributes';
import { CombatBuffContainer } from '../buffs/combatBuffs';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { createOperationData } from '../actions/operationStepData';
import { EntityTagOperationExecutor } from './entityTagOperationExecutor';

const tag = 'Status/DisableCastComboSkill';
const target = { kind: 'operator' as const, operatorId: 'operator' };
const step = {
  kind: 'addEntityTags' as const,
  parameters: { targets: { kind: 'owner' as const }, tags: [tag] },
};

it('按命中的实体结束各自的计数，恢复和重复结束不影响其他来源', () => {
  const entity = new CombatBuffContainer('operator', new CombatAttributeSet());
  let selected = [target];
  const executor = new EntityTagOperationExecutor(
    () => selected,
    () => entity,
  );
  entity.addEntityTags([tag]);
  const context = { blackboard: new ActionBlackboard() };
  const first = createOperationData(step);
  const second = createOperationData(step);
  executor.execute(step, context, first);
  executor.execute(step, context, second);
  const restored = structuredClone(first);
  selected = [];
  executor.end(step, context, restored);
  executor.end(step, context, restored);
  executor.end(step, context, second);
  expect(entity.hasEntityTag(tag)).toBe(true);
  entity.removeEntityTags([tag]);
  expect(entity.hasEntityTag(tag)).toBe(false);
});

it('同步标签监听结束动作时，不继续添加其余标签或误删其他来源', () => {
  const entity = new CombatBuffContainer('operator', new CombatAttributeSet());
  const next = 'Status/Silence';
  const multiple = { ...step, parameters: { ...step.parameters, tags: [tag, next] } };
  const context = { blackboard: new ActionBlackboard() };
  const state = createOperationData(multiple);
  const executor = new EntityTagOperationExecutor(
    () => [target],
    () => entity,
  );
  entity.addEntityTags([next]);
  entity.configureEntityTagAdded(() => executor.end(multiple, context, state));
  expect(executor.execute(multiple, context, state)).toBe(false);
  expect(entity.hasEntityTag(tag)).toBe(false);
  expect(entity.hasEntityTag(next)).toBe(true);
  entity.removeEntityTags([next]);
  expect(entity.hasEntityTag(next)).toBe(false);
});
