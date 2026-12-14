import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { projectTimelineHitReceipts } from './timelineHitEffects';
import { projectPublishedHitDetail } from './publishedHitDetail';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';

it('resolves receipts through stable cast identity, independently of edited track position', () => {
  const scenario = createEmptyScenario('test', 'test');
  scenario.tracks[2] = {
    id: 'source',
    operator: null,
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy: 0 },
    skillCasts: [
      {
        id: 'cast',
        source: { kind: 'operatorSkill', skillGroupKey: 'g', skillKey: 's' },
        placement: { startFrame: 0 },
      },
    ],
  };
  const entry: CombatReceiptEntry = {
    sequence: 0,
    frame: 1,
    time: 1 / 30,
    event: 'DamageApplied',
    sourceId: 'source',
    targetId: 'enemy',
    data: {
      castId: 'cast',
      hitId: 'hit',
      value: 100,
      actualDamage: 100,
      damageType: 'physical',
      isCritical: false,
    },
  };
  const hits = projectTimelineHitReceipts([entry]);
  const detail = projectPublishedHitDetail(scenario, hits, { castId: 'cast', hitId: 'hit' });
  expect(detail?.track).toBe(scenario.tracks[2]);
  expect(detail?.entries).toEqual([entry]);
  const laterEntry = {
    ...entry,
    sequence: 1,
    frame: 2,
    time: 2 / 30,
    data: { ...entry.data, value: 200 },
  };
  const repeated = projectTimelineHitReceipts([entry, laterEntry]);
  expect(
    projectPublishedHitDetail(scenario, repeated, {
      castId: 'cast',
      hitId: 'hit',
      executionFrame: 2,
    })?.entries,
  ).toEqual([laterEntry]);
  expect(
    projectPublishedHitDetail(scenario, repeated, {
      castId: 'cast',
      hitId: 'hit',
      executionFrame: 3,
    })?.entries,
  ).toEqual([]);
  expect(
    projectPublishedHitDetail(scenario, hits, { castId: 'new-cast', hitId: 'hit' }),
  ).toBeNull();
  expect(projectPublishedHitDetail(scenario, hits, null)).toBeNull();
  expect(
    projectPublishedHitDetail(scenario, hits, { castId: 'cast', hitId: 'different-hit' })?.entries,
  ).toEqual([]);
});
