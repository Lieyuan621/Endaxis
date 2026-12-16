import { describe, expect, it, vi } from 'vitest';
import { createEmptyProject } from '../core/project/createProject';
import { writeProjectTemplate } from '../core/project/projectDefinitionLibrary';
import { withProjectOperatorTemplate } from '../test/projectOperatorTemplateFixture';
import { openProject } from '../application/openProject';
import { createDefaultOperatorInstance } from '../application/editor/loadoutBuildFactory';
import { perlica } from './operators/perlica.generated';
import generatedGear from './equipment/generated/suit_wisdwill01/item_equip_t1_suit_wisdwill01_hand_01.generated';
import { createProjectGameDataRepository } from './projectGameDataRepository';

describe('project game data repository', () => {
  it('loads only requested catalogs and merges concurrent loads of the same catalog', async () => {
    const repository = await createProjectGameDataRepository(undefined);
    const task = repository.ensureDefinitions('operators');
    expect(repository.ensureDefinitions('operators')).toBe(task);
    await task;
    expect(repository.getOperator('perlica')).not.toBeNull();
    expect(repository.getWeapons()).toEqual([]);
    expect(repository.getGears()).toEqual([]);
    expect(repository.getGearSets()).toEqual([]);
    expect(repository.hasDefinitions('operators')).toBe(true);
    expect(repository.hasAllDefinitions()).toBe(false);
    const weapons = repository.ensureDefinitions('weapons');
    expect(repository.ensureDefinitions('weapons')).toBe(weapons);
    await weapons;
    expect(repository.getOperator('perlica')).not.toBeNull();
    expect(repository.getWeapon('wpn_sword_0026')).not.toBeNull();
    expect(repository.getGears()).toEqual([]);
    expect(repository.getGearSets()).toEqual([]);
    expect(repository.hasAllDefinitions()).toBe(false);
  });
  it('loads only referenced definitions before the selection catalog is requested', async () => {
    const repository = await createProjectGameDataRepository({
      scenarios: [
        {
          operators: [
            {
              operatorSlug: 'perlica',
              weaponSlug: 'wpn_sword_0026',
              gearSlug: 'item_equip_t4_parts_wuling02_hand_02',
            },
            { operatorSlug: 'arcane', gearSetSlug: 'suit_wisdwill01' },
          ],
        },
      ],
    });

    expect(repository.getOperators().map(value => value.slug)).toEqual(['perlica', 'arcane']);
    expect(repository.getWeapons().map(value => value.slug)).toEqual(['wpn_sword_0026']);
    expect(repository.getGears().map(value => value.slug)).toEqual([
      'item_equip_t4_parts_wuling02_hand_02',
    ]);
    expect(repository.getGearSets().map(value => value.slug)).toEqual(['suit_wisdwill01']);
    expect(repository.getOperator('typhoeus')).toBeNull();
    expect(repository.hasAllDefinitions()).toBe(false);

    const programs = repository.actionPrograms!;
    const graph = { nodes: {} };
    const compilation = programs.compile(graph, 1);
    await repository.ensureAllDefinitions();

    expect(repository.actionPrograms).toBe(programs);
    expect(repository.actionPrograms!.compile(graph, 1)).toBe(compilation);
    const { operatorDefinitions } = await import('./operators');
    expect(repository.getOperators()).toEqual(operatorDefinitions);
    expect(repository.getOperator('purrchena')).not.toBeNull();
    expect(repository.getWeapon('wpn_sword_0023')).not.toBeNull();
    expect(repository.getWeapon('wpn_sword_0026')).not.toBeNull();
    expect(repository.getOperator('typhoeus')).not.toBeNull();
    expect(repository.hasAllDefinitions()).toBe(true);
  });

  it('does not look for project templates or their audit origins among generated files', async () => {
    const repository = await createProjectGameDataRepository({
      definitionLibrary: {
        operators: {
          'project:operator:1': {
            origin: { templateId: 'perlica' },
            definition: { slug: 'project:operator:1', operatorSlug: 'project:operator:1' },
          },
        },
        weapons: {},
        gears: {},
        gearSets: {},
      },
      scenarios: [{ tracks: [{ operator: { operatorSlug: 'project:operator:1' } }] }],
    });

    expect(repository.getOperators()).toEqual([]);
    expect(repository.hasAllDefinitions()).toBe(false);
  });

  it('并发导入按引用扩充目录，保留选择器的完整目录和旧方案用到的资产', async () => {
    const repository = await createProjectGameDataRepository({ operatorSlug: 'perlica' });
    const common = repository.getCommonDefinitionSources();
    const project = {
      operatorSlug: 'arcane',
      gearSlug: generatedGear.slug,
      weaponSlug: 'wpn_sword_0026',
    };
    await Promise.all([
      repository.ensureProjectDefinitions(project),
      repository.ensureProjectDefinitions({
        operatorSlug: 'typhoeus',
        gearSlug: generatedGear.slug,
      }),
      repository.ensureDefinitions('weapons'),
    ]);
    expect(
      repository
        .getOperators()
        .map(definition => definition.slug)
        .sort(),
    ).toEqual(['arcane', 'perlica', 'typhoeus']);
    expect(repository.getWeapons().length).toBeGreaterThan(1);
    expect(repository.getGears()).toEqual([generatedGear]);
    expect(repository.getGearSets().map(set => set.slug)).toEqual([generatedGear.gearSetSlug]);
    expect(repository.getCommonDefinitionSources()).toBe(common);
    expect(await repository.ensureProjectDefinitions(project)).toBe(false);
    await expect(repository.ensureProjectDefinitions({ operatorSlug: 'missing' })).rejects.toThrow(
      /missing operator/,
    );
    expect(repository.getOperator('perlica')).toBe(perlica);
  });

  it('opens a saved project whose track uses a materialized operator template', async () => {
    const project = withProjectOperatorTemplate(
      createEmptyProject({ createdWith: 'test' }),
      'project:operator:1',
      '自定义佩丽卡',
      perlica,
    );
    project.scenarios[0]!.tracks[0] = {
      id: 'track:1',
      operator: {
        ...createDefaultOperatorInstance(perlica),
        operatorSlug: 'project:operator:1',
      },
      weapon: null,
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
      initialState: { ultimateEnergy: 0 },
      skillCasts: [],
    };

    const repository = await createProjectGameDataRepository(project);
    const result = openProject(project, { gameDataRepository: repository });

    expect(result.ok).toBe(true);
  });

  it('loads the built-in set referenced by a materialized project gear', async () => {
    const project = writeProjectTemplate(
      createEmptyProject({ createdWith: 'test' }),
      { kind: 'gear', definition: generatedGear },
      {
        mode: 'derive',
        id: 'project:gear:1',
        name: '自定义手套',
        baseTemplateId: generatedGear.slug,
      },
    );
    project.scenarios[0]!.tracks[0] = {
      id: 'track:1',
      operator: createDefaultOperatorInstance(perlica),
      weapon: null,
      gears: {
        armor: null,
        gloves: { gearSlug: 'project:gear:1', artificingLevels: generatedGear.traits.map(() => 1) },
        accessory1: null,
        accessory2: null,
      },
      initialState: { ultimateEnergy: 0 },
      skillCasts: [],
    };

    const repository = await createProjectGameDataRepository(project);
    expect(repository.getGearSets().map(value => value.slug)).toContain(generatedGear.gearSetSlug);
    expect(openProject(project, { gameDataRepository: repository }).ok).toBe(true);
  });

  it('loads independent modules and gear dependencies before a delayed first operator finishes', async () => {
    const loaded = new Set<string>();
    const moduleFor = (slug: string) => {
      loaded.add(slug);
      return { default: { slug } };
    };
    vi.doMock('./operators/typhoeus.generated.ts', async () => {
      await vi.waitFor(() =>
        expect(loaded).toEqual(new Set(['arcane', 'wpn_sword_0026', 'suit_agi01'])),
      );
      return moduleFor('typhoeus');
    });
    vi.doMock('./operators/arcane.generated.ts', () => moduleFor('arcane'));
    vi.doMock('./equipment/generated-weapons/sword/wpn_sword_0026.generated.ts', () =>
      moduleFor('wpn_sword_0026'),
    );
    vi.doMock('./equipment/generated-gear-sets/suit_agi01.generated.ts', () =>
      moduleFor('suit_agi01'),
    );
    try {
      const repository = await createProjectGameDataRepository([
        { operatorSlug: 'typhoeus', weaponSlug: 'wpn_sword_0026', gearSetSlug: 'suit_wisdwill01' },
        { operatorSlug: 'arcane', gearSlug: 'item_equip_t2_suit_agi01_hand_01' },
        { operatorSlug: 'arcane', weaponSlug: 'wpn_sword_0026', gearSlug: generatedGear.slug },
        { gearSlug: 'item_equip_t2_suit_agi01_hand_01' },
      ]);
      expect([...loaded].at(-1)).toBe('typhoeus');
      expect(repository.getOperators().map(value => value.slug)).toEqual(['typhoeus', 'arcane']);
      expect(repository.getWeapons().map(value => value.slug)).toEqual(['wpn_sword_0026']);
      expect(repository.getGears().map(value => value.slug)).toEqual([
        'item_equip_t2_suit_agi01_hand_01',
        generatedGear.slug,
      ]);
      expect(repository.getGearSets().map(value => value.slug)).toEqual([
        'suit_wisdwill01',
        'suit_agi01',
      ]);
    } finally {
      vi.doUnmock('./operators/typhoeus.generated.ts');
      vi.doUnmock('./operators/arcane.generated.ts');
      vi.doUnmock('./equipment/generated-weapons/sword/wpn_sword_0026.generated.ts');
      vi.doUnmock('./equipment/generated-gear-sets/suit_agi01.generated.ts');
    }
  });

  it('reports the kind and slug when parallel references cannot be resolved', async () => {
    await expect(
      createProjectGameDataRepository({
        operatorSlug: 'missing-operator',
        weaponSlug: 'missing-weapon',
        gearSlug: 'missing-gear',
      }),
    ).rejects.toThrow("missing operator definition loader 'missing-operator'");
    await expect(createProjectGameDataRepository({ gearSetSlug: 'missing-set' })).rejects.toThrow(
      "missing gear set definition loader 'missing-set'",
    );
  });
});
