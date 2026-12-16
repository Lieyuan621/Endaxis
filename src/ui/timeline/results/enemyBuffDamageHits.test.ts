import { expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import type { BuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import {
  projectEnemyEffectViz,
  projectBuffDamageDisplayOwners,
} from '../../../core/projection/enemyEffectViz';
import { findBuffDamageSegment, groupEnemyBuffDamageHits } from './enemyBuffDamageHits';

const hit = (sequence = 1): CombatReceiptEntry => ({
  sequence,
  event: 'DamageApplied',
  frame: 10,
  time: 1 / 3,
  sourceId: 'operator',
  targetId: 'enemy',
  data: { buffId: 'status', buffInstanceId: 2, buffOwnerId: 'enemy', value: 0 },
});
const segment: BuffTimelineSegment = {
  buffId: 'status',
  instanceId: 2,
  targetId: 'enemy',
  startFrame: 0,
  endFrame: 10,
  enabled: true,
  enhanceCount: 1,
  layers: 1,
  placement: 'upper',
};
const applied: CombatReceiptEntry = {
  sequence: 0,
  event: 'BuffApplied',
  frame: 0,
  time: 0,
  sourceId: 'operator',
  targetId: 'enemy',
  data: { buffId: 'status', instanceId: 2, layers: 1, enabled: true, visible: true },
};

it('实体伤害按实例归到承载 Buff，结束后的伤害仍归属原段', () => {
  const entity = { kind: 'abilityEntity' as const, instanceId: 7 };
  const damage: CombatReceiptEntry = {
    ...hit(2),
    frame: 20,
    producedBy: entity,
    data: { value: 10 },
  };
  const entries: CombatReceiptEntry[] = [
    {
      sequence: 0,
      frame: 0,
      time: 0,
      event: 'AbilityEntitySpawned',
      subject: entity,
      data: { abilityEntityId: 'entity' },
    },
    {
      ...applied,
      sequence: 1,
      event: 'BuffCreated',
      subject: { kind: 'buff', ownerId: 'enemy', instanceId: 2 },
      producedBy: entity,
    },
    damage,
    { ...damage, sequence: 3, producedBy: { kind: 'abilityEntity', instanceId: 8 } },
  ];
  const owners = projectBuffDamageDisplayOwners(
    entries,
    [segment],
    new Map([['entity', 'status']]),
  );
  expect(owners[2]).toBe(segment);
  expect(owners[3]).toBeUndefined();
  const hidden = { ...segment, showInHeadBarCommon: false, showInHeadBarAttached: false };
  expect(
    projectBuffDamageDisplayOwners(entries, [hidden], new Map([['entity', 'status']])),
  ).toEqual({});
  expect(segment.endFrame).toBe(10);
  expect(groupEnemyBuffDamageHits({ damageHits: entries, damageDisplayOwners: owners })).toEqual([
    [damage],
  ]);
});

it('groups actual damage without counting audit receipts twice', () => {
  const a = hit(),
    b = hit(2),
    audit = { ...hit(3), event: 'BuffDamageApplied' };
  const ordinary = {
    ...hit(4),
    data: { value: 9, castId: 'cast', hitId: 'hit', stepKey: 'step' },
  };
  const viz = projectEnemyEffectViz([applied, a, b, audit, ordinary], 30);
  expect(viz.damageHits).toEqual([a, b]);
  expect(groupEnemyBuffDamageHits(viz)).toEqual([[a, b]]);
});

it('leaves ability-entity-owned Buff damage to the source skill timeline', () => {
  const delegated = {
    ...hit(),
    data: {
      ...hit().data,
      buffOwnerId: 'ability-entity:2',
      castId: 'cast',
      hitId: 'hit',
      stepKey: 'step',
    },
  };
  expect(projectEnemyEffectViz([delegated], 30).damageHits).toBeUndefined();
  expect(groupEnemyBuffDamageHits({ damageHits: [delegated] })).toEqual([]);
});

it('returns invisible skill-followup Buff damage to the source skill timeline', () => {
  const followup: CombatReceiptEntry = {
    ...hit(),
    producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 2 },
    data: {
      ...hit().data,
      castId: 'cast:combo',
      hitId: 'hit:followup',
      stepKey: 'buff:followup/damage',
      skillType: 'comboSkill',
    },
  };
  expect(projectEnemyEffectViz([followup], 30).damageHits).toBeUndefined();
  const internal = {
    ...applied,
    data: {
      ...applied.data,
      icon: 'endaxis:icons/internal',
      showInHeadBarCommon: false,
      showInHeadBarAttached: false,
    },
  };
  const viz = projectEnemyEffectViz([internal, followup], 30);
  expect(viz.damageHits).toBeUndefined();
  expect(groupEnemyBuffDamageHits(viz)).toEqual([]);
  const visible = { ...internal, data: { ...internal.data, showInHeadBarCommon: true } };
  expect(projectEnemyEffectViz([visible, followup], 30).damageHits).toEqual([followup]);
});

it('keeps hidden airborne damage and its icon without requiring a headbar row', () => {
  const start = {
    ...applied,
    data: {
      ...applied.data,
      icon: 'endaxis:icons/airborne',
      showInHeadBarCommon: false,
      showInHeadBarAttached: false,
    },
  };
  const result = projectEnemyEffectViz([start, hit()], 30);
  expect(result.damageHits).toEqual([hit()]);
  expect(findBuffDamageSegment(hit(), result.damageBuffs ?? [])?.icon).toBe(
    'endaxis:icons/airborne',
  );
  expect(projectEnemyEffectViz([hit()], 30).damageHits).toEqual([hit()]);
});

it('does not confuse instance, owner, target, frame or hidden helper identities', () => {
  expect(findBuffDamageSegment(hit(), [segment])).toBe(segment);
  for (const changed of [
    { instanceId: 3 },
    { targetId: 'operator' },
    { buffId: 'helper' },
    { startFrame: 11 },
    { endFrame: 9 },
  ]) {
    expect(findBuffDamageSegment(hit(), [{ ...segment, ...changed }])).toBeUndefined();
  }
  expect(
    findBuffDamageSegment({ ...hit(), data: { ...hit().data, buffOwnerId: 'operator' } }, [
      segment,
    ]),
  ).toBeUndefined();
  const next = { ...segment, startFrame: 10, endFrame: 20, enhanceCount: 2, layers: 2 };
  expect(findBuffDamageSegment(hit(), [segment, next])).toBe(next);
  const others = [
    { ...hit(2), frame: 11 },
    { ...hit(3), data: { ...hit().data, buffInstanceId: 3 } },
    { ...hit(4), targetId: 'other' },
    { ...hit(5), data: { ...hit().data, buffOwnerId: 'operator' } },
  ];
  expect(groupEnemyBuffDamageHits({ damageHits: [hit(), ...others] })).toHaveLength(3);
});
