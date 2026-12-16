import { validateBuffDefinition } from './validation/buffDefinition';
import { type ValidationIssue } from '../validationFields';
import { describe, expect, it } from 'vitest';
import { validateSkillDefinition } from './validateSkillDefinition';
import { validateAbilityEntityDefinition } from './validation/actionPrograms';

/** 节点动作问题在当前图校验下的路径前缀。 */
const nodeActionPath = (id: string) => `$.actionGraph.main.nodes.${JSON.stringify(id)}.action`;

function baseSkill(): Record<string, unknown> {
  return {
    key: 'testSkill',
    skillType: 'basicAttack',
    levelSource: 'basicAttack',
    nativeSkillType: 'attack',
    naturalDurationFrames: 30,
    exclusiveFrame: 0,
    offsetRecordFrame: 0,
    timelineBlockFrames: 30,
    scheduledSequences: [{ startFrame: 0, sequence: { $sequence: null } }],
    actionGraph: { main: { nodes: {} }, macros: {} },
  };
}

function damageStep(key?: string): Record<string, unknown> {
  return {
    kind: 'dealDamage',
    ...(key === undefined ? {} : { key }),
    parameters: { damageType: 'physical', attackScale: 1, tags: ['normalAttack'] },
  };
}

/**
 * 平铺动作串成链式图；控制动作的分支由调用方以显式 {$sequence} 引用给出，
 * 额外节点经 extraNodes 放入同一资源。
 */
function skillWithSteps(
  actions: readonly Record<string, unknown>[],
  extraNodes: Record<string, { action: unknown; next: string | null }> = {},
): Record<string, unknown> {
  const nodes: Record<string, { action: unknown; next: string | null }> = { ...extraNodes };
  actions.forEach((action, index) => {
    nodes[`step-${index}`] = {
      action,
      next: index + 1 < actions.length ? `step-${index + 1}` : null,
    };
  });
  return {
    ...baseSkill(),
    scheduledSequences: [
      { startFrame: 0, sequence: { $sequence: actions.length === 0 ? null : 'step-0' } },
    ],
    actionGraph: { main: { nodes }, macros: {} },
  };
}

describe('validateSkillDefinition', () => {
  it('在模拟前定位调度表与回调子技能错位及越过结束帧的命中', () => {
    const step = {
      kind: 'launchProjectile',
      parameters: {
        projectileId: 'test',
        inheritActionBlackboard: false,
        schedule: {
          endFrame: 3,
          callbacks: [{ event: 'hit', triggerFrames: [1, 4] }],
        },
      },
      callbacks: [{ event: 'reach', skill: { $skill: 'parent' } }],
    };
    const paths = validateSkillDefinition(skillWithSteps([step])).map(issue => issue.path);
    const timing = nodeActionPath('step-0') + '.parameters.schedule.callbacks[0]';
    expect(paths).toEqual(
      expect.arrayContaining([timing + '.event', timing + '.triggerFrames[1]']),
    );
  });

  it('rejects a Buff definition directory owned by a skill', () => {
    expect(validateSkillDefinition({ ...baseSkill(), buffDefinitions: {} })).toContainEqual({
      path: '$.buffDefinitions',
      message: 'skills may reference Buffs but cannot own their definitions',
    });
  });
  it('allows an AbilityEntity passive to address its host entity directly', () => {
    const applyToHost = {
      kind: 'applyBuff' as const,
      parameters: {
        buffs: [{ buffId: 'entity-monitor' }],
        targets: { kind: 'inputTarget' } as const,
        source: { kind: 'inputTarget' } as const,
      },
    };

    expect(
      validateAbilityEntityDefinition({
        lifetime: { kind: 'infinite' },
        passiveSkills: [
          {
            key: 'entity-passive',
            actionGraph: {
              main: { nodes: { entry: { action: applyToHost, next: null } } },
              macros: {},
            },
            enableSequence: { $sequence: 'entry' },
            abilityEventResponses: [
              {
                event: 'addedBuff',
                priority: 0,
                sequence: { $sequence: 'entry' },
              },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('原生事件触发器使用公共迁移准入，拒绝缺失及未支持身份', () => {
    const skill = (event: unknown) => ({
      ...baseSkill(),
      eventHandlers: [
        {
          key: 'native',
          event: { kind: 'abilityEvent', event },
          scheduledSequences: [{ startFrame: 0, sequence: { $sequence: null } }],
        },
      ],
    });
    expect(validateSkillDefinition(skill('addedBuff'))).toEqual([]);
    expect(validateSkillDefinition(skill('outputBuff'))).toEqual([]);
    expect(validateSkillDefinition(skill('unknown'))).not.toEqual([]);
    expect(validateSkillDefinition(skill(undefined))).not.toEqual([]);
  });
  it('requires a positive native natural duration', () => {
    expect(validateSkillDefinition({ ...baseSkill(), naturalDurationFrames: 1 })).toEqual([]);
    expect(validateSkillDefinition({ ...baseSkill(), naturalDurationFrames: 0 })).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: '$.naturalDurationFrames' })]),
    );
  });

  it('validates per-skill combat type and level source identities', () => {
    expect(
      validateSkillDefinition({
        ...baseSkill(),
        skillType: 'battleSkill',
        levelSource: 'ultimate',
      }),
    ).toEqual([]);
    expect(
      validateSkillDefinition({ ...baseSkill(), skillType: 'input', levelSource: 'finisher' }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '$.skillType' }),
        expect.objectContaining({ path: '$.levelSource' }),
      ]),
    );
  });

  it('validates operator profession conditions as a closed role list', () => {
    const condition: Record<string, unknown> = {
      kind: 'operatorRoleIn',
      target: { kind: 'owner' },
      roles: ['guard', 'supporter'],
    };
    const skill = skillWithSteps([
      { kind: 'conditional', parameters: { condition }, whenTrue: { $sequence: null } },
    ]);
    expect(validateSkillDefinition(skill)).toEqual([]);
    condition.roles = ['medic'];
    expect(validateSkillDefinition(skill)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: `${nodeActionPath('step-0')}.parameters.condition.roles[0]`,
        }),
      ]),
    );
  });

  it('校验原生 TickInterval 参数并禁止与 Channeling 混用', () => {
    const parameters: Record<string, unknown> = {
      nativeTickInterval: { executeEachFrame: false, intervalSeconds: 0.07 },
    };
    const skill = skillWithSteps(
      [{ kind: 'repeatEachTick', parameters, body: { $sequence: 'tick-0' } }],
      { 'tick-0': { action: damageStep('tick'), next: null } },
    );
    expect(validateSkillDefinition(skill)).toEqual([]);

    parameters.nativeChanneling = {
      catchUpMissedTicks: false,
      executeEachFrame: false,
      triggerIntervalSeconds: 0.1,
      maxCountPerTarget: 1,
      targetTriggerIntervalSeconds: -1,
    };
    expect(validateSkillDefinition(skill)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: `${nodeActionPath('step-0')}.parameters`,
        }),
      ]),
    );
  });
  it.each([null, 'nearest'])('拒绝未知智能目标 %j', smartTarget => {
    expect(validateSkillDefinition({ ...baseSkill(), smartTarget })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: expect.stringContaining('smartTarget') }),
      ]),
    );
  });
  it('validates the fixed fracture entry and both inline Buff definitions', () => {
    const step: Record<string, unknown> = {
      kind: 'applyPhysicalInfliction',
      parameters: {
        type: 'fracture',
        target: { kind: 'fixed' as const, target: 'enemy' as const },
        source: { kind: 'fixed' as const, target: 'caster' as const },
        isExtra: false,
      },
    };
    const definition = skillWithSteps([step]);
    expect(validateSkillDefinition(definition)).toEqual([]);

    (step.parameters as Record<string, unknown>).target = 'caster';
    expect(validateSkillDefinition(definition)).toContainEqual(
      expect.objectContaining({ path: expect.stringContaining('.parameters.target') }),
    );
  });

  it('validates the evidence-backed heal target and attribute formula', () => {
    const step: Record<string, unknown> = {
      kind: 'heal',
      parameters: {
        target: { kind: 'mainCharacter' },
        healer: { kind: 'source' },
        attribute: 'will',
        multiplier: [1, 2],
        addition: { kind: 'blackboard', key: 'base' },
        tags: ['Test/TagNegative1'],
      },
    };
    const definition = skillWithSteps([step]);

    expect(validateSkillDefinition(definition)).toEqual([]);
    (step.parameters as Record<string, unknown>).target = 'currentAbilityEntity';
    expect(validateSkillDefinition(definition)).toContainEqual(
      expect.objectContaining({ path: expect.stringContaining('.parameters.target') }),
    );
  });

  it('validates definite healing and rejects mixing it with an attribute formula', () => {
    const step: Record<string, unknown> = {
      kind: 'heal',
      parameters: {
        target: { kind: 'mainCharacter' },
        healer: { kind: 'source' },
        amount: { kind: 'blackboard', key: 'final_heal_value' },
        tags: ['Skill/Character/Common/Heal/ComboSkillHeal'],
      },
    };
    const definition = skillWithSteps([step]);

    expect(validateSkillDefinition(definition)).toEqual([]);
    (step.parameters as Record<string, unknown>).attribute = 'will';
    expect(validateSkillDefinition(definition)).toContainEqual(
      expect.objectContaining({
        path: expect.stringContaining('.parameters.attribute'),
        message: 'cannot be combined with definite amount',
      }),
    );
  });

  it('只接受已知的敌人原生 rank，并允许原生空集合表达永不匹配', () => {
    const condition = {
      kind: 'enemyRankIn',
      target: { kind: 'fixed', target: 'enemy' },
      ranks: ['elite', 'boss'],
    };
    const definition = skillWithSteps([
      { kind: 'conditional', parameters: { condition }, whenTrue: { $sequence: null } },
    ]);

    expect(validateSkillDefinition(definition)).toEqual([]);

    condition.ranks = ['advanced'];
    expect(validateSkillDefinition(definition)).toContainEqual(
      expect.objectContaining({
        path: `${nodeActionPath('step-0')}.parameters.condition.ranks[0]`,
      }),
    );
    condition.ranks = [];
    expect(validateSkillDefinition(definition)).toEqual([]);
  });

  it('严格校验时间膨胀中的能力实体 Context 查询', () => {
    const queries: Array<Record<string, unknown>> = [
      {
        kind: 'ownerSpawned',
      },
      { kind: 'context', contextKey: 'mirrors' },
    ];
    const definition = skillWithSteps([
      {
        kind: 'startTimeDilation',
        parameters: {
          scope: 'entity',
          durationSeconds: { kind: 'constant', value: 1 },
          slot: 'Test/TimeSlot1',
          priority: 2,
          curve: { kind: 'named', key: 'ComboSkill' },
          finishByAction: false,
          targets: [],
          abilityEntityTargets: queries,
        },
      },
    ]);

    expect(validateSkillDefinition(definition)).toEqual([]);

    queries[1]!.contextKey = '';

    expect(validateSkillDefinition(definition)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: `${nodeActionPath('step-0')}.parameters.abilityEntityTargets[1].contextKey`,
          message: 'expected a non-empty string',
        }),
      ]),
    );
  });

  it('实体时缓允许空目标列表，但不允许遗漏目标字段', () => {
    const parameters: Record<string, unknown> = {
      scope: 'entity',
      durationSeconds: { kind: 'constant', value: 1 },
      slot: 'Test/TimeSlot1',
      priority: 2,
      curve: { kind: 'named', key: 'ComboSkill' },
      finishByAction: false,
      targets: [],
    };
    const definition = skillWithSteps([{ kind: 'startTimeDilation', parameters }]);
    expect(validateSkillDefinition(definition)).toEqual([]);
    delete parameters.targets;
    expect(validateSkillDefinition(definition)).toContainEqual(
      expect.objectContaining({ message: 'expected array' }),
    );
  });

  it('命中停顿单独校验攻击者、受击查询和影响范围', () => {
    const parameters = {
      scope: 'hitStop',
      durationSeconds: { kind: 'constant', value: 1 },
      priority: 2,
      curve: { kind: 'named', key: 'ComboSkill' },
      attacker: { kind: 'source' },
      targets: { kind: 'inputTarget' },
      affectType: 'Both',
    };
    const definition = skillWithSteps([{ kind: 'startTimeDilation', parameters }]);
    expect(validateSkillDefinition(definition)).toEqual([]);
    parameters.affectType = 'unknown';
    expect(validateSkillDefinition(definition)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: `${nodeActionPath('step-0')}.parameters.affectType` }),
      ]),
    );
  });

  it('validates named and inline time-dilation curves', () => {
    const step: Record<string, unknown> = {
      kind: 'startTimeDilation',
      parameters: {
        scope: 'global',
        durationSeconds: { kind: 'constant', value: 1 },
        slot: 'Test/TimeSlot1',
        priority: 2,
        curve: { kind: 'named', key: 'ComboSkill' },
        finishByAction: false,
        ignoredTargets: ['caster'],
      },
    };
    const skill = skillWithSteps([step]);
    expect(validateSkillDefinition(skill)).toEqual([]);

    const parameters = step.parameters as Record<string, unknown>;
    parameters.curve = {
      kind: 'inline',
      keys: [
        {
          time: 0,
          value: 1,
          inTangent: Number.POSITIVE_INFINITY,
          outTangent: Number.NEGATIVE_INFINITY,
          weightedMode: 0,
          inWeight: 0,
          outWeight: 0,
        },
      ],
    };
    expect(validateSkillDefinition(skill)).toEqual([]);

    parameters.curve = {
      kind: 'inline',
      keys: [
        {
          time: 1,
          value: 0,
          inTangent: 0,
          outTangent: 0,
          weightedMode: 4,
          inWeight: 0,
          outWeight: 0,
        },
        {
          time: 0,
          value: 1,
          inTangent: 0,
          outTangent: 0,
          weightedMode: 0,
          inWeight: 0,
          outWeight: 0,
        },
      ],
    };
    const issues = validateSkillDefinition(skill);
    expect(issues.some(issue => issue.path.endsWith('.weightedMode'))).toBe(true);
    expect(issues.some(issue => issue.message.includes('strictly increasing'))).toBe(true);
  });

  it('keeps Buff presentation metadata strict and separate from runtime fields', () => {
    const definition: Record<string, unknown> = {
      stackingType: 'refresh',
      presentation: {
        nameKey: 'buff.example.name',
        icon: 'endaxis:icons/buffs/example',
        visible: true,
        showInHeadBarCommon: false,
        showInHeadBarAttached: false,
        showInSquadIcon: true,
        iconStyleInSquad: 'Default',
        abnormalColorType: 'Physical',
      },
    };
    expect(validateBuff(definition)).toEqual([]);

    definition.presentation = { icon: '', color: '#fff' };
    const issues = validateBuff(definition);
    expect(issues.some(issue => issue.path.endsWith('.presentation.icon'))).toBe(true);
    expect(issues.some(issue => issue.path.endsWith('.presentation.color'))).toBe(true);
  });

  it('validates nested Buff effects without reconstructing or dropping false and zero values', () => {
    const definition = {
      stackingType: 'stack',
      maxStackCount: { blackboardKey: 'limit' },
      priority: { blackboardKey: 'weight', negate: false },
      maxTriggerCount: -1,
      shields: [
        {
          infinityValue: false,
          value: { attribute: 'MaxHp', multiplier: { blackboardKey: 'ratio' }, addition: 0 },
          damageAbsorptions: [],
          absorbCount: 0,
          absorbAllDamageWhenConsumed: false,
          removeBuffWhenConsumed: false,
          priority: 'normal',
          replaceHitEffect: false,
        },
      ],
    };
    const copy = structuredClone(definition);
    expect(validateBuff(definition)).toEqual([]);
    expect(definition).toEqual(copy);
    const shield = definition.shields[0]!;
    const issues = validateBuff({
      ...definition,
      maxStackCount: Number.MAX_SAFE_INTEGER + 1,
      shields: [
        {
          ...shield,
          value: { ...shield.value, multiplier: { blackboardKey: '', extra: 1 } },
          absorbCount: 1.5,
        },
      ],
      healModifiers: [
        {
          enabledSide: 'receiver',
          processors: [
            {
              kind: 'modifyHealingIncrease',
              timing: 'afterCalculation',
              side: 'healer',
              addition: 0,
            },
          ],
        },
      ],
    });
    expect(issues.map(issue => issue.path).sort()).toEqual([
      '$.definition.healModifiers[0].processors[0].timing',
      '$.definition.maxStackCount',
      '$.definition.shields[0].absorbCount',
      '$.definition.shields[0].value.multiplier.blackboardKey',
      '$.definition.shields[0].value.multiplier.extra',
    ]);
  });

  it('validates owner Buff ability event responses and their sequences', () => {
    const definition: Record<string, unknown> = {
      stackingType: 'unique',
      abilityEventResponses: [
        {
          event: 'beforeTakeDamage',
          priority: 3,
          sequence: { $sequence: 'entry' },
        },
      ],
    };
    expect(validateBuff(definition)).toEqual([]);
    const response = (definition.abilityEventResponses as Array<Record<string, unknown>>)[0]!;
    response.samePriorityKey = 'obsolete-ordering-hint';
    expect(validateBuff(definition).some(issue => issue.path.endsWith('.samePriorityKey'))).toBe(
      true,
    );
    delete response.samePriorityKey;
    response.event = 'unknownEvent';
    response.priority = 0.5;
    response.unknown = true;
    const issues = validateBuff(definition);
    expect(issues.some(issue => issue.path.endsWith('.event'))).toBe(true);
    expect(issues.some(issue => issue.path.endsWith('.priority'))).toBe(true);
    expect(issues.some(issue => issue.path.endsWith('.unknown'))).toBe(true);
  });

  it('rejects old low-level actions and unknown owner Buff lifecycle names', () => {
    const definition: Record<string, unknown> = {
      stackingType: 'unique',
      actions: { start: [] },
      lifecycleSequences: { update: [{ $sequence: null }] },
    };
    const issues = validateBuff(definition);
    expect(issues.some(issue => issue.path.endsWith('.definition.actions'))).toBe(true);
    expect(issues.some(issue => issue.path.endsWith('.lifecycleSequences.update'))).toBe(true);
  });

  it('rejects missing top-level key and timelineBlockFrames', () => {
    const skill = { scheduledSequences: [] };
    const issues = validateSkillDefinition(skill);
    expect(issues.some(issue => issue.path === '$.key')).toBe(true);
    expect(issues.some(issue => issue.path === '$.timelineBlockFrames')).toBe(true);
    expect(issues.some(issue => issue.path === '$.scheduledSequences')).toBe(false);
  });

  it('rejects empty scheduledSequences requirement when omitted', () => {
    const issues = validateSkillDefinition({ key: 'k', timelineBlockFrames: 30 });
    expect(issues.some(issue => issue.path === '$.scheduledSequences')).toBe(true);
  });

  it.each(['unknownTrigger', 'statusExpired', 'statusConsumed'])(
    'rejects an unsupported event trigger kind: %s',
    kind => {
      const skill = baseSkill();
      skill.eventHandlers = [
        {
          key: 'handler:1',
          event: { kind, statusKey: 'status', target: 'enemy' },
          scheduledSequences: [{ startFrame: 0, sequence: { $sequence: null } }],
        },
      ];
      const issues = validateSkillDefinition(skill);
      expect(
        issues.some(
          issue =>
            issue.path === '$.eventHandlers[0].event.kind' &&
            issue.message.includes('unknown event trigger'),
        ),
      ).toBe(true);
    },
  );

  it('rejects an event trigger with an invalid scope', () => {
    const skill = baseSkill();
    skill.eventHandlers = [
      {
        key: 'handler:1',
        event: { kind: 'skillHit', skillKey: 'battleSkill', scope: 'all' },
        scheduledSequences: [{ startFrame: 0, sequence: { $sequence: null } }],
      },
    ];
    const issues = validateSkillDefinition(skill);
    expect(issues.some(issue => issue.path === '$.eventHandlers[0].event.scope')).toBe(true);
  });

  it('rejects invalid LevelValues: NaN and empty array', () => {
    const step = damageStep('hit:1');
    const skillA = skillWithSteps([step]);
    // 攻击倍率传 NaN
    (step.parameters as Record<string, unknown>).attackScale = Number.NaN;
    expect(
      validateSkillDefinition(skillA).some(
        issue => issue.path === `${nodeActionPath('step-0')}.parameters.attackScale`,
      ),
    ).toBe(true);

    // 黑板值传空数组
    const skillB = baseSkill();
    skillB.blackboard = { scale: [] };
    expect(validateSkillDefinition(skillB).some(issue => issue.path === '$.blackboard.scale')).toBe(
      true,
    );
  });

  it('rejects invalid damage tag', () => {
    const step: Record<string, unknown> = damageStep('hit:1');
    const skill = skillWithSteps([step]);
    (step.parameters as { tags: string[] }).tags = ['unknownTag'];
    expect(
      validateSkillDefinition(skill).some(
        issue => issue.path === `${nodeActionPath('step-0')}.parameters.tags[0]`,
      ),
    ).toBe(true);
  });

  it('rejects unknown combat step kind', () => {
    const skill = skillWithSteps([{ kind: 'unknownStep', parameters: {} }]);
    expect(
      validateSkillDefinition(skill).some(
        issue =>
          issue.path === `${nodeActionPath('step-0')}.kind` &&
          issue.message.includes('unknown combat step'),
      ),
    ).toBe(true);
  });

  it('结束动作自带目标查询，不要求外层实体循环', () => {
    const skill = skillWithSteps([
      { kind: 'finishOwner', parameters: { targets: { kind: 'inputTarget' } } },
    ]);
    expect(validateSkillDefinition(skill)).toEqual([]);
  });

  it('requires an end frame for nested combat event listeners', () => {
    const skill = skillWithSteps(
      [
        {
          kind: 'conditional',
          parameters: { condition: { kind: 'combatActive' } },
          whenTrue: { $sequence: 'listener' },
        },
      ],
      {
        listener: {
          action: {
            kind: 'listenForCombatEvents',
            parameters: {
              responses: [
                {
                  key: 'response',
                  event: { kind: 'damageTagHit', tag: 'normalSkill', scope: 'operator' },
                  sequence: { $sequence: null },
                },
              ],
            },
          },
          next: null,
        },
      },
    );
    expect(validateSkillDefinition(skill)).toContainEqual({
      path: '$.scheduledSequences[0].endFrame',
      message: 'combat event listeners require an end frame',
    });
  });

  it('rejects current entity Buff targets outside an entity scope', () => {
    for (const parameters of [
      { target: 'currentAbilityEntity', source: 'caster' },
      { target: 'caster', source: 'currentAbilityEntity' },
    ]) {
      const skill = skillWithSteps([
        { kind: 'applyBuff', parameters: { buffs: [{ buffId: 'entity-monitor' }], ...parameters } },
      ]);
      expect(validateSkillDefinition(skill)).not.toEqual([]);
    }
  });

  it('allows AbilityEntity finish operations inside an entity iteration body', () => {
    const wrapped = skillWithSteps(
      [
        {
          kind: 'forEachContextTarget',
          parameters: { targets: { kind: 'context', key: 'entities' } },
          body: { $sequence: 'child-0' },
        },
      ],
      {
        'child-0': {
          action: { kind: 'finishOwner', parameters: { targets: { kind: 'inputTarget' } } },
          next: null,
        },
      },
    );
    expect(validateSkillDefinition(wrapped)).toEqual([]);
  });

  it('allows current AbilityEntity Buff application inside an entity target scope', () => {
    const apply = {
      kind: 'applyBuff' as const,
      parameters: {
        buffs: [{ buffId: 'entity-monitor' }],
        targets: { kind: 'inputTarget' } as const,
        source: { kind: 'inputTarget' } as const,
      },
    };
    const wrapped = skillWithSteps(
      [
        {
          kind: 'forEachContextTarget',
          parameters: { targets: { kind: 'context', key: 'entities' } },
          body: { $sequence: 'child-0' },
        },
      ],
      { 'child-0': { action: apply, next: null } },
    );
    expect(validateSkillDefinition(wrapped)).toEqual([]);
  });

  it('rejects conditional without whenTrue', () => {
    const skill = skillWithSteps([
      { kind: 'conditional', parameters: { condition: { kind: 'combatActive' } } },
    ]);
    const issues = validateSkillDefinition(skill);
    expect(issues.some(issue => issue.path === `${nodeActionPath('step-0')}.whenTrue`)).toBe(true);
  });

  it('rejects invalid cost resource and negative level value', () => {
    const skill = baseSkill();
    skill.costs = [{ resource: 'mana', value: 10 }];
    expect(validateSkillDefinition(skill).some(issue => issue.path === '$.costs[0].resource')).toBe(
      true,
    );

    const skillB = baseSkill();
    skillB.costs = [{ resource: 'sp', value: -1 }];
    // LevelValues 只要求有限数，负数费用在编译期才做非负约束；这里不应报错。
    expect(validateSkillDefinition(skillB).some(issue => issue.path === '$.costs[0].value')).toBe(
      false,
    );
  });

  it('rejects changeResource with sp-only fields on ultimateEnergy', () => {
    const skill = skillWithSteps([
      {
        kind: 'changeResource',
        parameters: {
          resource: 'ultimateEnergy',
          amount: 10,
          recipient: 'caster',
          spGainSource: 'normalAttack',
        },
      },
    ]);
    expect(
      validateSkillDefinition(skill).some(
        issue => issue.path === `${nodeActionPath('step-0')}.parameters.spGainSource`,
      ),
    ).toBe(true);
  });

  it('validates a dynamic resource coefficient as an action value operand', () => {
    const coefficient: Record<string, unknown> = { kind: 'blackboard', key: 'targetCount' };
    const skill = skillWithSteps([
      {
        kind: 'changeResource',
        parameters: {
          resource: 'sp',
          amount: { kind: 'blackboard', key: 'refundAmount' },
          coefficient,
          source: { kind: 'owner' },
          targets: { kind: 'owner' },
        },
      },
    ]);

    expect(validateSkillDefinition(skill)).toEqual([]);

    coefficient.key = '';

    expect(
      validateSkillDefinition(skill).some(
        issue => issue.path === `${nodeActionPath('step-0')}.parameters.coefficient.key`,
      ),
    ).toBe(true);
  });

  it('区分能力实体数值的黑板回退范围与各个具名子技能的施放参数', () => {
    const child = {
      ...baseSkill(),
      skillId: 'first',
      castResource: {
        costFrame: 0,
        cooldownSeconds: 0,
        maxChargeTime: 1,
        cost: { resource: 'sp', value: 0, availabilityThreshold: 0 },
      },
    };
    const definition = {
      lifetime: { kind: 'limited', durationSeconds: { blackboardKey: 'duration', fallback: 0 } },
      maxStackingCount: { blackboardKey: 'count', fallback: 1 },
      childSkills: { first: child, second: { ...child, skillId: 'second' } },
    };
    expect(validateAbilityEntityDefinition(definition)).toEqual([]);
    definition.maxStackingCount.fallback = 0;
    definition.childSkills.second = {
      ...child,
      castResource: { ...child.castResource, maxChargeTime: 0 },
    };
    expect(validateAbilityEntityDefinition(definition).map(issue => issue.path)).toEqual([
      '$.childSkills."second".castResource.maxChargeTime',
      '$.childSkills."second".skillId',
      '$.maxStackingCount.fallback',
    ]);
  });

  it('切换为 Buff 施放时分别校验技能类型条件与不可打断限制', () => {
    const route = { sequence: { $sequence: null }, requiresCurrentSkillNotInterruptible: true };
    const validate = (currentSkillTypes?: unknown) =>
      validateSkillDefinition({
        ...baseSkill(),
        switchToBuffCast: { ...route, currentSkillTypes },
      }).map(issue => issue.path);
    expect(validate()).toEqual([
      '$.switchToBuffCast',
      '$.switchToBuffCast.requiresCurrentSkillNotInterruptible',
    ]);
    expect(validate([])).toEqual(['$.switchToBuffCast.currentSkillTypes']);
    expect(validate(['basicAttack', 'unknown'])).toEqual([
      '$.switchToBuffCast.currentSkillTypes[1]',
    ]);
    expect(validate(['basicAttack'])).toEqual([]);
  });

  it('validates the inline AbilityEntity definition at its spawn site', () => {
    const step: Record<string, unknown> = {
      kind: 'spawnAbilityEntity',
      parameters: {
        bornAt: { kind: 'owner' as const },
        abilityEntityId: 'fixture',
        definition: {
          lifetime: { kind: 'limited', durationSeconds: 5 },
          childSkill: {
            skillId: 'child',
            scheduledSequences: [],
            actionGraph: { main: { nodes: {} }, macros: {} },
            nativeSkillType: 'normalSkill',
            naturalDurationFrames: 1,
            castResource: {
              costFrame: 0,
              cooldownSeconds: 0,
              maxChargeTime: 1,
              cost: { resource: 'sp', value: 0, availabilityThreshold: 0 },
            },
          },
        },
        dieWhenSourceDies: false,
      },
    };
    const skill = skillWithSteps([step]);

    expect(validateSkillDefinition(skill)).toEqual([]);

    (step.parameters as Record<string, unknown>).definition = {
      lifetime: { kind: 'limited', durationSeconds: -1 },
    };

    expect(validateSkillDefinition(skill)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: `${nodeActionPath('step-0')}.parameters.definition.lifetime.durationSeconds`,
        }),
      ]),
    );
  });

  it.each(['projectiles', undefined, 12])('投射物查询必须提供目标组名称：%s', saveToContextKey => {
    const skill = skillWithSteps([
      {
        kind: 'findTargets',
        parameters: {
          owner: { kind: 'owner' },
          query: { kind: 'unfinishedProjectiles' },
          saveToContextKey,
        },
      },
    ]);
    const errors = validateSkillDefinition(skill);
    if (saveToContextKey === 'projectiles') expect(errors).toEqual([]);
    else
      expect(errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: `${nodeActionPath('step-0')}.parameters.saveToContextKey`,
          }),
        ]),
      );
  });

  it.each(['actionSource', 'actionOwner', 'recursiveSource'])(
    '校验单层来源查询的宿主 %s',
    owner => {
      const skill = skillWithSteps([
        {
          kind: 'mergeContextTargets',
          parameters: {
            saveToContextKey: 'source',
            sources: [
              {
                kind: 'abilitySystemSource',
                owner:
                  owner === 'actionSource'
                    ? { kind: 'source' }
                    : owner === 'actionOwner'
                      ? { kind: 'owner' }
                      : owner,
              },
            ],
          },
        },
      ]);
      const errors = validateSkillDefinition(skill);
      if (owner === 'recursiveSource')
        expect(errors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              path: `${nodeActionPath('step-0')}.parameters.sources[0].owner`,
            }),
          ]),
        );
      else expect(errors).toEqual([]);
    },
  );

  it.each([false, true])('Context Buff 来源与直接来源互斥：%s', conflicting => {
    const skill = skillWithSteps([
      {
        kind: 'applyBuff',
        parameters: {
          buffs: [{ buffId: 'test' }],
          targets: { kind: 'fixed', target: 'caster' },
          source: { kind: 'context', key: 'queried' },
          ...(conflicting ? { source: 'caster' } : {}),
        },
      },
    ]);
    const errors = validateSkillDefinition(skill);
    if (conflicting)
      expect(errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: `${nodeActionPath('step-0')}.parameters.source`,
          }),
        ]),
      );
    else expect(errors).toEqual([]);
  });

  it('validates Buff-source context targets and contextual ability-entity owners', () => {
    const second: Record<string, unknown> = {
      kind: 'findOwnerSpawnedAbilityEntities',
      parameters: { owner: { kind: 'context', key: 'source' }, saveToContextKey: 'entities' },
    };
    const skill = skillWithSteps([
      {
        kind: 'mergeContextTargets',
        parameters: {
          saveToContextKey: 'source',
          sources: [{ kind: 'source' }],
        },
      },
      second,
    ]);

    expect(validateSkillDefinition(skill)).toEqual([]);

    (second.parameters as Record<string, unknown>).owner = { kind: 'context', key: '' };
    expect(validateSkillDefinition(skill)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: `${nodeActionPath('step-1')}.parameters.owner.key`,
        }),
      ]),
    );
  });
});

function validateBuff(definition: unknown) {
  const issues: ValidationIssue[] = [];
  validateBuffDefinition(definition, '$.definition', issues);
  return issues;
}
