import { describe, expect, it } from 'vitest';
import { isPhysicalInflictionDamage } from './damageDecorationGroups';

describe('原生组合掩码分类', () => {
  it('物理异常按四个原生位匹配，不把普通物理技能当成物理异常', () => {
    expect(isPhysicalInflictionDamage(['crush'])).toBe(true);
    expect(isPhysicalInflictionDamage(['airborne', 'knockDown', 'fracture'])).toBe(true);
    expect(isPhysicalInflictionDamage(['normalSkill', 'poiseBreak'])).toBe(false);
    expect(isPhysicalInflictionDamage(['shatter'])).toBe(false);
  });
});
