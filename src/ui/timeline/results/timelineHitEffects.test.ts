import { describe, expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { projectTimelineEffects } from '../../../core/projection/enemyEffectViz';
import { projectHitDamageReceipts } from '../../../core/projection/hitEffectProjection';
import { mobileCastDamage } from '../mobile/mobileCastPresentation';
import { deriveHitId } from '../../../core/combat/timeline/deriveHitId';
import {
  projectTimelineHitOccurrences,
  projectTimelineHitReceipts,
  projectTimelineHitDetailEntries,
} from './timelineHitEffects';

function baseDamage(): Record<string, number | boolean | string | null> {
  return {
    damageType: 'physical',
    value: 100,
    actualDamage: 95,
    remainingHealth: 9905,
    isCritical: false,
    criticalMultiplier: 1,
    defenseMultiplier: 1,
    resistanceMultiplier: 1,
    weaknessShelterMultiplier: 1,
    runtimeExtensionMultiplier: 1,
    igniteMultiplier: 1,
    physicalInflictionMultiplier: 1,
  };
}

it('shows delayed child damage through its entity origin without inherited cast metadata', () => {
  const entries: CombatReceiptEntry[] = [
    {
      sequence: 1,
      frame: 39,
      time: 1.3,
      event: 'SkillStarted',
      sourceId: 'operator',
      data: { castId: 'cast:2', skillId: 'battle:2' },
    },
    {
      sequence: 2,
      frame: 39,
      time: 1.3,
      event: 'AbilityEntitySpawned',
      subject: { kind: 'abilityEntity', instanceId: 2 },
      producedBy: { kind: 'action', ownerId: 'operator', actionId: 'cast:2' },
      sourceId: 'operator',
      data: { castId: 'cast:2' },
    },
    {
      sequence: 3,
      frame: 47,
      time: 47 / 30,
      event: 'AbilityEntitySpawned',
      subject: { kind: 'abilityEntity', instanceId: 4 },
      producedBy: { kind: 'abilityEntity', instanceId: 2 },
      sourceId: 'operator',
    },
    {
      sequence: 4,
      frame: 617,
      time: 617 / 30,
      event: 'DamageApplied',
      producedBy: { kind: 'abilityEntity', instanceId: 4 },
      sourceId: 'operator',
      targetId: 'enemy',
      data: { ...baseDamage(), damageType: 'fixed', stepKey: 'finish-damage' },
    },
  ];
  const hitId = deriveHitId('cast:2', 'finish-damage');
  expect(projectTimelineHitOccurrences(projectTimelineHitReceipts(entries)).get('cast:2')).toEqual([
    expect.objectContaining({ hitId, frame: 617, entityInstanceId: 4 }),
  ]);
  expect(
    projectTimelineHitDetailEntries(projectTimelineHitReceipts(entries), 'cast:2', hitId, 617),
  ).toEqual([entries[3]]);
  expect(entries[3]!.data).not.toHaveProperty('castId');
  // 缺少产生链时，不能用同干员最近一次技能猜测归属。
  expect(
    projectTimelineHitOccurrences(projectTimelineHitReceipts([entries[0]!, entries[3]!])).size,
  ).toBe(0);
});

it('keeps target-owned Buff receipts out of skill markers while retaining delegated Buff hits', () => {
  const direct: CombatReceiptEntry = {
    sequence: 1,
    frame: 30,
    time: 1,
    event: 'DamageApplied',
    sourceId: 'rossi',
    targetId: 'enemy',
    data: { ...baseDamage(), castId: 'cast', hitId: 'direct', stepKey: 'direct' },
  };
  const buff: CombatReceiptEntry = {
    ...direct,
    sequence: 2,
    data: {
      ...direct.data,
      hitId: 'bleed',
      stepKey: 'bleed',
      buffId: 'bleed',
      buffOwnerId: 'enemy',
      buffInstanceId: 1,
    },
  };
  const buffApplied: CombatReceiptEntry = {
    sequence: 0,
    frame: 20,
    time: 2 / 3,
    event: 'BuffApplied',
    sourceId: 'rossi',
    targetId: 'enemy',
    data: { buffId: 'bleed', instanceId: 1, layers: 1, enabled: true, visible: true },
  };
  const delegated = {
    ...buff,
    sequence: 3,
    sourceId: 'rossi',
    data: { ...buff.data, hitId: 'sword', stepKey: 'sword', buffOwnerId: 'ability-entity:2' },
  };
  const entries = [buffApplied, direct, buff, delegated];
  const entityHit = { ...direct, producedBy: { kind: 'abilityEntity' as const, instanceId: 7 } };
  expect(
    projectTimelineHitOccurrences(projectTimelineHitReceipts([entityHit])).get('cast')?.[0]
      ?.entityInstanceId,
  ).toBe(7);
  // 派生 Buff 即使归属实体，也不是该实体直接执行的伤害。
  expect(
    projectTimelineHitOccurrences(
      projectTimelineHitReceipts([
        { ...entityHit, producedBy: { kind: 'buff', ownerId: 'ability-entity:7', instanceId: 1 } },
      ]),
    ).get('cast')?.[0]?.entityInstanceId,
  ).toBeUndefined();
  // 没有可见 Buff 段时也由敌人伤害入口展示，不能重复挂回技能块。
  expect(
    projectTimelineHitOccurrences(projectTimelineHitReceipts([direct, buff, delegated]))
      .get('cast')
      ?.map(hit => hit.hitId),
  ).toEqual(['direct', 'sword']);
  const projection = projectTimelineHitReceipts(entries);
  expect(
    projectTimelineHitOccurrences(projection)
      .get('cast')
      ?.map(hit => hit.hitId),
  ).toEqual(['direct', 'sword']);
  expect(
    projectTimelineHitOccurrences(projection)
      .get('cast')
      ?.map(hit => hit.triggered),
  ).toEqual([false, false]);
  const secondTriggered = {
    ...delegated,
    sequence: 4,
    data: { ...delegated.data, hitId: 'extra', stepKey: 'extra' },
  };
  expect(
    projectTimelineHitOccurrences(
      projectTimelineHitReceipts([
        ...entries.map(entry =>
          entry === delegated
            ? {
                ...entry,
                producedBy: { kind: 'buff' as const, ownerId: 'operator', instanceId: 1 },
              }
            : entry,
        ),
        { ...secondTriggered, producedBy: { kind: 'buff', ownerId: 'operator', instanceId: 1 } },
      ]),
    )
      .get('cast')
      ?.map(hit => hit.stackIndex),
  ).toEqual([0, 1, 2]);
  // 执行者是投射物并不意味着追加触发；普通伤害仍保持红色。
  expect(
    projectTimelineHitOccurrences(
      projectTimelineHitReceipts([{ ...direct, sourceId: 'ability-entity:99' }]),
    ).get('cast')?.[0]?.triggered,
  ).toBe(false);
  expect(projectTimelineHitDetailEntries(projection, 'cast', 'bleed')).toEqual([]);
  expect(projectTimelineHitDetailEntries(projection, 'cast', 'bleed', 30)).toEqual([]);
  expect(projectTimelineHitDetailEntries(projection, 'cast', 'direct')).toEqual([direct]);
  expect(projectTimelineHitDetailEntries(projection, 'cast', 'sword')).toEqual([delegated]);
});

it('keeps spell-burst damage exclusively under its enemy effect marker', () => {
  const ordinary: CombatReceiptEntry = {
    sequence: 1,
    frame: 30,
    time: 1,
    event: 'DamageApplied',
    sourceId: 'typhoeus',
    targetId: 'enemy',
    data: { ...baseDamage(), castId: 'cast', hitId: 'hit', stepKey: 'enhanced-basic-hit' },
  };
  const burst: CombatReceiptEntry = {
    ...ordinary,
    sequence: 2,
    data: {
      ...ordinary.data,
      value: 160,
      actualDamage: 160,
      spellBurstType: 'Pulse',
    },
  };

  const entries = [ordinary, burst];
  const effects = projectTimelineEffects(entries, 30);
  const projection = projectTimelineHitReceipts(entries, undefined, effects.skillDamages);
  const markers = projectTimelineHitOccurrences(projection).get('cast')!;
  expect(markers).toEqual([
    expect.objectContaining({
      hitId: 'hit',
      label: expect.objectContaining({
        damage: [{ targetId: 'enemy', value: 100, damageType: 'physical', isCritical: false }],
      }),
    }),
  ]);
  expect(projectTimelineHitDetailEntries(projection, 'cast', 'hit')).toEqual([ordinary]);
  const mobile = mobileCastDamage(
    'cast',
    'enemy',
    markers,
    projection.damages,
    projectHitDamageReceipts(effects.standaloneDamages, projection.origins),
  );
  expect(mobile.effectHits).toEqual([{ sequence: 2, damage: 160, frame: 30 }]);
  expect(mobile.hitMarkers.map(hit => hit.damage)).toEqual([100]);
  expect(projectTimelineHitOccurrences(projectTimelineHitReceipts([burst]))).toEqual(new Map());
});

function damageEntry(
  sequence: number,
  frame: number,
  stepKey = 'step:damage',
  castId = 'cast:1',
): CombatReceiptEntry {
  return {
    sequence,
    frame,
    time: frame / 30,
    event: 'DamageApplied',
    sourceId: 'track:0',
    targetId: 'enemy',
    data: {
      ...baseDamage(),
      stepKey,
      castId,
      hitId: deriveHitId(castId, stepKey),
    },
  };
}

function inflictionEntry(sequence: number, frame: number): CombatReceiptEntry {
  return {
    sequence,
    frame,
    time: frame / 30,
    event: 'ElementalInflictionApplied',
    sourceId: 'track:0',
    targetId: 'enemy',
    data: {
      skillId: 'battleSkill',
      castId: 'cast:1',
      requestedElement: 'electric',
      isExtra: false,
      previousElement: null,
      previousLayers: 0,
      currentElement: 'electric',
      currentLayers: 1,
      outcomeKind: 'attachmentOnly',
      operationKinds: 'addAttachment',
    },
  };
}

describe('skill hit occurrences and details', () => {
  it.each([
    { hitCriticalOverride: true, breaksWeakness: false },
    { hitCriticalOverride: false, breaksWeakness: false },
    { hitCriticalOverride: null, breaksWeakness: true },
  ])('marks grouped hits only when a visible damage receipt has an override: %j', mark => {
    const first = damageEntry(1, 60);
    const entries = [
      { ...first, data: { ...first.data, isCritical: true, hitCriticalOverride: null } },
      { ...first, sequence: 2, targetId: 'other', data: { ...first.data, ...mark } },
    ];
    const marker = (targetId?: string) =>
      projectTimelineHitOccurrences(projectTimelineHitReceipts(entries), targetId).get(
        'cast:1',
      )?.[0];
    expect(marker()?.hasOverride).toBe(true);
    expect(marker('other')?.hasOverride).toBe(true);
    expect(marker('enemy')?.hasOverride).toBe(false);
  });

  it('同帧按完整身份首次出现的顺序绘制，组内保留先到的伤害及同次释放的附着', () => {
    const first = damageEntry(1, 60);
    const entries: CombatReceiptEntry[] = [
      {
        ...first,
        data: { ...baseDamage(), castId: 'cast:1', hitId: first.data!.hitId!, value: 5 },
      },
      damageEntry(2, 60, 'other'),
      {
        ...damageEntry(3, 60),
        targetId: 'second',
        producedBy: { kind: 'abilityEntity', instanceId: 7 },
      },
      inflictionEntry(4, 60),
      { ...inflictionEntry(5, 60), targetId: 'second' },
      damageEntry(6, 60, 'step:damage', 'cast:2'),
    ];
    const receipts = projectTimelineHitReceipts(entries);
    const all = projectTimelineHitOccurrences(receipts);
    const hits = all.get('cast:1')!;
    expect(hits.map(hit => [hit.stepKey, hit.stackIndex])).toEqual([
      ['other', 0],
      ['step:damage', 1],
    ]);
    expect(hits[1]!.entityInstanceId).toBe(7);
    expect(hits[1]!.label.damage.map(d => d.value)).toEqual([5, first.data!.value]);
    expect(hits.map(hit => hit.label.infliction.length)).toEqual([2, 2]);
    expect(all.get('cast:2')![0]!.label.infliction).toEqual([]);
    const filtered = projectTimelineHitOccurrences(receipts, 'enemy').get('cast:1')!;
    expect(filtered.map(hit => hit.stepKey)).toEqual(['other']);
    expect(filtered[0]!.label.infliction.map(x => x.targetId)).toEqual(['enemy']);
  });

  it('marks only the hit that actually received the common combo damage Buff', () => {
    const ownDamage: CombatReceiptEntry = {
      ...damageEntry(1, 60),
      appliedDamageModifiers: [
        {
          kind: 'damageScale',
          buffId: 'buff_common_affixes_skillimbue_atk',
          sourceId: 'track:0',
          side: 'attacker',
          zone: 'combo',
          addition: 0.3,
        },
      ],
    };
    const otherDamage = damageEntry(2, 60, 'step:damage', 'cast:2');

    expect(
      projectTimelineHitOccurrences(projectTimelineHitReceipts([ownDamage, otherDamage])).get(
        'cast:1',
      )?.[0],
    ).toMatchObject({ linkBuffed: true });
    expect(
      projectTimelineHitOccurrences(projectTimelineHitReceipts([ownDamage, otherDamage])).get(
        'cast:2',
      )?.[0],
    ).toMatchObject({ linkBuffed: false });
  });

  it('renders repeated executions separately and selects only the clicked frame', () => {
    const entries = [
      damageEntry(1, 60),
      damageEntry(2, 90),
      damageEntry(3, 90),
      inflictionEntry(4, 90),
      damageEntry(5, 90, 'step:damage', 'other'),
    ];
    const hitId = deriveHitId('cast:1', 'step:damage');
    const occurrences = projectTimelineHitOccurrences(projectTimelineHitReceipts(entries));
    expect(occurrences.get('cast:1')?.map(hit => [hit.frame, hit.label.damage.length])).toEqual([
      [60, 1],
      [90, 2],
    ]);
    expect(
      projectTimelineHitDetailEntries(projectTimelineHitReceipts(entries), 'cast:1', hitId, 90).map(
        entry => entry.sequence,
      ),
    ).toEqual([2, 3, 4]);
    expect(
      projectTimelineHitDetailEntries(projectTimelineHitReceipts(entries), 'cast:1', hitId, 89),
    ).toEqual([]);
    expect(
      projectTimelineHitDetailEntries(projectTimelineHitReceipts(entries), 'cast:1', hitId).map(
        entry => entry.sequence,
      ),
    ).toEqual([1]);
  });
  it('selects detail receipts by stable hit identity without requiring the operator source id', () => {
    const hitId = deriveHitId('cast:1', 'step:damage');
    const damage = {
      ...damageEntry(1, 60),
      sourceId: 'ability-entity:7',
      data: { ...damageEntry(1, 60).data, stepKey: 'ability-child:damage' },
    };
    const infliction = { ...inflictionEntry(2, 60), sourceId: 'ability-entity:7' };

    expect(
      projectTimelineHitDetailEntries(
        projectTimelineHitReceipts([
          damage,
          infliction,
          damageEntry(3, 90),
          damageEntry(4, 60, 'step:unknown'),
        ]),
        'cast:1',
        hitId,
      ).map(entry => entry.sequence),
    ).toEqual([1, 2]);
  });
});

it('选中敌人时仅聚合其命中，详情也不混入同帧其他敌人的伤害', () => {
  const entries: CombatReceiptEntry[] = ['enemy:a', 'enemy:b', 'enemy:b'].map(
    (targetId, index) => ({
      sequence: index + 1,
      frame: index === 2 ? 60 : 30,
      time: index === 2 ? 2 : 1,
      event: 'DamageApplied',
      sourceId: 'operator',
      targetId,
      data: { ...baseDamage(), castId: 'cast', hitId: 'hit', stepKey: 'hit' },
    }),
  );
  const projection = projectTimelineHitReceipts(entries);
  const selected = projectTimelineHitOccurrences(projection, 'enemy:a').get('cast')!;
  expect(selected).toHaveLength(1);
  expect(selected[0]!.frame).toBe(30);
  expect(selected[0]!.label.damage.map(hit => hit.targetId)).toEqual(['enemy:a']);
  expect(projectTimelineHitDetailEntries(projection, 'cast', 'hit', 30, 'enemy:a')).toEqual([
    entries[0],
  ]);
  expect(projectTimelineHitOccurrences(projection, 'enemy:absent').size).toBe(0);
  expect(
    projectTimelineHitOccurrences(projection, 'enemy:b')
      .get('cast')
      ?.map(hit => hit.label.damage[0]!.targetId),
  ).toEqual(['enemy:b', 'enemy:b']);
  expect(projectTimelineHitOccurrences(projection).get('cast')).toHaveLength(2);
  expect(projectTimelineHitOccurrences(projection, 'enemy:a').get('cast')).toEqual(selected);
});
