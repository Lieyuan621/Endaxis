import { createNodeSimulation } from '../../../src/application/simulation/nodeSimulation';
import { expect, it } from 'vitest';
import { createLowStarShareRegressionScenario } from '../../../src/application/simulation/testSupport/publicShareRegressionFixture';
import { ActionExecutionTrace } from '../../../src/core/combat/actions/actionExecutionTrace';
import { createEmptyProject } from '../../../src/core/project/createProject';
import { createTestTrack } from '../../../src/core/project/fixtures/track';
import { listSkillGroupDefinitionBindings } from '../../../src/core/game-data/operatorSkillDefinitions';
import type { SkillCastDocument } from '../../../src/core/project/schema';
import { getCompiledGraphLocation } from '../../../src/core/compiler/compileActionGraph';
import {
  directTraceReceipts,
  indexExecutionTrace,
} from '../../../src/application/simulation/executionTraceNavigation';
import { resolveScenarioBuildAttributes } from '../../../src/application/simulation/scenarioBuildAttributes';
import { mingheThunderScenario } from '../../../src/application/simulation/testSupport/combatCallbackScenarios';
import { gameDataRepository } from '../../../src/data/gameDataRepository';
import { createTimelineSampleScenario } from '../../../src/ui/timeline/timelineSampleScenario';

const engine = createNodeSimulation(gameDataRepository);

it('同一战技的局部编辑分别执行宏参数和共享图，保留提取前的命中身份', () => {
  const scenario = createEmptyProject({ createdWith: 'wasm' }).scenarios[0]!;
  const operator = gameDataRepository.getOperator('perlica')!;
  const group = operator.skillGroups.find(g => g.key === 'battleSkill')!;
  const skill = listSkillGroupDefinitionBindings(group, operator)[0]!.skill;
  const cast = (id: string, startFrame: number, scale: number): SkillCastDocument => ({
    id,
    placement: { startFrame },
    source: { kind: 'operatorSkill', skillGroupKey: group.key, skillKey: skill.key },
    customDefinition: {
      ...skill,
      scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'inline' } }],
      actionGraph: {
        main: {
          nodes: {
            inline: {
              action: {
                kind: 'callMacro',
                macroId: 'damage',
                nodeBindings: { hit: 'original' },
                arguments: { scale: { kind: 'constant', value: scale } },
              },
              next: 'call',
            },
            call: {
              action: {
                kind: 'callMacro',
                macroId: 'damage',
                arguments: { scale: { kind: 'constant', value: 5 } },
              },
              next: 'resource',
            },
            resource: {
              action: {
                kind: 'callResource',
                resource: {
                  id: 'extra',
                  entry: { $sequence: 'extra' },
                  actionGraph: {
                    main: {
                      nodes: {
                        extra: {
                          action: {
                            kind: 'dealDamage',
                            parameters: {
                              damageType: 'physical',
                              attackScale: 3,
                              tags: ['normalSkill'],
                            },
                          },
                          next: null,
                        },
                      },
                    },
                    macros: {},
                  },
                },
              },
              next: null,
            },
          },
        },
        macros: {
          damage: {
            parameters: ['scale'],
            entry: { $sequence: 'hit' },
            graph: {
              dataNodes: {
                factor: { type: 'number', expression: { kind: 'parameter', parameter: 'scale' } },
              },
              nodes: {
                hit: {
                  action: {
                    kind: 'dealDamage',
                    parameters: {
                      damageType: 'physical',
                      attackScale: { kind: 'valueNode', nodeId: 'factor' },
                      tags: ['normalSkill'],
                    },
                  },
                  next: null,
                },
              },
            },
          },
        },
      },
    },
  });
  scenario.tracks[0] = createTestTrack('track:0', operator.slug, {
    skillCasts: [cast('first', 0, 7), cast('second', 90, 11)],
  });
  scenario.battle.durationFrames = 120;
  const trace = new ActionExecutionTrace('second');
  const resultReceipts = engine.diagnoseExecution(scenario, trace).receiptHistory.toArray();
  expect(resultReceipts.filter(r => r.event === 'DamageApplied')).toHaveLength(6);
  const locations = (t: ActionExecutionTrace) =>
    t.records
      .filter(r => r.phase === 'execute')
      .map(r => getCompiledGraphLocation(r.program, r.nodeId)?.nodeId);
  expect(locations(trace)).toContain('extra');
  const reset = (t: ActionExecutionTrace) =>
    t.records
      .filter(r => r.phase === 'reset' && !r.response && r.frame === 90)
      .map(r => getCompiledGraphLocation(r.program, r.nodeId)?.nodeId);
  expect(reset(trace)).toContain('extra');
});

it.each([false, true])('战技转 Buff 的独立条件调用动作图并采用返回值 %s', passed => {
  const scenario = createTimelineSampleScenario();
  const track = scenario.tracks[0]!;
  const operator = gameDataRepository.getOperator(track.operator!.operatorSlug)!;
  const group = operator.skillGroups.find(g => g.key === 'battleSkill')!;
  const skill = listSkillGroupDefinitionBindings(group, operator)[0]!.skill;
  track.skillCasts = [
    {
      id: 'conditional',
      placement: { startFrame: 0 },
      source: { kind: 'operatorSkill', skillGroupKey: group.key, skillKey: skill.key },
      customDefinition: {
        ...skill,
        scheduledSequences: [],
        switchToBuffCast: {
          condition: { kind: 'conditionNode', nodeId: 'result' },
          asSkillCast: true,
          sequence: { $sequence: null },
        },
        actionGraph: {
          main: {
            dataNodes: {
              result: {
                type: 'boolean',
                expression: { kind: 'checkActionResult', action: { $sequence: 'test' } },
              },
            },
            nodes: {
              test: {
                action: {
                  kind: 'checkCondition',
                  parameters: { condition: { kind: 'constant', value: passed } },
                },
                next: null,
              },
            },
          },
          macros: {},
        },
      },
    },
  ];
  const trace = new ActionExecutionTrace('conditional');
  const entries = engine.diagnoseExecution(scenario, trace).receiptHistory.toArray();
  expect(
    trace.records.some(r => getCompiledGraphLocation(r.program, r.nodeId)?.nodeId === 'test'),
  ).toBe(true);
  expect(entries.some(e => e.event === 'SkillSwitchedToBuff')).toBe(passed);
});

it('动作执行失败仍能定位出错节点，不向下一次预览发布无效回执', async () => {
  const scenario = createTimelineSampleScenario();
  const track = scenario.tracks[0]!;
  const operator = gameDataRepository.getOperator(track.operator!.operatorSlug)!;
  const group = operator.skillGroups.find(g => g.key === 'battleSkill')!;
  const skill = listSkillGroupDefinitionBindings(group, operator)[0]!.skill;
  track.skillCasts = [
    {
      id: 'invalid-buff',
      placement: { startFrame: 0 },
      source: { kind: 'operatorSkill', skillGroupKey: group.key, skillKey: skill.key },
      customDefinition: {
        ...skill,
        scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'grant' } }],
        actionGraph: {
          main: {
            nodes: {
              grant: {
                action: {
                  kind: 'applyBuff',
                  parameters: {
                    targets: { kind: 'fixed', target: 'enemy' },
                    buffs: [{ buffId: 'missing-effect' }],
                  },
                },
                next: null,
              },
            },
          },
          macros: {},
        },
      },
    },
  ];
  const trace = new ActionExecutionTrace('invalid-buff');
  expect(() => engine.diagnoseExecution(scenario, trace)).toThrow(/missing-effect/);
  const failed = trace.records.find(r => r.failed)!;
  expect(getCompiledGraphLocation(failed.program, failed.nodeId)?.nodeId).toBe('grant');
  expect(failed.receiptEnd).toBe(0);
  const valid = createTimelineSampleScenario();
  delete valid.tracks[1]!.skillCasts[0]!.presentation;
  const resumedReceipts = (await engine.simulate(valid, 120)).receiptHistory.toArray();
  expect(resumedReceipts.some(e => e.event === 'SkillStarted')).toBe(true);
  expect(resumedReceipts).toStrictEqual(
    (await createNodeSimulation(gameDataRepository).simulate(valid, 120)).receiptHistory.toArray(),
  );
});

it('伊冯重击的动作图关联本次命中、同步连携响应和实际条件值', () => {
  const { scenario } = createLowStarShareRegressionScenario();
  const track = scenario.tracks[0]!;
  track.operator!.operatorSlug = 'yvonne';
  const operator = gameDataRepository.getOperator('yvonne')!;
  const group = operator.skillGroups.find(g => g.key === 'basicAttack')!;
  const skill = operator.skills.find(s => s.key === group.skillIds.at(-1))!;
  track.skillCasts = [
    {
      id: 'heavy',
      source: { kind: 'operatorSkill', skillGroupKey: group.key, skillKey: skill.key },
      placement: { startFrame: 0 },
    },
  ];
  for (const other of scenario.tracks.slice(1)) if (other) other.skillCasts = [];
  scenario.battle.durationFrames = 90;
  const trace = new ActionExecutionTrace('heavy');
  const resultReceipts = engine.diagnoseExecution(scenario, trace).receiptHistory.toArray();
  const index = indexExecutionTrace(
    trace.records,
    r => getCompiledGraphLocation(r.program, r.nodeId)?.resource === skill.actionGraph,
  );
  const hit = index.root.records.find(
    r => r.phase === 'execute' && r.program.nodes.get(r.nodeId)?.action.kind === 'dealDamage',
  )!;
  expect(hit).toBeDefined();
  const children = index.children.get(hit.sequence)?.flatMap(call => call.records) ?? [];
  expect(children.some(child => child.callOutcome?.purpose === 'comboCandidate')).toBe(true);
  expect(children.some(child => child.observations.some(o => o.kind === 'condition'))).toBe(true);
  const direct = trace.records.flatMap(r => directTraceReceipts(r, trace.records, resultReceipts));
  expect(new Set(direct.map(r => r.sequence)).size).toBe(direct.length);
  expect(direct.length).toBeGreaterThan(0);
});

it('开场面板包含被动来源、属性槽和冷却修正，忽略首帧攻击', () => {
  const scenario = createTimelineSampleScenario();
  const owner = scenario.tracks[0]!;
  owner.operator!.operatorSlug = 'gilberta';
  owner.operator!.talentStates = { '0': 2 };
  scenario.tracks[1]!.skillCasts[0]!.placement.startFrame = 0;
  scenario.globalConfig.customBuff = {
    stackingType: 'unlimited',
    attributeModifiers: [
      { attribute: 'ComboSkillCooldownScalar', slot: 'finalMultiplier', value: 0.75 },
    ],
  };
  const attributes = resolveScenarioBuildAttributes(scenario, engine);
  expect(attributes.operators.get(owner.id)?.ComboSkillCooldownScalar).toBe(0.75);
  expect(attributes.operatorModifiers.get(owner.id)).toContainEqual(
    expect.objectContaining({
      attribute: 'ComboSkillCooldownScalar',
      value: 0.75,
      slot: 'finalMultiplier',
    }),
  );
  for (const track of scenario.tracks) if (track) track.skillCasts = [];
  expect(resolveScenarioBuildAttributes(scenario, engine)).toStrictEqual(attributes);
});

it('固定帧输入使用当前技能槽，普通预览仍按手排技能提交', async () => {
  const scenario = mingheThunderScenario(gameDataRepository);
  const cast = scenario.tracks[0]!.skillCasts[2]!;
  const upgraded = 'chr_0037_minghe_normalskill_2';
  cast.source = {
    kind: 'operatorSkill',
    skillGroupKey: 'battleSkill',
    skillKey: 'chr_0037_minghe_normalskill_1',
  };
  const allowed = new Map([[cast.id, [upgraded]]]);
  const chosen = engine.resolveInputForms(scenario, allowed);
  expect(chosen.get(cast.id)).toBe(upgraded);
  const shortened = { ...scenario, battle: { ...scenario.battle, durationFrames: 30 } };
  expect(engine.resolveInputForms(shortened, allowed)).toEqual(chosen);
  expect(shortened.battle.durationFrames).toBe(30);
  const runReceipts = (await engine.simulate(scenario, 250)).receiptHistory.toArray();
  expect(
    runReceipts.find(e => e.event === 'SkillInputProcessed' && e.data?.castId === cast.id)?.data
      ?.skillId,
  ).toBe('chr_0037_minghe_normalskill_1');
});
