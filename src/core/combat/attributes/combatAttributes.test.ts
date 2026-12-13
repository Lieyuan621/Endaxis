import { describe, expect, it } from 'vitest';
import { cloneCombatAttributes } from './combatAttributeExecution';
import { ATTRIBUTE_MODIFIER_SOURCES, type CombatAttributeModifier } from '../state/foundationState';
import {
  createCombatAttributeModifier,
  CombatAttributeSet,
  attributeModifierValues,
} from './combatAttributes';

type Attribute = 'attack';

function addModifier(
  attributes: CombatAttributeSet<Attribute>,
  slot: Parameters<typeof attributeModifierValues>[0],
  value: number,
  source: (typeof ATTRIBUTE_MODIFIER_SOURCES)[keyof typeof ATTRIBUTE_MODIFIER_SOURCES],
): CombatAttributeModifier<Attribute> {
  const modifier = createCombatAttributeModifier(
    'attack',
    attributeModifierValues(slot, value),
    source,
    'runtime',
  );
  attributes.addModifier(modifier);
  return modifier;
}

describe('CombatAttributeSet', () => {
  it('keeps modifiers and mutable base values beneath token-owned raw overrides across a branch', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    attributes.define('attack', 100, {});
    addModifier(attributes, 'addition', 10, ATTRIBUTE_MODIFIER_SOURCES.buff);
    const lower = attributes.pushRawOverride('attack', 200);
    const upper = attributes.pushRawOverride('attack', 300);
    expect(attributes.get('attack')).toBe(310);
    attributes.setRawValue('attack', 120);
    const branch = new CombatAttributeSet(structuredClone(attributes.runtimeState));
    attributes.popRawOverride('attack', lower);
    expect(attributes.get('attack')).toBe(310);
    attributes.popRawOverride('attack', upper);
    expect(attributes.get('attack')).toBe(130);
    expect(branch.get('attack')).toBe(310);
    branch.popRawOverride('attack', upper);
    expect(branch.get('attack')).toBe(210);
    branch.popRawOverride('attack', lower);
    expect(branch.get('attack')).toBe(130);
    const next = branch.pushRawOverride('attack', 400);
    branch.popRawOverride('attack', upper);
    expect(branch.get('attack')).toBe(410);
    branch.popRawOverride('attack', next);
    expect(branch.get('attack')).toBe(130);
  });

  it('native attribute cloning copies the visible raw value without copying override ownership', () => {
    const source = new CombatAttributeSet<Attribute>();
    source.define('attack', 100, {});
    const handle = source.pushRawOverride('attack', 200);
    const target = new CombatAttributeSet<Attribute>();
    target.define('attack', 1, {});
    target.pushRawOverride('attack', 2);
    cloneCombatAttributes(source.runtimeState, target.runtimeState);
    expect(target.get('attack')).toBe(200);
    source.popRawOverride('attack', handle);
    expect(source.get('attack')).toBe(100);
    expect(target.get('attack')).toBe(200);
    target.setRawValue('attack', 300);
    expect(target.get('attack')).toBe(300);
  });
  it('属性克隆保留槽位与修正对象身份，但后续登记、移除和原始值写入相互独立', () => {
    const source = new CombatAttributeSet<Attribute>();
    const target = new CombatAttributeSet<Attribute>();
    source.define('attack', 100, { minimum: 0, maximum: 1000 });
    target.define('attack', 1, {});
    addModifier(target, 'addition', 999, ATTRIBUTE_MODIFIER_SOURCES.buff);
    const modifier = addModifier(source, 'multiplier', 0.5, ATTRIBUTE_MODIFIER_SOURCES.buff);
    cloneCombatAttributes(source.runtimeState, target.runtimeState);
    expect(target.get('attack')).toBe(150);
    expect(target.runtimeState.modifiersByAttribute.get('attack')).toEqual([modifier]);
    expect(target.runtimeState.modifiersByAttribute.get('attack')![0]).toBe(modifier);
    const restored = structuredClone({ source: source.runtimeState, target: target.runtimeState });
    expect(restored.source.modifiersByAttribute.get('attack')![0]).toBe(
      restored.target.modifiersByAttribute.get('attack')![0],
    );
    expect(restored.source.modifiersByAttribute.get('attack')).not.toBe(
      restored.target.modifiersByAttribute.get('attack'),
    );
    source.removeModifier(modifier);
    source.setRawValue('attack', 200);
    addModifier(source, 'addition', 10, ATTRIBUTE_MODIFIER_SOURCES.buff);
    expect(source.get('attack')).toBe(210);
    expect(target.get('attack')).toBe(150);
    expect(new CombatAttributeSet(restored.target).get('attack')).toBe(150);
  });

  it('当前命中附加修正复用八槽与边界，不改变属性集或来源过滤结果', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    attributes.define('attack', 100, { minimum: 0, maximum: 1000 });
    addModifier(attributes, 'baseMultiplier', 0.5, ATTRIBUTE_MODIFIER_SOURCES.buff);
    addModifier(attributes, 'finalMultiplier', 2, ATTRIBUTE_MODIFIER_SOURCES.instant);
    expect(
      attributes.getWithAdditionalModifiers('attack', [
        attributeModifierValues('baseAddition', 10),
        attributeModifierValues('addition', 7),
      ]),
    ).toBe(344);
    expect(
      attributes.getWithAdditionalModifiers('attack', [
        attributeModifierValues('finalMultiplier', 0),
      ]),
    ).toBe(0);
    expect(
      attributes.getWithAdditionalModifiers('attack', [
        attributeModifierValues('baseAddition', 1000),
      ]),
    ).toBe(1000);
    expect(attributes.get('attack')).toBe(300);
    expect(attributes.get('attack', ATTRIBUTE_MODIFIER_SOURCES.buff)).toBe(150);
    expect(attributes.modifierCount).toBe(2);
  });

  it('当前命中附加修正不默默放行未知属性或非有限值', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    expect(() =>
      attributes.getWithAdditionalModifiers('attack', [attributeModifierValues('baseAddition', 1)]),
    ).toThrow('not defined');
    attributes.define('attack', 100, {});
    expect(() =>
      attributes.getWithAdditionalModifiers('attack', [
        {
          ...attributeModifierValues('baseAddition', 1),
          finalMultiplier: NaN,
        },
      ]),
    ).toThrow('finite');
    expect(attributes.get('attack')).toBe(100);
  });

  it('aggregates all eight slots across the recovered three stages', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    attributes.define('attack', 100, {
      minimum: 0,
      maximum: 1000,
      otherAttributeBaseAddition: 5,
      otherAttributeBaseFinalMultiplier: 2,
      otherAttributeFinalMultiplier: 0.5,
    });
    addModifier(attributes, 'baseAddition', 10, ATTRIBUTE_MODIFIER_SOURCES.equipment);
    addModifier(attributes, 'baseMultiplier', 0.2, ATTRIBUTE_MODIFIER_SOURCES.buff);
    addModifier(attributes, 'baseFinalAddition', 3, ATTRIBUTE_MODIFIER_SOURCES.talent);
    addModifier(attributes, 'baseFinalMultiplier', 0.5, ATTRIBUTE_MODIFIER_SOURCES.weapon);
    addModifier(attributes, 'addition', 7, ATTRIBUTE_MODIFIER_SOURCES.buff);
    addModifier(attributes, 'multiplier', 0.5, ATTRIBUTE_MODIFIER_SOURCES.instant);
    addModifier(attributes, 'finalAddition', 11, ATTRIBUTE_MODIFIER_SOURCES.potential);
    addModifier(attributes, 'finalMultiplier', 2, ATTRIBUTE_MODIFIER_SOURCES.buff);

    expect(attributes.get('attack')).toBe(233);
  });

  it('filters converted modifiers with the recovered non-converted mask', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    attributes.define('attack', 100, { minimum: 0, maximum: 1000 });
    addModifier(attributes, 'addition', 20, ATTRIBUTE_MODIFIER_SOURCES.buff);
    addModifier(attributes, 'addition', 50, ATTRIBUTE_MODIFIER_SOURCES.converted);

    expect(attributes.get('attack')).toBe(170);
    expect(attributes.get('attack', ATTRIBUTE_MODIFIER_SOURCES.nonConverted)).toBe(120);
  });

  it('reads armed and final non-converted stages without mixing their modifier slots', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    attributes.define('attack', 100, { minimum: 0, maximum: 1000 });
    addModifier(attributes, 'baseAddition', 10, ATTRIBUTE_MODIFIER_SOURCES.buff);
    addModifier(attributes, 'baseAddition', 40, ATTRIBUTE_MODIFIER_SOURCES.converted);
    addModifier(attributes, 'baseMultiplier', 0.5, ATTRIBUTE_MODIFIER_SOURCES.weapon);
    addModifier(attributes, 'addition', 20, ATTRIBUTE_MODIFIER_SOURCES.talent);
    addModifier(attributes, 'addition', 80, ATTRIBUTE_MODIFIER_SOURCES.converted);
    addModifier(attributes, 'multiplier', 0.25, ATTRIBUTE_MODIFIER_SOURCES.buff);

    expect(attributes.getArmed('attack', ATTRIBUTE_MODIFIER_SOURCES.nonConverted)).toBe(165);
    expect(attributes.get('attack', ATTRIBUTE_MODIFIER_SOURCES.nonConverted)).toBe(231.25);
    expect(attributes.getArmed('attack')).toBe(225);
    expect(attributes.get('attack')).toBe(406.25);
  });

  it('exposes whether an attribute is configured separately from its numeric value', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    attributes.define('attack', 0, { minimum: 0, maximum: 1000 });

    expect(attributes.has('attack')).toBe(true);
    expect(attributes.has('unknown')).toBe(false);
    expect(attributes.get('attack')).toBe(0);
  });

  it('uses modifier identity and clears only instant modifiers', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    attributes.define('attack', 100, { minimum: 0, maximum: 1000 });
    const persistent = addModifier(attributes, 'addition', 20, ATTRIBUTE_MODIFIER_SOURCES.buff);
    const instant = addModifier(attributes, 'addition', 30, ATTRIBUTE_MODIFIER_SOURCES.instant);
    attributes.addModifier(persistent);

    const copy = new CombatAttributeSet<Attribute>();
    cloneCombatAttributes(attributes.runtimeState, copy.runtimeState);
    copy.clearInstantModifiers();
    expect(copy.get('attack')).toBe(120);
    expect(attributes.modifierCount).toBe(2);
    expect(attributes.get('attack')).toBe(150);
    attributes.clearInstantModifiers();
    expect(attributes.get('attack')).toBe(120);
    expect(attributes.removeModifier(instant)).toBe(false);
    expect(attributes.removeModifier(persistent)).toBe(true);
  });

  it('requires explicit native bounds before a modifier is attached', () => {
    const attributes = new CombatAttributeSet<Attribute>();
    attributes.setRawValue('attack', 100);
    const modifier = createCombatAttributeModifier(
      'attack',
      attributeModifierValues('addition', 10),
      ATTRIBUTE_MODIFIER_SOURCES.buff,
      'runtime',
    );

    expect(() => attributes.addModifier(modifier)).toThrow('explicit native bounds');
  });
});
