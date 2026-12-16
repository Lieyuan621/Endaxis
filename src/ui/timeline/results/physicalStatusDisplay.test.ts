import { expect, it, vi } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { isPhysicalStatusRowBuff } from '../../../core/projection/enemyStatusVisibility';
import { projectPhysicalStatusDisplay } from './physicalStatusDisplay';
import { layoutEnemyStatusRows } from './enemyStatusRows';
import { projectTimelineEffects } from '../../../core/projection/enemyEffectViz';
import { layoutEnemyEffects } from './enemyDamageHitLayout';

const guardId = 'buff_physical_no_guard';

it('子目录部署保留物理异常资源引用，仅在显示时解析 URL', async () => {
  vi.stubEnv('BASE_URL', '/Endaxis/');
  vi.resetModules();
  try {
    const { projectPhysicalStatusDisplay: project } = await import('./physicalStatusDisplay');
    const { resolveImage } = await import('../../imageResources');
    const [display] = project(
      [applied(1, 40, 'buff_physical_crushed', 1, 1, { physicalInflictionType: 'crush' })],
      100,
      () => 0,
    );
    expect(display?.icon).toBe('endaxis:icons/icon_term_ba_crush');
    expect(resolveImage(display?.icon)).toBe('/Endaxis/icons/icon_term_ba_crush.webp');
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it('only admits the four physical abnormalities and guard to the physical row', () => {
  for (const buffId of [
    'buff_physical_airborne',
    'buff_physical_knockdown',
    'buff_physical_crushed',
    'buff_physical_do_fracture',
    guardId,
  ]) {
    expect(isPhysicalStatusRowBuff({ buffId })).toBe(true);
  }
  const other = {
    buffId: 'unrelated',
    abnormalColorType: 'Physical',
    showInHeadBarAttached: true,
    targetId: 'enemy',
    instanceId: 1,
    enabled: true,
    enhanceCount: 1,
    layers: 1,
    startFrame: 0,
    endFrame: 100,
    placement: 'upper' as const,
  };
  expect(isPhysicalStatusRowBuff(other)).toBe(false);
  expect(layoutEnemyStatusRows([other], [], new Set()).lanes.get(other)).toBe(3);
});

function receipt(
  sequence: number,
  frame: number,
  event: string,
  buffId: string,
  instanceId: number,
  data: CombatReceiptEntry['data'] = {},
  options: Pick<CombatReceiptEntry, 'sourceId' | 'targetId' | 'producedBy'> = {},
): CombatReceiptEntry {
  return {
    sequence,
    frame,
    time: frame / 30,
    event,
    sourceId: options.sourceId ?? 'operator',
    targetId: options.targetId ?? 'enemy',
    ...(options.producedBy === undefined ? {} : { producedBy: options.producedBy }),
    data: { buffId, instanceId, ...data },
  };
}

function applied(
  sequence: number,
  frame: number,
  buffId: string,
  instanceId: number,
  layers: number,
  data: CombatReceiptEntry['data'] = {},
  options: Pick<CombatReceiptEntry, 'sourceId' | 'targetId' | 'producedBy'> = {},
): CombatReceiptEntry {
  return receipt(
    sequence,
    frame,
    'BuffApplied',
    buffId,
    instanceId,
    {
      layers,
      enabled: true,
      visible: true,
      abnormalColorType: 'Physical',
      ...(buffId === guardId ? { icon: 'endaxis:icons/icon_shadow_attribute_penetrate' } : {}),
      ...data,
    },
    options,
  );
}

it.each(['airborne', 'knockDown', 'crush', 'fracture'])(
  'shows vulnerability 1 without a duration bar when %s only seeds guard',
  physicalInflictionType => {
    const [display] = projectPhysicalStatusDisplay(
      [applied(1, 10, guardId, 1, 1, { physicalInflictionType })],
      100,
      () => 0,
    );
    expect(display).toMatchObject({
      buffId: guardId,
      layers: 1,
      startFrame: 10,
      durationEndFrame: 10,
      icon: 'endaxis:icons/icon_shadow_attribute_penetrate',
    });
    expect(display!.windows).toHaveLength(1);
  },
);

it('shows the consumed guard count on a crush marker and does not draw a crush duration bar', () => {
  const entries = [
    applied(1, 0, guardId, 1, 2),
    receipt(2, 40, 'BuffFinished', guardId, 1, { layers: 2, reason: 'early' }),
    receipt(3, 40, 'BuffConsumed', guardId, 1, { layers: 2, castId: 'cast:crush' }),
    applied(
      4,
      40,
      'buff_physical_crushed',
      2,
      1,
      { physicalInflictionType: 'crush', castId: 'cast:crush' },
      { sourceId: 'operator' },
    ),
  ];
  const [display] = projectPhysicalStatusDisplay(entries, 100, () => 0);
  expect(display).toMatchObject({
    buffId: 'buff_physical_crushed',
    layers: 2,
    startFrame: 40,
    durationEndFrame: 40,
    icon: 'endaxis:icons/icon_term_ba_crush',
  });
});

it('shows the consumed guard count and real debuff duration for fracture', () => {
  const entries = [
    applied(1, 0, guardId, 1, 2),
    receipt(2, 40, 'BuffFinished', guardId, 1, { layers: 2, reason: 'early' }),
    receipt(3, 40, 'BuffConsumed', guardId, 1, { layers: 2, castId: 'cast:fracture' }),
    applied(
      4,
      40,
      'buff_physical_do_fracture',
      2,
      1,
      { physicalInflictionType: 'fracture', castId: 'cast:fracture' },
      { sourceId: 'operator' },
    ),
    receipt(5, 80, 'BuffFinished', 'buff_physical_do_fracture', 2, {
      layers: 1,
      reason: 'lifetime',
    }),
  ];
  const [display] = projectPhysicalStatusDisplay(entries, 100, () => 0);
  expect(display).toMatchObject({
    buffId: 'buff_physical_do_fracture',
    layers: 2,
    startFrame: 40,
    durationEndFrame: 80,
    icon: 'endaxis:icons/icon_term_ba_fracture',
  });
});

it('uses the updated guard count and real control duration for airborne', () => {
  const entries = [
    applied(1, 0, guardId, 1, 1),
    receipt(
      2,
      20,
      'BuffStackChanged',
      guardId,
      1,
      { previousLayers: 1, layers: 2, delta: 1 },
      { producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 2 } },
    ),
    applied(3, 20, 'buff_physical_airborne', 2, 1, {
      physicalInflictionType: 'airborne',
    }),
    receipt(4, 50, 'BuffFinished', 'buff_physical_airborne', 2, {
      layers: 1,
      reason: 'lifetime',
    }),
  ];
  const [display] = projectPhysicalStatusDisplay(entries, 100, () => 0);
  expect(display).toMatchObject({
    buffId: 'buff_physical_airborne',
    layers: 2,
    startFrame: 20,
    durationEndFrame: 50,
    icon: 'endaxis:icons/icon_term_ba_airborne',
  });
  expect(display!.windows.map(buff => buff.buffId)).toContain('buff_physical_airborne');

  const hit: CombatReceiptEntry = {
    sequence: 5,
    frame: 25,
    time: 25 / 30,
    event: 'DamageApplied',
    targetId: 'enemy',
    data: {
      buffId: 'buff_physical_airborne',
      buffInstanceId: 2,
      buffOwnerId: 'enemy',
      value: 120,
    },
  };
  const effects = projectTimelineEffects([...entries, hit], 100, { physicalStatuses: [display!] });
  expect(
    layoutEnemyEffects(effects.enemies.get(undefined)!, [display!], new Set()).damageHits,
  ).toEqual([{ group: [hit], row: 0, standalone: false }]);
});

it.each([
  ['buff_physical_airborne', 'airborne'],
  ['buff_physical_knockdown', 'knockDown'],
] as const)(
  'shows the final same-frame guard count after %s, without borrowing a later frame',
  (buffId, physicalInflictionType) => {
    const entries = [
      applied(1, 0, guardId, 1, 3),
      applied(2, 20, buffId, 2, 1, { physicalInflictionType }),
      // Rossi's follow-up uses a separate plain applyBuff after the physical input.
      applied(3, 20, guardId, 1, 4),
      applied(4, 21, guardId, 1, 1, {}, { targetId: 'other-enemy' }),
      receipt(5, 110, 'BuffFinished', buffId, 2, { layers: 1, reason: 'lifetime' }),
    ];
    const [display] = projectPhysicalStatusDisplay(entries, 120, () => 0);
    expect(display).toMatchObject({ buffId, layers: 4, startFrame: 20 });

    const laterOnly = [entries[0]!, entries[1]!, applied(3, 21, guardId, 1, 4)];
    expect(projectPhysicalStatusDisplay(laterOnly, 120, () => 0)[0]!.layers).toBe(3);

    const otherTargetOnly = [
      entries[0]!,
      entries[1]!,
      applied(3, 20, guardId, 1, 4, {}, { targetId: 'other-enemy' }),
    ];
    expect(projectPhysicalStatusDisplay(otherTargetOnly, 120, () => 0)[0]!.layers).toBe(3);
  },
);

it('keeps a consumed crush count when guard is re-added after it in the same frame', () => {
  const entries = [
    applied(1, 0, guardId, 1, 4),
    receipt(2, 20, 'BuffFinished', guardId, 1, { layers: 4, reason: 'early' }),
    receipt(3, 20, 'BuffConsumed', guardId, 1, { layers: 4 }),
    applied(4, 20, 'buff_physical_crushed', 2, 1, { physicalInflictionType: 'crush' }),
    applied(5, 20, guardId, 3, 1),
  ];
  const [display] = projectPhysicalStatusDisplay(entries, 100, () => 0);
  expect(display).toMatchObject({ buffId: 'buff_physical_crushed', layers: 4 });
});

it('does not use an earlier same-frame guard peak after those stacks are consumed', () => {
  const entries = [
    applied(1, 20, guardId, 1, 4),
    receipt(2, 20, 'BuffFinished', guardId, 1, { layers: 4, reason: 'early' }),
    applied(3, 20, guardId, 2, 1),
    applied(4, 20, 'buff_physical_airborne', 3, 1, { physicalInflictionType: 'airborne' }),
  ];
  const display = projectPhysicalStatusDisplay(entries, 100, () => 0).find(
    segment => segment.buffId === 'buff_physical_airborne',
  );
  expect(display?.layers).toBe(1);
});

it.each([
  ['buff_physical_airborne', 'airborne'],
  ['buff_physical_knockdown', 'knockDown'],
] as const)(
  'suppresses the %s control duration when enemy super armor reaches Main threshold',
  (buffId, physicalInflictionType) => {
    const entries = [
      applied(1, 0, guardId, 1, 1),
      receipt(
        2,
        20,
        'BuffStackChanged',
        guardId,
        1,
        { previousLayers: 1, layers: 2, delta: 1 },
        { producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 2 } },
      ),
      applied(3, 20, buffId, 2, 1, { physicalInflictionType }),
      receipt(4, 110, 'BuffFinished', buffId, 2, { layers: 1, reason: 'lifetime' }),
    ];

    const both = [
      ...entries,
      ...entries.map(entry => ({
        ...entry,
        targetId: 'armored',
        sequence: entry.sequence + entries.length,
      })),
    ];
    const [controllable, armored] = projectPhysicalStatusDisplay(both, 120, id =>
      id === 'armored' ? 30 : 20,
    );

    expect(controllable).toMatchObject({ buffId, startFrame: 20, durationEndFrame: 110 });
    expect(armored).toMatchObject({ buffId, startFrame: 20, durationEndFrame: 20 });
  },
);

it('同名敌人同帧受击时按实例分别取破防层数和霸体，切换轨道顺序不影响详情', () => {
  const enemies = [
    { id: 'enemy:a', name: '蚀影噪雷', armor: 29 },
    { id: 'enemy:b', name: '蚀影噪雷', armor: 30 },
  ];
  const entries = enemies.flatMap(({ id: targetId }, i) => [
    applied(1 + i, 0, guardId, 1, 1 + i, {}, { targetId }),
    applied(
      3 + i,
      20,
      'buff_physical_airborne',
      2,
      1,
      { physicalInflictionType: 'airborne' },
      { targetId },
    ),
    receipt(
      5 + i,
      20,
      'BuffStackChanged',
      guardId,
      1,
      { layers: 3 + i, delta: 2 },
      {
        targetId,
        producedBy: { kind: 'buff', ownerId: targetId, instanceId: 2 },
      },
    ),
    receipt(
      7 + i,
      60,
      'BuffFinished',
      'buff_physical_airborne',
      2,
      { reason: 'lifetime' },
      { targetId },
    ),
  ]);
  for (const order of [enemies, [...enemies].reverse()]) {
    const armor = new Map(order.map(enemy => [enemy.id, enemy.armor]));
    const display = projectPhysicalStatusDisplay(entries, 100, id => armor.get(id));
    const byTarget = (id: string) => display.filter(segment => segment.targetId === id);
    expect(byTarget('enemy:a')).toMatchObject([{ layers: 3, durationEndFrame: 60 }]);
    expect(byTarget('enemy:b')).toMatchObject([{ layers: 4, durationEndFrame: 20 }]);
    for (const enemy of enemies) {
      const detail = projectPhysicalStatusDisplay(entries, 100, () => enemy.armor);
      expect(byTarget(enemy.id)).toEqual(detail.filter(segment => segment.targetId === enemy.id));
      expect(byTarget(enemy.id)[0]!.windows.every(segment => segment.targetId === enemy.id)).toBe(
        true,
      );
    }
  }
  expect(
    projectPhysicalStatusDisplay(entries, 100, id => (id === 'enemy:a' ? 29 : undefined)).map(
      segment => segment.targetId,
    ),
  ).toEqual(['enemy:a']);
});

it('keeps physical markers on one row and selects the Main priority at the same frame', () => {
  const entries = [
    applied(1, 10, guardId, 1, 1, { physicalInflictionType: 'crush' }),
    applied(2, 10, 'buff_physical_airborne', 2, 1, { physicalInflictionType: 'airborne' }),
    applied(3, 10, 'buff_physical_do_fracture', 3, 1, {
      physicalInflictionType: 'fracture',
    }),
  ];
  const displays = projectPhysicalStatusDisplay(entries, 100, () => 0);
  const rows = layoutEnemyStatusRows(displays, [], new Set());
  expect([...rows.lanes.values()]).toEqual([0, 0, 0]);
  expect([...rows.hiddenIcons].map(display => display.buffId)).toEqual([
    guardId,
    'buff_physical_airborne',
  ]);
});

it.each([
  ['crush', 'buff_physical_crushed', 'buff_physical_do_crushed'],
  ['fracture', 'buff_physical_fracture', 'buff_physical_do_fracture'],
] as const)(
  'routes %s child damage to the physical row through its creation parent',
  (type, parentId, childId) => {
    const entries = [
      applied(1, 0, guardId, 1, 2),
      receipt(2, 40, 'BuffConsumed', guardId, 1, { layers: 2 }),
      applied(
        4,
        40,
        childId,
        3,
        1,
        {},
        {
          producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 2 },
        },
      ),
      // Native Start executes children before the parent birth receipt.
      applied(5, 40, parentId, 2, 1, { physicalInflictionType: type }),
    ];
    const damage: CombatReceiptEntry = {
      sequence: 3,
      frame: 40,
      time: 40 / 30,
      event: 'DamageApplied',
      targetId: 'enemy',
      producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 3 },
      data: { buffId: childId, buffOwnerId: 'enemy', buffInstanceId: 3, value: 100 },
    };
    entries.push(
      {
        ...receipt(6, 40, 'BuffCreated', parentId, 2),
        subject: { kind: 'buff', ownerId: 'enemy', instanceId: 2 },
      },
      {
        ...receipt(7, 40, 'BuffCreated', childId, 3),
        subject: { kind: 'buff', ownerId: 'enemy', instanceId: 3 },
        producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 2 },
      },
    );
    entries.push(damage);
    const displays = projectPhysicalStatusDisplay(entries, 100, () => 0);
    const physical = displays.find(display => display.startFrame === 40)!;
    expect(physical).toBeDefined();
    expect(physical.icon).toBe('endaxis:icons/icon_term_ba_' + type);
    const effects = projectTimelineEffects(entries, 100, { physicalStatuses: displays });
    const positions = layoutEnemyEffects(
      effects.enemies.get(undefined)!,
      displays,
      new Set(),
    ).damageHits;
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ row: 0, standalone: false });
    expect(positions[0]!.group).toEqual([damage]);
  },
);

it('物理异常附带的破防先写入回执时仍只显示一次异常', () => {
  const entries = [
    applied(
      1,
      20,
      guardId,
      1,
      2,
      {},
      { producedBy: { kind: 'buff', ownerId: 'enemy', instanceId: 2 } },
    ),
    applied(2, 20, 'buff_physical_airborne', 2, 1, { physicalInflictionType: 'airborne' }),
  ];
  const segments = projectPhysicalStatusDisplay(entries, 100, () => 0);
  expect(segments).toMatchObject([{ buffId: 'buff_physical_airborne', layers: 2 }]);
});

it.each([
  { kind: 'action', ownerId: 'operator', actionId: 'cast:enhanced' },
  { kind: 'abilityEntity', instanceId: 2 },
  { kind: 'buff', ownerId: 'enemy', instanceId: 2 },
] as const)(
  'shows guard directly reapplied by $kind without a physical infliction type',
  producer => {
    const entries = [
      applied(1, 10, guardId, 37, 3),
      applied(2, 20, guardId, 37, 4, {}, { producedBy: producer }),
    ];
    expect(projectPhysicalStatusDisplay(entries, 100, () => 0)).toEqual([
      expect.objectContaining({ buffId: guardId, startFrame: 20, durationEndFrame: 20, layers: 4 }),
    ]);
  },
);
