import { describe, expect, it } from 'vitest';
import { mergeSkillRows, projectTimelineSkillWindowRows } from './timelineSkillWindows';

function visibleEnds(skills: { id: string; startFrame: number; durationFrames: number }[]) {
  const { rows } = projectTimelineSkillWindowRows(
    [{ operatorInstanceId: 'a', skillCasts: skills.map(cast => ({ ...cast, locked: false })) }],
    {
      starts: new Map(),
      placements: new Map(),
      durations: new Map(skills.map(s => [s.id, s.durationFrames])),
      interruptions: new Map(),
    },
  );
  return [...rows[0]!].map(([id, window]) => [id, window.endFrame]);
}

describe('按轨道复用技能窗口', () => {
  const cast = (id: string, startFrame: number) => ({
    id,
    startFrame,
    durationFrames: 30,
    locked: false,
  });
  const tracks = [
    { operatorInstanceId: 'first', skillCasts: [cast('a', 0), cast('b', 20)] },
    { operatorInstanceId: 'second', skillCasts: [cast('c', 100)] },
    { operatorInstanceId: 'third', skillCasts: [cast('d', 150)] },
  ];
  const timing = {
    starts: new Map([['c', 100]]),
    placements: new Map<string, number>(),
    durations: new Map([['a', 30]]),
    interruptions: new Map<string, number>(),
  };

  it('跨轨道移动时只重排涉及的轨道，并更新相邻技能的裁剪范围', () => {
    const initial = projectTimelineSkillWindowRows(tracks, timing);
    const moved = projectTimelineSkillWindowRows(
      tracks,
      {
        ...timing,
        placements: new Map([
          ['b', 40],
          ['d', 170],
        ]),
      },
      initial,
    );
    expect(initial.rows[0]!.get('a')!.endFrame).toBe(20);
    expect(moved.rows[0]!.get('a')!.endFrame).toBe(30);
    expect(moved.rows[1]).toBe(initial.rows[1]);
    expect(moved.rows[2]!.get('d')!.startFrame).toBe(170);
    expect(moved.rows).toStrictEqual(projectTimelineSkillWindowRows(tracks, moved.timing).rows);
    const cancelled = projectTimelineSkillWindowRows(tracks, timing, moved);
    expect(cancelled.rows).toStrictEqual(initial.rows);
  });

  it('发布后检查每条轨道的实际起手、时长和打断，轨道替换不沿用旧窗口', () => {
    const initial = projectTimelineSkillWindowRows(tracks, timing);
    const published = projectTimelineSkillWindowRows(
      tracks,
      {
        starts: new Map(timing.starts),
        placements: new Map(),
        durations: new Map([
          ['a', 30],
          ['d', 9],
        ]),
        interruptions: new Map([['c', 110]]),
      },
      initial,
    );
    expect(published.rows[0]).toBe(initial.rows[0]);
    expect(published.rows[1]!.get('c')).toMatchObject({ endFrame: 110, durationPending: false });
    expect(published.rows[2]!.get('d')!.endFrame).toBe(159);
    const delayed = projectTimelineSkillWindowRows(
      tracks,
      { ...published.timing, starts: new Map([['c', 103]]) },
      published,
    );
    expect(delayed.rows[1]!.get('c')!.endFrame).toBe(107);
    const reordered = projectTimelineSkillWindowRows(
      [tracks[1]!, tracks[0]!, tracks[2]!],
      delayed.timing,
      delayed,
    );
    expect(reordered.rows[0]!.has('c')).toBe(true);
    expect(reordered.rows[2]).toBe(published.rows[2]);
  });
});

describe('single-track visible skill ends', () => {
  it('clips overlaps without extending gaps or mutating execution intervals', () => {
    const skills = [
      { id: 'a', startFrame: 0, durationFrames: 100 },
      { id: 'b', startFrame: 30, durationFrames: 10 },
      { id: 'c', startFrame: 80, durationFrames: 20 },
    ];
    expect(visibleEnds(skills)).toEqual([
      ['a', 30],
      ['b', 40],
      ['c', 100],
    ]);
    expect(skills[0]!.durationFrames).toBe(100);
  });
  it('sorts prep frames and preserves input order for coincident starts', () => {
    expect(
      visibleEnds([
        { id: 'later', startFrame: 0, durationFrames: 30 },
        { id: 'prep', startFrame: -60, durationFrames: 100 },
        { id: 'same', startFrame: 0, durationFrames: 10 },
      ]),
    ).toEqual([
      ['prep', 0],
      ['later', 0],
      ['same', 10],
    ]);
  });

  it('拖动后保留打断前的时长，未结束的块暂用定义时长并显示虚线，其他轨道独立裁剪', () => {
    const cast = (id: string, startFrame: number) => ({
      id,
      startFrame,
      durationFrames: 15,
      locked: false,
    });
    const { rows } = projectTimelineSkillWindowRows(
      [
        { operatorInstanceId: 'first', skillCasts: [cast('a', 0), cast('b', 130)] },
        {
          operatorInstanceId: 'second',
          skillCasts: [cast('c', 101), cast('d', 160), cast('e', 210)],
        },
      ],
      {
        placements: new Map([['a', 100]]),
        starts: new Map([
          ['a', 3],
          ['b', 130],
          ['d', 160],
        ]),
        durations: new Map([['d', 8]]),
        interruptions: new Map([
          ['a', 23],
          ['d', 177],
          ['e', 209],
        ]),
      },
    );
    const windows = mergeSkillRows(rows);
    expect(windows.get('a')).toMatchObject({
      startFrame: 100,
      endFrame: 120,
      durationPending: false,
      operatorId: 'first',
    });
    expect(windows.get('b')).toMatchObject({ endFrame: 146, durationPending: true });
    expect(windows.get('c')).toMatchObject({ endFrame: 117, durationPending: false });
    expect(windows.get('d')?.endFrame).toBe(168);
    expect(windows.get('e')?.endFrame).toBe(210);
  });
});
