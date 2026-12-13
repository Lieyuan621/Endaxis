import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EQUIPMENT_MODIFIER_ICON_PATHS,
  getEquipmentModifierIconPath,
  getEquipmentModifierLabel,
  projectEquipmentModifier,
  formatProjectedEquipmentModifierValue,
} from './equipmentModifierPresentation';

describe('equipment modifier presentation icons', () => {
  it('labels staggered-target damage with its dedicated affix', () => {
    const { modifierId } = projectEquipmentModifier({
      kind: 'damageScale',
      target: 'staggeredEnemy',
      value: 0.1,
    });
    expect(
      getEquipmentModifierLabel(modifierId, key =>
        key === 'timelineGrid.equipmentDialog.affixFilters.broken_dmg_bonus'
          ? '对失衡目标伤害加成'
          : key,
      ),
    ).toBe('对失衡目标伤害加成');
  });
  it('负加成只显示一次符号，双属性按合并词条显示', () => {
    const value = projectEquipmentModifier({
      kind: 'damageBonus',
      damageTypes: ['nature', 'heat'],
      value: -0.1,
    });
    expect(value.modifierId).toBe('heat_nature_dmg_bonus');
    expect(formatProjectedEquipmentModifierValue(value, 0)).toBe('-10%');
  });
  it.each([
    ['strength', '/icons/icon_attribute_str.webp'],
    ['intellect', '/icons/icon_attribute_wisd.webp'],
    ['attack', '/icons/icon_battle_buff_atk_up.webp'],
    ['crit_rate', '/icons/icon_attribute_criticalRate.webp'],
    ['originium_arts_power', '/icons/icon_originium_arts.webp'],
    ['skill_dmg_bonus', '/icons/icon_normal_skill_efficiency.webp'],
  ])('maps %s to its semantic game icon', (modifierId, expectedPath) => {
    expect(getEquipmentModifierIconPath(modifierId)).toBe(expectedPath);
  });

  it('does not disguise an unknown modifier with the default icon', () => {
    expect(getEquipmentModifierIconPath('future_modifier')).toBeNull();
  });

  it('keeps the complete semantic icon catalog closed over exported webp files', () => {
    const missing = Object.entries(EQUIPMENT_MODIFIER_ICON_PATHS).flatMap(([modifierId, path]) =>
      existsSync(resolve('public', path.slice(1))) ? [] : [`${modifierId}: ${path}`],
    );
    expect(missing).toEqual([]);
  });
});
