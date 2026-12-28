import { expect, it, vi } from 'vitest';
import { CombatReceiptCollector } from './combatReceipt';
import { createReceiptPrefixLookup, restoreCombatReceiptView } from './combatReceiptHistory';

it('预览只读摘要，分支按原序号共享已解码的前缀并各自保留明细', () => {
  const initial = new CombatReceiptCollector();
  const log = vi.fn(() => ({ event: 'CombatStepReached' }));
  const hit = vi.fn((offset: number) => ({
    event: 'DamageApplied',
    data: { value: offset, attack: 500 },
  }));
  const addHit = (collector: CombatReceiptCollector, value: number) =>
    collector.history.defer(30, 1, value, hit, { event: 'DamageApplied', data: { value } });
  initial.history.defer(0, 0, 0, log);
  addHit(initial, 10);
  const branch = new CombatReceiptCollector(initial);
  addHit(initial, 20);
  addHit(branch, 30);
  const a = initial.history.snapshot(),
    b = branch.history.snapshot();
  expect(createReceiptPrefixLookup(a)(b)).toBe(2);
  const visit = vi.fn();
  a.summary.forEach(visit);
  expect(visit.mock.calls.map(([entry, sequence]) => [entry.data, sequence])).toEqual([
    [{ value: 10 }, 1],
    [{ value: 20 }, 2],
  ]);
  expect(hit).not.toHaveBeenCalled();
  const first = b.get(1);
  expect(first).toMatchObject({
    frame: 30,
    time: 1,
    sequence: 1,
    data: { value: 10, attack: 500 },
  });
  expect(a.get(1)).toBe(first);
  expect(hit).toHaveBeenCalledExactlyOnceWith(10);
  expect(log).not.toHaveBeenCalled();
  expect(b.get(2)?.data?.value).toBe(30);
  expect(a.toArray()[2]?.data?.value).toBe(20);
  expect([...b][0]).toBe(a.get(0));
  expect(log).toHaveBeenCalledTimes(1);
  expect(hit).toHaveBeenCalledTimes(3);
  visit.mockClear();
  b.summary.forEach(visit, 2);
  expect(visit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ data: { value: 30 } }),
    2,
  );
});

it('命中标签随回执冻结，后续修改伤害包不改变既有命中分类', () => {
  const collector = new CombatReceiptCollector();
  const damageTags: 'comboSkill'[] = ['comboSkill'];
  collector.record({ event: 'DamageApplied', frame: 0, time: 0, damageTags }, 'take');
  damageTags.length = 0;
  expect(collector.entries[0]!.damageTags).toEqual(['comboSkill']);
  expect(Object.isFrozen(collector.entries[0]!.damageTags)).toBe(true);
  const received = restoreCombatReceiptView(structuredClone(collector.entries), 'take');
  expect(received.get(0)?.damageTags).toEqual(['comboSkill']);
  expect(Object.isFrozen(received.get(0)?.damageTags)).toBe(true);
});

it('freezes nested skill multiplier provenance at the receipt boundary', () => {
  const collector = new CombatReceiptCollector();
  const source = {
    operation: 'multiply' as const,
    left: 0.5,
    right: 6,
    result: 3,
    leftCalculation: { operation: 'add' as const, left: 0.4, right: 0.1, result: 0.5 },
  };
  collector.record({
    event: 'DamageApplied',
    frame: 0,
    time: 0,
    skillMultiplierCalculation: source,
  });
  source.leftCalculation.result = 9;
  const saved = collector.entries[0]!.skillMultiplierCalculation!;
  expect(saved.leftCalculation?.result).toBe(0.5);
  expect(Object.isFrozen(saved.leftCalculation)).toBe(true);
  expect(structuredClone(saved).result).toBe(3);
});

it('伤害条件和装备贡献的嵌套数据与原对象隔离，跨线程恢复后仍然不可写', () => {
  const collector = new CombatReceiptCollector();
  const requirements: 'crush'[] = ['crush'];
  const contribution = { kind: 'gearSet' as const, slug: 'set' };
  collector.record({
    event: 'DamageApplied',
    frame: 0,
    time: 0,
    buffDamageEffects: [
      {
        side: 'attacker',
        zone: 'normal',
        addition: 0.2,
        conditional: true,
        conditionSummary: { requirements, partial: false },
      },
    ],
    appliedDamageModifiers: [
      {
        kind: 'damageScale',
        sourceId: 'ally',
        side: 'attacker',
        zone: 'normal',
        addition: 0.2,
        panelSource: { kind: 'equipment', contribution },
      },
    ],
  });
  contribution.slug = 'changed';
  requirements.length = 0;
  for (const view of [
    collector.history.snapshot(),
    restoreCombatReceiptView(structuredClone(collector.entries)),
    restoreCombatReceiptView(structuredClone(collector.entries), 'take'),
  ]) {
    const fact = view.get(0)!;
    const summary = fact.buffDamageEffects![0]!.conditionSummary!;
    expect(summary.requirements).toEqual(['crush']);
    expect(Object.isFrozen(summary.requirements)).toBe(true);
    const source = fact.appliedDamageModifiers![0]!.panelSource!;
    expect(source.kind === 'equipment' && source.contribution).toEqual({
      kind: 'gearSet',
      slug: 'set',
    });
    expect(source.kind === 'equipment' && Object.isFrozen(source.contribution)).toBe(true);
  }
});

it('preserves frozen direct bonus results through structured clone and restore', () => {
  const collector = new CombatReceiptCollector();
  const item = {
    kind: 'damageScale' as const,
    buffId: 'bonus',
    sourceId: 'ally',
    side: 'attacker' as const,
    zone: 'normal' as const,
    addition: 0.2,
    panelSource: {
      kind: 'equipment' as const,
      contribution: { kind: 'gearSet' as const, slug: 'first' },
    },
  };
  collector.record({
    event: 'DamageApplied',
    frame: 0,
    time: 0,
    appliedDamageModifiers: [item],
  });
  item.addition = 0.9;
  item.panelSource.contribution.slug = 'changed';
  const saved = collector.history.snapshot();
  expect(saved.get(0)?.appliedDamageModifiers?.[0]).toMatchObject({ addition: 0.2 });
  expect(Object.isFrozen(saved.get(0)?.appliedDamageModifiers?.[0])).toBe(true);
  const wire = structuredClone(saved.toArray());
  const restored = restoreCombatReceiptView(wire, 'take');
  expect(restored.toArray()).toBe(wire);
  expect(restored.get(0)?.appliedDamageModifiers?.[0]?.panelSource).toMatchObject({
    contribution: { slug: 'first' },
  });
  expect(Object.isFrozen(wire[0]!.appliedDamageModifiers![0]!.panelSource)).toBe(true);
  expect(restored.get(0)?.appliedDamageModifiers?.[0]).toMatchObject({ addition: 0.2 });
  expect(Object.isFrozen(restored.get(0)?.appliedDamageModifiers?.[0])).toBe(true);
});

it('写入冻结事实，父分支继续追加不改变固定视图，分叉共享前缀但不共享后缀', () => {
  const parent = new CombatReceiptCollector();
  const data = { value: 1 };
  parent.record({ event: 'first', frame: 0, time: 0, data });
  const saved = parent.history.snapshot();
  data.value = 9;
  expect(saved.get(0)!.data!.value).toBe(1);
  expect(Reflect.set(saved.get(0)!.data!, 'value', 8)).toBe(false);
  expect(Reflect.set(saved.get(0)!, 'event', 'changed')).toBe(false);
  const a = new CombatReceiptCollector(parent),
    b = new CombatReceiptCollector(parent);
  const owned = { value: 3 };
  parent.record({ event: 'parent', frame: 1, time: 1 / 30, data: owned }, 'take');
  expect(parent.entries[1]!.data).toBe(owned);
  expect(Reflect.set(owned, 'value', 4)).toBe(false);
  a.recordFields(1, 1 / 30, 'a', { value: 4 }, 'op1');
  b.recordFields(1, 1 / 30, 'b', { value: 5 });
  expect(a.entries[1]!.sourceId).toBe('op1');
  expect(Object.isFrozen(a.entries[1]!.data)).toBe(true);
  expect(Object.hasOwn(b.entries[1]!, 'sourceId')).toBe(false);
  expect(saved.length).toBe(1);
  expect(a.entries[0]).toBe(saved.get(0));
  expect(b.entries[0]).toBe(saved.get(0));
  expect([a.entries[1]!.event, b.entries[1]!.event, parent.entries[1]!.event]).toEqual([
    'a',
    'b',
    'parent',
  ]);
  expect(a.entries[1]!.sequence).toBe(b.entries[1]!.sequence);
  const sharedPrefix = createReceiptPrefixLookup(a.history.snapshot());
  expect(sharedPrefix(b.history.snapshot())).toBe(1);
  expect(sharedPrefix(restoreCombatReceiptView(a.entries))).toBe(0);
  expect(saved.toArray()).toBe(saved.toArray());
});

it('后缀投影跨段保留全局序号，消费中的新事实不进入已发布历史', () => {
  const receipt = new CombatReceiptCollector();
  for (let index = 0; index < 530; index++) receipt.record({ frame: 0, time: 0, event: 'fact' });
  const saved = receipt.history.snapshot();
  receipt.record({ frame: 0, time: 0, event: 'after' });
  const suffix: number[] = [];
  saved.forEach((entry, index) => {
    expect(saved.get(index)).toBe(entry);
    suffix.push(index);
  }, 510);
  expect(suffix).toEqual(Array.from({ length: 20 }, (_, i) => i + 510));
  expect([...saved].slice(510).map(entry => entry.sequence)).toEqual(suffix);
  expect(() => saved.forEach(() => {}, 531)).toThrow('within this history');
});

it('从纯数据边界重建固定历史并拒绝序号缺口', () => {
  const entry = { sequence: 0, frame: 3, time: 0.1, event: 'fact', data: { value: 7 } };
  const view = restoreCombatReceiptView([entry]);
  expect(view.get(0)).toEqual(entry);
  entry.data.value = 9;
  expect(view.get(0)?.data?.value).toBe(7);
  expect(view.toArray()).toBe(view.toArray());
  expect(Object.isFrozen(view.get(0))).toBe(true);
  expect(() => restoreCombatReceiptView([{ ...entry, sequence: 1 }])).toThrow(
    'expected sequence 0',
  );
});

it('分批接续时共享完整段，截断段内前缀后保留原始序号和不可变性', () => {
  const entries = Array.from({ length: 6 }, (_, sequence) => ({
    sequence,
    frame: sequence,
    time: sequence / 30,
    event: 'old',
    data: { value: sequence },
    producedBy: { kind: 'operator' as const, operatorId: 'alice' },
  }));
  const first = restoreCombatReceiptView(entries.slice(0, 2), 'take');
  const complete = restoreCombatReceiptView(entries.slice(2), 'take', { source: first, length: 2 });
  const next = restoreCombatReceiptView([{ ...entries[4]!, event: 'new' }], 'take', {
    source: complete,
    length: 4,
  });
  expect(createReceiptPrefixLookup(complete)(next)).toBe(2);
  expect(next.get(3)).toBe(complete.get(3));
  expect(next.get(4)?.event).toBe('new');
  expect([...next]).toEqual(next.toArray());
  expect(next.get(5)).toBeUndefined();
  expect(complete.get(4)?.event).toBe('old');
  expect(Object.isFrozen(next.get(4)?.producedBy)).toBe(true);
  expect(Object.isFrozen(next.toArray())).toBe(true);
  const shorter = restoreCombatReceiptView([], 'take', { source: next, length: 2 });
  expect(shorter.toArray()).toBe(first.toArray());
  expect(() => restoreCombatReceiptView([], 'take', { source: next, length: 6 })).toThrow(
    'within this history',
  );
});
