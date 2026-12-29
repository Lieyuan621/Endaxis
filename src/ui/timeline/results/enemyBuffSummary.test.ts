import { describe, expect, it } from 'vitest';
import { summarizeActiveEnemyBuffs, summarizeLastHitBuffs } from './enemyBuffSummary';

const buff = (buffId: string, startFrame = 0, endFrame = 10, layers = 1) => ({
  buffId,
  startFrame,
  endFrame,
  layers,
});

describe('主动回看敌人状态', () => {
  it('到期帧排除旧状态并显示新层数，末次受击仍保留终点状态', () => {
    const phases = [buff('expired'), buff('layers', 0, 10, 4), buff('layers', 10, 20, 2)];
    expect(summarizeActiveEnemyBuffs(phases, 10).buffs).toEqual([phases[2]]);
    expect(summarizeLastHitBuffs(phases, 10).buffs).toEqual([phases[0], phases[2]]);
    expect(summarizeActiveEnemyBuffs(phases, 20).buffs).toEqual([]);
  });

  it('同类有效状态取最高层数，按图标数量限制显示', () => {
    const phases = [buff('b'), buff('a', -5, 5, 3), buff('a')];
    expect(summarizeActiveEnemyBuffs(phases, 0, 1)).toEqual({ buffs: [phases[1]], overflow: 1 });
    expect(summarizeActiveEnemyBuffs(phases, -1).buffs).toEqual([phases[1]]);
  });
});

describe('last hit buff summary', () => {
  it('includes both endpoints but excludes instantaneous and out-of-range segments', () => {
    expect(
      summarizeLastHitBuffs(
        [
          buff('ending'),
          buff('starting', 10, 20),
          buff('past', 0, 9),
          buff('future', 11, 20),
          buff('instant', 10, 10),
        ],
        10,
      ).buffs.map(b => b.buffId),
    ).toEqual(['ending', 'starting']);
  });
  it('uses the new phase at a decrease boundary rather than the previous maximum', () => {
    const phases = [buff('a', 0, 10, 4), buff('a', 10, 20, 3), buff('a', 20, 30, 1)];
    for (const values of [phases, [...phases].reverse()]) {
      expect(summarizeLastHitBuffs(values, 10).buffs.map(b => b.layers)).toEqual([3]);
      expect(summarizeLastHitBuffs(values, 20).buffs.map(b => b.layers)).toEqual([1]);
      expect(summarizeLastHitBuffs(values, 30).buffs.map(b => b.layers)).toEqual([1]);
    }
  });
  it('keeps a terminal damage endpoint but does not resurrect a just-suppressed or zero-count state', () => {
    expect(
      summarizeLastHitBuffs(
        [
          { ...buff('suppressed'), endReason: 'enabledChanged' },
          { ...buff('zero'), endReason: 'stackChanged' },
          { ...buff('expired'), endReason: 'lifetime' },
        ],
        10,
      ).buffs.map(b => b.buffId),
    ).toEqual(['expired']);
  });
  it('orders consistently and reports overflow after eight distinct buffs', () => {
    const result = summarizeLastHitBuffs(
      Array.from({ length: 10 }, (_, i) => buff(`buff${9 - i}`)),
      5,
    );
    expect(result.buffs.map(b => b.buffId)).toEqual(
      Array.from({ length: 8 }, (_, i) => `buff${i}`),
    );
    expect(result.overflow).toBe(2);
  });
});
