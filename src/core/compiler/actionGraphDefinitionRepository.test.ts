import { boundEntity } from '../../test/compiledGraphEntry';
import { skillFixture } from '../../test/skillFixture';
import type { SkillDefinition } from '../../../packages/game-data-contract/src/skills.ts';
import { expect, it, vi } from 'vitest';
import * as graphCompiler from './compileActionGraph';
import { ActionGraphDefinitionRepository } from './actionGraphDefinitionRepository';
import { compileSkill } from './compileSkill';
import type { ActionGraphDefinition } from '../../../packages/game-data-contract/src/actionGraph';

const definition = (): ActionGraphDefinition => ({
  nodes: {
    first: { action: { kind: 'dealStagger', parameters: { value: [1, 2] } }, next: 'shared' },
    second: { action: { kind: 'dealStagger', parameters: { value: 3 } }, next: 'shared' },
    shared: { action: { kind: 'dealStagger', parameters: { value: 4 } }, next: null },
  },
});

it('跨场景重建解析器仍复用实体定义表，修订、等级、外部依赖与仓库分别隔离', () => {
  const programs = new ActionGraphDefinitionRepository();
  const definitions = { entity: { lifetime: { kind: 'limited' as const, durationSeconds: 2 } } };
  const resolve = () => programs.importsFor(definitions);
  const first = resolve()(1);
  expect(resolve()(1)).toBe(first);
  expect(resolve()(2)).not.toBe(first);
  const changed = { entity: { lifetime: { kind: 'limited' as const, durationSeconds: 3 } } };
  const second = programs.compileAbilityEntities(changed, 1);
  expect(second).not.toBe(first);
  expect(second.getEntity('entity')!.lifetime).toEqual({ kind: 'limited', durationSeconds: 3 });
  expect(() => Object.assign(definitions.entity.lifetime, { durationSeconds: 4 })).toThrow();
  expect(new ActionGraphDefinitionRepository().compileAbilityEntities(definitions, 1)).not.toBe(
    first,
  );
  const external = programs.compileAbilityEntities(
    { other: { lifetime: { kind: 'infinite' } } },
    1,
  );
  const withExternal = programs.importsFor(definitions, () => external);
  expect(withExternal(1)).not.toBe(first);
  expect(withExternal(1)).toBe(withExternal(1));
  expect(() => programs.compileAbilityEntities(definitions, 1, first)).toThrow(
    'duplicate imported',
  );
  expect(withExternal(1).getEntity('other')).toBe(external.getEntity('other'));
  expect(programs.importsFor(undefined, () => external)(0)).toBe(external);
});

it('公共资源集合跨模拟复用，新的集合重新校验', () => {
  const programs = new ActionGraphDefinitionRepository();
  const sources = [
    {
      id: 'common',
      abilityEntityDefinitions: { entity: { lifetime: { kind: 'infinite' as const } } },
    },
  ];
  const first = programs.compileCommonDefinitions(sources);
  expect(programs.compileCommonDefinitions(sources)).toBe(first);
  expect(programs.compileCommonDefinitions([...sources])).not.toBe(first);
  expect(() => programs.compileCommonDefinitions([...sources, ...sources])).toThrow(
    'duplicate common',
  );
});

it('已发布图只准备一次，不同等级与导入目录仍分别编译，新定义重新校验', () => {
  const prepare = vi.spyOn(graphCompiler, 'prepareActionGraphDefinition');
  try {
    const programs = new ActionGraphDefinitionRepository();
    const resource = { main: definition(), macros: {} };
    const first = programs.compile(resource, 1).compileAll();
    const second = programs.compile(resource, 2).compileAll();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(first).not.toBe(second);
    expect(first.nodes.get('[null,"first"]')!.action).toMatchObject({ parameters: { value: 1 } });
    expect(second.nodes.get('[null,"first"]')!.action).toMatchObject({ parameters: { value: 2 } });
    const edited = structuredClone(resource);
    Object.assign(edited.main.nodes.first!, { next: 'missing' });
    expect(() => programs.compile(edited, 1)).toThrow('missing action graph node');
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(() => {
      Object.assign(resource.main.nodes.first!, { next: null });
    }).toThrow();
  } finally {
    prepare.mockRestore();
  }
});

it('同一仓库跨技能入口共享已编译节点，定义和等级互相隔离', () => {
  const programs = new ActionGraphDefinitionRepository();
  const actionGraph = definition();
  const resource = { main: actionGraph, macros: {} };
  const skill = (key: string): SkillDefinition =>
    skillFixture({
      key,
      timelineBlockFrames: 1,
      scheduledSequences: [{ startFrame: 0, sequence: { $sequence: key } }],
      actionGraph: resource,
    });
  const compile = (key: string) =>
    compileSkill({
      operatorId: 'operator',
      skillType: 'battleSkill',
      skillLevel: 1,
      skill: skill(key),
      programs,
    });
  const first = compile('first').timelineActions[0]!.sequence;
  const shared = first.graph.nodes.get('shared');
  const second = compile('second').timelineActions[0]!.sequence;
  expect(second.graph).toBe(first.graph);
  expect(second.graph.nodes.get('shared')).toBe(shared);
  expect(second.graph.nodes.size).toBe(3);
  expect(programs.compile(actionGraph, 2).program).not.toBe(first.graph);
  expect(programs.compile(structuredClone(resource), 1).program).not.toBe(first.graph);
  const firstAction = actionGraph.nodes.first!.action;
  if (firstAction.kind !== 'dealStagger') throw new Error('fixture requires a dealStagger node');
  expect(Object.isFrozen(firstAction.parameters)).toBe(true);
});

it('共享实体保留自己的入口，引用方的同名节点和不同版本的目录互不干扰', () => {
  const programs = new ActionGraphDefinitionRepository();
  const childGraph = {
    main: {
      nodes: {
        same: { action: { kind: 'dealStagger' as const, parameters: { value: 7 } }, next: null },
      },
    },
    macros: {},
  };
  const templates = {
    entity: {
      lifetime: { kind: 'infinite' },
      childSkill: {
        skillId: 'child',
        nativeSkillType: 'normalSkill',
        naturalDurationFrames: 30,
        castResource: {
          costFrame: 0,
          cooldownSeconds: 0,
          maxChargeTime: 1,
          cost: { resource: 'sp', value: 0, availabilityThreshold: 0 },
        },
        scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'same' } }],
        actionGraph: childGraph,
      },
    },
  } as const;
  const imports = programs.compileAbilityEntities(templates, 1);
  const entity = imports.getEntity('entity')!;
  const local: ActionGraphDefinition = {
    nodes: {
      same: {
        action: {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'owner' as const },
            abilityEntityId: 'entity',
            dieWhenSourceDies: false,
          },
        },
        next: null,
      },
    },
  };
  const localResource = { main: local, macros: {} };
  const compiled = programs.compile(localResource, 1, imports);
  compiled.compileEntry({ $sequence: 'same' }, 'skill');
  expect(boundEntity(compiled.program, 'entity')).toBe(entity);
  const child = entity.childSkill!.timelineActions[0]!.sequence;
  expect(child.graph).not.toBe(compiled.program);
  expect(child.graph.nodes.get(child.entry!)!.action).toMatchObject({
    kind: 'dealStagger',
    parameters: { value: 7 },
  });
  expect(compiled.program.nodes.get('[null,"same"]')!.action.kind).toBe('spawnAbilityEntity');
  const skill = compileSkill({
    operatorId: 'operator',
    skillType: 'battleSkill',
    skillLevel: 1,
    skill: skillFixture({
      key: 'skill',
      timelineBlockFrames: 1,
      scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'same' } }],
      actionGraph: localResource,
    }),
    programs,
    resourceImports: imports,
  });
  expect(skill.timelineActions[0]!.sequence.graph).toBe(compiled.program);

  expect(programs.compile(localResource, 1, imports)).toBe(compiled);
  const changed = programs.compileAbilityEntities(structuredClone(templates), 1);
  expect(programs.compile(localResource, 1, changed)).not.toBe(compiled);
  expect(programs.compile(childGraph, 1, changed)).toBe(programs.compile(childGraph, 1, imports));
});
