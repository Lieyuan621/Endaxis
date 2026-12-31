import { kay, tangtang } from '../../../data/operators/index';
import { capturePublishedEquipment } from './publishedBuffSource';
import { computed, effectScope, shallowRef } from 'vue';
import { expect, it, vi } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { CombatReceiptCollector } from '../../../core/combat/receipt/combatReceipt';
import type {
  PublishedScenarioSimulation,
  UseScenarioSimulationResult,
} from '../useScenarioSimulation';
import { TimelinePreview } from '../../../application/simulation/timelinePreview';
import { levelEnemies } from '../../../core/project/level';
import { projectTimelineEditor } from '../timelineEditorViewModel';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { usePublishedSimulationDisplay } from './usePublishedSimulationDisplay';
import { timelineReceiptGroups } from './timelineReceiptGroups';
import { createTimelineLabelLookup } from './timelineLabelLookup';

it('投影按原序复用同一份历史中的事实，发布新结果时保留旧视图', () => {
  const receipts = new CombatReceiptCollector();
  for (const event of [
    'SkillInputProcessed',
    'CombatConditionEvaluated',
    'BuffApplied',
    'DamageApplied',
    'ElementalInflictionApplied',
    'AbilityEntitySpawned',
    'AbilityEntityFinished',
    'TimeDilationStarted',
    'PoiseApplied',
    'EnemyHealthCleared',
    'SkillInputGroupBlocked',
  ])
    receipts.record({ event, frame: 1, time: 1 / 30 });
  const history = receipts.history.snapshot();
  const groups = timelineReceiptGroups(history);
  expect(timelineReceiptGroups(history)).toBe(groups);
  expect(groups.actions.map(e => e.sequence)).toEqual([0, 5, 10]);
  expect(groups.effects.map(e => e.sequence)).toEqual([2, 3, 4, 6]);
  expect(groups.operatorStates.map(e => e.sequence)).toEqual([2, 5, 6]);
  expect(groups.vitals.map(e => e.sequence)).toEqual([3, 8, 9]);
  expect(groups.inflictions[0]).toBe(groups.effects[2]);
  expect(groups.vitals[0]).toBe(history.get(3));
  expect(groups.timeDilation[0]).toBe(history.get(7));
  expect(history.get(1)?.event).toBe('CombatConditionEvaluated');
  receipts.record({ event: 'HealingApplied', frame: 2, time: 2 / 30 });
  expect(timelineReceiptGroups(receipts.history.snapshot()).vitals).toHaveLength(4);
  expect(groups.vitals).toHaveLength(3);
});

it('同一名称只解析一次，切换语言后按需刷新', () => {
  const locale = shallowRef('zh');
  const translate = vi.fn((key: string) => locale.value + '/' + key);
  const name = createTimelineLabelLookup(translate);
  const text = computed(() => [name('fire'), name('fire'), name('ice')]);
  expect(text.value).toEqual(['zh/fire', 'zh/fire', 'zh/ice']);
  expect(translate).toHaveBeenCalledTimes(2);
  locale.value = 'en';
  expect(text.value).toEqual(['en/fire', 'en/fire', 'en/ice']);
  expect(translate).toHaveBeenCalledTimes(4);
});

it('captures on publication, shares history and clears all display sources synchronously', () => {
  const published = shallowRef<PublishedScenarioSimulation | null>(null);
  const weapon = { slug: 'weapon', displayName: 'original' };
  const gear = { slug: 'gear', icon: 'endaxis:icons/icon_attack_sword' };
  const gearSet = { slug: 'set', icon: 'endaxis:icons/icon_attack_claym' };
  const getWeapons = vi.fn(() => [weapon]);
  const names = new Map([['buff', 'original-key']]);
  const getGears = vi.fn(() => [gear]);
  const equipment = computed(() =>
    capturePublishedEquipment({ getWeapons, getGears, getGearSets: () => [gearSet] }),
  );
  const index = { getOperator: () => null };
  const scenario = createEmptyScenario('test', 'test');
  const project = vi.fn(() => projectTimelineEditor(scenario, index).tracks);
  const scope = effectScope();
  const display = scope.run(() =>
    usePublishedSimulationDisplay(
      published,
      index,
      equipment,
      {
        buffNameKeys: () => names,
        skill: cast => (cast.source.kind === 'custom' ? cast.source.name : ''),
        operator: () => '',
      },
      { scenario: shallowRef(scenario), tracks: computed(project) },
    ),
  )!;
  try {
    const receiptHistory = new CombatReceiptCollector().history.snapshot();
    published.value = {
      scenario,
      run: { receiptHistory } as unknown as PublishedScenarioSimulation['run'],
    };
    expect(display.battleLogSnapshot.value?.history).toBe(receiptHistory);
    expect(display.publishedReceiptEntries.value).toBe(receiptHistory.toArray());
    weapon.displayName = 'edited';
    gear.icon = 'endaxis:icons/icon_attack_funnel';
    gearSet.icon = 'endaxis:icons/icon_attack_pistol';
    names.set('buff', 'new-name');
    expect(display.battleLogSnapshot.value?.buffDisplayNameKeys?.get('buff')).toBe('original-key');
    const { resolve, buffIcon, weapons } = display.publishedSources.value;
    expect(resolve({ sourceActionId: 'equipment:gearTrait:gear:trait' })).toMatchObject({
      iconPath: '/icons/icon_attack_sword.webp',
    });
    expect(buffIcon(resolve({ sourceActionId: 'equipment:gearSet:set:trait' }))).toBe(
      '/icons/icon_attack_claym.webp',
    );
    expect(weapons.get('weapon')).toMatchObject({ name: 'original' });
    expect(getWeapons).toHaveBeenCalledTimes(1);
    expect(getGears).toHaveBeenCalledTimes(1);
    expect(project).toHaveBeenCalledOnce();
    const older = createEmptyScenario('test', 'test');
    older.tracks[0] = createTestTrack('old-track', 'old-operator', {
      skillCasts: [
        {
          id: 'old',
          placement: { startFrame: 0 },
          source: { kind: 'custom', name: 'earlier skill', actionType: 'custom' },
        },
      ],
    });
    published.value = { scenario: older, run: published.value.run };
    expect(display.battleLogSnapshot.value?.resolveCastOwners()).toMatchObject([
      { castId: 'old', sourceId: 'old-track', label: 'earlier skill' },
    ]);
    published.value = null;
    expect(display.battleLogSnapshot.value).toBeNull();
    const empty = display.publishedSources.value;
    expect(empty.operators.size).toBe(0);
    expect(empty.weapons.size).toBe(0);
    expect(empty.resolve({ sourceActionId: 'equipment:gearTrait:gear:trait' })).toBeUndefined();
    expect(empty.buffIcon({ kind: 'gearSet', slug: 'set' })).toBeUndefined();
    expect(display.publishedReceiptEntries.value).toEqual([]);
  } finally {
    scope.stop();
  }
});

it('拖动预览同步更新附着转化与反应标记，不替换命中、诊断和日志的正式回执', () => {
  const scenario = createEmptyScenario('preview', 'preview');
  const targetId = levelEnemies(scenario.level)[0]!.id;
  const published = shallowRef<PublishedScenarioSimulation | null>(null);
  const dragPreview = shallowRef<UseScenarioSimulationResult['dragPreview']['value']>(null);
  const scope = effectScope();
  const display = scope.run(() =>
    usePublishedSimulationDisplay(
      published,
      { getOperator: () => null },
      shallowRef(
        capturePublishedEquipment({
          getWeapons: () => [],
          getGears: () => [],
          getGearSets: () => [],
        }),
      ),
      { skill: () => '', operator: () => '' },
      { scenario: shallowRef(scenario), tracks: shallowRef([]), dragPreview },
    ),
  )!;
  try {
    published.value = {
      scenario,
      run: {
        frame: 30,
        receiptHistory: new CombatReceiptCollector().history.snapshot(),
      } as PublishedScenarioSimulation['run'],
    };
    const original = display.timelineStatus.value;
    const hits = display.hitReceipts.value;
    const log = display.battleLogSnapshot.value;
    const history = new TimelinePreview(
      {
        length: 2,
        prefix: 0,
        frame: 30,
        rows: [
          {
            sequence: 0,
            targetId,
            frame: 7,
            time: 7 / 30,
            event: 'ElementalAttachmentConverted',
            data: {
              consumedBuffId: 'first',
              consumedInstanceId: 1,
              outputBuffId: 'second',
              outputInstanceId: 2,
            },
          },
          {
            sequence: 1,
            targetId,
            frame: 9,
            time: 9 / 30,
            event: 'ElementalInflictionApplied',
            data: { requestedElement: 'electric', outcomeKind: 'compoundStatus' },
          },
        ],
      },
      {
        release: vi.fn(),
        totals: vi.fn(),
        damage: vi.fn(),
        originGraph: vi.fn(),
        history: vi.fn(),
      },
    );
    dragPreview.value = { ...history, ...history.prepareDisplay() };
    expect(display.timelineStatus.value.effects.enemies.get(targetId)).toMatchObject({
      attachmentConversions: [{ frame: 7, outputInstanceId: 2 }],
      markers: [{ kind: 'attachmentTrigger', frame: 9, element: 'electric' }],
    });
    expect(display.hitReceipts.value).toBe(hits);
    expect(display.battleLogSnapshot.value).toBe(log);
    expect(display.publishedOrigins.value).toBe(original.origins);
    dragPreview.value = null;
    expect(display.timelineStatus.value).toBe(original);
  } finally {
    scope.stop();
  }
});

it('回执发布后替换干员定义不会改变旧掉落物分组或实体伤害归属', () => {
  const scenario = createEmptyScenario('test', 'test');
  scenario.tracks[0] = createTestTrack('t1', kay.slug);
  scenario.tracks[1] = createTestTrack('t2', tangtang.slug);
  const published = shallowRef<PublishedScenarioSimulation | null>(null);
  const getOperator = vi.fn((slug: string) =>
    slug === kay.slug ? kay : slug === tangtang.slug ? tangtang : null,
  );
  const scope = effectScope();
  const tracks = projectTimelineEditor(scenario, { getOperator }).tracks;
  const display = scope.run(() =>
    usePublishedSimulationDisplay(
      published,
      { getOperator },
      shallowRef(
        capturePublishedEquipment({
          getWeapons: () => [],
          getGears: () => [],
          getGearSets: () => [],
        }),
      ),
      { skill: () => '', operator: () => '' },
      { scenario: shallowRef(scenario), tracks: shallowRef(tracks) },
    ),
  )!;
  try {
    published.value = {
      scenario,
      run: {
        receiptHistory: new CombatReceiptCollector().history.snapshot(),
      } as unknown as PublishedScenarioSimulation['run'],
    };
    getOperator.mockReturnValue(null);
    const { passives, damageBuffs, entityNames } = display.operatorStatuses.value;
    expect(
      passives
        .filter(p => p.operatorId === 't1' && p.groupedEntityIds)
        .map(p => p.groupedEntityIds),
    ).toEqual(Object.values(kay.timelineInteractions!).map(rule => rule.entityIds));
    expect(passives).toContainEqual({ operatorId: 't1', definition: kay.passiveUi });
    const [tornado] = [...damageBuffs.keys()];
    expect(damageBuffs.get(tornado!)).toBe('buff_chr_0027_tangtang_ultskill_debuff');
    expect(entityNames.get(tornado!)).toBe('effects.name.oldenStare');
    expect(
      passives.some(
        p => p.definition.kind === 'abilityEntityCount' && p.definition.abilityEntityId === tornado,
      ),
    ).toBe(false);
    published.value = null;
    expect(display.operatorStatuses.value.passives).toEqual([]);
    expect(display.operatorStatuses.value.damageBuffs.size).toBe(0);
  } finally {
    scope.stop();
  }
});

it('编辑器在两次发布间更换同一技能块的定义，强化与冻屏仍按回执对应的定义投影', () => {
  const scenario = createEmptyScenario('test', 'test');
  scenario.tracks[0] = createTestTrack('t1', kay.slug, {
    skillCasts: [
      {
        id: 's1',
        placement: { startFrame: 0 },
        source: { kind: 'custom', name: 'test', actionType: 'custom' },
      },
    ],
  });
  const index = { getOperator: () => kay };
  const initial = projectTimelineEditor(scenario, index).tracks;
  const tracks = shallowRef<readonly (typeof initial)[number][]>(
    initial.map(track => ({
      ...track,
      skillCasts: track.skillCasts.map(cast => ({
        ...cast,
        operationType: 'ultimate' as const,
        enhancementStateBuffId: 'boost',
      })),
    })),
  );
  const history = new CombatReceiptCollector();
  history.record({
    frame: 1,
    time: 1 / 30,
    event: 'BuffApplied',
    targetId: 't1',
    data: { buffId: 'boost', instanceId: 1, sourceActionId: 's1' },
  });
  history.record({
    frame: 2,
    time: 2 / 30,
    event: 'TimeDilationStarted',
    data: { kind: 'global', sourceCastId: 's1', instanceId: 2, curveKey: 'Other' },
  });
  const run = {
    frame: 30,
    receiptHistory: history.history.snapshot(),
  } as unknown as PublishedScenarioSimulation['run'];
  const published = shallowRef<PublishedScenarioSimulation | null>({ scenario, run });
  const scope = effectScope();
  const display = scope.run(() =>
    usePublishedSimulationDisplay(
      published,
      index,
      shallowRef(
        capturePublishedEquipment({
          getWeapons: () => [],
          getGears: () => [],
          getGearSets: () => [],
        }),
      ),
      { skill: () => '', operator: () => '' },
      { scenario: shallowRef(scenario), tracks },
    ),
  )!;
  try {
    // 仅帧位变化时，沿用编辑器已经解析的技能定义。
    const moved: typeof scenario = { ...scenario, tracks: [...scenario.tracks] };
    const track = scenario.tracks[0]!;
    moved.tracks[0] = {
      ...track,
      skillCasts: [{ ...track.skillCasts[0]!, placement: { startFrame: 1 } }],
    };
    published.value = { scenario: moved, run };
    tracks.value = initial;
    expect(display.enhancementsByCast.value.get('s1')).toMatchObject([
      { startFrame: 1, endFrame: 30 },
    ]);
    expect(display.publishedTimeDilationBands.value).toMatchObject([
      { sourceCastId: 's1', startFrame: 2, endFrame: 30 },
    ]);
    published.value = { scenario, run };
    expect(display.enhancementsByCast.value.size).toBe(0);
    expect(display.publishedTimeDilationBands.value).toEqual([]);
  } finally {
    scope.stop();
  }
});
