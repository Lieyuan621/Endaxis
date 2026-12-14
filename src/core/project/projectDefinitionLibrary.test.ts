import { gilberta } from '../../data/operators/gilberta.generated';
import { describe, expect, it } from 'vitest';
import { createGameDataRepository } from '../../data/gameDataRepository';
import { perlica } from '../../data/operators/perlica.generated';
import { gearDefinitions, gearSetDefinitions, weaponDefinitions } from '../../data/equipment';
import { createEmptyProject, createEmptyScenario } from './createProject';
import { validateProjectWithGameData } from './definitionValidation';
import { parseProjectDocument, serializeProjectDocument } from './serialization';
import type { GearDefinition, WeaponDefinition } from '../game-data/equipmentDefinition';

import { withProjectOperatorTemplate } from '../../test/projectOperatorTemplateFixture';
import { GLOBAL_EFFECT_PRESETS } from '../../data/globalEffectPresets';
import type { GlobalEffectDefinition } from '../game-data/globalEffectDefinition';
import type { ScenarioDocument } from './schema';
import {
  withProjectDefinitions,
  deriveProjectGlobalEffectTemplate,
  deriveProjectOperatorTemplate,
  deriveProjectGearTemplate,
  deriveProjectGearSetTemplateInLibrary,
  deriveProjectGearSetTemplate,
  deriveProjectGearTemplateInLibrary,
  deriveProjectWeaponTemplate,
  deriveProjectWeaponTemplateInLibrary,
  getProjectDefinitionLibrary,
  replaceProjectGearTemplateDefinition,
  replaceProjectGearSetTemplateDefinition,
  replaceProjectGlobalEffectTemplateDefinition,
  replaceProjectOperatorTemplateDefinition,
  replaceProjectWeaponTemplateDefinition,
  switchTrackToCompatibleGearTemplate,
  switchTrackToCompatibleWeaponTemplate,
} from './projectDefinitionLibrary';

function operatorInstance(operatorSlug: string) {
  return {
    operatorSlug,
    level: 90,
    promoted: true,
    potential: 0,
    trustLevel: 100,
    skillLevels: { basicAttack: 1, battleSkill: 1, comboSkill: 1, ultimate: 1 },
    talentStates: {},
  };
}

describe('projectDefinitionLibrary', () => {
  it('derives an isolated operator resource graph and validates edits before project commit', () => {
    const source = createEmptyProject({ createdWith: 'test' });
    const project = deriveProjectOperatorTemplate(source, {
      id: 'project:operator:edited',
      name: '自定义佩丽卡',
      baseTemplateId: perlica.slug,
      definition: perlica,
    });
    const template = getProjectDefinitionLibrary(project).operators['project:operator:edited']!;
    expect(template.definition.slug).toBe(template.id);
    expect(template.definition.assetSlug).toBe(perlica.slug);
    expect(template.definition.skillGroups).not.toBe(perlica.skillGroups);
    expect(source.definitionLibrary?.operators[template.id]).toBeUndefined();

    const replacement = { ...template.definition, displayName: '新的名称' };
    const updated = replaceProjectOperatorTemplateDefinition(project, template.id, replacement);
    expect(updated.definitionLibrary?.operators[template.id]?.definition.displayName).toBe(
      '新的名称',
    );
    expect(updated.definitionLibrary?.operators[template.id]?.definition).not.toBe(replacement);
    expect(template.definition.displayName).toBe('自定义佩丽卡');
    expect(() =>
      replaceProjectOperatorTemplateDefinition(project, template.id, {
        ...replacement,
        slug: perlica.slug,
      }),
    ).toThrow(/does not match template/);
  });
  it('reads a saved operator template with its project identity and provenance', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    const next = withProjectOperatorTemplate(
      project,
      'project:operator:perlica-copy',
      '自定义佩丽卡',
      perlica,
    );

    const template = getProjectDefinitionLibrary(next).operators['project:operator:perlica-copy']!;
    expect(template.definition.slug).toBe('project:operator:perlica-copy');
    expect(template.definition.assetSlug).toBe(perlica.slug);
    expect(template.definition.displayName).toBe('自定义佩丽卡');
    expect(template.origin).toEqual({
      templateId: perlica.slug,
    });
    expect(perlica.slug).toBe('perlica');
  });

  it('exposes project templates to the same repository used by selectors and compilers', () => {
    const base = createGameDataRepository({ revision: 'definitions:test', operators: [perlica] });
    const project = withProjectOperatorTemplate(
      createEmptyProject({ createdWith: 'test' }),
      'project:operator:perlica-copy',
      '自定义佩丽卡',
      perlica,
    );
    const repository = withProjectDefinitions(base, getProjectDefinitionLibrary(project));

    expect(repository.getOperator('project:operator:perlica-copy')?.assetSlug).toBe('perlica');
    expect(repository.getOperators().map(value => value.slug)).toEqual([
      'perlica',
      'project:operator:perlica-copy',
    ]);
  });

  it('stores custom weapons, gear and gear sets in the same project catalog', () => {
    const weapon = weaponDefinitions[0]!;
    const gear = gearDefinitions[0]!;
    const gearSet = gearSetDefinitions[0]!;
    let library = getProjectDefinitionLibrary(createEmptyProject({ createdWith: 'test' }));
    library = deriveProjectWeaponTemplateInLibrary(library, {
      id: 'project:weapon:copy',
      name: '自定义武器',
      baseTemplateId: weapon.slug,
      definition: weapon,
    });
    library = deriveProjectGearTemplateInLibrary(library, {
      id: 'project:gear:copy',
      name: '自定义装备',
      baseTemplateId: gear.slug,
      definition: gear,
    });
    library = deriveProjectGearSetTemplateInLibrary(library, {
      id: 'project:gearSet:copy',
      name: '自定义套装',
      baseTemplateId: gearSet.slug,
      definition: gearSet,
    });

    expect(library.weapons['project:weapon:copy']?.definition).toMatchObject({
      slug: 'project:weapon:copy',
      assetSlug: weapon.assetSlug,
    });
    expect(library.gears['project:gear:copy']?.definition).toMatchObject({
      slug: 'project:gear:copy',
      assetSlug: gear.slug,
    });
    expect(library.gearSets['project:gearSet:copy']?.definition.slug).toBe('project:gearSet:copy');
  });

  it('derives and atomically switches an equipped weapon template', () => {
    const weapon = weaponDefinitions[0]!;
    const project = deriveProjectWeaponTemplate(createEmptyProject({ createdWith: 'test' }), {
      id: 'project:weapon:1',
      name: '自定义武器',
      baseTemplateId: weapon.slug,
      definition: weapon,
    });
    const scenario = createEmptyScenario('scenario', 'Scenario');
    scenario.tracks[0] = {
      id: 'track:weapon',
      operator: operatorInstance(perlica.slug),
      weapon: {
        weaponSlug: weapon.slug,
        level: 90,
        tuned: true,
        potential: 2,
        traitLevels: weapon.traits.map(() => 9),
      },
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
      initialState: { ultimateEnergy: 0 },
      skillCasts: [],
    };
    const custom = getProjectDefinitionLibrary(project).weapons['project:weapon:1']!.definition;

    const next = switchTrackToCompatibleWeaponTemplate(scenario, 0, custom.slug, custom);

    expect(next.tracks[0]!.weapon).toEqual({
      ...scenario.tracks[0]!.weapon,
      weaponSlug: 'project:weapon:1',
    });

    const secondScenario = structuredClone(next);
    secondScenario.id = 'scenario:second';
    secondScenario.tracks[0]!.id = 'track:weapon:second';
    const unrelated = { ...scenario, id: 'unrelated' };
    const projectWithScenario = { ...project, scenarios: [next, secondScenario, unrelated] };
    const replacement: WeaponDefinition = {
      ...custom,
      displayName: '调整后的武器',
      traits: custom.traits.map((trait, index) =>
        index === 0 ? { key: trait.key, levelCount: 2 } : trait,
      ),
    };
    const replaced = replaceProjectWeaponTemplateDefinition(
      projectWithScenario,
      custom.slug,
      replacement,
    );

    expect(getProjectDefinitionLibrary(replaced).weapons[custom.slug]?.name).toBe('调整后的武器');
    expect(replaced.scenarios[0]?.tracks[0]?.weapon?.traitLevels[0]).toBe(2);
    expect(replaced.scenarios[1]?.tracks[0]?.weapon?.traitLevels[0]).toBe(2);
    expect(replaced.scenarios[2]).toBe(unrelated);
    expect(projectWithScenario.scenarios[0]?.tracks[0]?.weapon?.traitLevels[0]).toBe(9);
    expect(projectWithScenario.scenarios[1]?.tracks[0]?.weapon?.traitLevels[0]).toBe(9);
  });

  it('derives, switches and replaces a project gear template across referencing slots', () => {
    const gear = gearDefinitions[0]!;
    const project = deriveProjectGearTemplate(createEmptyProject({ createdWith: 'test' }), {
      id: 'project:gear:1',
      name: '自定义装备',
      baseTemplateId: gear.slug,
      definition: gear,
    });
    const scenario = createEmptyScenario('scenario', 'Scenario');
    scenario.tracks[0] = {
      id: 'track:gear',
      operator: operatorInstance(perlica.slug),
      weapon: null,
      gears: {
        armor: { gearSlug: gear.slug, artificingLevels: gear.traits.map(() => 3) },
        gloves: null,
        accessory1: null,
        accessory2: null,
      },
      initialState: { ultimateEnergy: 0 },
      skillCasts: [],
    };
    const custom = getProjectDefinitionLibrary(project).gears['project:gear:1']!.definition;
    const switched = switchTrackToCompatibleGearTemplate(scenario, 0, 'armor', custom.slug, custom);
    const replacement: GearDefinition = {
      ...custom,
      displayName: '调整后的装备',
      traits: custom.traits.map((trait, index) =>
        index === 0
          ? {
              key: trait.key,
              levelCount: 2,
              display: {
                kind: 'modifier',
                modifier: {
                  kind: 'attribute',
                  attribute: 'strength',
                  operation: 'flat',
                  value: [1],
                },
              },
            }
          : trait,
      ),
    };
    const secondScenario = structuredClone(switched);
    secondScenario.id = 'scenario:gear:second';
    secondScenario.tracks[0]!.id = 'track:gear:second';
    const unrelated = { ...scenario, id: 'unrelated' };
    const projectWithScenarios = { ...project, scenarios: [switched, secondScenario, unrelated] };
    const replaced = replaceProjectGearTemplateDefinition(
      projectWithScenarios,
      custom.slug,
      replacement,
    );

    const replacedGear = replaced.scenarios[0]?.tracks[0]?.gears.armor;
    expect(replacedGear?.gearSlug).toBe(custom.slug);
    expect(replacedGear?.artificingLevels[0]).toBe(1);
    expect(replacedGear?.artificingLevels).toHaveLength(custom.traits.length);
    expect(replaced.scenarios[1]?.tracks[0]?.gears.armor?.artificingLevels[0]).toBe(1);
    expect(replaced.scenarios[2]).toBe(unrelated);
    expect(projectWithScenarios.scenarios[0]?.tracks[0]?.gears.armor?.artificingLevels[0]).toBe(3);
    expect(projectWithScenarios.scenarios[1]?.tracks[0]?.gears.armor?.artificingLevels[0]).toBe(3);
    expect(getProjectDefinitionLibrary(replaced).gears[custom.slug]?.name).toBe('调整后的装备');
  });

  it('materializes and replaces a project gear set without rewriting gear references implicitly', () => {
    const gearSet = gearSetDefinitions[0]!;
    const project = deriveProjectGearSetTemplate(createEmptyProject({ createdWith: 'test' }), {
      id: 'project:gearSet:1',
      name: '自定义套装',
      baseTemplateId: gearSet.slug,
      definition: gearSet,
    });
    const custom = getProjectDefinitionLibrary(project).gearSets['project:gearSet:1']!.definition;
    const replaced = replaceProjectGearSetTemplateDefinition(project, custom.slug, {
      ...custom,
      displayName: '调整后的套装',
    });

    expect(getProjectDefinitionLibrary(replaced).gearSets[custom.slug]).toMatchObject({
      name: '调整后的套装',
      definition: { slug: custom.slug, displayName: '调整后的套装' },
    });
    expect(replaced.scenarios).toBe(project.scenarios);
  });

  it('rejects invalid equipment definitions before they can enter project history', () => {
    const emptyProject = createEmptyProject({
      createdWith: 'test',
    });
    const weapon = weaponDefinitions[0]!;
    expect(() =>
      deriveProjectWeaponTemplate(emptyProject, {
        id: 'project:weapon:invalid-source',
        name: '非法来源武器',
        baseTemplateId: weapon.slug,
        definition: { ...weapon, baseAttackAtLevelNodes: [] },
      }),
    ).toThrow(/invalid project weapon definition/);
    const weaponProject = deriveProjectWeaponTemplate(emptyProject, {
      id: 'project:weapon:invalid-guard',
      name: '武器校验边界',
      baseTemplateId: weapon.slug,
      definition: weapon,
    });
    const customWeapon =
      getProjectDefinitionLibrary(weaponProject).weapons['project:weapon:invalid-guard']!
        .definition;
    expect(() =>
      replaceProjectWeaponTemplateDefinition(weaponProject, customWeapon.slug, {
        ...customWeapon,
        baseAttackAtLevelNodes: [],
      }),
    ).toThrow(/invalid project weapon definition/);

    const gear = gearDefinitions[0]!;
    const gearProject = deriveProjectGearTemplate(emptyProject, {
      id: 'project:gear:invalid-guard',
      name: '装备校验边界',
      baseTemplateId: gear.slug,
      definition: gear,
    });
    const customGear =
      getProjectDefinitionLibrary(gearProject).gears['project:gear:invalid-guard']!.definition;
    expect(() =>
      replaceProjectGearTemplateDefinition(gearProject, customGear.slug, {
        ...customGear,
        baseDefense: -1,
      }),
    ).toThrow(/invalid project gear definition/);

    const gearSet = gearSetDefinitions[0]!;
    const gearSetProject = deriveProjectGearSetTemplate(emptyProject, {
      id: 'project:gearSet:invalid-guard',
      name: '套装校验边界',
      baseTemplateId: gearSet.slug,
      definition: gearSet,
    });
    const customGearSet =
      getProjectDefinitionLibrary(gearSetProject).gearSets['project:gearSet:invalid-guard']!
        .definition;
    expect(() =>
      replaceProjectGearSetTemplateDefinition(gearSetProject, customGearSet.slug, {
        ...customGearSet,
        blackboard: { invalid: [] },
      }),
    ).toThrow(/invalid project gear set definition/);
  });

  it('round-trips project templates and resolves their instances through base-data validation', () => {
    const base = createGameDataRepository({ revision: 'definitions:test', operators: [perlica] });
    let project = withProjectOperatorTemplate(
      createEmptyProject({ createdWith: 'test' }),
      'project:operator:persisted',
      '项目干员',
      perlica,
    );
    const scenario = project.scenarios[0]!;
    scenario.tracks[0] = {
      id: 'track:project-template',
      operator: operatorInstance('project:operator:persisted'),
      weapon: null,
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
      initialState: { ultimateEnergy: 0 },
      skillCasts: [],
    };
    project = { ...project, scenarios: [scenario] };

    const validation = validateProjectWithGameData(project, base);
    expect(validation.ok, JSON.stringify(validation)).toBe(true);
    const parsed = parseProjectDocument(serializeProjectDocument(project));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.definitionLibrary?.operators['project:operator:persisted']?.name).toBe(
      '项目干员',
    );
  });

  it('derives and replaces a project global effect with validation at the commit boundary', () => {
    const preset = GLOBAL_EFFECT_PRESETS[0]!;
    const source = createEmptyProject({ createdWith: 'test' });
    const project = deriveProjectGlobalEffectTemplate(source, {
      id: 'project:globalEffect:edited',
      name: '自定义全局效果',
      baseTemplateId: preset.id,
      definition: preset,
    });
    const template =
      getProjectDefinitionLibrary(project).globalEffects!['project:globalEffect:edited']!;
    expect(template.id).toBe('project:globalEffect:edited');
    expect(template.definition.id).toBe(template.id);
    expect(template.definition.buff.attributeModifiers!).not.toBe(preset.buff.attributeModifiers);
    expect(template.origin).toEqual({ templateId: preset.id });
    expect(source.definitionLibrary?.globalEffects?.[template.id]).toBeUndefined();
    expect(preset.id).toBe('combo-cdr-50');

    const replacement: GlobalEffectDefinition = {
      ...template.definition,
      buff: {
        stackingType: 'unlimited',
        attributeModifiers: [
          { attribute: 'criticalRate', slot: 'baseAddition' as const, value: 0.15 },
        ],
      },
    };
    const updated = replaceProjectGlobalEffectTemplateDefinition(
      project,
      template.id,
      replacement,
      '新的名称',
    );
    const saved = getProjectDefinitionLibrary(updated).globalEffects![template.id]!;
    expect(saved.name).toBe('新的名称');
    expect(saved.definition.buff.attributeModifiers![0]!.value).toBe(0.15);
    expect(saved.definition).not.toBe(replacement);
    expect(template.definition.buff.attributeModifiers!).toHaveLength(1);

    expect(() =>
      deriveProjectGlobalEffectTemplate(project, {
        id: 'project:globalEffect:edited',
        name: '重复',
        baseTemplateId: preset.id,
        definition: preset,
      }),
    ).toThrow(/already exists/);
    expect(() =>
      deriveProjectGlobalEffectTemplate(source, {
        id: 'combo-cdr-50-copy',
        name: '错误命名空间',
        baseTemplateId: preset.id,
        definition: preset,
      }),
    ).toThrow(/project:globalEffect:/);
    expect(() =>
      replaceProjectGlobalEffectTemplateDefinition(project, template.id, {
        ...replacement,
        id: preset.id,
      }),
    ).toThrow(/does not match template/);
    expect(() =>
      replaceProjectGlobalEffectTemplateDefinition(project, template.id, {
        ...replacement,
        buff: { stackingType: 'invalid' as never },
      }),
    ).toThrow(/invalid project global effect definition/);
  });

  it('keeps scenario effect references unchanged when saving a shared effect definition', () => {
    const preset = GLOBAL_EFFECT_PRESETS[0]!;
    let project = deriveProjectGlobalEffectTemplate(createEmptyProject({ createdWith: 'test' }), {
      id: 'project:globalEffect:shared',
      name: '共享效果',
      baseTemplateId: preset.id,
      definition: preset,
    });
    const first = project.scenarios[0]!;
    const second: ScenarioDocument = {
      ...structuredClone(first),
      id: 'scenario:second',
      name: '第二方案',
    };
    first.globalConfig = {
      effects: [{ effectId: 'project:globalEffect:shared', enabled: true }],
    };
    second.globalConfig = {
      effects: [{ effectId: 'project:globalEffect:shared', enabled: false }],
    };
    project = { ...project, scenarios: [first, second] };

    const template =
      getProjectDefinitionLibrary(project).globalEffects!['project:globalEffect:shared']!;
    const updated = replaceProjectGlobalEffectTemplateDefinition(project, template.id, {
      ...template.definition,
    });
    expect(updated.scenarios[0]!.globalConfig.effects).toEqual([
      { effectId: 'project:globalEffect:shared', enabled: true },
    ]);
    expect(updated.scenarios[1]!.globalConfig.effects).toEqual([
      { effectId: 'project:globalEffect:shared', enabled: false },
    ]);
    // 移除方案引用不删除库条目。
    const removed = {
      ...second,
      globalConfig: { ...second.globalConfig, effects: [] },
    };
    project = {
      ...updated,
      scenarios: [updated.scenarios[0]!, removed],
    };
    expect(
      getProjectDefinitionLibrary(project).globalEffects!['project:globalEffect:shared'],
    ).toBeDefined();
  });

  it('exposes project global effects through the repository and rejects identity collisions', () => {
    const preset = GLOBAL_EFFECT_PRESETS[0]!;
    const base = createGameDataRepository({
      revision: 'definitions:test',
      globalEffects: GLOBAL_EFFECT_PRESETS,
    });
    const project = deriveProjectGlobalEffectTemplate(createEmptyProject({ createdWith: 'test' }), {
      id: 'project:globalEffect:catalog',
      name: '目录效果',
      baseTemplateId: preset.id,
      definition: preset,
    });
    let current = getProjectDefinitionLibrary(project);
    const repository = withProjectDefinitions(base, () => current);
    expect(repository.getGlobalEffect('combo-cdr-50')?.id).toBe('combo-cdr-50');
    expect(repository.getGlobalEffect('project:globalEffect:catalog')?.id).toBe(
      'project:globalEffect:catalog',
    );
    expect(repository.getGlobalEffects().map(effect => effect.id)).toEqual([
      'combo-cdr-50',
      'project:globalEffect:catalog',
    ]);
    expect(repository.getGlobalEffect('missing')).toBeNull();

    current = getProjectDefinitionLibrary(createEmptyProject({ createdWith: 'test' }));
    expect(repository.getGlobalEffect('project:globalEffect:catalog')).toBeNull();
    expect(repository.getGlobalEffects()).toEqual(GLOBAL_EFFECT_PRESETS);

    const collidingBase = createGameDataRepository({
      revision: 'definitions:test',
      globalEffects: [{ id: 'project:globalEffect:catalog', buff: { stackingType: 'unlimited' } }],
    });
    expect(() =>
      withProjectDefinitions(collidingBase, getProjectDefinitionLibrary(project)),
    ).toThrow(/conflicts with built-in data/);
  });
});

it('自定义干员保存往返保留独立投射物资源与技能引用', () => {
  const id = 'project:operator:projectile-roundtrip';
  const project = withProjectOperatorTemplate(
    createEmptyProject({ createdWith: 'test' }),
    id,
    '投射物往返',
    gilberta,
  );
  const derived = getProjectDefinitionLibrary(project).operators[id]!.definition;
  expect(derived.skills).toEqual(gilberta.skills);
  const parsed = parseProjectDocument(serializeProjectDocument(project));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error('project roundtrip failed');
  const restored = getProjectDefinitionLibrary(parsed.value).operators[id]!.definition;
  expect(restored.skills).toEqual(gilberta.skills);
});
