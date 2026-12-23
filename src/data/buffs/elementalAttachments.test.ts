import { describe, expect, it } from 'vitest';
import { graphBattle } from '../../application/simulation/testSupport/skillGraphFixture';
import { restoreAndAdvance } from '../../application/simulation/testSupport/battleFixture';

function inflict(first: 'nature' | 'electric') {
  return graphBattle(
    {
      nodes: {
        entry: {
          action: {
            kind: 'applyElementalInfliction',
            parameters: { element: first, isExtra: false },
          },
          next: 'second',
        },
        second: {
          action: {
            kind: 'applyElementalInfliction',
            parameters: { element: 'electric', isExtra: false },
          },
          next: null,
        },
      },
    },
    { endFrame: 650 },
  );
}

describe('elementalAttachments', () => {
  it('同类附着从一层变为两层，按定义触发电磁爆发', () => {
    const entries = inflict('electric').run().receiptHistory.toArray();
    expect(
      entries.filter(e => e.event === 'ElementalInflictionApplied').map(e => e.data),
    ).toMatchObject([
      { requestedElement: 'electric', currentLayers: 1, outcomeKind: 'attachmentOnly' },
      { requestedElement: 'electric', currentLayers: 2, outcomeKind: 'burst' },
    ]);
  });
  it('自然附着被电磁消耗后产生导电，切面恢复保留持续时间与效果', () => {
    const battle = inflict('nature');
    battle.advance(30);
    const result = restoreAndAdvance(battle, 400);
    expect(battle.collectResult()).toEqual(result);
    const entries = result.receiptHistory.toArray();
    expect(entries).toContainEqual(
      expect.objectContaining({
        event: 'ElementalInflictionApplied',
        data: expect.objectContaining({
          consumedElement: 'nature',
          consumedLayers: 1,
          requestedElement: 'electric',
          outcomeKind: 'compoundStatus',
        }),
      }),
    );
    const conduct = entries.filter(e => e.data?.buffId === 'buff_common_pulse_natural_triggered');
    const start = conduct.find(e => e.event === 'BuffApplied')!;
    const finish = conduct.find(e => e.event === 'BuffFinished')!;
    expect(finish.frame - start.frame).toBe(360);
    expect(start.buffDamageEffects).toContainEqual(
      expect.objectContaining({ side: 'defender', addition: expect.closeTo(0.12) }),
    );
  });
});
