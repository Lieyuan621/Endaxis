import { expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import type { BuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import { layoutEnemyDamageHits, layoutEnemyEffects } from './enemyDamageHitLayout';
import { layoutEnemyOverview, layoutTimelineStatuses } from './timelineStatusLayout';
import { layoutEnemyOverviewStatuses } from './enemyStatusRows';
import {
  projectBuffDamageDisplayOwners,
  projectEnemyEffectViz,
} from '../../../core/projection/enemyEffectViz';

it('keeps unidentified damage clickable by receipt sequence without inventing skill identity', () => {
  const unknown: CombatReceiptEntry = {
    sequence: 1,
    frame: 617,
    time: 617 / 30,
    event: 'DamageApplied',
    sourceId: 'operator',
    targetId: 'enemy',
    data: { damageType: 'fixed', value: 50 },
  };
  const missingHit = { ...unknown, sequence: 2, data: { ...unknown.data, castId: 'cast' } };
  const other = { ...unknown, sequence: 3, targetId: 'enemy:other' };
  const audit = { ...unknown, sequence: 4, event: 'BuffDamageApplied' };
  const entries = [unknown, missingHit, other, audit];
  const viz = projectEnemyEffectViz(entries, 700, new Map(), 'enemy');
  expect(viz.damageHits).toEqual([unknown, missingHit]);
  const positions = layoutEnemyEffects(viz, [], new Set()).damageHits;
  expect(positions).toHaveLength(1);
  expect(positions[0]!.standalone).toBe(true);
  expect(positions[0]!.group).toEqual([unknown, missingHit]);
  expect(unknown.data).not.toHaveProperty('castId');
  expect(unknown.data).not.toHaveProperty('hitId');
});

it('places hidden child damage under its nearest live creation ancestor without changing receipts', () => {
  const birth = (instanceId: number, parent: number): CombatReceiptEntry => ({
    sequence: instanceId,
    frame: 0,
    time: 0,
    event: 'BuffApplied',
    targetId: 'enemy',
    subject: { kind: 'buff', ownerId: 'enemy', instanceId },
    producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: parent },
    data: { buffId: 'status', instanceId },
  });
  const damage: CombatReceiptEntry = {
    ...hit(10, 3),
    producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 3 },
    data: {
      ...hit(10, 3).data,
      castId: 'cast',
      hitId: 'hit',
      stepKey: 'step',
      skillType: 'battleSkill',
    },
  };
  const entries = [birth(1, 99), birth(2, 1), birth(3, 2), damage];
  const parent = buff(1, 0, 20);
  const owners = projectBuffDamageDisplayOwners(entries, [parent]);
  expect(owners[10]).toBe(parent);
  const positions = layoutEnemyEffects(
    { markers: [], damageHits: [damage], damageBuffs: [parent], damageDisplayOwners: owners },
    [parent],
    new Set(),
  ).damageHits;
  expect(positions).toHaveLength(1);
  expect(positions[0]!.standalone).toBe(false);
  expect(positions[0]!.group[0]).toBe(damage);
  // 组件只接收伤害子集，点击详情使用完整回执；两者必须落在同一个入口。

  const nearer = buff(2, 0, 20);
  expect(projectBuffDamageDisplayOwners(entries, [parent, nearer])[10]).toBe(nearer);
  const hidden = {
    ...nearer,
    icon: 'endaxis:icons/internal',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
  };
  expect(projectBuffDamageDisplayOwners(entries, [parent, hidden])[10]).toBe(parent);
  expect(projectBuffDamageDisplayOwners(entries, [hidden])[10]).toBeUndefined();
  expect(projectBuffDamageDisplayOwners(entries, [buff(1, 0, 9)])[10]).toBeUndefined();
  expect(
    projectBuffDamageDisplayOwners(entries, [{ ...parent, targetId: 'other' }])[10],
  ).toBeUndefined();
  expect(projectBuffDamageDisplayOwners(entries, [parent, buff(3, 0, 20)])[10]).toBeUndefined();
  const unrelated: CombatReceiptEntry = {
    ...entries[2]!,
    producedBy: undefined,
    runtimeSource: { kind: 'enemy', enemyId: 'enemy' },
  };
  expect(
    projectBuffDamageDisplayOwners([...entries.slice(0, 2), unrelated, damage], [parent])[10],
  ).toBeUndefined();
});

const buff = (instanceId: number, startFrame: number, endFrame: number): BuffTimelineSegment => ({
  buffId: 'status',
  instanceId,
  targetId: 'enemy',
  startFrame,
  endFrame,
  enabled: true,
  enhanceCount: 1,
  layers: 1,
  placement: 'upper',
  iconStyleInSquad: 'SpellAbnormal',
});
const hit = (sequence: number, instanceId: number): CombatReceiptEntry => ({
  sequence,
  frame: 10,
  time: 1 / 3,
  event: 'DamageApplied',
  targetId: 'enemy',
  data: { buffId: 'status', buffOwnerId: 'enemy', buffInstanceId: instanceId, value: sequence },
});

it('击飞图标晚于碎冰伤害时，按合并进来的破防叠层时间判断归属', () => {
  const guard = { ...buff(3, 10, 10), startSequence: 5, startReason: 'stackChanged' as const };
  const airborne = { ...buff(13, 10, 20), buffId: 'buff_physical_airborne', startSequence: 23 };
  const display = { ...airborne, members: [airborne, guard] };
  const birth: CombatReceiptEntry = {
    ...hit(1, 3),
    event: 'BuffApplied',
    subject: { kind: 'buff', ownerId: 'enemy', instanceId: 3 },
    data: { buffId: guard.buffId, instanceId: 3 },
  };
  const damage = (sequence: number): CombatReceiptEntry => ({
    ...hit(sequence, 15),
    producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 3 },
  });
  const owners = projectBuffDamageDisplayOwners([birth, damage(4), damage(10)], [display]);
  expect(owners[4]).toBeUndefined();
  expect(owners[10]).toBe(display);
});

it('shares an entry at an instance boundary while retaining all receipt identities and order', () => {
  const a = hit(1, 1),
    b = hit(2, 2),
    c = hit(3, 1);
  const buffs = [buff(1, 0, 10), buff(2, 10, 20)];
  const entries = [c, b, a];
  const before = JSON.stringify({ entries, buffs });
  const positions = layoutEnemyEffects(
    { markers: [], damageHits: entries },
    buffs,
    new Set(),
  ).damageHits;
  expect(positions).toHaveLength(1);
  expect(positions[0]!.group).toEqual([a, b, c]);
  expect(positions[0]!.group[0]).toBe(a);
  expect(positions[0]!.group[1]).toBe(b);
  expect(JSON.stringify({ entries, buffs })).toBe(before);
});

it('keeps hidden-source damage accessible while excluding audit records', () => {
  const a = hit(1, 1),
    b = hit(2, 2);
  const later = { ...hit(3, 1), frame: 11 };
  const hidden = hit(4, 99);
  const audit = { ...hit(5, 1), event: 'BuffDamageApplied' };
  const positions = layoutEnemyEffects(
    projectEnemyEffectViz([a, b, later, hidden, audit], 20),
    [buff(1, 0, 20), buff(2, 0, 20)],
    new Set(),
  ).damageHits;
  expect(positions).toHaveLength(4);
  expect(positions.flatMap(p => p.group)).toEqual([a, b, later, hidden]);
  expect(positions.find(p => p.group.includes(hidden))).toMatchObject({ standalone: true });
  expect(positions.find(p => p.group.includes(a))!.row).not.toBe(
    positions.find(p => p.group.includes(b))!.row,
  );
});

it('retains damage without any visible Buff or icon metadata', () => {
  const entry = hit(1, 1);
  const positions = layoutEnemyEffects(
    { markers: [], damageHits: [entry] },
    [],
    new Set(),
  ).damageHits;
  expect(positions).toEqual([{ group: [entry], row: 3, standalone: true }]);
});

it('uses icon metadata to retain hidden Buff damage even when the input contains only hits', () => {
  const entry: CombatReceiptEntry = {
    ...hit(1, 1),
    producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 1 },
    data: {
      ...hit(1, 1).data,
      castId: 'cast',
      hitId: 'hit',
      stepKey: 'damage',
      skillType: 'comboSkill',
    },
  };
  const metadata = [{ ...buff(1, 0, 20), icon: 'endaxis:icons/airborne' }];
  expect(
    layoutEnemyEffects({ markers: [], damageHits: [entry], damageBuffs: metadata }, [], new Set())
      .damageHits,
  ).toEqual([{ group: [entry], row: 3, standalone: true }]);
});

it('locates an entity hit in a merged display window without changing its producer or Buff fields', () => {
  const owner = buff(1, 0, 8);
  const merged = { ...buff(2, 0, 20), windows: [owner, buff(2, 8, 20)] };
  const damage: CombatReceiptEntry = {
    ...hit(4, 99),
    producedBy: { kind: 'abilityEntity', instanceId: 7 },
    data: { value: 10, castId: 'cast', stepKey: 'damage' },
  };
  const positions = layoutEnemyEffects(
    { markers: [], damageHits: [damage], damageBuffs: [owner], damageDisplayOwners: { 4: owner } },
    [merged],
    new Set(),
  ).damageHits;
  expect(positions[0]?.standalone).toBe(false);
  expect(positions[0]?.group[0]).toBe(damage);
  expect(damage.data).not.toHaveProperty('buffId');
  expect(damage.producedBy).toEqual({ kind: 'abilityEntity', instanceId: 7 });
});

it('shares a burst and an explicitly visible attachment hit without counting a receipt twice', () => {
  const a = hit(1, 1);
  const burst = { ...hit(2, 1), data: { ...hit(2, 1).data, spellBurstType: 'Fire' } };
  const other = { ...burst, sequence: 3, targetId: 'other' };
  const positions = layoutEnemyEffects(
    { markers: [], damageHits: [burst, a, other] },
    [buff(1, 0, 20)],
    new Set(['status']),
  ).damageHits;
  expect(positions).toHaveLength(2);
  expect(positions[0]!.group).toEqual([a, burst]);
  expect(positions[1]!.group).toEqual([other]);
});

it('总览保留法术爆发和隐藏状态伤害，无可见状态时落到独立行', () => {
  const attachment = { ...buff(1, 0, 20), buffId: 'fire', lane: 0 };
  const hidden = buff(2, 0, 20);
  const burst = { ...hit(1, 1), data: { value: 10, spellBurstType: 'heat' } };
  const hiddenHit = hit(2, 2);
  const entityHit = {
    ...hit(3, 3),
    data: { value: 20, castId: 'cast', hitId: 'hit', stepKey: 'hit' },
  };
  function overview(damageHits: CombatReceiptEntry[], buffs: BuffTimelineSegment[]) {
    const status = layoutEnemyOverviewStatuses(buffs, new Set(['fire']));
    return layoutEnemyDamageHits(
      { damageHits, damageBuffs: [attachment, hidden] },
      status.segments,
      { attachmentRow: status.attachmentRow, standaloneRow: -1 },
    );
  }
  const rows = overview([burst, hiddenHit, entityHit], [attachment]);
  expect(rows.find(row => row.group.includes(burst))?.row).toBe(0);
  expect(rows.find(row => row.group.includes(hiddenHit))?.row).toBe(-1);
  expect(rows.find(row => row.group.includes(entityHit))?.row).toBe(-1);
  const empty = overview([burst, hiddenHit], []);
  expect(empty).toHaveLength(1);
  expect(empty[0]!.row).toBe(-1);
  expect(empty[0]!.group).toEqual([burst, hiddenHit]);
});

it('总览中能力实体同帧命中多个敌人时，按各自目标保留唯一入口', () => {
  const entity = { kind: 'abilityEntity' as const, instanceId: 10 };
  const statuses = layoutTimelineStatuses(
    [],
    [],
    [
      {
        operatorId: 'op',
        startFrame: 0,
        endFrame: 20,
        kind: 'abilityEntityCount',
        abilityEntityId: 'field',
        placement: 'enemy',
        nameKey: 'field',
        icon: 'endaxis:operators/tangtang/ultimate_01',
        entities: [entity],
      },
    ],
  );
  const first = { ...hit(31, 1), producedBy: entity, data: { value: 10 } };
  const second = { ...first, sequence: 32, targetId: 'enemy:other' };
  const unrelated = { ...second, sequence: 33, producedBy: { ...entity, instanceId: 11 } };
  const overview = layoutEnemyOverview(
    new Map([
      ['enemy:other', { markers: [] }],
      ['enemy', { markers: [], damageHits: [first] }],
      ['enemy:empty', { markers: [] }],
    ]),
    statuses,
    [first, second, unrelated],
    new Set(),
  );
  expect(overview.get('enemy')?.damageHits).toMatchObject([{ row: -1, group: [first] }]);
  expect(overview.get('enemy:other')?.damageHits).toMatchObject([{ row: -1, group: [second] }]);
  expect(overview.get('enemy:empty')?.damageHits).toEqual([]);
  // 移动后原来的 10 号实体变为 11 号，不能把新的 10 号命中挂到总览上。
  const preview = layoutEnemyOverview(
    new Map([['enemy:other', { markers: [] }]]),
    statuses,
    [second, unrelated],
    new Set(),
    statuses.enemyEntities.map(segment =>
      segment.kind === 'abilityEntityCount'
        ? { ...segment, entities: [{ ...entity, instanceId: 11 }] }
        : segment,
    ),
  );
  expect(preview.get('enemy:other')?.damageHits).toMatchObject([{ group: [unrelated] }]);
});
