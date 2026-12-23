import { expect, it } from 'vitest';
import { applyEnemyBirthAttribute } from './enemyAttributeCalculation';

it('基础和最终阶段分别聚合加算与乘算，忽略其他属性', () => {
  const result = applyEnemyBirthAttribute('MaxHp', 100, [
    { attribute: 'MaxHp', slot: 'baseAddition', value: 10 },
    { attribute: 'MaxHp', slot: 'baseMultiplier', value: 0.2 },
    { attribute: 'MaxHp', slot: 'baseFinalAddition', value: 20 },
    { attribute: 'MaxHp', slot: 'baseFinalMultiplier', value: 0.5 },
    { attribute: 'MaxHp', slot: 'addition', value: 4 },
    { attribute: 'MaxHp', slot: 'multiplier', value: 0.2 },
    { attribute: 'MaxHp', slot: 'multiplier', value: 0.3 },
    { attribute: 'MaxHp', slot: 'finalAddition', value: 5 },
    { attribute: 'MaxHp', slot: 'finalMultiplier', value: 2 },
    { attribute: 'MaxHp', slot: 'finalMultiplier', value: 3 },
    { attribute: 'Def', slot: 'finalAddition', value: 5 },
  ]);
  expect(result).toBe(750);
});
it('每个阶段应用属性下限，抗性允许负值', () => {
  const read = (attribute: string) =>
    applyEnemyBirthAttribute(attribute, 10, [
      { attribute, slot: 'baseAddition', value: -30 },
      { attribute, slot: 'addition', value: 10 },
    ]);
  expect(read('MaxHp')).toBe(10);
  expect(read('PhysicalResistance')).toBe(-10);
});
