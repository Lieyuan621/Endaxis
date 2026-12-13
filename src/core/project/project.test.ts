import { createTestTrack } from './fixtures/track';
import { operatorOwner } from './scenarioMarkers';
import { firstScenarioEnemy, levelEnemies } from './level';
import { skillFixture } from '../../test/skillFixture';
import { describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptyScenario } from './createProject';
import {
  inspectProjectInput,
  parseProjectDocument,
  serializeProjectDocument,
} from './serialization';
import { PROJECT_SCHEMA_VERSION, type TrackDocument } from './schema';
import { validateProjectDocument } from './validation';
import recordingFile from '../input-recording/fixtures/battle-input-v1.json';
import { parseBattleInputRecording } from '../input-recording/battleInputRecording';

it('方案可携带原始录制和起始帧，普通方案的存档字段保持原样', () => {
  const project = createEmptyProject({ createdWith: 'test' });
  const scenario = project.scenarios[0]!;
  const original = JSON.parse(serializeProjectDocument(project));
  expect(original.scenarios[0]).not.toHaveProperty('inputRecording');
  scenario.inputRecording = { startFrame: -5, recording: parseBattleInputRecording(recordingFile) };
  const saved = JSON.parse(serializeProjectDocument(project));
  expect(saved).toEqual({
    ...original,
    scenarios: [{ ...original.scenarios[0], inputRecording: scenario.inputRecording }],
  });
  expect(parseProjectDocument(saved)).toMatchObject({ ok: true, value: { scenarios: [scenario] } });
  saved.scenarios[0].inputRecording.startFrame = 0.5;
  expect(parseProjectDocument(saved).ok).toBe(false);
  saved.scenarios[0].inputRecording = { startFrame: 0, recording: JSON.stringify(recordingFile) };
  expect(parseProjectDocument(saved).ok).toBe(false);
  saved.scenarios[0].inputRecording.recording = { ...recordingFile, samples: null };
  expect(parseProjectDocument(saved).ok).toBe(false);
});

it.each([undefined, false, true])(
  '自动死亡 %s 的多敌人配置可保存加载，重复身份和无效帧被拒绝',
  automaticDeath => {
    const project = createEmptyProject({ createdWith: 'test' });
    const scenario = project.scenarios[0]!;
    if (automaticDeath !== undefined) scenario.battle.enemyAutomaticDeath = automaticDeath;
    firstScenarioEnemy(scenario).enemy.lifecycle = {
      spawnFrame: -30,
      presenceChanges: [],
      deathFrame: 90,
    };
    scenario.level = {
      kind: 'multiEnemies',
      enemies: [
        firstScenarioEnemy(scenario),
        ...[
          {
            id: 'a',
            name: '敌人 A',
            enemy: {
              ...structuredClone(firstScenarioEnemy(scenario).enemy),
              lifecycle: {
                spawnFrame: 15,
                presenceChanges: [
                  { id: 'leave', frame: 30, present: false },
                  { id: 'enter', frame: 60, present: true },
                ],
                deathFrame: 120,
              },
            },
          },
        ].map(item => ({ ...item, id: 'enemy:' + item.id })),
      ],
    };
    const loaded = parseProjectDocument(JSON.parse(serializeProjectDocument(project)));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) throw new Error('expected valid project');
    expect(loaded.value.scenarios[0]).toEqual(scenario);
    scenario.level.enemies.push(structuredClone(levelEnemies(scenario.level).slice(1)[0]!));
    expect(validateProjectDocument(project).ok).toBe(false);
    levelEnemies(scenario.level).slice(1)[1]!.id = 'b';
    levelEnemies(scenario.level).slice(1)[1]!.enemy.lifecycle = {
      spawnFrame: 0.5,
      presenceChanges: [],
    };
    expect(validateProjectDocument(project).ok).toBe(false);
  },
);

it('旧方案统一距离不再参与加载和保存，且不修改导入对象', () => {
  const project = createEmptyProject({ createdWith: 'test' });
  const scenario = project.scenarios[0]!;
  const input = {
    ...project,
    scenarios: [{ ...scenario, battle: { ...scenario.battle, operatorEnemyDistanceMeters: 100 } }],
  };
  const result = parseProjectDocument(input);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('expected valid project');
  expect(result.value.scenarios[0]!.battle).not.toHaveProperty('operatorEnemyDistanceMeters');
  expect(JSON.parse(serializeProjectDocument(input)).scenarios[0].battle).not.toHaveProperty(
    'operatorEnemyDistanceMeters',
  );
  expect(input.scenarios[0]!.battle.operatorEnemyDistanceMeters).toBe(100);
});

it('旧存档的敌人 edited 字段不参与校验，新存档不再生成该字段', () => {
  const project = createEmptyProject({ createdWith: 'test' });
  expect(firstScenarioEnemy(project.scenarios[0]!).enemy).not.toHaveProperty('edited');
  const enemy = { ...firstScenarioEnemy(project.scenarios[0]!).enemy, edited: 'obsolete value' };
  expect(
    parseProjectDocument({ ...project, scenarios: [{ ...project.scenarios[0]!, enemy }] }).ok,
  ).toBe(true);
});

function createTrack(): TrackDocument {
  return createTestTrack('track:0', 'perlica', { operator: { skillLevels: {} } });
}

it('独立技能图的自定义覆盖按自身节点校验，保存时不展开动作树', () => {
  const projectWithEntry = (entry: string) => {
    const project = createEmptyProject({ createdWith: 'test' });
    const track = createTrack();
    track.skillCasts.push({
      id: 'cast:graph',
      source: { kind: 'operatorSkill', skillGroupKey: 'battleSkill', skillKey: 'battleSkill' },
      placement: { startFrame: 30 },
      customDefinition: skillFixture({
        key: 'battleSkill',
        timelineBlockFrames: 30,
        scheduledSequences: [{ startFrame: 0, sequence: { $sequence: entry } }],
        actionGraph: {
          main: {
            nodes: {
              entry: {
                action: { kind: 'dealStagger', parameters: { value: 1 } },
                next: null,
              },
            },
          },
          macros: {},
        },
      }),
    });
    project.scenarios[0]!.tracks[0] = track;
    return project;
  };
  const valid = projectWithEntry('entry');
  expect(validateProjectDocument(valid).ok).toBe(true);
  expect(parseProjectDocument(serializeProjectDocument(valid)).ok).toBe(true);
  const invalid = validateProjectDocument(projectWithEntry('missing'));
  expect(invalid.ok).toBe(false);
  if (!invalid.ok)
    expect(invalid.issues.some(issue => issue.message.includes('missing'))).toBe(true);
});

it('preserves infinite curve tangents through text and parsed JSON without mutating the input', () => {
  const project = createEmptyProject({ createdWith: 'test' });
  const track = createTrack();
  track.skillCasts.push({
    id: 'curve',
    source: { kind: 'operatorSkill', skillGroupKey: 'battleSkill', skillKey: 'battleSkill' },
    placement: { startFrame: 0 },
    customDefinition: skillFixture({
      key: 'battleSkill',
      timelineBlockFrames: 30,
      scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'curve' } }],
      actionGraph: {
        main: {
          nodes: {
            curve: {
              next: null,
              action: {
                kind: 'startTimeDilation',
                parameters: {
                  scope: 'global',
                  durationSeconds: { kind: 'constant', value: 1 },
                  slot: 'Test/TimeSlot1',
                  priority: 2,
                  finishByAction: false,
                  ignoredTargets: ['caster'],
                  curve: {
                    kind: 'inline',
                    keys: [
                      {
                        time: 0,
                        value: 1,
                        inTangent: Infinity,
                        outTangent: -Infinity,
                        weightedMode: 0,
                        inWeight: 0,
                        outWeight: 0,
                      },
                    ],
                  },
                },
              },
            },
          },
        },
        macros: {},
      },
    }),
  });
  project.scenarios[0]!.tracks[0] = track;
  const text = serializeProjectDocument(project);
  const encoded: unknown = JSON.parse(text);
  expect(parseProjectDocument(text)).toEqual({ ok: true, value: project });
  expect(parseProjectDocument(encoded)).toEqual({ ok: true, value: project });
  expect(JSON.stringify(encoded)).toBe(text);
});

describe('current project document', () => {
  it('preserves creation time when saving and rejects invalid dates', () => {
    const project = createEmptyProject({
      createdWith: 'test',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(project.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(parseProjectDocument(serializeProjectDocument(project))).toEqual({
      ok: true,
      value: project,
    });
    expect(validateProjectDocument({ ...project, createdAt: 'yesterday' }).ok).toBe(false);
  });
  it('round-trips global effect references and project effect definitions', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    project.scenarios[0]!.globalConfig = {
      effects: [
        { effectId: 'combo-cdr-50', enabled: true },
        { effectId: 'project:globalEffect:1', enabled: false },
      ],
    };
    project.definitionLibrary = {
      operators: {},
      weapons: {},
      gears: {},
      gearSets: {},
      globalEffects: {
        'project:globalEffect:1': {
          id: 'project:globalEffect:1',
          name: 'Custom Buff',
          definition: {
            id: 'project:globalEffect:1',

            buff: {
              actionGraph: { main: { nodes: {} }, macros: {} },
              stackingType: 'unlimited',
              attributeModifiers: [{ attribute: 'criticalRate', slot: 'baseAddition', value: 0.1 }],
            },
          },
        },
      },
    };
    expect(parseProjectDocument(serializeProjectDocument(project))).toEqual({
      ok: true,
      value: project,
    });
  });
  it('round-trips frame-based cycle boundaries and control switches', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    const scenario = project.scenarios[0]!;
    scenario.markers.push(
      { kind: 'cycleBoundary', id: 'boundary:1', frame: 900 },
      { kind: 'controlSwitch', id: 'switch:1', frame: -120, owner: operatorOwner(scenario, 2) },
    );

    const parsed = parseProjectDocument(serializeProjectDocument(project));

    expect(parsed).toEqual({ ok: true, value: project });
  });

  it('persists mechanic selections separately from global stat overrides', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    project.scenarios[0]!.mechanics.selections.push({
      id: 'mechanic-selection:1',
      mechanicId: 'season-tower:dungeon:indie_battletower001',
      enabled: true,
      parameters: { dmg_cnt: 20, damage_up: 0.5 },
    });

    const parsed = parseProjectDocument(serializeProjectDocument(project));

    expect(parsed).toEqual({ ok: true, value: project });
    expect(project.scenarios[0]!.globalConfig).toEqual({});
  });

  it('rejects malformed and duplicate mechanic selections', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    const scenario = project.scenarios[0]!;
    scenario.mechanics.selections.push(
      { id: 'selection:1', mechanicId: 'mechanic:1', enabled: true, parameters: {} },
      { id: 'selection:1', mechanicId: 'mechanic:2', enabled: true, parameters: {} },
    );
    const malformed = structuredClone(project) as unknown as {
      scenarios: Array<{
        mechanics: {
          selections: Array<{ parameters: Record<string, unknown> }>;
        };
      }>;
    };
    malformed.scenarios[0]!.mechanics.selections[0]!.parameters.invalid = null;

    const result = validateProjectDocument(malformed);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual(
        expect.arrayContaining([
          {
            path: '$.scenarios[0].mechanics.selections[1].id',
            message: 'duplicate mechanic selection id',
          },
          {
            path: '$.scenarios[0].mechanics.selections[0].parameters.invalid',
            message: 'expected a boolean, finite number, or string',
          },
        ]),
      );
    }
  });

  it('persists inheritance time and optional-to-resolve source without a runtime snapshot', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    const source = project.scenarios[0]!;
    source.markers.push({ kind: 'cycleBoundary' as const, id: 'boundary:1', frame: 900 });
    const inherited = createEmptyScenario('scenario:2', 'Inherited');
    inherited.inheritance = {
      sourceScenarioId: source.id,
      frame: 900,
    };
    project.scenarios.push(inherited);

    const parsed = parseProjectDocument(serializeProjectDocument(project));

    expect(parsed).toEqual({ ok: true, value: project });
  });

  it('allows dangling and cyclic navigation sources but rejects invalid inheritance frames', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    const first = project.scenarios[0]!;
    first.markers.push({ kind: 'cycleBoundary' as const, id: 'boundary:1', frame: 300 });
    const second = createEmptyScenario('scenario:2', 'Second');
    second.markers.push({ kind: 'cycleBoundary' as const, id: 'boundary:2', frame: 600 });
    first.inheritance = { sourceScenarioId: second.id, frame: 600 };
    second.inheritance = { sourceScenarioId: first.id, frame: 900 };
    project.scenarios.push(second);

    expect(validateProjectDocument(project).ok).toBe(true);
    second.inheritance.sourceScenarioId = 'missing';
    expect(validateProjectDocument(project).ok).toBe(true);
    second.inheritance.frame = 0.5;
    const result = validateProjectDocument(project);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual(
        expect.arrayContaining([
          {
            path: '$.scenarios[1].inheritance.frame',
            message: expect.any(String),
          },
        ]),
      );
    }
  });

  it('rejects malformed values across loadout instances, battle, enemy, and editor state', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    const scenario = project.scenarios[0]!;
    scenario.tracks[0] = createTrack();

    const malformed = JSON.parse(JSON.stringify(project));
    malformed.scenarios[0].battle.durationFrames = 900;
    malformed.scenarios[0].battle.simulationRange = { endFrame: 901 };
    malformed.scenarios[0].tracks[0].operator.promoted = 'yes';
    malformed.scenarios[0].level.enemy.enemy.rank = 'advanced';
    malformed.scenarios[0].level.enemy.enemy.editable.finisherMultiplier = 'one';
    malformed.scenarios[0].markers.push({
      kind: 'controlSwitch' as const,
      id: 'switch:invalid',
      frame: 30,
      owner: { scope: 'emptySlot', trackIndex: 4 },
    });
    malformed.scenarios[0].markers = [
      ...malformed.scenarios[0].markers,
      {
        kind: 'dodge' as const,
        id: 'dodge:invalid',
        frame: -181,
        owner: { scope: 'emptySlot', trackIndex: 4 },
        direction: 'sideways',
        mode: { kind: 'perfectDodge', successDelayFrames: -1 },
      },
    ];
    malformed.scenarios[0].editor.trackHeightWeights = [1, 1, 1];
    malformed.scenarios[0].globalConfig.customBuff = { stackingType: 'invalid' };

    const result = validateProjectDocument(malformed);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual(
        expect.arrayContaining([
          {
            path: '$.scenarios[0].battle.simulationRange.endFrame',
            message: 'must not exceed battle duration',
          },
          {
            path: '$.scenarios[0].tracks[0].operator.promoted',
            message: 'expected a boolean',
          },
          {
            path: '$.scenarios[0].level.enemy.enemy.rank',
            message: 'unknown enemy rank',
          },
          {
            path: '$.scenarios[0].level.enemy.enemy.editable.finisherMultiplier',
            message: 'expected a finite number',
          },
          {
            path: '$.scenarios[0].markers[0]',
            message: 'unknown marker owner',
          },
          {
            path: '$.scenarios[0].markers[1]',
            message: 'invalid marker frame',
          },
          {
            path: '$.scenarios[0].markers[1]',
            message: 'unknown marker owner',
          },
          {
            path: '$.scenarios[0].markers[1]',
            message: 'invalid dodge direction',
          },
          {
            path: '$.scenarios[0].markers[1]',
            message: 'invalid dodge mode',
          },
          {
            path: '$.scenarios[0].editor.trackHeightWeights',
            message: 'expected exactly four weights',
          },
          {
            path: '$.scenarios[0].globalConfig.customBuff',
            message: "$.scenarios[0].globalConfig.customBuff.stackingType: unknown value 'invalid'",
          },
        ]),
      );
    }
  });

  it('rejects duplicate track ids across tracks', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    project.scenarios[0]!.tracks[0] = createTrack();
    project.scenarios[0]!.tracks[1] = createTrack();

    const result = validateProjectDocument(project);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual({
        path: '$.scenarios[0].tracks[1].id',
        message: 'duplicate track identity',
      });
    }
  });

  it('rejects dangling connection endpoints', () => {
    const project = createEmptyProject({
      createdWith: 'test',
    });
    project.scenarios[0]!.connections.push({
      id: 'connection:1',
      consumption: false,
      from: { kind: 'skillCast', skillCastId: 'missing:1' },
      to: { kind: 'skillCast', skillCastId: 'missing:2' },
    });

    const result = validateProjectDocument(project);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.issues.filter(issue => issue.message === 'unknown skill cast reference'),
      ).toHaveLength(2);
    }
  });

  it('validates the optional semantic player action stored on operator skill casts', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    const track = createTrack();
    track.skillCasts.push({
      id: 'cast:action',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'battleSkill',
        skillKey: 'battleSkill',
        action: 'battleSkill',
      },
      placement: { startFrame: 0 },
    });
    project.scenarios[0]!.tracks[0] = track;
    expect(validateProjectDocument(project).ok).toBe(true);

    (track.skillCasts[0]!.source as { action?: string }).action = 'slot-1';
    const invalid = validateProjectDocument(project);
    expect(invalid.ok).toBe(false);
    if (invalid.ok) throw new Error('expected invalid project');
    expect(invalid.issues).toContainEqual(
      expect.objectContaining({ path: expect.stringContaining('.source.action') }),
    );
  });

  it('round-trips graph order and validates action parameters in main and macro graphs', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    const track = createTrack();
    track.skillCasts.push({
      id: 'cast:1',
      source: { kind: 'operatorSkill', skillGroupKey: 'battleSkill', skillKey: 'battleSkill' },
      placement: { startFrame: 30 },
      customDefinition: skillFixture({
        key: 'battleSkill',
        timelineBlockFrames: 30,
        scheduledSequences: [{ startFrame: 8, sequence: { $sequence: 'buff' } }],
        actionGraph: {
          main: {
            nodes: {
              buff: {
                action: {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'electric-infliction' }],
                    targets: { kind: 'characterTeam', excludeOwner: false },
                  },
                },
                next: 'damage',
              },
              damage: {
                action: {
                  kind: 'dealDamage',
                  parameters: {
                    damageType: 'electric',
                    attackScale: 1.78,
                    tags: ['normalSkill'],
                    stagger: 10,
                  },
                },
                next: 'branch',
              },
              branch: {
                action: {
                  kind: 'conditional',
                  parameters: {
                    condition: { kind: 'conditionNode', nodeId: 'test_data_1' },
                  },
                  whenTrue: { $sequence: 'call' },
                  whenFalse: { $sequence: null },
                },
                next: null,
              },
              call: { action: { kind: 'callMacro', macroId: 'flag' }, next: null },
            },

            dataNodes: {
              test_data_1: {
                type: 'boolean',
                expression: {
                  kind: 'deckAttributeCompare',
                  target: { kind: 'owner' },
                  left: 'intellect',
                  operator: 'greaterOrEqual',
                  right: 'will',
                },
              },
            },
          },
          macros: {
            flag: {
              entry: { $sequence: 'flag' },
              graph: {
                nodes: {
                  flag: {
                    action: {
                      kind: 'triggerCustomAbilityEvent',
                      parameters: {
                        eventName: 'operatorForm',
                        eventParam: 0,
                        target: 'caster' as const,
                      },
                    },
                    next: null,
                  },
                },
              },
            },
          },
        },
      }),
    });
    project.scenarios[0]!.tracks[0] = track;
    const serialized = serializeProjectDocument(project);
    expect(parseProjectDocument(serialized)).toEqual({ ok: true, value: project });
    expect(serialized).not.toContain('"steps"');
    const changeAction = (id: string, action: unknown, macro = false) => {
      const copy = JSON.parse(JSON.stringify(project));
      const resource = copy.scenarios[0].tracks[0].skillCasts[0].customDefinition.actionGraph;
      (macro ? resource.macros.flag.graph : resource.main).nodes[id].action = action;
      return copy;
    };
    expect(
      validateProjectDocument(
        changeAction('damage', {
          kind: 'dealDamage',
          parameters: { damageType: 'physical', attackScale: 0.01, tags: ['ultimateSkill'] },
        }),
      ).ok,
    ).toBe(true);
    for (const [id, action, field, macro] of [
      ['buff', { kind: 'unknownStep', parameters: {} }, '.kind'],
      ['damage', { kind: 'dealDamage', parameters: { buffId: 'wrong' } }, '.parameters.damageType'],
      ['damage', { kind: 'dealStagger', parameters: { value: 'invalid' } }, '.parameters.value'],
      [
        'damage',
        {
          kind: 'dealDamage',
          parameters: { damageType: 'electric', attackScale: 1, tags: ['unknown'] },
        },
        '.parameters.tags[0]',
      ],
      [
        'damage',
        {
          kind: 'calculateActionValue',
          parameters: {
            key: 'result',
            operation: 'floor',
            left: { kind: 'constant', value: 1 },
            right: { kind: 'constant', value: 2 },
          },
        },
        '.parameters.operation',
      ],
      [
        'damage',
        {
          kind: 'changeResource',
          parameters: {
            resource: 'ultimateEnergy',
            amount: 10,
            recipient: 'caster',
            spGainSource: 'normalAttack',
          },
        },
        '.parameters.spGainSource',
      ],
      [
        'damage',
        {
          kind: 'changeResource',
          parameters: {
            resource: 'sp',
            amount: 10,
            recipient: 'team',
            ultimateRecoveryTag: 'Skill/Character/chr_0026_lastrite',
          },
        },
        '.parameters.ultimateRecoveryTag',
      ],
      [
        'flag',
        { kind: 'dealStagger', parameters: { value: 'invalid' } },
        '.parameters.value',
        true,
      ],
    ] as const) {
      const result = validateProjectDocument(changeAction(id, action, macro));
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.issues).toContainEqual(
          expect.objectContaining({ path: expect.stringContaining(field) }),
        );
    }
    for (const condition of [
      { kind: 'deckAttributeCompare', left: 'intellect', operator: 'approximately', right: 'will' },
      {
        kind: 'healthCompare',
        target: 'enemy',
        valueType: 'percentage',
        operator: 'greater',
        value: { kind: 'constant', value: 0 },
      },
    ]) {
      const invalid = validateProjectDocument(
        changeAction('branch', {
          kind: 'conditional',
          parameters: { condition },
          whenTrue: { $sequence: 'call' },
        }),
      );
      expect(invalid.ok).toBe(false);
      if (!invalid.ok)
        expect(invalid.issues.some(issue => issue.path.includes('.parameters.condition.'))).toBe(
          true,
        );
    }
    const unowned = JSON.parse(serialized);
    unowned.scenarios[0].tracks[0].skillCasts[0].customDefinition.actionGraph = { nodes: {} };
    expect(validateProjectDocument(unowned).ok).toBe(false);
    const tree = JSON.parse(serialized);
    delete tree.scenarios[0].tracks[0].skillCasts[0].customDefinition.actionGraph;
    tree.scenarios[0].tracks[0].skillCasts[0].customDefinition.scheduledSequences[0].sequence = {
      steps: [],
    };
    const invalid = validateProjectDocument(tree);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok)
      expect(invalid.issues).toContainEqual(
        expect.objectContaining({ message: 'custom skill requires its own action graph' }),
      );
  });

  it('validates cast-specific random inputs', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    const track = createTrack();
    track.skillCasts.push({
      id: 'cast:angle',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'battleSkill',
        skillKey: 'battleSkill',
      },
      placement: { startFrame: 0 },
      simulationInputs: {
        randomSeed: 7,
      },
    });
    project.scenarios[0]!.tracks[0] = track;

    expect(validateProjectDocument(project).ok).toBe(true);

    track.skillCasts[0]!.simulationInputs = { randomSeed: -1 };
    const invalidSeed = validateProjectDocument(project);
    expect(invalidSeed.ok).toBe(false);
    if (!invalidSeed.ok)
      expect(invalidSeed.issues).toContainEqual({
        path: '$.scenarios[0].tracks[0].skillCasts[0].simulationInputs.randomSeed',
        message: 'expected a 32-bit unsigned integer',
      });
  });

  it('rejects removed per-cast angle input and custom time bars', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    const track = createTrack();
    track.skillCasts.push({
      id: 'cast:removed-fields',
      source: { kind: 'operatorSkill', skillGroupKey: 'battleSkill', skillKey: 'battleSkill' },
      placement: { startFrame: 0 },
    });
    project.scenarios[0]!.tracks[0] = track;

    const withRemovedFields = structuredClone(project) as unknown as {
      scenarios: {
        tracks: ({ skillCasts: { presentation: object; simulationInputs: object }[] } | null)[];
      }[];
    };
    const cast = withRemovedFields.scenarios[0]!.tracks[0]!.skillCasts[0]!;
    cast.presentation = { customBars: [] };
    cast.simulationInputs = { cameraToTargetSignedAngleDegrees: 30 };
    const result = validateProjectDocument(withRemovedFields);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map(issue => issue.path)).toEqual(
        expect.arrayContaining([
          '$.scenarios[0].tracks[0].skillCasts[0].presentation.customBars',
          '$.scenarios[0].tracks[0].skillCasts[0].simulationInputs.cameraToTargetSignedAngleDegrees',
        ]),
      );
    }
  });

  it('recognizes the existing project envelope as legacy input', () => {
    const legacy = {
      version: '1.0.0',
      scenarioList: [{ id: 'default_sc', name: 'Scenario 1', data: null }],
    };

    expect(inspectProjectInput(legacy)).toEqual({ kind: 'legacy' });
    expect(parseProjectDocument(legacy)).toMatchObject({ ok: false, kind: 'legacy' });
  });

  it('rejects other Next schema versions instead of treating them as legacy input', () => {
    const project = createEmptyProject({ createdWith: 'test' });
    const oldNext = { ...project, schemaVersion: PROJECT_SCHEMA_VERSION + 1 };

    expect(inspectProjectInput(oldNext)).toEqual({
      kind: 'unsupported',
      schemaVersion: PROJECT_SCHEMA_VERSION + 1,
    });
    expect(parseProjectDocument(oldNext)).toEqual({
      ok: false,
      kind: 'unsupported-version',
      schemaVersion: PROJECT_SCHEMA_VERSION + 1,
    });
  });
});
