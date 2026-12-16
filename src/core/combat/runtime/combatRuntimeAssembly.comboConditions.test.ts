import { emptyBuffContainer } from '../buffs/buffTestFixtures';
import { testCombatEffects } from '../../../test/combatOperations';
import { createTestResources } from '../resources/fixtures/resources';
import { describe, expect, it, vi } from 'vitest';
import type {
  ActionGraphDefinition,
  ActionGraphNode,
  ActionGraphStep,
} from '../../../../packages/game-data-contract/src/actionGraph';
import type {
  CompiledComboSkillConditionProgram,
  CompiledSkillProgram,
  ResolvedActionSequence,
} from '../../compiler/combatProgram';
import { createActionGraphCompilation } from '../../compiler/compileActionGraph';
import {
  ComboSkillConditionRuntime,
  type PendingComboCondition,
} from '../skills/comboSkillConditionRuntime';
import { CombatRuntimeAssembly, type CombatRuntimeAssemblyOptions } from './combatRuntimeAssembly';

const compileGraphEntry = (
  revision: string,
  entry: string | null,
  nodes: Record<string, ActionGraphNode>,
  dataNodes: ActionGraphDefinition['dataNodes'] = {},
): ResolvedActionSequence => ({
  graph: createActionGraphCompilation({ nodes, dataNodes }, 1, revision).compileAll(),
  entry,
  callSite: revision,
});

const chainEntry = (
  revision: string,
  actions: readonly ActionGraphStep[],
  dataNodes: ActionGraphDefinition['dataNodes'] = {},
): ResolvedActionSequence => {
  const nodes: Record<string, ActionGraphNode> = {};
  actions.forEach((action, index) => {
    nodes[`step-${index}`] = {
      action,
      next: index + 1 < actions.length ? `step-${index + 1}` : null,
    };
  });
  return compileGraphEntry(revision, actions.length === 0 ? null : 'step-0', nodes, dataNodes);
};

const condition: CompiledComboSkillConditionProgram = {
  key: 'saved-element',
  skillSlotKey: 'combo',
  skillKey: 'combo',
  event: 'beforeTakeInfliction',
  immediately: false,
  initialValues: { local: 0, label: 'condition' },
  sequence: chainEntry('saved-element', [
    {
      kind: 'modifyActionValue',
      parameters: { key: 'local', operation: 'add', value: { kind: 'constant', value: 1 } },
    },
  ]),
};

function combo(skillId = 'combo'): CompiledSkillProgram {
  return {
    operatorId: 'owner',
    skillGroupKey: 'combo',
    skillId,
    skillType: 'comboSkill',
    nativeSkillType: 'comboSkill',
    skillLevel: 1,
    initialBlackboard: {},
    costs: [],
    cooldownFrames: 300,
    costFrame: 6,
    timelineBlockFrames: 60,
    timelineActions: [{ startFrame: 60, sequence: chainEntry(`combo-empty-${skillId}`, []) }],
  };
}
function action(skillId: string, steps: readonly ActionGraphStep[]): CompiledSkillProgram {
  return {
    ...combo(skillId),
    skillGroupKey: skillId,
    skillType: 'battleSkill',
    nativeSkillType: 'normalSkill',
    cooldownFrames: undefined,
    costFrame: undefined,
    timelineActions: [{ startFrame: 0, sequence: chainEntry(`action-${skillId}`, steps) }],
  };
}
function setup() {
  const hub = new ComboSkillConditionRuntime();
  const eligibility = { isAlive: vi.fn(() => true), isSilenced: vi.fn(() => false) };
  const pending: PendingComboCondition[] = [];
  const owner = {
    operatorId: 'owner',
    skills: [combo()],
    skillCasts: [] as { readonly castId: string; readonly program: CompiledSkillProgram }[],
    skillSlotGroups: [
      {
        key: 'combo',
        input: 'comboSkill' as const,
        baseSkillKey: 'combo',
        replacementSkillKeys: [] as string[],
      },
    ],
    comboConditionPrograms: [condition],
  };
  const options: CombatRuntimeAssemblyOptions = {
    comboSkillPendingInterval: 5,
    enemyPrograms: new Map([
      [
        'enemy',
        {
          source: { kind: 'custom', level: 1 },
          rank: 'mob',
          health: 100,
          superArmor: 0,
          defenderAttributes: {
            defense: 0,
            shelterDamageMultiplier: 0,
            breakingAttackDamageTakenMultiplier: 1,
            resistances: {
              physical: { percent: 0, damageTakenMultiplier: 1 },
              heat: { percent: 0, damageTakenMultiplier: 1 },
              electric: { percent: 0, damageTakenMultiplier: 1 },
              cryo: { percent: 0, damageTakenMultiplier: 1 },
              nature: { percent: 0, damageTakenMultiplier: 1 },
              ether: { percent: 0, damageTakenMultiplier: 1 },
            },
          },
          stagger: {
            maximum: 100,
            knotThresholds: [],
            knotBreakDurationFrames: 0,
            brokenDurationFrames: 0,
            finisherSpRecovery: 0,
          },
        },
      ],
    ]),
    resources: createTestResources({
      ultimateEnergySystemUnlocked: false,
      squad: [{ operatorId: 'owner' }],
    }),
    enemyInstances: new Map([
      [
        'enemy',
        {
          buffRuntime: {
            ownerId: 'enemy',
            advanceFrame: () => {},
            releaseAll: () => {},
            container: {
              ...emptyBuffContainer,
              holdByIds: () => ({ release: () => {} }),
            },
          },
        },
      ],
    ]),
    operators: [owner],
    createOperatorEffects: () =>
      testCombatEffects(() => {
        throw new Error('unexpected operation');
      }),
    registerComboSkillCondition: registration => hub.registerPendingCondition(registration),
    comboConditionEligibility: eligibility,
    onPendingComboCondition: (operatorId, program, value) => {
      expect(operatorId).toBe('owner');
      expect(program.key).toBe('saved-element');
      pending.push(value);
    },
  };
  const emit = (sourceId = 'owner', targetId = 'enemy') =>
    hub.onAbilityEvent({
      event: 'beforeTakeInfliction',
      payload: { sourceId, targetId, skillId: 'attachment', element: 'nature', isExtra: false },
    });
  return { hub, eligibility, pending, owner, options, emit };
}

describe('assembly 原生常驻连携条件', () => {
  it('timeline controls affect unplaced combo ledgers without creating a candidate or a cast', () => {
    const f = setup();
    f.owner.skills = [];
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      operators: [{ ...f.owner, skillCooldownPrograms: [combo()] }],
      externalEvents: [
        {
          frame: 0,
          operatorIds: ['owner'],
          kind: 'comboCooldownControl',
          mode: 'cooldown',
        },
        {
          frame: 10,
          operatorIds: ['owner'],
          kind: 'comboCooldownControl',
          mode: 'ready',
        },
      ],
    });
    expect(assembly.comboWindows.first).toBeUndefined();
    assembly.advanceFrames(11);
    const controls = assembly.receipt.entries.filter(
      entry => entry.event === 'TimelineComboCooldownControlled',
    );
    expect(controls.map(entry => entry.data?.mode)).toEqual(['cooldown', 'ready']);
    const adjustments = assembly.receipt.entries.filter(
      entry => entry.event === 'SkillCooldownAdjusted',
    );
    expect(adjustments.map(entry => entry.data?.remainingFrames)).toEqual([300, 0]);
    expect(assembly.receipt.entries.some(entry => entry.event === 'SkillStarted')).toBe(false);
  });
  it('条件程序可检查本角色 Pending，已有候选时不重复打开，消费后可重新打开', () => {
    const f = setup();
    f.owner.comboConditionPrograms = [
      {
        ...condition,
        sequence: compileGraphEntry(
          'combo-pending-guard',
          'step-0',
          {
            'step-0': {
              action: {
                kind: 'conditional',
                parameters: {
                  condition: { kind: 'conditionNode', nodeId: 'input_2' },
                },
                whenTrue: { $sequence: null },
              },
              next: null,
            },
          },
          {
            input_1: {
              type: 'boolean',
              expression: { kind: 'comboSkillPending', target: { kind: 'owner' } },
            },
            input_2: {
              type: 'boolean',
              expression: { kind: 'not', condition: { kind: 'conditionNode', nodeId: 'input_1' } },
            },
          },
        ),
      },
    ];
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      onPendingComboCondition: undefined,
    });
    f.emit();
    expect(assembly.comboWindows.pending).toHaveLength(1);
    f.emit();
    expect(assembly.comboWindows.pending).toHaveLength(1);
    expect(assembly.tryStartSkill('owner', 'combo')).toBe(true);
    expect(assembly.comboWindows.pending).toHaveLength(0);
    f.emit();
    expect(assembly.comboWindows.pending).toHaveLength(1);
  });
  it('无需外部 Pending 接收方：条件快照进窗口并在第零帧前覆盖，下一次不残留', () => {
    const f = setup();
    const frames: unknown[] = [];
    const probe: ActionGraphStep = {
      kind: 'dealDamage',
      parameters: { damageType: 'nature', attackScale: 1, tags: ['comboSkill'] },
    };
    f.owner.skills = [
      {
        ...combo(),
        smartTarget: 'trigger',
        initialBlackboard: { local: 0 },
        timelineActions: [{ startFrame: 0, sequence: chainEntry('combo-probe', [probe]) }],
      },
    ];
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      onPendingComboCondition: undefined,
      createOperatorEffects: () =>
        testCombatEffects((_step, context) => {
          frames.push({
            local: context!.blackboard.snapshot(),
            trigger: context!.targetContext!.getOptional('trigger'),
            smart: context!.targetContext!.getOptional('smart_target'),
          });
          return true;
        }),
    });
    f.emit();
    expect(assembly.comboWindows.first?.nativeCondition?.assignPairs).toEqual({
      local: 1,
      label: 'condition',
    });
    f.emit(); // 同一条件再次执行，旧候选保持旧副本，木桩沿用现有末候选规则。
    expect(assembly.comboWindows.pending[0]!.nativeCondition!.assignPairs!.local).toBe(1);
    expect(assembly.tryStartSkill('owner', 'combo')).toBe(true);
    expect(assembly.comboWindows.pending).toEqual([]);
    expect(frames).toEqual([
      {
        local: { local: 2, label: 'condition' },
        trigger: [{ kind: 'enemy', enemyId: 'enemy' }],
        smart: [{ kind: 'enemy', enemyId: 'enemy' }],
      },
    ]);
    expect(assembly.tryStartSkill('owner', 'combo')).toBe(false);
    assembly.advanceFrames(1);
    assembly.tryStartSkill('owner', 'combo');
    expect(frames[1]).toEqual({
      local: { local: 0 },
      trigger: undefined,
      smart: [{ kind: 'enemy', enemyId: 'enemy' }],
    });
  });

  it('原生候选过期后手工排轴仍施法，但不使用旧快照', () => {
    const f = setup();
    let observed = -1;
    f.owner.skills = [
      {
        ...combo(),
        initialBlackboard: { local: 0 },
        timelineActions: [
          {
            startFrame: 0,
            sequence: chainEntry('combo-expired-candidate', [
              {
                kind: 'dealDamage',
                parameters: { damageType: 'nature', attackScale: 1, tags: ['comboSkill'] },
              },
            ]),
          },
        ],
      },
    ];
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      createOperatorEffects: () =>
        testCombatEffects((_step, context) => {
          observed = context!.blackboard.getNumber('local')!;
          return true;
        }),
    });
    f.emit();
    assembly.advanceFrames(151);
    expect(assembly.comboWindows.pending).toEqual([]);
    expect(assembly.tryStartSkill('owner', 'combo')).toBe(true);
    expect(observed).toBe(0);
    expect(
      assembly.receipt.entries.some(entry => entry.event === 'ComboWindowUnavailableAtStart'),
    ).toBe(true);
  });

  it('条件触发后替换槽位，候选窗口仍交给当前输入形态施放', () => {
    const f = setup();
    let observed = -1;
    f.owner.skillSlotGroups[0]!.replacementSkillKeys.push('replacement');
    f.owner.skills.push({
      ...combo('replacement'),
      initialBlackboard: { local: 0 },
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('combo-replacement-action', [
            {
              kind: 'dealDamage',
              parameters: { damageType: 'nature', attackScale: 1, tags: ['comboSkill'] },
            },
          ]),
        },
      ],
    });
    f.owner.skills.push(
      action('switch', [
        {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'combo',
            targetSkillKey: 'replacement',
            inheritOriginSkillCooldownProgress: false,
          },
        },
      ]),
    );
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      createOperatorEffects: () =>
        testCombatEffects((_step, context) => {
          observed = context!.blackboard.getNumber('local')!;
          return true;
        }),
    });
    f.emit();
    assembly.tryStartSkill('owner', 'switch');
    assembly.tryStartSkill('owner', 'combo');
    expect(observed).toBe(1);
    expect(assembly.comboWindows.pending).toEqual([]);
    expect(
      assembly.receipt.entries.filter(entry => entry.event === 'SkillStarted').at(-1)?.data
        ?.skillId,
    ).toBe('replacement');
  });

  it('未放置任何连携时安装静态账本和条件，不创建可施放的空技能', () => {
    const f = setup();
    f.owner.skills = [];
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      operators: [{ ...f.owner, skillCooldownPrograms: [combo()] }],
    });
    f.emit();
    expect(f.pending).toHaveLength(1);
    expect(() => assembly.tryStartSkill('owner', 'combo')).toThrow();
    assembly.advanceFrames(10);
    expect(assembly.receipt.entries.some(entry => entry.event === 'SkillStarted')).toBe(false);
  });

  it('未放置连携的开局冷却修改生效，逐帧恢复仍参与条件门禁', () => {
    const f = setup();
    f.owner.skills = [];
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      operators: [
        {
          ...f.owner,
          skillCooldownPrograms: [combo()],
          initializationPrograms: [
            {
              key: 'cooldown',
              sequence: chainEntry('combo-init-cooldown', [
                {
                  kind: 'adjustSkillCooldown',
                  parameters: {
                    target: 'caster',
                    skill: { kind: 'type', skillType: 'comboSkill' },
                    operation: 'set',
                    basis: 'baseDurationRatio',
                    value: { kind: 'constant', value: 1 },
                  },
                },
              ]),
            },
          ],
        },
      ],
    });
    f.emit();
    expect(f.pending).toHaveLength(1);
    assembly.advanceFrames(6);
    f.emit();
    expect(f.pending).toHaveLength(1);
    assembly.advanceFrames(294);
    f.emit();
    expect(f.pending).toHaveLength(2);
    const ready = assembly.receipt.entries.filter(entry => entry.event === 'SkillCooldownReady');
    expect(ready).toHaveLength(1);
    expect(ready[0]?.data).toEqual({ skillId: 'combo' });
  });

  it.each(['baseDurationRatio', 'absoluteSeconds'] as const)(
    '未放置技能按来源 ID 减冷却，支持 %s',
    basis => {
      const f = setup();
      f.owner.skills = [
        action('reduce', [
          {
            kind: 'adjustSkillCooldown',
            parameters: {
              target: 'caster',
              skill: { kind: 'id', skillId: 'combo' },
              operation: 'reduce',
              basis,
              value: { kind: 'constant', value: basis === 'baseDurationRatio' ? 0.5 : 5 },
            },
          },
        ]),
      ];
      const assembly = new CombatRuntimeAssembly({
        ...f.options,
        operators: [
          {
            ...f.owner,
            skillCooldownPrograms: [combo()],
            initializationPrograms: [
              {
                key: 'set',
                sequence: chainEntry('combo-init-set-cooldown', [
                  {
                    kind: 'adjustSkillCooldown',
                    parameters: {
                      target: 'caster',
                      skill: { kind: 'type', skillType: 'comboSkill' },
                      operation: 'set',
                      basis: 'absoluteSeconds',
                      value: { kind: 'constant', value: 5 },
                    },
                  },
                ]),
              },
            ],
          },
        ],
      });
      f.emit();
      expect(f.pending).toHaveLength(0);
      assembly.tryStartSkill('owner', 'reduce');
      f.emit();
      expect(f.pending).toHaveLength(1);
    },
  );

  it('未放置连携换槽继承进度后，按当前形态的冷却时长判断', () => {
    const f = setup();
    f.owner.skillSlotGroups[0]!.replacementSkillKeys.push('variant');
    f.owner.skills = [
      action('switch', [
        {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'combo',
            targetSkillKey: 'variant',
            inheritOriginSkillCooldownProgress: true,
          },
        },
      ]),
    ];
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      operators: [
        {
          ...f.owner,
          skillCooldownPrograms: [combo(), { ...combo('variant'), cooldownFrames: 600 }],
          initializationPrograms: [
            {
              key: 'set',
              sequence: chainEntry('combo-init-variant-cooldown', [
                {
                  kind: 'adjustSkillCooldown',
                  parameters: {
                    target: 'caster',
                    skill: { kind: 'id', skillId: 'combo' },
                    operation: 'set',
                    basis: 'baseDurationRatio',
                    value: { kind: 'constant', value: 0.5 },
                  },
                },
              ]),
            },
          ],
        },
      ],
    });
    expect(assembly.tryStartSkill('owner', 'switch')).toBe(true);
    expect(() => assembly.tryStartSkill('owner', 'variant')).toThrow(
      "unknown ability skill 'variant'",
    );
    expect(
      assembly.receipt.entries.find(entry => entry.event === 'SkillSlotChanged'),
    ).toMatchObject({
      data: {
        previousSkillKey: 'combo',
        targetSkillKey: 'variant',
        inheritedCooldownProgress: 0.5,
      },
    });
    f.emit();
    expect(f.pending).toHaveLength(0);
    assembly.advanceFrames(299);
    f.emit();
    expect(f.pending).toHaveLength(0);
    assembly.advanceFrame();
    f.emit();
    expect(f.pending).toHaveLength(1);
  });

  it('换入零冷却的连携后续段时正常检查条件，不误判为缺少账本', () => {
    const f = setup();
    f.owner.skillSlotGroups[0]!.replacementSkillKeys.push('follow-up');
    f.owner.skills.push(
      { ...combo('follow-up'), cooldownFrames: undefined, costFrame: 0 },
      action('switch', [
        {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'combo',
            targetSkillKey: 'follow-up',
            inheritOriginSkillCooldownProgress: false,
          },
        },
      ]),
    );
    const assembly = new CombatRuntimeAssembly(f.options);
    expect(assembly.tryStartSkill('owner', 'combo')).toBe(true);
    assembly.advanceFrames(6);
    f.emit();
    expect(f.pending).toHaveLength(0);
    expect(assembly.tryStartSkill('owner', 'switch')).toBe(true);
    f.emit();
    expect(f.pending).toHaveLength(1);
    expect(assembly.comboWindows.first).toMatchObject({
      nextSkillKey: 'combo',
      nativeCondition: { skillSlotKey: 'combo', assignPairs: { local: 1 } },
    });
  });

  it.each(['missing-definition', 'missing-start-frame'])(
    '当前槽位 %s 时明确失败，不回退到条件原技能',
    failure => {
      const f = setup();
      f.owner.skillSlotGroups[0]!.replacementSkillKeys.push('missing');
      f.owner.skills.push(
        action('switch', [
          {
            kind: 'changeSkillSlot',
            parameters: {
              skillSlotKey: 'combo',
              targetSkillKey: 'missing',
              inheritOriginSkillCooldownProgress: false,
            },
          },
        ]),
      );
      if (failure === 'missing-start-frame')
        f.owner.skills.push({ ...combo('missing'), costFrame: undefined });
      const assembly = new CombatRuntimeAssembly(f.options);
      if (failure === 'missing-definition') {
        expect(() => assembly.tryStartSkill('owner', 'switch')).toThrow(
          "unknown ability skill 'missing' for native SkillType query",
        );
        expect(assembly.receipt.entries.some(entry => entry.event === 'SkillSlotChanged')).toBe(
          false,
        );
      } else {
        expect(assembly.tryStartSkill('owner', 'switch')).toBe(true);
        expect(f.emit).toThrow('combo condition requires current ComboSkill cooldown');
      }
      expect(f.pending).toHaveLength(0);
      expect(assembly.comboWindows.pending).toHaveLength(0);
    },
  );

  it('固定定义与重复放置共享一次冷却推进', () => {
    const f = setup();
    f.owner.skills = [{ ...combo(), cooldownFrames: 600 }];
    f.owner.skillCasts = ['a', 'b'].map(castId => ({
      castId,
      program: { ...combo(), cooldownFrames: 600 },
    }));
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      operators: [{ ...f.owner, skillCooldownPrograms: [combo()] }],
    });
    assembly.tryStartSkill('owner', 'combo', 'a');
    assembly.advanceFrames(5);
    f.emit();
    expect(f.pending).toHaveLength(1);
    assembly.advanceFrame();
    f.emit();
    expect(f.pending).toHaveLength(1);
    assembly.advanceFrames(593);
    f.emit();
    expect(f.pending).toHaveLength(1);
    assembly.advanceFrame();
    f.emit();
    expect(f.pending).toHaveLength(2);
    expect(
      assembly.receipt.entries.filter(entry => entry.event === 'SkillCooldownReady'),
    ).toHaveLength(1);
  });

  it('同一原生来源的不同施放实例共用冷却账本', () => {
    const f = setup();
    f.owner.skills = [combo()];
    f.owner.skillCasts = ['a', 'b'].map(castId => ({
      castId,
      program: combo(),
    }));
    f.owner.skills.push(
      action('reset', [
        {
          kind: 'adjustSkillCooldown',
          parameters: {
            target: 'caster',
            skill: { kind: 'id', skillId: 'combo' },
            operation: 'set',
            basis: 'absoluteSeconds',
            value: { kind: 'constant', value: 0 },
          },
        },
      ]),
    );
    const assembly = new CombatRuntimeAssembly(f.options);
    assembly.tryStartSkill('owner', 'combo', 'a');
    assembly.advanceFrames(6);
    f.emit();
    expect(f.pending).toHaveLength(0);
    assembly.tryStartSkill('owner', 'reset');
    f.emit();
    expect(f.pending).toHaveLength(1);
    expect(
      assembly.receipt.entries.find(entry => entry.event === 'SkillCooldownAdjusted'),
    ).toMatchObject({
      sourceId: 'owner',
      data: {
        skillId: 'combo',
        operation: 'set',
        basis: 'absoluteFrames',
        value: 0,
        remainingFrames: 0,
        ready: true,
      },
    });
  });

  it('静态目录重复或属于别的角色时明确失败', () => {
    const f = setup();
    expect(
      () =>
        new CombatRuntimeAssembly({
          ...f.options,
          operators: [{ ...f.owner, skillCooldownPrograms: [combo(), combo()] }],
        }),
    ).toThrow('duplicate static cooldown');
    expect(
      () =>
        new CombatRuntimeAssembly({
          ...f.options,
          operators: [{ ...f.owner, skillCooldownPrograms: [{ ...combo(), operatorId: 'other' }] }],
        }),
    ).toThrow('belongs to another operator');
  });

  it('门禁沿用真实冷却时钟，不从时间轴现实帧另算一份', () => {
    const f = setup();
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      timeDilation: { config: {} },
    });
    assembly.timeDilation!.startGlobal({
      durationSeconds: 10,
      slot: 'Test/TimeSlot1',
      priority: 1,
      constantScale: 0.5,
      influenceSkillCooldownSeconds: 10,
    });
    assembly.tryStartSkill('owner', 'combo');
    assembly.advanceFrames(11);
    f.emit();
    expect(f.pending).toHaveLength(1);
    assembly.advanceFrame();
    f.emit();
    expect(f.pending).toHaveLength(1);
  });

  it('没有 Buff runtime 时也与技能共享唯一实体板，而非为每条条件新建实体初值', () => {
    const f = setup();
    f.owner.comboConditionPrograms[0] = {
      ...condition,
      sequence: chainEntry(
        'combo-entity-board-read',
        [
          {
            kind: 'modifyActionValue',
            parameters: {
              key: 'local',
              operation: 'add',
              value: { kind: 'valueNode', nodeId: 'input_1' },
            },
          },
        ],
        { input_1: { type: 'number', expression: { kind: 'blackboard', key: 'EntityBB_value' } } },
      ),
    };
    f.owner.skills.push(
      action('write', [
        {
          kind: 'modifyActionValue',
          parameters: {
            key: 'EntityBB_value',
            operation: 'add',
            value: { kind: 'constant', value: 7 },
          },
        },
      ]),
    );
    const assembly = new CombatRuntimeAssembly({
      ...f.options,
      operators: [{ ...f.owner, initialEntityBlackboard: { EntityBB_value: 3 } }],
    });
    f.emit();
    expect(f.pending.at(-1)?.assignPairs?.local).toBe(3);
    assembly.tryStartSkill('owner', 'write');
    f.emit();
    expect(f.pending.at(-1)?.assignPairs?.local).toBe(13);
  });

  it.each<CompiledComboSkillConditionProgram['initialValues']>([
    null,
    {},
    { label: 'local', empty: null },
  ])('条件初值 %j 原样进入 Pending，仅复制 direct 板', initialValues => {
    const f = setup();
    f.owner.comboConditionPrograms[0] = {
      ...condition,
      initialValues,
      sequence: chainEntry('combo-initial-values', []),
    };
    new CombatRuntimeAssembly({
      ...f.options,
      operators: [{ ...f.owner, initialEntityBlackboard: { EntityBB_hidden: 7 } }],
    });
    f.emit();
    expect(f.pending[0]?.assignPairs).toEqual(initialValues);
  });

  it('能力实体到期后仍保留引用身份，不替换为来源干员', () => {
    const f = setup();
    const assembly = new CombatRuntimeAssembly(f.options);
    const target = assembly.abilityEntities.spawn({
      abilityEntityId: 'fixture',
      ownerId: 'owner',
      source: { kind: 'operator', operatorId: 'owner' },
      definition: { lifetime: { kind: 'infinite' } },
    });
    if (target.kind !== 'abilityEntity') throw new Error('invalid fixture');
    f.emit(`ability-entity:${target.instanceId}`);
    expect(f.pending[0]?.inputTargets).toEqual([target]);
    assembly.abilityEntities.finish(target);
    f.emit(`ability-entity:${target.instanceId}`);
    expect(f.pending).toHaveLength(2);
    expect(f.pending[1]?.inputTargets).toEqual([target]);
  });

  it('真实单充能账本：startCdFrame 前放行，等于和之后拒绝，就绪再放行', () => {
    const f = setup();
    const assembly = new CombatRuntimeAssembly(f.options);
    f.emit();
    expect(assembly.tryStartSkill('owner', 'combo')).toBe(true);
    assembly.advanceFrames(5);
    f.emit();
    assembly.advanceFrame();
    f.emit();
    assembly.advanceFrame();
    f.emit();
    expect(f.pending.map(value => value.assignPairs?.local)).toEqual([1, 2]);
    assembly.advanceFrames(293);
    f.emit();
    expect(f.pending.at(-1)?.assignPairs).toEqual({ local: 3, label: 'condition' });
    expect(f.pending[0]?.assignPairs).toEqual({ local: 1, label: 'condition' });
  });

  it.each(['combo', 'variant'])(
    '%s 施放后，换入和换出形态都重新读取当前槽位冷却，保留条件身份',
    coolingSkillKey => {
      const f = setup();
      f.owner.skillSlotGroups[0]!.replacementSkillKeys.push('variant');
      f.owner.skills.push(combo('variant'));
      for (const targetSkillKey of ['combo', 'variant']) {
        f.owner.skills.push(
          action(`switch-${targetSkillKey}`, [
            {
              kind: 'changeSkillSlot',
              parameters: {
                skillSlotKey: 'combo',
                targetSkillKey,
                inheritOriginSkillCooldownProgress: false,
              },
            },
          ]),
        );
      }
      const assembly = new CombatRuntimeAssembly(f.options);
      const readySkillKey = coolingSkillKey === 'combo' ? 'variant' : 'combo';
      expect(assembly.tryStartSkill('owner', `switch-${coolingSkillKey}`)).toBe(true);
      f.emit();
      expect(assembly.tryStartSkill('owner', 'combo')).toBe(true);
      expect(assembly.comboWindows.pending).toHaveLength(0);
      assembly.advanceFrames(6);
      f.emit();
      expect(f.pending).toHaveLength(1);
      expect(assembly.comboWindows.pending).toHaveLength(0);
      expect(assembly.tryStartSkill('owner', `switch-${readySkillKey}`)).toBe(true);
      f.emit();
      expect(f.pending).toHaveLength(2);
      expect(assembly.comboWindows.first).toMatchObject({
        nextSkillKey: 'combo',
        nativeCondition: { skillSlotKey: 'combo', assignPairs: { local: 2 } },
      });
      expect(
        assembly.comboWindows.consume('owner', readySkillKey, result => result, 'combo').consumed,
      ).toBe(true);
      expect(assembly.tryStartSkill('owner', `switch-${coolingSkillKey}`)).toBe(true);
      f.emit();
      expect(f.pending).toHaveLength(2);
      expect(assembly.comboWindows.pending).toHaveLength(0);
      assembly.advanceFrames(294);
      f.emit();
      expect(f.pending.map(value => value.assignPairs?.local)).toEqual([1, 2, 3]);
    },
  );

  it.each(['disabled', 'dead', 'silenced'] as const)(
    '%s 门禁按实时来源查询，不求值、不改变局部快照',
    gate => {
      const f = setup();
      new CombatRuntimeAssembly(f.options);
      f.hub.disableTriggerComboSkill = gate === 'disabled';
      f.eligibility.isAlive.mockReturnValue(gate !== 'dead');
      f.eligibility.isSilenced.mockReturnValue(gate === 'silenced');
      f.emit();
      expect(f.pending).toHaveLength(0);
      f.hub.disableTriggerComboSkill = false;
      f.eligibility.isAlive.mockReturnValue(true);
      f.eligibility.isSilenced.mockReturnValue(false);
      f.emit();
      expect(f.pending[0]?.assignPairs?.local).toBe(1);
      expect(f.eligibility.isAlive).toHaveBeenLastCalledWith('owner');
      expect(f.eligibility.isSilenced).toHaveBeenLastCalledWith('owner');
    },
  );

  it.each(['registerComboSkillCondition', 'comboConditionEligibility'] as const)(
    '缺 %s 明确失败，不丢弃条件或 Pending',
    port => {
      const f = setup();
      expect(() => new CombatRuntimeAssembly({ ...f.options, [port]: undefined })).toThrow(
        'require event registration and alive/InSilence eligibility',
      );
      f.emit();
      expect(f.pending).toEqual([]);
    },
  );

  it('零基础冷却仍可装配连携条件，保留动态冷却附加值的入口', () => {
    const f = setup();
    f.owner.skills[0] = { ...combo(), cooldownFrames: undefined };
    new CombatRuntimeAssembly(f.options);
    f.emit();
    expect(f.pending).toHaveLength(1);
  });

  it.each(['no-skill', 'no-start-frame', 'wrong-type', 'duplicate-key', 'no-slot'] as const)(
    '%s 严格拒绝不完整装配',
    failure => {
      const f = setup();
      if (failure === 'no-skill') f.owner.skills = [];
      if (failure === 'no-start-frame') f.owner.skills[0] = { ...combo(), costFrame: undefined };
      if (failure === 'wrong-type') f.owner.skills[0] = { ...combo(), skillType: 'battleSkill' };
      if (failure === 'duplicate-key') f.owner.comboConditionPrograms.push(condition);
      if (failure === 'no-slot') f.owner.skillSlotGroups = [];
      expect(() => new CombatRuntimeAssembly(f.options)).toThrow(/combo condition/);
      f.emit();
      expect(f.pending).toEqual([]);
    },
  );

  it('开局事件已能触发条件；入战或第零帧输入失败时撤销本次注册', () => {
    const f = setup();
    expect(
      () =>
        new CombatRuntimeAssembly({
          ...f.options,
          emitAbilityEvent: (_owner, event) => {
            if (event !== 'enterFight') return;
            f.emit();
            throw new Error('enter failed');
          },
        }),
    ).toThrow('enter failed');
    expect(f.pending).toHaveLength(1);
    f.emit();
    expect(f.pending).toHaveLength(1);
    expect(
      () =>
        new CombatRuntimeAssembly({
          ...f.options,
          inputs: [{ frame: 0, operatorId: 'owner', skillId: 'missing' }],
        }),
    ).toThrow();
    f.emit();
    expect(f.pending).toHaveLength(1);
  });

  it('场景初始化不能与干员同时使用，也不能遗留连携监听', () => {
    const f = setup();
    expect(
      () =>
        new CombatRuntimeAssembly({
          ...f.options,
          sceneInitialization: { programs: [], buffDefinitions: {} },
        }),
    ).toThrow('scene-only initialization requires an empty squad');
    f.emit();
    expect(f.pending).toHaveLength(0);
  });

  it('中途注册失败会注销此前安装的条件', () => {
    const f = setup();
    f.owner.comboConditionPrograms.push({ ...condition, key: 'second' });
    let count = 0;
    expect(
      () =>
        new CombatRuntimeAssembly({
          ...f.options,
          registerComboSkillCondition: registration => {
            if (++count === 2) throw new Error('registration failed');
            return f.hub.registerPendingCondition(registration);
          },
        }),
    ).toThrow('registration failed');
    f.emit();
    expect(f.pending).toEqual([]);
  });

  it('只解析已装配角色、敌人和已分配能力实体；未知 ID 不假装成角色', () => {
    const f = setup();
    new CombatRuntimeAssembly(f.options);
    expect(() => f.emit('missing')).toThrow("unknown entity 'missing'");
    expect(() => f.emit('ability-entity:42')).toThrow('unknown entity');
    f.emit();
    expect(f.pending[0]).toMatchObject({
      inputTargets: [{ kind: 'operator', operatorId: 'owner' }],
      triggerTargets: [{ kind: 'enemy', enemyId: 'enemy' }],
    });
    expect(f.pending[0]?.assignPairs?.local).toBe(1);
  });

  it('战斗级 GlobalBuff 归因不是 AbilitySystem，不产生连携候选', () => {
    const f = setup();
    new CombatRuntimeAssembly(f.options);
    expect(() => f.emit('battle')).not.toThrow();
    expect(f.pending).toEqual([]);
  });

  it('相同事件中心中两场注册彼此独立，dispose 幂等且不清掉其他场的条件', () => {
    const f = setup();
    const first = new CombatRuntimeAssembly(f.options);
    const second = new CombatRuntimeAssembly(f.options);
    f.emit();
    expect(f.pending.map(value => value.assignPairs?.local)).toEqual([1, 1]);
    first.disposeComboSkillConditions();
    first.disposeComboSkillConditions();
    f.emit();
    expect(f.pending.at(-1)?.assignPairs?.local).toBe(2);
    expect(f.pending).toHaveLength(3);
    second.disposeComboSkillConditions();
    f.emit();
    expect(f.pending).toHaveLength(3);
  });
});
