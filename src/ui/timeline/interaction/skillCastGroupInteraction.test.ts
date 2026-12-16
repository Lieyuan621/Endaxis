import { trackSkillCastChains } from '../../../core/project/skillCastPlacement';
import { describe, expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import type { SkillCastDocument } from '../../../core/project/schema';
import {
  findSkillCastGroupInsertion,
  matchPublishedSkillCasts,
  projectMovingSkillCastStartFrames,
  resolveSkillCastGroupSelection,
} from './skillCastGroupInteraction';
import { layoutTimelineHits } from '../results/timelineHitLayout';
import { createSkillCastGroup } from './timelineDocumentCommands';
import { collectTimelineItems, planTimelineItemMove, timelineItemKey } from './timelineItems';

function cast(id: string, placement: SkillCastDocument['placement']): SkillCastDocument {
  return {
    id,
    placement,
    source: { kind: 'operatorSkill', skillGroupKey: 'attack', skillKey: 'a1' },
  };
}

function fixture(casts: SkillCastDocument[]) {
  const scenario = createEmptyScenario('groups', 'groups');
  scenario.tracks[0] = {
    id: 'track',
    operator: null,
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy: 0 },
    skillCasts: casts,
  };
  return scenario;
}

describe('连续组选择与移动', () => {
  it('插入使用组内顺序，拒绝组外、锁定、历史及组成员', () => {
    const value = fixture([
      cast('a', { startFrame: 10 }),
      cast('b', { afterCastId: 'a' }),
      cast('c', { afterCastId: 'b' }),
      cast('insert', { startFrame: 25 }),
    ]);
    const frames = new Map([
      ['a', 10],
      ['b', 40],
      ['c', 90],
      ['insert', 100], // 上一次模拟仍停在组外，刚刚松手的位置是 25。
    ]);
    expect(findSkillCastGroupInsertion(value, 'insert', frames)).toBe('b');
    expect(findSkillCastGroupInsertion(value, 'b', frames)).toBeUndefined();
    const item = value.tracks[0]!.skillCasts[3]!;
    item.placement = { startFrame: 100 };
    frames.set('insert', 25);
    expect(findSkillCastGroupInsertion(value, 'insert', frames)).toBeUndefined();
    item.placement = { startFrame: 25 };
    value.tracks[0]!.skillCasts[2]!.presentation = { locked: true };
    expect(findSkillCastGroupInsertion(value, 'insert', frames)).toBeUndefined();
  });
  const starts = new Map([
    ['a', 10],
    ['b', 40],
    ['c', 90],
  ]);

  it('允许原有空隙，但不能跨过未选择的技能', () => {
    const scenario = fixture([
      cast('c', { startFrame: 90 }),
      cast('a', { startFrame: 10 }),
      cast('b', { startFrame: 40 }),
    ]);
    expect(resolveSkillCastGroupSelection(scenario, new Set(['b', 'a']), starts)).toEqual({
      ok: true,
      castIds: new Set(['a', 'b']),
      alreadyGrouped: false,
    });
    expect(resolveSkillCastGroupSelection(scenario, new Set(['a', 'c']), starts)).toEqual({
      ok: false,
      reason: 'nonAdjacent',
    });
  });

  it('没有模拟结果时沿用独立块起点，已有链缺少成员起点时不猜顺序', () => {
    const input = fixture([
      cast('b', { startFrame: 60 }),
      cast('a', { startFrame: 10 }),
      cast('c', { startFrame: 80 }),
    ]);
    const ids = new Set(['a', 'b']);
    const grouped = createSkillCastGroup(input, ids, new Map());
    expect(grouped.tracks[0]!.skillCasts[0]!.placement).toEqual({ afterCastId: 'a' });
    const all = new Set([...ids, 'c']);
    for (const starts of [
      new Map<string, number>(),
      new Map([['b', 5]]),
      new Map([['b', Number.NaN]]),
    ]) {
      expect(resolveSkillCastGroupSelection(grouped, all, starts)).toEqual({
        ok: false,
        reason: 'actualStartUnavailable',
      });
      expect(createSkillCastGroup(grouped, all, starts)).toBe(grouped);
    }
  });

  it('拒绝单项、混合轨道、未知身份和锁定成员', () => {
    const scenario = fixture([cast('a', { startFrame: 10 }), cast('b', { startFrame: 40 })]);
    expect(resolveSkillCastGroupSelection(scenario, new Set(['a']), starts)).toEqual({
      ok: false,
      reason: 'count',
    });
    expect(resolveSkillCastGroupSelection(scenario, new Set(['a', 'missing']), starts)).toEqual({
      ok: false,
      reason: 'mixed',
    });
    scenario.tracks[1] = {
      ...scenario.tracks[0]!,
      id: 'other',
      skillCasts: [cast('c', { startFrame: 90 })],
    };
    expect(resolveSkillCastGroupSelection(scenario, new Set(['a', 'c']), starts)).toEqual({
      ok: false,
      reason: 'mixed',
    });
    scenario.tracks[0]!.skillCasts[1]!.presentation = { locked: true };
    expect(resolveSkillCastGroupSelection(scenario, new Set(['a', 'b']), starts)).toEqual({
      ok: false,
      reason: 'locked',
    });
  });

  it('只允许完整旧组参与合并，并和命令保持禁用同帧成员的顺序', () => {
    const scenario = fixture([
      cast('c', { startFrame: 90 }),
      cast('b', { afterCastId: 'a' }),
      cast('a', { startFrame: 10 }),
    ]);
    scenario.tracks[0]!.skillCasts[2]!.presentation = { disabled: true };
    const sameFrame = new Map([
      ['a', 10],
      ['b', 10],
      ['c', 90],
    ]);
    expect(resolveSkillCastGroupSelection(scenario, new Set(['b', 'c']), sameFrame)).toEqual({
      ok: false,
      reason: 'partialGroup',
    });
    expect(resolveSkillCastGroupSelection(scenario, new Set(['a', 'b']), sameFrame)).toEqual({
      ok: true,
      castIds: new Set(['a', 'b']),
      alreadyGrouped: true,
    });
    const selection = resolveSkillCastGroupSelection(scenario, new Set(['c', 'b', 'a']), sameFrame);
    expect(selection.ok).toBe(true);
    if (!selection.ok) throw new Error('expected valid selection');
    const result = createSkillCastGroup(scenario, selection.castIds, sameFrame);
    expect(result.tracks[0]!.skillCasts.map(value => [value.id, value.placement])).toEqual([
      ['c', { afterCastId: 'b' }],
      ['b', { afterCastId: 'a' }],
      ['a', { startFrame: 10 }],
    ]);
  });

  it('等待模拟时整组同移，新回执到达后立即采用改变的间距', () => {
    const base = new Map([
      ['a', 10],
      ['b', 40],
      ['other', 70],
    ]);
    const scenario = fixture([
      cast('a', { startFrame: 10 }),
      cast('b', { afterCastId: 'a' }),
      cast('other', { startFrame: 60 }),
    ]);
    const items = collectTimelineItems(scenario, base);
    const selected = new Set(['b', 'other'].map(id => timelineItemKey({ kind: 'skill', id })));
    const move = { plan: planTimelineItemMove(items, selected)!, delta: 10 };
    expect(projectMovingSkillCastStartFrames(base, move)).toEqual(
      new Map([
        ['a', 20],
        ['b', 50],
        ['other', 70],
      ]),
    );
    // 新模拟中时间膨胀让后项延至75帧，不能继续使用旧的30帧间距。
    const fresh = new Map([
      ['a', 20],
      ['b', 75],
      ['other', 70],
    ]);
    expect(projectMovingSkillCastStartFrames(fresh, move)).toEqual(fresh);
    expect(projectMovingSkillCastStartFrames(fresh, { ...move, delta: 12 })).toEqual(
      new Map([
        ['a', 22],
        ['b', 77],
        ['other', 72],
      ]),
    );
    expect(base.get('b')).toBe(40);
  });
});

describe('连续组执行事实', () => {
  it('旧固定排列的回执不能作为新连续组事实，移动同一组仍可使用上次完整结果', () => {
    const fixed = fixture([
      cast('a', { startFrame: 10 }),
      cast('b', { startFrame: 40 }),
      cast('c', { startFrame: 90 }),
    ]);
    const grouped = structuredClone(fixed);
    grouped.tracks[0]!.skillCasts[1]!.placement = { afterCastId: 'a' };
    expect(
      matchPublishedSkillCasts(grouped.tracks.map(trackSkillCastChains), fixed.tracks).ids,
    ).toEqual(new Set(['c']));
    expect(
      matchPublishedSkillCasts(fixed.tracks.map(trackSkillCastChains), grouped.tracks).ids,
    ).toEqual(new Set(['c']));
    const moved = structuredClone(grouped);
    moved.tracks[0]!.skillCasts[0]!.placement = { startFrame: 20 };
    const match = matchPublishedSkillCasts(moved.tracks.map(trackSkillCastChains), grouped.tracks);
    expect(match.ids).toEqual(new Set(['a', 'b', 'c']));
    expect(match.placementOffsets).toEqual(
      new Map([
        ['a', 10],
        ['b', 10],
      ]),
    );
    expect(
      matchPublishedSkillCasts(grouped.tracks.map(trackSkillCastChains), moved.tracks)
        .placementOffsets,
    ).toEqual(
      new Map([
        ['a', -10],
        ['b', -10],
      ]),
    );
    expect(
      matchPublishedSkillCasts(grouped.tracks.map(trackSkillCastChains), undefined).ids.size,
    ).toBe(0);
  });

  it('成员顺序改变也失效，不靠组首ID或成员数量认作同组', () => {
    const before = fixture([
      cast('a', { startFrame: 10 }),
      cast('b', { afterCastId: 'a' }),
      cast('c', { afterCastId: 'b' }),
    ]);
    const after = fixture([
      cast('a', { startFrame: 10 }),
      cast('b', { afterCastId: 'c' }),
      cast('c', { afterCastId: 'a' }),
    ]);
    expect(
      matchPublishedSkillCasts(after.tracks.map(trackSkillCastChains), before.tracks).ids.size,
    ).toBe(0);
  });

  it('建组后不把旧B@100的命中110帧投影到预计B@30，并保留未改组的事实', () => {
    const previous = fixture([
      cast('a', { startFrame: 0 }),
      cast('b', { startFrame: 100 }),
      cast('c', { startFrame: 200 }),
    ]);
    const current = structuredClone(previous);
    current.tracks[0]!.skillCasts[1]!.placement = { afterCastId: 'a' };
    const hit = (id: string, frame: number) => ({
      hitId: 'hit-' + id,
      stepKey: id,
      frame,
      triggered: true,
      stackIndex: 0,
      linkBuffed: false,
      hasOverride: false,
      label: { damage: [], infliction: [] },
    });
    function layout(published: typeof current, frameB: number) {
      const { ids } = matchPublishedSkillCasts(
        current.tracks.map(trackSkillCastChains),
        published.tracks,
      );
      const { forCast } = layoutTimelineHits(
        new Map([
          ['b', [hit('b', frameB)]],
          ['c', [hit('c', 205)]],
        ]),
        ids,
        new Map(),
        new Map(),
        {},
        () => '',
      );
      return ['b', 'c'].map(id => forCast({ id, hitMarkers: [] })?.hits);
    }
    expect(layout(previous, 110)).toEqual([undefined, [hit('c', 205)]]);
    expect(layout(current, 40)).toEqual([[hit('b', 40)], [hit('c', 205)]]);
  });
});
