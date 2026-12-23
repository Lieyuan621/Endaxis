import { describe, expect, it } from 'vitest';
import { classifyDamageTags } from './damageScaleAttributes';
describe('classifyDamageTags', () => {
  it('Shatter 单独携带或与晶异常标签并存，都只注入一次晶异常增伤', () => {
    expect(classifyDamageTags(['shatter'])).toEqual(['cryoAbnormal']);
    expect(classifyDamageTags(['cryoAbnormal', 'shatter'])).toEqual(['cryoAbnormal']);
  });
  it('classifies native burst and abnormal damage tags', () => {
    expect(
      classifyDamageTags(['fireBurst', 'electricBurst', 'cryoAbnormal', 'natureAbnormal']),
    ).toEqual(['fireBurst', 'electricBurst', 'cryoAbnormal', 'natureAbnormal']);
  });

  it('maps all active normal-attack variants to the shared native damage set', () => {
    expect(
      classifyDamageTags(['normalAttackLastCombo', 'powerAttack', 'plungingAttack', 'dashAttack']),
    ).toEqual(['normalAttack']);
  });
  it('普攻末段位不单独属于原生 NormalAttackDamageSet', () => {
    expect(classifyDamageTags(['normalAttackLastCombo'])).toEqual([]);
    expect(classifyDamageTags(['normalAttack', 'normalAttackLastCombo'])).toEqual(['normalAttack']);
  });
});
