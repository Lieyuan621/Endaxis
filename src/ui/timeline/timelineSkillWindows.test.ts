import { describe, expect, it } from 'vitest';
import { projectTimelineSkillWindows } from './timelineSkillWindows';

function visibleEnds(skills: { id: string; startFrame: number; durationFrames: number }[]) {
  const windows = projectTimelineSkillWindows(
    [{ operatorInstanceId: 'a', skillCasts: skills.map(cast => ({ ...cast, locked: false })) }],
    {
      starts: new Map(),
      placements: new Map(),
      durations: new Map(skills.map(s => [s.id, s.durationFrames])),
      interruptions: new Map(),
    },
  );
  return [...windows].map(([id, window]) => [id, window.endFrame]);
}

describe('single-track visible skill ends', () => {
  it('clips overlaps without extending gaps or mutating execution intervals', () => {
    const skills = [
      { id: 'a', startFrame: 0, durationFrames: 100 },
      { id: 'b', startFrame: 30, durationFrames: 10 },
      { id: 'c', startFrame: 80, durationFrames: 20 },
    ];
    expect([...visibleEnds(skills)]).toEqual([
      ['a', 30],
      ['b', 40],
      ['c', 100],
    ]);
    expect(skills[0]!.durationFrames).toBe(100);
  });
  it('sorts prep frames and preserves input order for coincident starts', () => {
    expect([
      ...visibleEnds([
        { id: 'later', startFrame: 0, durationFrames: 30 },
        { id: 'prep', startFrame: -60, durationFrames: 100 },
        { id: 'same', startFrame: 0, durationFrames: 10 },
      ]),
    ]).toEqual([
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
    const windows = projectTimelineSkillWindows(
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
