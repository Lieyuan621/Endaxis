import { expect, it } from 'vitest';
import { baseAttackFactor } from './operatorAttackAttributes';

it('按原生主副属性系数计算静态攻击', () => {
  const attributes = { mainAttribute: 'strength', secondaryAttribute: 'will' } as const;
  expect(baseAttackFactor('strength', attributes)).toBeCloseTo(0.005);
  expect(baseAttackFactor('will', attributes)).toBeCloseTo(0.002);
  expect(baseAttackFactor('agility', attributes)).toBe(0);
});
