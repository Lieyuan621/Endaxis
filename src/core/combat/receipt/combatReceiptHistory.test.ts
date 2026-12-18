import { expect, it } from 'vitest';
import { CombatReceiptCollector } from './combatReceipt';
import { createReceiptPrefixLookup, restoreCombatReceiptView } from './combatReceiptHistory';

it('命中标签随回执冻结，后续修改伤害包不改变既有命中分类', () => {
  const collector = new CombatReceiptCollector();
  const damageTags: 'comboSkill'[] = ['comboSkill'];
  collector.record({ event: 'DamageApplied', frame: 0, time: 0, damageTags }, 'take');
  damageTags.length = 0;
  expect(collector.entries[0]!.damageTags).toEqual(['comboSkill']);
  expect(Object.isFrozen(collector.entries[0]!.damageTags)).toBe(true);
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
  const a = new CombatReceiptCollector(saved),
    b = new CombatReceiptCollector(saved);
  const owned = { value: 3 };
  parent.record({ event: 'parent', frame: 1, time: 1 / 30, data: owned }, 'take');
  expect(parent.entries[1]!.data).toBe(owned);
  expect(Reflect.set(owned, 'value', 4)).toBe(false);
  a.record({ event: 'a', frame: 1, time: 1 / 30 });
  b.record({ event: 'b', frame: 1, time: 1 / 30 });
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

it('跨封存段和未满尾部增量读取，不漏同帧事实，空筛选仍推进且拒绝其他分支游标', () => {
  const receipt = new CombatReceiptCollector();
  let cursor = receipt.history.cursor();
  for (let index = 0; index < 530; index += 1)
    receipt.record({ frame: 0, time: 0, event: index % 2 === 0 ? 'even' : 'odd' });
  const empty = receipt.history.readSince(cursor, new Set(['missing']));
  expect(empty.entries).toEqual([]);
  expect(empty.cursor.nextSequence).toBe(530);
  const all = receipt.history.readSince(cursor);
  expect(all.entries.map(entry => entry.sequence)).toEqual(
    Array.from({ length: 530 }, (_, i) => i),
  );
  cursor = all.cursor;
  const saved = receipt.history.snapshot();
  receipt.record({ frame: 0, time: 0, event: 'after' });
  const next = receipt.history.readSince(cursor);
  expect(next.entries.map(entry => entry.sequence)).toEqual([530]);
  expect([...saved.entries(254, 258)].map(entry => entry.sequence)).toEqual([254, 255, 256, 257]);
  expect(() => new CombatReceiptCollector(saved).history.readSince(cursor)).toThrow(
    'another history branch',
  );
  expect(() => receipt.history.readSince({ ...cursor, nextSequence: 0 })).toThrow(
    'another history branch',
  );
  expect(() => [...saved.entries(0, 531)]).toThrow('within this history');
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
