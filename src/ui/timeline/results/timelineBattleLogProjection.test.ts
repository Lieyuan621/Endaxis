import { describe, expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import {
  indexTimelineBattleLog,
  projectTimelineBattleLogGroups,
  indexTimelineBattleLogSources,
  type TimelineBattleLogCastOwner,
} from './timelineBattleLogProjection';

const entry = (
  sequence: number,
  event: string,
  options: { castId?: string; sourceId?: string; value?: number } = {},
): CombatReceiptEntry => ({
  sequence,
  frame: sequence * 10,
  time: sequence / 3,
  event,
  ...(options.sourceId === undefined ? {} : { sourceId: options.sourceId }),
  ...(options.value === undefined && options.castId === undefined
    ? {}
    : {
        targetId: 'enemy',
        data: {
          ...(options.castId === undefined ? {} : { castId: options.castId }),
          ...(options.value === undefined ? {} : { value: options.value }),
        },
      }),
});

describe('projectTimelineBattleLogGroups', () => {
  function group(
    entries: readonly CombatReceiptEntry[],
    owners: readonly TimelineBattleLogCastOwner[],
  ) {
    return projectTimelineBattleLogGroups(entries, indexTimelineBattleLogSources(owners));
  }

  it('汇总多个敌人受到的伤害，排除干员和能力实体受击', () => {
    const groups = group(
      ['enemy', 'enemy:second', 'track:1', 'ability-entity:1'].map((targetId, index) => ({
        ...entry(index + 1, 'DamageApplied', { castId: 'cast:1', value: (index + 1) * 100 }),
        targetId,
      })),
      [{ castId: 'cast:1', label: '战技', operatorLabel: '佩里卡', sourceId: 'track:1' }],
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.damage).toBe(300);
    expect(groups[0]!.entries).toHaveLength(4);
  });
  it('groups explicit cast receipts and totals resolved damage', () => {
    const groups = group(
      [
        entry(1, 'SkillInputProcessed', { castId: 'cast:1', sourceId: 'track:1' }),
        entry(2, 'DamageApplied', { castId: 'cast:1', sourceId: 'entity:child', value: 120 }),
      ],
      [
        {
          castId: 'cast:1',
          label: '战技',
          operatorLabel: '佩里卡',
          sourceId: 'track:1',
          color: '#ff4d4f',
        },
      ],
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      key: 'cast:cast:1',
      kind: 'cast',
      label: '战技',
      secondaryLabel: '佩里卡',
      damage: 120,
      castId: 'cast:1',
      accentColor: '#ff4d4f',
    });
    expect(groups[0]?.entries).toHaveLength(2);
  });

  it('keeps operator-level and unidentified delayed events out of skill groups', () => {
    const groups = group(
      [
        entry(1, 'PassiveSkillEnabled', { sourceId: 'track:1' }),
        entry(2, 'BuffFinished', { sourceId: 'buff:unknown' }),
      ],
      [{ castId: 'cast:1', label: '战技', operatorLabel: '佩里卡', sourceId: 'track:1' }],
    );
    expect(groups.map(group => [group.kind, group.label])).toEqual([
      ['operator', '佩里卡'],
      ['runtime', 'BuffFinished'],
    ]);
    expect(groups.every(group => group.castId === null)).toBe(true);
    expect(groups.every(group => group.accentColor === undefined)).toBe(true);
  });
});

it('搜索只取最后一批符合事件和关键词的记录，切换调试模式后保持原顺序', () => {
  const entries = Array.from({ length: 800 }, (_, i) =>
    entry(i, i % 2 ? 'SpChanged' : 'DamageApplied', { castId: `Cast:${i % 3}` }),
  );
  entries.push({ ...entry(800, 'SpChanged'), data: { source: 'autoRecovery', castId: 'CAST:1' } });
  const index = indexTimelineBattleLog(entries);
  expect(index.availableEvents).toEqual(['DamageApplied', 'SpChanged']);
  for (const events of [[], ['SpChanged'], index.availableEvents]) {
    const allowed = new Set(events);
    for (const debug of [false, true])
      for (const keyword of ['', '  cASt:1 ', 'no-match']) {
        const matches = entries.filter(
          entry =>
            allowed.has(entry.event) &&
            (debug || entry.data?.source !== 'autoRecovery') &&
            JSON.stringify(entry).toLocaleLowerCase().includes(keyword.trim().toLocaleLowerCase()),
        );
        for (const limit of [200, 500, 'all'] as const)
          expect(index.filter(allowed, keyword, debug, limit)).toEqual(
            limit === 'all' ? matches : matches.slice(-limit),
          );
      }
  }
});

it('技能同名来源消歧时，显式施放优先，缺少来源时不猜测', () => {
  const owners = indexTimelineBattleLogSources(
    ['甲', '甲', '乙'].map((label, i) => ({
      label,
      castId: String(i),
      operatorLabel: label,
      sourceId: i === 2 ? 'y' : 'x',
      skillId: 's',
    })),
  );
  expect(owners.skillLabel('s', entry(0, 'event', { castId: '2', sourceId: 'x' }))).toBe('乙');
  expect(owners.skillLabel('s', entry(0, 'event', { sourceId: 'x' }))).toBe('甲');
  expect(owners.skillLabel('s', entry(0, 'event'))).toBeNull();
  expect(owners.skillLabel('s', entry(0, 'event', { sourceId: 'z' }))).toBeNull();
});
