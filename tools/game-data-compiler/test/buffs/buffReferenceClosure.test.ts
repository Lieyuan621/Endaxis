import { requireRecord, requireArray } from '../../src/source/primitives.ts';
import { compileStandardStumpBuffClosure } from '../../src/compiler/buffs/standardStumpBuffClosure.ts';
import { expect, it } from 'vitest';
import { collectBuffRuntimeClosure } from '../../src/compiler/buffs/buffReferenceClosure.ts';
import { buffFixture, scalarFixture, targetFixture } from '../sourceFixtures.ts';
import { ExternalBuffReferenceProof } from '../../src/compiler/references/externalBuffReferenceProof.ts';
import { inspectExternalBlackboardUsage } from '../../src/compiler/references/externalBlackboardUsage.ts';
import type { DefinitionReferenceSource } from '../../src/source/referenceGraph.ts';
import { collectCombatInvisibleBuffClosureIds } from '../../src/compiler/buffs/combatInvisibleBuffClosure.ts';

it('空 Buff 被外部事件监听时，创建它的父 Buff 也不能作为纯表现裁掉', () => {
  const fields = { applyTags: [], iconConfig: { _spritePath: '' } };
  const buffs: Record<string, unknown> = {
    root: rootBuff(undefined, fields),
    child: buffFixture({ ...fields, id: 'child' }),
  };
  expect([...collectCombatInvisibleBuffClosureIds(['root'], id => buffs[id])].sort()).toEqual([
    'child',
    'root',
  ]);
  expect([
    ...collectCombatInvisibleBuffClosureIds(['root'], id => buffs[id], new Set(['child'])),
  ]).toEqual([]);
});

function rootBuff(actions?: unknown[], overrides: Record<string, unknown> = {}) {
  return buffFixture({
    id: 'root',
    applyTags: [],
    buffEventAction: [
      {
        buffEvent: 'OnBuffEnable',
        actions: [
          {
            onlyExecuteWhenSourceIsMainChar: false,
            onlyExecuteWhenSourceIsGuard: false,
            actionData: actions ?? [
              {
                $type: 'Beyond.Gameplay.Core.CreateBuffAction+Data, Gameplay.Beyond',
                isEnable: true,
                priorityLevel: 'Default',
                priorityOffset: 0,
                serverActionIndex: 0,
                buffs: [
                  {
                    buffId: 'child',
                    assignBlackboard: false,
                    assignItems: [],
                    readIdFromBlackboard: false,
                    buffIdKey: '',
                  },
                ],
                count: scalarFixture(1),
                targetSettings: targetFixture('Target'),
                buffSource: 'ActionSource',
                contextKey: '',
                autoFinishByAction: false,
                inheritSkillIdList: [],
                finishWithNextSkillIfNotInherited: false,
                asChildBuff: false,
                inheritSourceSkillCastId: false,
                inheritSourceSkillCastInfo: false,
                isExtra: false,
                passTargetGroupsToBuff: false,
                overrideBuffIconDuration: false,
                buffIconDurationSource: { durationSourceType: 'AbilityEntity', timedMarkerId: '' },
              },
            ],
          },
        ],
      },
    ],
    ...overrides,
  });
}

it('缺少根 Buff 时直接报出身份', () => {
  expect(() => collectBuffRuntimeClosure(['missing'], {})).toThrow(
    'BuffData: missing Buff definition "missing"',
  );
});

it('缺少间接依赖时阻塞，不能只返回已找到的 Buff', () => {
  expect(() => collectBuffRuntimeClosure(['root'], { root: rootBuff() })).toThrow(
    'BuffData: missing Buff definition "child"',
  );
});

it('按需收集依赖，同一 Buff 只读取一次', () => {
  const data: Record<string, unknown> = {
    root: rootBuff(),
    child: buffFixture({ id: 'child', applyTags: [] }),
  };
  const loaded: string[] = [];
  const result = collectBuffRuntimeClosure(['root', 'child', 'root'], id => {
    loaded.push(id);
    return data[id];
  });
  expect([...result.keys()]).toEqual(['root', 'child']);
  expect(loaded).toEqual(['root', 'child']);
});

function keywordData(overrideChildBuffId: boolean, value: string, blackboardKey = '') {
  const creator = rootBuff([
    {
      $type: 'Beyond.Gameplay.Core.ShelterAction+Data, Gameplay.Beyond',
      isEnable: true,
      priorityLevel: 'Default',
      priorityOffset: 0,
      serverActionIndex: 0,
      source: targetFixture('Target'),
      target: targetFixture('Target'),
      duration: scalarFixture(3),
      rate: scalarFixture(0.1),
      overrideChildBuffId,
      childBuffId: { useBlackboardKey: blackboardKey !== '', value, blackboardKey },
      asChildBuff: false,
      autoFinishByAction: false,
      enhancingList: [],
    },
  ]);
  const carrier = rootBuff(undefined, {
    id: 'buff_common_affixes_shelter',
    blackboard: [{ key: 'child_buff_id', valueStr: 'child', valueDouble: 0, isDynamic: false }],
  });
  // 仅改变创建动作的 ID 输入，保留完整的原生创建参数。
  const events = carrier.buffEventAction as Array<{
    buffEvent: string;
    actions: Array<{ actionData: Array<{ buffs: unknown[] }> }>;
  }>;
  events[0]!.buffEvent = 'DuringBuffEnable';
  events[0]!.actions[0]!.actionData[0]!.buffs = [
    {
      buffId: '',
      assignBlackboard: false,
      assignItems: [],
      readIdFromBlackboard: true,
      buffIdKey: 'child_buff_id',
    },
  ];
  return {
    root: creator,
    buff_common_affixes_shelter: carrier,
    child: buffFixture({ id: 'child', applyTags: [] }),
    alternate: buffFixture({ id: 'alternate', applyTags: [] }),
  };
}

function keywordClosure(enabled: boolean, value: string, key = '') {
  return collectBuffRuntimeClosure(['root'], keywordData(enabled, value, key));
}

it.each([false, true])('外部检查消费关键词候选并扫描子 Buff 的黑板，覆盖=%s', override => {
  const data: Record<string, unknown> = keywordData(override, 'alternate');
  data[override ? 'alternate' : 'child'] = buffFixture({
    id: override ? 'alternate' : 'child',
    applyTags: [],
    // 声明名称不算读取；字符串初值可能作为间接变量键，必须沿动态子 Buff 保守保留。
    blackboard: [{ key: 'alias', valueDouble: 0, valueStr: 'angle', isDynamic: false }],
  });
  const proof = new ExternalBuffReferenceProof();
  const root: DefinitionReferenceSource = {
    kind: 'buff',
    id: 'root',
    usage: 'apply',
    state: 'active',
    blackboardKey: null,
    sourcePath: 'skill',
  };
  proof.addExternalReferences([root]);
  const result = inspectExternalBlackboardUsage(
    [root],
    ref => ({
      value: data[ref.id!],
      references: proof.addBuff(ref.id!, data[ref.id!], ref.id!),
    }),
    ref => proof.resolve(ref),
  );
  expect(result.unresolved).toEqual([]);
  expect(result.mentionedKeys.has('angle')).toBe(true);
});

it('内部 CreateBuff 未覆盖关键词子 Buff 时读取载体声明，额外外部来路仍须单独证明', () => {
  const data = keywordData(false, '');
  const creator = rootBuff();
  const event = requireRecord(requireArray(creator.buffEventAction, 'events')[0], 'event');
  const sequence = requireRecord(requireArray(event.actions, 'actions')[0], 'sequence');
  const action = requireRecord(requireArray(sequence.actionData, 'actions')[0], 'action');
  const entry = requireRecord(requireArray(action.buffs, 'buffs')[0], 'buff');
  entry.buffId = 'buff_common_affixes_shelter';
  const defs = { ...data, root: creator };
  expect([...collectBuffRuntimeClosure(['root'], defs).keys()]).toEqual([
    'root',
    'buff_common_affixes_shelter',
    'child',
  ]);
  expect(() => collectBuffRuntimeClosure(['root', 'buff_common_affixes_shelter'], defs)).toThrow(
    /dynamic Buff references/,
  );
  action.inheritSkillIdList = ['other_skill'];
  expect(() => collectBuffRuntimeClosure(['root'], defs)).toThrow(/dynamic Buff references/);
});

it('后来出现普通创建来路会推翻原来的关键词默认值证明', () => {
  const data = keywordData(false, '');
  const proof = new ExternalBuffReferenceProof();
  proof.addBuff('root', data.root, 'root');
  const refs = proof.addBuff(
    'buff_common_affixes_shelter',
    data.buff_common_affixes_shelter,
    'carrier',
  );
  const dynamic = refs.find(ref => ref.state === 'dynamic')!;
  expect(proof.resolve(dynamic)?.map(ref => ref.id)).toEqual(['child']);
  proof.addExternalReferences([
    { ...dynamic, state: 'active', id: 'buff_common_affixes_shelter', usage: 'apply' },
  ]);
  expect(proof.resolve(dynamic)).toBeUndefined();
});

it.each([
  [false, 'ignored', 'child'],
  [true, '', 'child'],
  [true, 'alternate', 'alternate'],
] as const)('关键词覆盖 %s/%s 选择 %s', (enabled, value, child) => {
  expect([...keywordClosure(enabled, value).keys()]).toEqual([
    'root',
    'buff_common_affixes_shelter',
    child,
  ]);
});

it('关键词动态覆盖不能当成声明默认值', () => {
  expect(() => keywordClosure(true, '', 'external')).toThrow(/dynamic Buff references/);
});

it('生命下限同步回调的Buff依赖及Owner身份进入同一编译闭包', () => {
  const root = rootBuff();
  const event = requireRecord(requireArray(root.buffEventAction, 'events')[0], 'event');
  const sequence = requireRecord(requireArray(event.actions, 'actions')[0], 'sequence');
  const afterSet = { ...sequence };
  sequence.actionData = [
    {
      $type: 'Beyond.Gameplay.Core.SetHpFloor+Data, Gameplay.Beyond',
      isEnable: true,
      priorityLevel: 'Default',
      priorityOffset: 0,
      serverActionIndex: 0,
      useRatio: false,
      floorValue: scalarFixture(400),
      floorRatio: scalarFixture(0),
      actionAfterSet: afterSet,
    },
  ];
  const child = buffFixture({
    id: 'child',
    applyTags: [],
    attributeModifier: {
      isConvertedAttribute: false,
      attributeModifiers: [
        {
          modifyAttributeType: 'Specific',
          attributeType: 'MaxHp',
          formulaItem: 'BaseFinalAddition',
          param: scalarFixture(-30),
        },
      ],
    },
  });
  const result = compileStandardStumpBuffClosure(
    ['root'],
    { root, child },
    undefined,
    undefined,
    undefined,
    undefined,
    new Map([['root', 'caster']]),
    new Set(['root']),
  );
  expect(result.diagnostics.filter(item => item.status === 'blocked')).toEqual([]);
  expect(Object.keys(result.definitions).sort()).toEqual(['child', 'root']);
});

it('省略的干员死亡不保活子链，可发生的敌人死亡、共享创建路径和独立根仍保留', () => {
  const original = rootBuff();
  const events = requireArray(original.buffEventAction, 'events');
  const event = requireRecord(events[0], 'event');
  const root = buffFixture({
    id: 'root',
    applyTags: [],
    buffEventAction: [],
    abilityEventAction: [{ abilityEvent: 'OnOwnerDead', actions: event.actions }],
  });
  const buffs = {
    root,
    active: rootBuff(undefined, { id: 'active' }),
    child: buffFixture({ id: 'child', applyTags: [] }),
  };
  const omitted = new Map([['root', new Set(['OnOwnerDead'])]]);
  const collect = (roots: string[]) =>
    [
      ...collectBuffRuntimeClosure(roots, buffs, undefined, new Set(), new Map(), omitted).keys(),
    ].sort();
  expect(collect(['root'])).toEqual(['root']);
  expect(collect(['root', 'active'])).toEqual(['active', 'child', 'root']);
  expect(collect(['root', 'child'])).toEqual(['child', 'root']);
  for (const owner of ['caster', 'enemy'] as const) {
    const result = compileStandardStumpBuffClosure(
      ['root'],
      buffs,
      undefined,
      undefined,
      undefined,
      undefined,
      new Map([['root', owner]]),
      new Set(['root']),
    );
    expect(result.diagnostics.filter(item => item.status === 'blocked')).toEqual([]);
    expect(result.definitions.child !== undefined).toBe(owner === 'enemy');
    expect(result.omittedBuffIds.has('child')).toBe(owner === 'caster');
  }
});

it('纯击杀监听 Buff 及其创建的子 Buff 不再按单木桩结束裁剪', () => {
  const event = requireRecord(requireArray(rootBuff().buffEventAction, 'events')[0], 'event');
  const root = buffFixture({
    id: 'root',
    applyTags: [],
    buffEventAction: [],
    abilityEventAction: [{ abilityEvent: 'OnAfterKillEntity', actions: event.actions }],
  });
  const result = compileStandardStumpBuffClosure(
    ['root'],
    {
      root,
      child: buffFixture({ id: 'child', applyTags: [] }),
    },
    undefined,
    undefined,
    undefined,
    undefined,
    new Map([['root', 'caster']]),
    new Set(['root', 'child']),
  );
  expect(result.diagnostics.filter(item => item.status === 'blocked')).toEqual([]);
  expect(result.omittedBuffIds.has('root')).toBe(false);
  expect(Object.keys(result.definitions).sort()).toEqual(['child', 'root']);
  expect(JSON.stringify(result.definitions.root)).toContain('afterKillEntity');
});
