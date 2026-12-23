import { boundEntity } from '../../test/compiledGraphEntry';
import { createTestTrack } from '../project/fixtures/track';
import { skillFixture } from '../../test/skillFixture';
import type {
  AbilityEntityDefinition,
  SkillDefinition,
} from '../../../packages/game-data-contract/src/skills.ts';
import type { OperatorPassiveSkillDefinition } from '../../../packages/game-data-contract/src/operators.ts';
import { compileTimeline } from '../../test/compileTimeline';
import { createNodeBattle } from '../../application/simulation/nodeSimulation';
import { gameDataRepository } from '../../data/gameDataRepository';

import { ActionGraphDefinitionRepository } from './actionGraphDefinitionRepository';
import { rootActionSteps } from './actionProgramInspection';
import { describe, expect, it } from 'vitest';
import { createEmptyScenario } from '../project/createProject';
import type { ScenarioDocument } from '../project/schema';
import { perlica } from '../../data/operators/perlica.generated';
import { placeSkillGroup } from '../../application/editor/skillGroupPlacement';
import { compileOperatorSkills } from './compileScenarioTimeline';
import type { OperatorDefinition } from '../game-data/operatorDefinition';
import { compileOperatorComboSkillConditions } from './compileOperatorComboSkillConditions';
import { typhoeus } from '../../data/operators/typhoeus.generated';

it('展示组重命名、重排不改变技能养成、费用或原生连携条件', () => {
  const build = {
    ...createScenario().tracks[0]!.operator!,
    operatorSlug: typhoeus.slug,
    talentStates: Object.fromEntries(
      typhoeus.talents.map((talent, index) => [index, talent.levels]),
    ),
    potential: 5,
  };
  const regrouped: OperatorDefinition = {
    ...typhoeus,
    skillGroups: typhoeus.skillGroups
      .map((group, index) => ({ ...group, key: `presentation-${index}` }))
      .toReversed(),
  };
  const repository = new ActionGraphDefinitionRepository();
  const compile = (operator: OperatorDefinition) =>
    compileOperatorSkills({
      operatorId: 'track:0',
      build,
      operator,
      programs: repository,
    }).skills.toSorted((a, b) => a.skillId.localeCompare(b.skillId));
  expect(compile(regrouped)).toEqual(compile(typhoeus));
  expect(compileOperatorComboSkillConditions(regrouped, build, { programs: repository })).toEqual(
    compileOperatorComboSkillConditions(typhoeus, build, { programs: repository }),
  );
});

function createScenario(): ScenarioDocument {
  const scenario = createEmptyScenario('scenario:1', '佩丽卡编译样本');

  scenario.tracks[0] = createTestTrack('track:0', perlica.slug);
  return scenario;
}

function index() {
  return {
    actionPrograms: new ActionGraphDefinitionRepository(),
    getOperator: (slug: string) => (slug === perlica.slug ? perlica : null),
    getCommonDefinitionSources: () => [],
  };
}

function place(scenario: ScenarioDocument, skillGroupKey: string, startFrame: number) {
  let nextId = scenario.tracks[0]!.skillCasts.length;
  return placeSkillGroup({
    scenario,
    trackIndex: 0,
    operator: perlica,
    skillGroupKey,
    startFrame,
    ids: { allocate: kind => `${kind}:${++nextId}` },
  }).scenario;
}

function requireSingleSkill(skillGroupKey: string): SkillDefinition {
  const group = perlica.skillGroups.find(candidate => candidate.key === skillGroupKey);
  if (group === undefined) {
    throw new Error(`expected single-skill group '${skillGroupKey}'`);
  }
  if (group.skillIds.length !== 1) throw new Error('expected one skill');
  return perlica.skills.find(skill => skill.key === group.skillIds[0])!;
}

describe('compileResolvedScenarioTimeline', () => {
  it('Switch 的候选伤害保留步骤 key，不预写施放 hitId', () => {
    const scenario = place(createScenario(), 'battleSkill', 0);
    const cast = scenario.tracks[0]!.skillCasts[0]!;
    cast.customDefinition = skillFixture({
      key: 'chr_0004_pelica_normal_skill',
      skillType: 'battleSkill',
      levelSource: 'battleSkill',
      timelineBlockFrames: 1,
      scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'switch' } }],
      actionGraph: {
        main: {
          nodes: {
            switch: {
              action: {
                kind: 'switch',
                parameters: { choice: { kind: 'constant', value: 0 }, alwaysNext: true },
                options: [0, 1].map(value => ({
                  value: { kind: 'constant', value },
                  sequence: { $sequence: `case${value}` },
                })),
              },
              next: null,
            },
            case0: {
              action: {
                kind: 'dealDamage',
                key: 'case0',
                parameters: { damageType: 'physical', attackScale: 1, tags: [] },
              },
              next: null,
            },
            case1: {
              action: {
                kind: 'dealDamage',
                key: 'case1',
                parameters: { damageType: 'physical', attackScale: 1, tags: [] },
              },
              next: null,
            },
          },
        },
        macros: {},
      },
    });
    const program = compileTimeline(scenario, index()).operators[0]!.skillCasts.find(
      binding => binding.castId === cast.id,
    )!.program;
    const step = rootActionSteps(program.timelineActions[0]!.sequence)[0]!;
    if (step.kind !== 'switch') throw new Error('expected switch');
    expect(step.options.map(option => rootActionSteps(option.sequence)[0]!.key)).toEqual([
      'case0',
      'case1',
    ]);
    expect(step.options.map(option => rootActionSteps(option.sequence)[0]!.hitId)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('copies cast-specific simulation inputs into the input instead of the skill program', () => {
    const scenario = place(createScenario(), 'battleSkill', 0);
    scenario.tracks[0]!.skillCasts[0]!.simulationInputs = {
      randomSeed: 7,
    };

    const compiled = compileTimeline(scenario, index());

    expect(compiled.inputs[0]?.simulationInputs).toEqual({
      randomSeed: 7,
    });
  });

  it('combines read-only common Buffs with operator-owned Buffs without a skill level', () => {
    const operator = {
      ...perlica,
      buffDefinitions: {
        buff_chr_fixture_owned: { stackingType: 'refresh' as const },
      },
    };
    const compiled = compileTimeline(createScenario(), {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [
        {
          id: 'common',
          buffDefinitions: { buff_common_fixture: { stackingType: 'unlimited' } },
        },
      ],
    });

    expect(compiled.operators[0]?.buffDefinitions).toEqual({
      buff_common_fixture: { stackingType: 'unlimited' },
      buff_chr_fixture_owned: { stackingType: 'refresh' },
    });
  });

  it('compiles ability entity additions and overrides from a project operator template', () => {
    const scenario = place(createScenario(), 'battleSkill', 0);
    scenario.tracks[0]!.skillCasts[0]!.customDefinition = skillFixture({
      key: 'chr_0004_pelica_normal_skill',
      skillType: 'battleSkill',
      levelSource: 'battleSkill',
      timelineBlockFrames: 1,
      scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'spawn-generated' } }],
      actionGraph: {
        main: {
          nodes: {
            'spawn-generated': {
              action: {
                kind: 'spawnAbilityEntity',
                parameters: {
                  bornAt: { kind: 'owner' as const },
                  abilityEntityId: 'generated',
                  dieWhenSourceDies: false,
                },
              },
              next: 'spawn-custom',
            },
            'spawn-custom': {
              action: {
                kind: 'spawnAbilityEntity',
                parameters: {
                  bornAt: { kind: 'owner' as const },
                  abilityEntityId: 'custom',
                  dieWhenSourceDies: false,
                },
              },
              next: null,
            },
          },
        },
        macros: {},
      },
    });
    const operator = {
      ...perlica,
      abilityEntityDefinitions: {
        ...perlica.abilityEntityDefinitions,
        generated: {
          lifetime: { kind: 'limited' as const, durationSeconds: 3 },
        },
        custom: {
          lifetime: { kind: 'infinite' as const },
        },
      },
    };

    const compiled = compileTimeline(scenario, {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [],
    });

    const graph = compiled.operators[0]!.skillCasts[0]!.program.timelineActions[0]!.sequence.graph;
    expect(boundEntity(graph, 'generated').lifetime).toEqual({
      kind: 'limited',
      durationSeconds: 3,
    });
    expect(boundEntity(graph, 'custom').lifetime).toEqual({ kind: 'infinite' });
  });

  it('同一技能的重复放置共用已编译动作，不同技能块保留独立施放身份和自定义覆盖', () => {
    const scenario = place(createScenario(), 'battleSkill', 0);
    const casts = scenario.tracks[0]!.skillCasts;
    const first = casts[0]!;
    casts.push(
      { ...first, id: 'repeat', placement: { startFrame: 60 } },
      {
        ...first,
        id: 'custom',
        placement: { startFrame: 120 },
        customDefinition: {
          ...requireSingleSkill('battleSkill'),
          blackboard: { custom_marker: 42 },
        },
      },
    );
    const operator = compileTimeline(scenario, index()).operators[0]!;
    const [original, repeat, custom] = operator.skillCasts;
    const fixed = operator.skills.find(skill => skill.skillId === original!.program.skillId)!;
    expect(operator.skillCasts.map(item => item.castId)).toEqual([first.id, 'repeat', 'custom']);
    expect(original!.program).toBe(fixed);
    expect(repeat!.program).toBe(fixed);
    expect(custom!.program).not.toBe(fixed);
    expect(custom!.program.initialBlackboard.custom_marker).toBe(42);
    expect(fixed.initialBlackboard).not.toHaveProperty('custom_marker');
  });

  it('keeps runtime catalog skills separate from placed casts', () => {
    const baseScenario = place(createScenario(), 'battleSkill', 60);
    const base = requireSingleSkill('battleSkill');
    const operator = {
      ...perlica,
      skillSlots: perlica.skillSlots?.map(slot =>
        slot.key === 'battleSkill'
          ? { ...slot, replacementSkillKeys: ['battleSkillVariant'] }
          : slot,
      ),
      skills: [...perlica.skills, { ...base, key: 'battleSkillVariant' }],
      skillGroups: perlica.skillGroups.map(group =>
        group.key === 'battleSkill'
          ? { ...group, skillIds: [...group.skillIds, 'battleSkillVariant'] }
          : group,
      ),
    };

    const compiled = compileTimeline(baseScenario, {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [],
    });

    expect(compiled.inputs).toMatchObject([
      {
        frame: 60,
        operatorId: 'track:0',
        skillId: 'chr_0004_pelica_normal_skill',
        castId: 'skillCast:1',
        action: 'battleSkill',
        operationType: 'battleSkill',
      },
    ]);
    expect(
      compiled.operators[0]!.skillCasts.map(binding => [binding.program.skillId, binding.castId]),
    ).toEqual([['chr_0004_pelica_normal_skill', 'skillCast:1']]);
    expect(compiled.operators[0]!.skillSlotGroups).toContainEqual(
      expect.objectContaining({
        key: 'battleSkill',
        input: 'battleSkill',
        baseSkillKey: 'chr_0004_pelica_normal_skill',
        replacementSkillKeys: ['battleSkillVariant'],
      }),
    );

    const explicit = placeSkillGroup({
      scenario: baseScenario,
      trackIndex: 0,
      operator,
      skillGroupKey: 'battleSkill',
      skillKey: 'battleSkillVariant',
      startFrame: 90,
      ids: { allocate: kind => `${kind}:replacement` },
    }).scenario;
    const explicitCompiled = compileTimeline(explicit, {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [],
    });
    const [original, replacement] = explicitCompiled.inputs;
    expect(replacement?.bindingKey).not.toBe(original?.bindingKey);
    expect(replacement).toMatchObject({
      declarationOrder: 1,
      frame: 90,
      operatorId: 'track:0',
      skillId: 'battleSkillVariant',
      castId: 'skillCast:replacement',
      action: 'battleSkill',
      operationType: 'battleSkill',
    });
    expect(explicitCompiled.operators[0]!.skillCasts).toContainEqual(
      expect.objectContaining({
        castId: 'skillCast:replacement',
        program: expect.objectContaining({ skillId: 'battleSkillVariant' }),
      }),
    );
  });

  it('does not let multiple library placements redefine an explicit runtime slot', () => {
    const scenario = place(createScenario(), 'battleSkill', 60);
    const base = requireSingleSkill('battleSkill');
    const comboInput = { ...base, key: 'battleSkillCombo' };
    const operator = {
      ...perlica,
      skills: [...perlica.skills, comboInput, { ...base, key: 'battleSkillEnd' }],
      skillSlots: perlica.skillSlots?.map(slot =>
        slot.key === 'battleSkill' ? { ...slot, replacementSkillKeys: ['battleSkillEnd'] } : slot,
      ),
      skillGroups: perlica.skillGroups.map(group =>
        group.key === 'battleSkill'
          ? {
              ...group,
              skillIds: [base.key, comboInput.key],
            }
          : group,
      ),
    };

    const compiled = compileTimeline(scenario, {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [],
    });

    expect(compiled.operators[0]!.skillSlotGroups).toContainEqual(
      expect.objectContaining({
        key: 'battleSkill',
        input: 'battleSkill',
        baseSkillKey: 'chr_0004_pelica_normal_skill',
        replacementSkillKeys: ['battleSkillEnd'],
      }),
    );
  });

  it('does not infer native default input slots from library presentation groups', () => {
    const scenario = createScenario();
    const basicGroup = perlica.skillGroups.find(group => group.operationType === 'basicAttack')!;
    const baseSkill = perlica.skills.find(skill => skill.key === basicGroup.skillIds[0])!;
    const operator = {
      ...perlica,
      skills: [...perlica.skills, { ...baseSkill, key: 'enhancedBasicAttack1' }],
      skillGroups: [
        ...perlica.skillGroups,
        {
          key: 'enhancedBasicAttack',
          operationType: 'basicAttack' as const,
          nameKey: 'skillNames.enhanced' as const,
          skillIds: ['enhancedBasicAttack1'],
        },
      ],
    };

    const compiled = compileTimeline(scenario, {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [],
    });

    expect(compiled.operators[0]!.skillSlotGroups.map(slot => slot.key)).toEqual(
      operator.skillSlots?.map(slot => slot.key),
    );
    expect(compiled.operators[0]!.skillSlotGroups).not.toContainEqual(
      expect.objectContaining({ key: 'enhancedBasicAttack' }),
    );
  });

  it('compiles a routed replacement with its execution type and level while keeping the slot identity', () => {
    const scenario = place(createScenario(), 'battleSkill', 60);
    scenario.tracks[0]!.operator!.skillLevels.battleSkill = 3;
    scenario.tracks[0]!.operator!.skillLevels.comboSkill = 7;
    const routed: SkillDefinition = skillFixture({
      key: 'battleSkillRoutedToCombo',
      skillType: 'comboSkill',
      levelSource: 'comboSkill',
      timelineBlockFrames: 1,
      costs: [{ resource: 'sp', value: [10, 20, 30, 40, 50, 60, 70] }],
      costFrame: 0,
      scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'deal' } }],
      actionGraph: {
        main: {
          nodes: {
            deal: {
              action: {
                kind: 'dealDamage',
                parameters: {
                  damageType: 'physical',
                  attackScale: [1, 2, 3, 4, 5, 6, 7],
                  tags: [],
                },
              },
              next: null,
            },
          },
        },
        macros: {},
      },
    });
    const operator = {
      ...perlica,
      skillSlots: perlica.skillSlots?.map(slot =>
        slot.key === 'battleSkill'
          ? { ...slot, replacementSkillKeys: ['battleSkillRoutedToCombo'] }
          : slot,
      ),
      skills: [...perlica.skills, routed, { ...routed, key: 'comboSkill' }],
      routedReplacementSkills: [{ skillId: routed.key, executionSkillKey: 'comboSkill' }],
      skillGroups: perlica.skillGroups.map(group =>
        group.key === 'battleSkill'
          ? { ...group, skillIds: [...group.skillIds, routed.key] }
          : group,
      ),
    };

    const explicit = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator,
      skillGroupKey: 'battleSkill',
      skillKey: routed.key,
      startFrame: 90,
      ids: { allocate: kind => `${kind}:routed` },
    }).scenario;
    const compiled = compileTimeline(explicit, {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [],
    });
    const variant = compiled.operators[0]!.skillCasts.find(
      binding => binding.program.skillId === 'battleSkillRoutedToCombo',
    )!.program;

    expect(variant).toMatchObject({
      skillType: 'comboSkill',
      costs: [{ resource: 'sp', value: 70 }],

      executionSkillId: 'comboSkill',
    });
    expect(rootActionSteps(variant.timelineActions[0]!.sequence)[0]).toMatchObject({
      kind: 'dealDamage',
      parameters: { attackScale: 7 },
    });
    expect(compiled.operators[0]!.skillSlotGroups).toContainEqual(
      expect.objectContaining({
        key: 'battleSkill',
        input: 'battleSkill',
        baseSkillKey: 'chr_0004_pelica_normal_skill',
        replacementSkillKeys: ['battleSkillRoutedToCombo'],
      }),
    );
  });

  it('preserves the declaration order of same-frame inputs', () => {
    let scenario = place(createScenario(), 'battleSkill', 60);
    scenario = place(scenario, 'ultimate', 60);

    expect(compileTimeline(scenario, index()).inputs).toMatchObject([
      {
        declarationOrder: 0,
        frame: 60,
        operatorId: 'track:0',
        skillId: 'chr_0004_pelica_normal_skill',
        castId: 'skillCast:1',
        action: 'battleSkill',
        operationType: 'battleSkill',
      },
      {
        frame: 60,
        operatorId: 'track:0',
        skillId: 'chr_0004_pelica_ultimate_skill',
        declarationOrder: 1,
        castId: 'skillCast:2',
        action: 'ultimate',
        operationType: 'ultimate',
      },
    ]);
  });

  it('compiles a basic-attack placement as four ordered inputs', () => {
    const scenario = place(createScenario(), 'basicAttack', 30);
    const casts = scenario.tracks[0]!.skillCasts;

    expect(compileTimeline(scenario, index()).inputs).toMatchObject(
      casts.map((cast, declarationOrder) => ({
        declarationOrder,
        frame: cast.placement.startFrame,
        operatorId: 'track:0',
        skillId: cast.source.kind === 'operatorSkill' ? cast.source.skillKey : '',
        castId: cast.id,
        action: 'basicAttack',
        operationType: 'basicAttack',
      })),
    );
  });

  it('omits explicitly disabled casts', () => {
    const scenario = place(createScenario(), 'battleSkill', 60);
    scenario.tracks[0]!.skillCasts[0]!.presentation = { disabled: true };

    expect(compileTimeline(scenario, index()).inputs).toEqual([]);
  });

  it.each(['none', 'head', 'middle', 'all'] as const)(
    '连续组跳过 %s 禁用成员，始终保留原头锚点',
    disabled => {
      const scenario = place(createScenario(), 'basicAttack', -12);
      const casts = scenario.tracks[0]!.skillCasts;
      for (let i = 1; i < casts.length; i += 1)
        casts[i]!.placement = { afterCastId: casts[i - 1]!.id };
      for (const [i, cast] of casts.entries()) {
        if (
          disabled === 'all' ||
          (disabled === 'head' && i === 0) ||
          (disabled === 'middle' && i === 1)
        )
          cast.presentation = { disabled: true };
      }
      const before = structuredClone(scenario);
      const compiled = compileTimeline(scenario, index());
      const enabled = casts.filter(cast => !cast.presentation?.disabled);
      expect(compiled.inputs.map(input => [input.castId, input.declarationOrder])).toEqual(
        enabled.map(cast => [cast.id, casts.indexOf(cast)]),
      );
      expect(compiled.inputs.every(input => input.frame === -12)).toBe(true);
      expect(compiled.skillInputGroups).toEqual(
        enabled.length === 0
          ? []
          : [
              {
                anchorCastId: casts[0]!.id,
                castIds: enabled.map(cast => cast.id),
              },
            ],
      );
      expect(compiled.operators[0]!.skillCasts.map(binding => binding.castId)).toEqual(
        enabled.map(cast => cast.id),
      );
      expect(scenario).toEqual(before);
    },
  );

  it('连续组即使声明顺序不同于引用顺序，也按引用衔接并保留同帧声明序号', () => {
    const scenario = place(createScenario(), 'basicAttack', 30);
    const [first, second, third, fourth] = scenario.tracks[0]!.skillCasts;
    second!.placement = { afterCastId: first!.id };
    third!.placement = { afterCastId: second!.id };
    fourth!.placement = { startFrame: 100 };
    scenario.tracks[0]!.skillCasts = [third!, first!, fourth!, second!];
    const compiled = compileTimeline(scenario, index());
    expect(compiled.skillInputGroups).toEqual([
      { anchorCastId: first!.id, castIds: [first!.id, second!.id, third!.id] },
    ]);
    expect(
      compiled.inputs.map(input => [input.castId, input.frame, input.declarationOrder]),
    ).toEqual([
      [third!.id, 30, 0],
      [first!.id, 30, 1],
      [second!.id, 30, 3],
      [fourth!.id, 100, 2],
    ]);
  });

  it('compiles an active ultimate-cost potential into the runtime program', () => {
    const scenario = createScenario();
    scenario.tracks[0]!.operator!.potential = 1;
    const operator = {
      ...perlica,
      potentials: [
        {
          levels: 1,
          modifiers: [
            {
              kind: 'multiplySkillCost' as const,
              skillKey: requireSingleSkill('ultimate').key,
              resource: 'ultimateEnergy' as const,
              multiplier: 0.85,
            },
          ],
        },
      ],
    };

    const compiled = compileTimeline(place(scenario, 'ultimate', 60), {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [],
    });
    const ultimate = compiled.operators[0]!.skillCasts.find(
      binding => binding.program.skillId === 'chr_0004_pelica_ultimate_skill',
    )?.program;

    expect(ultimate?.costs).toEqual([{ resource: 'ultimateEnergy', value: 68 }]);
  });

  it('compiles a complete custom definition with the current skill level', () => {
    const scenario = place(createScenario(), 'battleSkill', 60);
    const cast = scenario.tracks[0]!.skillCasts[0]!;
    const template = requireSingleSkill('battleSkill');
    cast.customDefinition = {
      ...structuredClone(template),
      timelineBlockFrames: 99,
      costs: [
        {
          resource: 'sp',
          value: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 123],
        },
      ],
    };

    const compiled = compileTimeline(scenario, index());
    const binding = compiled.operators[0]!.skillCasts[0]!;
    const program = binding.program;

    expect(binding.castId).toBe(cast.id);
    expect(program.skillId).toBe('chr_0004_pelica_normal_skill');
    expect(program.timelineBlockFrames).toBe(99);
    expect(program.costs).toEqual([{ resource: 'sp', value: 123 }]);
  });

  it('keeps local step keys through root and child sequences without binding cast hit IDs', () => {
    const scenario = place(createScenario(), 'battleSkill', 60);
    const cast = scenario.tracks[0]!.skillCasts[0]!;
    cast.customDefinition = skillFixture({
      key: 'chr_0004_pelica_normal_skill',
      skillType: 'battleSkill',
      levelSource: 'battleSkill',
      timelineBlockFrames: 30,
      scheduledSequences: [{ startFrame: 5, sequence: { $sequence: 'root-hit' } }],
      actionGraph: {
        main: {
          nodes: {
            'root-hit': {
              action: {
                key: 'root-hit',
                kind: 'dealDamage',
                parameters: { damageType: 'physical', attackScale: 1, tags: [] },
              },
              next: 'spawn',
            },
            spawn: {
              action: {
                kind: 'spawnAbilityEntity',
                parameters: {
                  bornAt: { kind: 'owner' as const },
                  abilityEntityId: 'ability:test',
                  dieWhenSourceDies: false,
                  inheritActionBlackboard: true,
                  definition: {
                    lifetime: { kind: 'limited', durationSeconds: 1 },
                    childSkill: {
                      nativeSkillType: 'normalSkill' as const,
                      naturalDurationFrames: 30,
                      castResource: {
                        costFrame: 0,
                        cooldownSeconds: 0,
                        maxChargeTime: 1,
                        cost: { resource: 'sp' as const, value: 0, availabilityThreshold: 0 },
                      },
                      skillId: 'child',
                      scheduledSequences: [{ startFrame: 3, sequence: { $sequence: 'child-hit' } }],
                      actionGraph: {
                        main: {
                          nodes: {
                            'child-hit': {
                              action: {
                                key: 'child-hit',
                                kind: 'dealDamage',
                                parameters: { damageType: 'physical', attackScale: 1, tags: [] },
                              },
                              next: null,
                            },
                          },
                        },
                        macros: {},
                      },
                    },
                  },
                },
              },
              next: null,
            },
          },
        },
        macros: {},
      },
    });

    const program = compileTimeline(scenario, index()).operators[0]!.skillCasts[0]!.program;
    const root = rootActionSteps(program.timelineActions[0]!.sequence)[0]!;
    const spawn = rootActionSteps(program.timelineActions[0]!.sequence)[1]!;
    expect(root.key).toBe('root-hit');
    expect(root.hitId).toBeUndefined();
    expect(spawn.kind).toBe('spawnAbilityEntity');
    if (spawn.kind !== 'spawnAbilityEntity') throw new Error('expected spawn step');
    expect(
      rootActionSteps(spawn.parameters.definition!.childSkill?.timelineActions[0]?.sequence!)[0]
        ?.hitId,
    ).toBeUndefined();
  });

  it('applies active operator upgrades after compiling a custom definition', () => {
    const scenario = place(createScenario(), 'ultimate', 60);
    scenario.tracks[0]!.operator!.potential = 1;
    const cast = scenario.tracks[0]!.skillCasts[0]!;
    const template = requireSingleSkill('ultimate');
    cast.customDefinition = {
      ...structuredClone(template),
      costs: [{ resource: 'ultimateEnergy', value: 100 }],
    };
    const operator = {
      ...perlica,
      potentials: [
        {
          levels: 1,
          modifiers: [
            {
              kind: 'multiplySkillCost' as const,
              skillKey: requireSingleSkill('ultimate').key,
              resource: 'ultimateEnergy' as const,
              multiplier: 0.85,
            },
          ],
        },
      ],
    };

    const compiled = compileTimeline(scenario, {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonDefinitionSources: () => [],
    });

    expect(compiled.operators[0]!.skillCasts[0]!.program.costs).toEqual([
      { resource: 'ultimateEnergy', value: 85 },
    ]);
  });

  it('rejects a dangling skill identity', () => {
    const scenario = place(createScenario(), 'battleSkill', 60);
    const cast = scenario.tracks[0]!.skillCasts[0]!;
    if (cast.source.kind !== 'operatorSkill') throw new Error('unexpected fixture source');
    cast.source.skillKey = 'missing';

    expect(() => compileTimeline(scenario, index())).toThrow("has no skill 'missing'");
  });
});

it('场景中的技能、Buff 和实体各自编译自己的图', () => {
  const scenario = place(createScenario(), 'battleSkill', 30);
  const sourceSkill = requireSingleSkill('battleSkill');
  const independentSkill: SkillDefinition = skillFixture({
    ...sourceSkill,
    scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'spawnLocal' } }],
    actionGraph: {
      main: {
        nodes: {
          spawnLocal: {
            action: {
              kind: 'spawnAbilityEntity' as const,
              parameters: {
                bornAt: { kind: 'owner' as const },
                abilityEntityId: 'localChild',
                dieWhenSourceDies: false,
              },
            },
            next: null,
          },
        },
      },
      macros: {},
    },
  });
  const track = scenario.tracks[0]!;
  track.operator!.skillLevels.basicAttack = 2;
  const basicKey = 'chr_0004_pelica_attack1';
  track.skillCasts.push({
    id: 'basic',
    placement: { startFrame: 150 },
    source: { kind: 'operatorSkill', skillGroupKey: 'basicAttack', skillKey: basicKey },
    customDefinition: skillFixture({
      key: basicKey,
      timelineBlockFrames: 1,
      scheduledSequences: independentSkill.scheduledSequences,
      actionGraph: independentSkill.actionGraph,
    }),
  });
  const graphOperator: OperatorDefinition = {
    ...perlica,
    abilityEntityDefinitions: {
      ...perlica.abilityEntityDefinitions,
      localChild: {
        lifetime: { kind: 'infinite' as const },
        childSkill: {
          nativeSkillType: 'normalSkill' as const,
          naturalDurationFrames: 30,
          castResource: {
            costFrame: 0,
            cooldownSeconds: 0,
            maxChargeTime: 1,
            cost: { resource: 'sp' as const, value: 0, availabilityThreshold: 0 },
          },
          skillId: 'local-child',
          scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'localEntityAction' } }],
          actionGraph: {
            main: {
              nodes: {
                localEntityAction: {
                  action: {
                    kind: 'dealStagger' as const,
                    parameters: { value: Array.from({ length: 12 }, (_, i) => i + 1) },
                  },
                  next: null,
                },
              },
            },
            macros: {},
          },
        },
      },
    },
    buffDefinitions: {
      ...perlica.buffDefinitions,
      localBuff: {
        stackingType: 'unlimited' as const,
        lifecycleSequences: { start: [{ $sequence: 'buffEntry' }] },
        actionGraph: {
          main: {
            nodes: {
              buffEntry: {
                action: { kind: 'dealStagger' as const, parameters: { value: 3 } },
                next: null,
              },
            },
          },
          macros: {},
        },
      },
    },
    skills: perlica.skills.map(skill =>
      skill.key === independentSkill.key ? independentSkill : skill,
    ),
  };
  const compiled = compileTimeline(scenario, {
    actionPrograms: new ActionGraphDefinitionRepository(),
    getOperator: slug => (slug === perlica.slug ? graphOperator : null),
    getCommonDefinitionSources: () => [],
  });
  const cast = compiled.operators[0]!.skillCasts[0]!.program;
  expect(cast.skillId).toBe(sourceSkill.key);
  expect(cast.timelineActions.length).toBeGreaterThan(0);
  const sequence = cast.timelineActions[0]!.sequence;
  if ('steps' in sequence) throw new Error('expected compiled graph entry');
  expect([...sequence.graph.nodes.keys()].some(id => id.startsWith('[null,'))).toBe(true);
  const localChild = boundEntity(sequence.graph, 'localChild');
  const childEntry = localChild?.childSkill?.timelineActions[0]?.sequence;
  expect(childEntry?.entry).toBe('[null,"localEntityAction"]');
  expect(childEntry?.graph).not.toBe(sequence.graph);
  const buffStart =
    compiled.operators[0]!.buffDefinitions!.localBuff!.lifecycleSequences!.start![0]!;
  if ('steps' in buffStart) throw new Error('expected compiled graph entry');
  expect(buffStart.graph.nodes.get(buffStart.entry!)!.action).toMatchObject({
    parameters: { value: 3 },
  });
  // 两个技能引用同名的能力实体，实际子技能使用各自施放时的等级。
  const battle = createNodeBattle(
    {
      ...gameDataRepository,
      getOperator: slug =>
        slug === graphOperator.slug ? graphOperator : gameDataRepository.getOperator(slug),
    },
    scenario,
    200,
  );
  const entries = battle.run().receiptHistory.toArray();
  expect(
    entries
      .filter(entry => entry.event === 'PoiseApplied')
      .map(entry => entry.data!.calculationValue),
  ).toEqual([12, 2]);
});

it('不含过渡总图的干员能分别编译主动技能与常驻被动', () => {
  const scenario = place(createScenario(), 'battleSkill', 30);
  scenario.tracks[0]!.operator!.talentStates = { 0: 2 };
  const skill = requireSingleSkill('battleSkill');
  const battleGroup = perlica.skillGroups.find(group => group.key === 'battleSkill')!;
  const independentPassive: OperatorPassiveSkillDefinition = {
    key: 'native-passive',
    enableSequence: { $sequence: 'entry' },
    actionGraph: {
      main: {
        nodes: {
          entry: { action: { kind: 'dealStagger', parameters: { value: 7 } }, next: null },
        },
      },
      macros: {},
    },
  };
  const graphlessOperator: OperatorDefinition = {
    ...perlica,
    skillGroups: [battleGroup],
    skills: [skill],
    plungingAttack: undefined,
    buffDefinitions: {},
    abilityEntityDefinitions: {},
    comboSkillConditions: [],
    passiveSkills: [independentPassive],
    eventHandlers: [],
    talents: [
      {
        levels: 2,
        attachedBuffs: [{ buffId: 'native-buff', blackboardAssignments: { power: [3, 7] } }],
      },
    ],
    potentials: [],
    dodgeSkillId: undefined,
    entityBlackboardInitializers: [],
    skillSlots: perlica.skillSlots!.filter(slot => slot.key === 'battleSkill'),
  };
  const compiled = compileTimeline(scenario, {
    actionPrograms: new ActionGraphDefinitionRepository(),
    getOperator: slug => (slug === perlica.slug ? graphlessOperator : null),
    getCommonDefinitionSources: () => [],
  });
  const entry = compiled.operators[0]!.skillCasts[0]!.program.timelineActions[0]!.sequence;
  expect('steps' in entry).toBe(false);
  if ('steps' in entry) return;
  expect(entry.graph.nodes.size).toBeGreaterThan(0);
  const passive = compiled.operators[0]!.passivePrograms[0]!.enableSequence;
  expect('steps' in passive).toBe(false);
  if ('steps' in passive) return;
  expect(passive.graph).not.toBe(entry.graph);
  expect(passive.graph.nodes.get(passive.entry!)!.action).toMatchObject({
    parameters: { value: 7 },
  });
  expect(rootActionSteps(compiled.operators[0]!.initializationPrograms[0]!.sequence)).toMatchObject(
    [
      {
        kind: 'applyBuff',
        parameters: {
          buffs: [{ buffId: 'native-buff', blackboardAssignments: { power: { value: 7 } } }],
        },
      },
    ],
  );
});

it('binds graph timeline casts and custom overrides without losing cast or input identity', () => {
  const scenario = place(createScenario(), 'battleSkill', 30);
  const track = scenario.tracks[0]!;
  const source = track.skillCasts[0]!;
  const customSkill: SkillDefinition = skillFixture({
    ...requireSingleSkill('battleSkill'),
    blackboard: { custom_marker: 42 },
  });
  const casts = [
    source,
    { ...source, id: 'custom-cast', customDefinition: customSkill },
    { ...source, id: 'disabled-cast', presentation: { disabled: true } },
  ];
  const programs = compileOperatorSkills(
    {
      operatorId: track.id,
      build: track.operator!,
      operator: perlica,
      programs: new ActionGraphDefinitionRepository(),
    },
    casts,
  ).skillCasts;
  expect(programs.map(binding => binding.castId)).toEqual([source.id, 'custom-cast']);
  expect(programs[1]!.program.initialBlackboard.custom_marker).toBe(42);
  for (const binding of programs)
    for (const action of binding.program.timelineActions)
      expect('steps' in action.sequence).toBe(false);
});

it('keeps a routed cast custom graph and blackboard instead of substituting the official body', () => {
  const track = place(createScenario(), 'battleSkill', 30).tracks[0]!;
  const wrapper = { ...requireSingleSkill('battleSkill'), key: 'routed-battle' };
  const operator: OperatorDefinition = {
    ...perlica,
    skills: [...perlica.skills, wrapper],
    routedReplacementSkills: [
      { skillId: wrapper.key, executionSkillKey: requireSingleSkill('comboSkill').key },
    ],
    skillGroups: perlica.skillGroups.map(group =>
      group.key === 'battleSkill'
        ? { ...group, skillIds: [...group.skillIds, wrapper.key] }
        : group,
    ),
  };
  const cast = {
    ...track.skillCasts[0]!,
    source: { kind: 'operatorSkill' as const, skillGroupKey: 'battleSkill', skillKey: wrapper.key },
    customDefinition: {
      ...wrapper,
      blackboard: { custom_marker: 42 },
      scheduledSequences: [],
      actionGraph: { main: { nodes: {} }, macros: {} },
    },
  };
  const { skills, skillCasts } = compileOperatorSkills(
    {
      operatorId: track.id,
      build: track.operator!,
      operator,
      programs: new ActionGraphDefinitionRepository(),
    },
    [cast, { ...cast, id: 'regular', customDefinition: undefined }],
  );
  const [binding, placed] = skillCasts;
  const fixed = skills.find(program => program.skillId === wrapper.key)!;
  expect(binding!.program.initialBlackboard.custom_marker).toBe(42);
  expect(binding!.program.timelineActions).toEqual([]);
  expect(binding!.program.executionSkillId).toBe(requireSingleSkill('comboSkill').key);
  expect(placed!.program).toBe(fixed);
  expect(fixed.executionSkillId).toBe(binding!.program.executionSkillId);
  expect(fixed.timelineActions[0]!.sequence.callSite).toContain(
    requireSingleSkill('comboSkill').key,
  );
});

it('keeps common ability entity child programs in their own graph across ID collisions', () => {
  const scenario = place(createScenario(), 'battleSkill', 30);
  const skill = requireSingleSkill('battleSkill');
  const graphOperator: OperatorDefinition = {
    ...perlica,
    skills: perlica.skills.map(candidate =>
      candidate.key === skill.key
        ? {
            ...skill,
            scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'shared-id' } }],
            actionGraph: {
              main: {
                nodes: {
                  'shared-id': {
                    action: {
                      kind: 'spawnAbilityEntity' as const,
                      parameters: {
                        bornAt: { kind: 'owner' as const },
                        abilityEntityId: 'external',
                        dieWhenSourceDies: false,
                      },
                    },
                    next: null,
                  },
                },
              },
              macros: {},
            },
          }
        : candidate,
    ),
  };
  const externalEntity: Record<string, AbilityEntityDefinition> = {
    external: {
      lifetime: { kind: 'infinite' as const },
      childSkill: {
        nativeSkillType: 'normalSkill' as const,
        naturalDurationFrames: 30,
        castResource: {
          costFrame: 0,
          cooldownSeconds: 0,
          maxChargeTime: 1,
          cost: { resource: 'sp' as const, value: 0, availabilityThreshold: 0 },
        },
        skillId: 'child',
        scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'shared-id' } }],
        actionGraph: {
          main: {
            nodes: {
              'shared-id': {
                action: { kind: 'dealStagger' as const, parameters: { value: 7 } },
                next: null,
              },
            },
          },
          macros: {},
        },
      },
    },
  };
  const compiled = compileTimeline(scenario, {
    actionPrograms: new ActionGraphDefinitionRepository(),
    getOperator: slug => (slug === perlica.slug ? graphOperator : null),
    getCommonDefinitionSources: () => [
      {
        id: 'entities',
        abilityEntityDefinitions: externalEntity,
      },
      {
        id: 'buffs',
        buffDefinitions: {
          separate: {
            stackingType: 'unlimited',
            lifecycleSequences: { start: [{ $sequence: 'shared-id' }] },
            actionGraph: {
              main: {
                nodes: {
                  'shared-id': {
                    action: { kind: 'dealStagger' as const, parameters: { value: 9 } },
                    next: null,
                  },
                },
              },
              macros: {},
            },
          },
        },
      },
    ],
  });
  const cast = compiled.operators[0]!.skillCasts[0]!;
  const entry = cast.program.timelineActions[0]!.sequence;
  if ('steps' in entry) throw new Error('unexpected tree');
  const child = boundEntity(entry.graph, 'external').childSkill!.timelineActions[0]!.sequence;
  expect(child.graph).not.toBe(entry.graph);
  expect(child.graph.nodes.get(child.entry!)!.action).toMatchObject({ parameters: { value: 7 } });
  expect(entry.graph.nodes.get(entry.entry!)!.action.kind).toBe('spawnAbilityEntity');
  const buffEntry =
    compiled.operators[0]!.buffDefinitions!.separate!.lifecycleSequences!.start![0]!;
  if ('steps' in buffEntry) throw new Error('unexpected tree');
  expect(buffEntry.graph).not.toBe(child.graph);
  expect(buffEntry.graph.nodes.get(buffEntry.entry!)!.action).toMatchObject({
    parameters: { value: 9 },
  });
});
