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
  writeProjectTemplate,
  withProjectDefinitions,
  getProjectDefinitionLibrary,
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
    const project = writeProjectTemplate(
      source,
      { kind: 'operator', definition: perlica },
      {
        mode: 'derive',
        id: 'project:operator:edited',
        name: '自定义佩丽卡',
        baseTemplateId: perlica.slug,
      },
    );
    const template = getProjectDefinitionLibrary(project).operators['project:operator:edited']!;
    expect(template.definition.slug).toBe(template.id);
    expect(template.definition.assetSlug).toBe(perlica.slug);
    expect(template.definition.skillGroups).not.toBe(perlica.skillGroups);
    expect(source.definitionLibrary?.operators[template.id]).toBeUndefined();

    const replacement = { ...template.definition, displayName: '新的名称' };
    const updated = writeProjectTemplate(
      project,
      { kind: 'operator', definition: replacement },
      { mode: 'replace', id: template.id },
    );
    expect(updated.definitionLibrary?.operators[template.id]?.definition.displayName).toBe(
      '新的名称',
    );
    expect(updated.definitionLibrary?.operators[template.id]?.definition).not.toBe(replacement);
    expect(template.definition.displayName).toBe('自定义佩丽卡');
    expect(() =>
      writeProjectTemplate(
        project,
        {
          kind: 'operator',
          definition: {
            ...replacement,
            slug: perlica.slug,
          },
        },
        { mode: 'replace', id: template.id },
      ),
    ).toThrow(/does not match template/);
  });
  it('rejects a dangling program entry before writing a template', () => {
    const draft = structuredClone(perlica);
    draft.skills[0]!.scheduledSequences = [{ startFrame: 0, sequence: { $sequence: 'missing' } }];
    expect(() =>
      writeProjectTemplate(
        createEmptyProject({ createdWith: 'test' }),
        { kind: 'operator', definition: draft },
        {
          mode: 'derive',
          id: 'project:operator:dangling',
          baseTemplateId: draft.slug,
          name: 'test',
        },
      ),
    ).toThrow(/missing action graph node: missing/);
  });

  it('checks operator growth, skill groups and talent slots on load as well as on save', () => {
    const id = 'project:operator:bad';
    const next = withProjectOperatorTemplate(
      createEmptyProject({ createdWith: 'test' }),
      id,
      'test',
      perlica,
    );
    const source = getProjectDefinitionLibrary(next).operators[id]!.definition;
    const invalid = {
      ...source,
      skillGroups: [{ ...source.skillGroups[0]!, skillIds: ['missing'] }],
      talents: [],
      attributes: { ...source.attributes, strength: [] },
    };
    const json = JSON.parse(serializeProjectDocument(next));
    json.definitionLibrary.operators[id].definition = invalid;
    const result = parseProjectDocument(json);
    if (result.ok || result.kind !== 'invalid-document')
      throw new Error('expected invalid operator definition');
    const prefix = `$.definitionLibrary.operators["${id}"].definition`;
    expect(result.issues.map(i => i.path)).toEqual(
      expect.arrayContaining(
        ['skillGroups[0].skillIds[0]', 'talents', 'attributes.strength'].map(p => `${prefix}.${p}`),
      ),
    );
    expect(() =>
      writeProjectTemplate(
        next,
        { kind: 'operator', definition: invalid },
        { mode: 'replace', id },
      ),
    ).toThrow(/unknown skill 'missing'/);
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
    let project = createEmptyProject({ createdWith: 'test' });
    project = writeProjectTemplate(
      project,
      { kind: 'weapon', definition: weapon },
      {
        mode: 'derive',
        id: 'project:weapon:copy',
        name: '自定义武器',
        baseTemplateId: weapon.slug,
      },
    );
    project = writeProjectTemplate(
      project,
      { kind: 'gear', definition: gear },
      { mode: 'derive', id: 'project:gear:copy', name: '自定义装备', baseTemplateId: gear.slug },
    );
    project = writeProjectTemplate(
      project,
      { kind: 'gearSet', definition: gearSet },
      {
        mode: 'derive',
        id: 'project:gearSet:copy',
        name: '自定义套装',
        baseTemplateId: gearSet.slug,
      },
    );

    const library = getProjectDefinitionLibrary(project);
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
    const project = writeProjectTemplate(
      createEmptyProject({ createdWith: 'test' }),
      { kind: 'weapon', definition: weapon },
      { mode: 'derive', id: 'project:weapon:1', name: '自定义武器', baseTemplateId: weapon.slug },
    );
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
    const replaced = writeProjectTemplate(
      projectWithScenario,
      { kind: 'weapon', definition: replacement },
      { mode: 'replace', id: custom.slug },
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
    const project = writeProjectTemplate(
      createEmptyProject({ createdWith: 'test' }),
      { kind: 'gear', definition: gear },
      { mode: 'derive', id: 'project:gear:1', name: '自定义装备', baseTemplateId: gear.slug },
    );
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
    const replaced = writeProjectTemplate(
      projectWithScenarios,
      { kind: 'gear', definition: replacement },
      { mode: 'replace', id: custom.slug },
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
    const project = writeProjectTemplate(
      createEmptyProject({ createdWith: 'test' }),
      { kind: 'gearSet', definition: gearSet },
      { mode: 'derive', id: 'project:gearSet:1', name: '自定义套装', baseTemplateId: gearSet.slug },
    );
    const custom = getProjectDefinitionLibrary(project).gearSets['project:gearSet:1']!.definition;
    const replaced = writeProjectTemplate(
      project,
      {
        kind: 'gearSet',
        definition: {
          ...custom,
          displayName: '调整后的套装',
        },
      },
      { mode: 'replace', id: custom.slug },
    );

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
      writeProjectTemplate(
        emptyProject,
        { kind: 'weapon', definition: { ...weapon, baseAttackAtLevelNodes: [] } },
        {
          mode: 'derive',
          id: 'project:weapon:invalid-source',
          name: '非法来源武器',
          baseTemplateId: weapon.slug,
        },
      ),
    ).toThrow(/invalid project weapon definition/);
    const weaponProject = writeProjectTemplate(
      emptyProject,
      { kind: 'weapon', definition: weapon },
      {
        mode: 'derive',
        id: 'project:weapon:invalid-guard',
        name: '武器校验边界',
        baseTemplateId: weapon.slug,
      },
    );
    const customWeapon =
      getProjectDefinitionLibrary(weaponProject).weapons['project:weapon:invalid-guard']!
        .definition;
    expect(() =>
      writeProjectTemplate(
        weaponProject,
        {
          kind: 'weapon',
          definition: {
            ...customWeapon,
            baseAttackAtLevelNodes: [],
          },
        },
        { mode: 'replace', id: customWeapon.slug },
      ),
    ).toThrow(/invalid project weapon definition/);

    const gear = gearDefinitions[0]!;
    const gearProject = writeProjectTemplate(
      emptyProject,
      { kind: 'gear', definition: gear },
      {
        mode: 'derive',
        id: 'project:gear:invalid-guard',
        name: '装备校验边界',
        baseTemplateId: gear.slug,
      },
    );
    const customGear =
      getProjectDefinitionLibrary(gearProject).gears['project:gear:invalid-guard']!.definition;
    expect(() =>
      writeProjectTemplate(
        gearProject,
        {
          kind: 'gear',
          definition: {
            ...customGear,
            baseDefense: -1,
          },
        },
        { mode: 'replace', id: customGear.slug },
      ),
    ).toThrow(/invalid project gear definition/);

    const gearSet = gearSetDefinitions[0]!;
    const gearSetProject = writeProjectTemplate(
      emptyProject,
      { kind: 'gearSet', definition: gearSet },
      {
        mode: 'derive',
        id: 'project:gearSet:invalid-guard',
        name: '套装校验边界',
        baseTemplateId: gearSet.slug,
      },
    );
    const customGearSet =
      getProjectDefinitionLibrary(gearSetProject).gearSets['project:gearSet:invalid-guard']!
        .definition;
    expect(() =>
      writeProjectTemplate(
        gearSetProject,
        {
          kind: 'gearSet',
          definition: {
            ...customGearSet,
            blackboard: { invalid: [] },
          },
        },
        { mode: 'replace', id: customGearSet.slug },
      ),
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
    const project = writeProjectTemplate(
      source,
      { kind: 'globalEffect', definition: preset },
      {
        mode: 'derive',
        id: 'project:globalEffect:edited',
        name: '自定义全局效果',
        baseTemplateId: preset.id,
      },
    );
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
    const updated = writeProjectTemplate(
      project,
      { kind: 'globalEffect', definition: replacement },
      { mode: 'replace', id: template.id, name: '新的名称' },
    );
    const saved = getProjectDefinitionLibrary(updated).globalEffects![template.id]!;
    expect(saved.name).toBe('新的名称');
    expect(saved.definition.buff.attributeModifiers![0]!.value).toBe(0.15);
    expect(saved.definition).not.toBe(replacement);
    expect(template.definition.buff.attributeModifiers!).toHaveLength(1);

    expect(() =>
      writeProjectTemplate(
        project,
        { kind: 'globalEffect', definition: preset },
        {
          mode: 'derive',
          id: 'project:globalEffect:edited',
          name: '重复',
          baseTemplateId: preset.id,
        },
      ),
    ).toThrow(/already exists/);
    expect(() =>
      writeProjectTemplate(
        source,
        { kind: 'globalEffect', definition: preset },
        {
          mode: 'derive',
          id: 'combo-cdr-50-copy',
          name: '错误命名空间',
          baseTemplateId: preset.id,
        },
      ),
    ).toThrow(/project:globalEffect:/);
    expect(() =>
      writeProjectTemplate(
        project,
        {
          kind: 'globalEffect',
          definition: {
            ...replacement,
            id: preset.id,
          },
        },
        { mode: 'replace', id: template.id },
      ),
    ).toThrow(/does not match template/);
    expect(() =>
      writeProjectTemplate(
        project,
        {
          kind: 'globalEffect',
          definition: {
            ...replacement,
            buff: { stackingType: 'invalid' as never },
          },
        },
        { mode: 'replace', id: template.id },
      ),
    ).toThrow(/invalid project global effect definition/);
  });

  it('keeps scenario effect references unchanged when saving a shared effect definition', () => {
    const preset = GLOBAL_EFFECT_PRESETS[0]!;
    let project = writeProjectTemplate(
      createEmptyProject({ createdWith: 'test' }),
      { kind: 'globalEffect', definition: preset },
      {
        mode: 'derive',
        id: 'project:globalEffect:shared',
        name: '共享效果',
        baseTemplateId: preset.id,
      },
    );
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
    const updated = writeProjectTemplate(
      project,
      {
        kind: 'globalEffect',
        definition: {
          ...template.definition,
        },
      },
      { mode: 'replace', id: template.id },
    );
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
    const project = writeProjectTemplate(
      createEmptyProject({ createdWith: 'test' }),
      { kind: 'globalEffect', definition: preset },
      {
        mode: 'derive',
        id: 'project:globalEffect:catalog',
        name: '目录效果',
        baseTemplateId: preset.id,
      },
    );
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
