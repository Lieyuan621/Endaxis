import { describe, expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import { projectEnemyEffectViz, projectTimelineEffects } from './enemyEffectViz';

function receipt(
  sequence: number,
  frame: number,
  event: CombatReceiptEntry['event'],
  data: NonNullable<CombatReceiptEntry['data']>,
): CombatReceiptEntry {
  return { sequence, frame, time: frame / 30, event, targetId: 'enemy', data };
}

describe('projectEnemyEffectViz', () => {
  it('构筑初始化动作有完整命中信息但没有技能块时，在目标上保留独立入口', () => {
    const hit = (sequence: number, castId: string): CombatReceiptEntry => ({
      ...receipt(sequence, 20, 'DamageApplied', {
        castId,
        hitId: 'hit',
        stepKey: 'damage',
        buffId: 'effect',
        buffOwnerId: 'operator',
        buffInstanceId: 3,
      }),
      producedBy: { kind: 'buff', ownerId: 'operator', instanceId: 3 },
    });
    const passive = hit(0, 'init');
    const skill = hit(1, 'cast');
    const effects = projectTimelineEffects([passive, skill], 30, {
      hasSkillCast: id => id === 'cast',
      targetIds: ['enemy', 'other'],
    });
    expect(effects.standaloneDamages).toEqual([passive]);
    expect(effects.skillDamages).toEqual([skill]);
    expect(effects.enemies.get('enemy')?.damageHits).toEqual([passive]);
    expect(effects.enemies.get('other')?.damageHits).toBeUndefined();
  });

  it('retains exact burst receipts including zero damage and never guesses by frame', () => {
    const ordinary = receipt(0, 20, 'DamageApplied', {
      value: 123,
      castId: 'cast',
      hitId: 'hit',
      stepKey: 'step',
    });
    const first = receipt(1, 20, 'DamageApplied', { spellBurstType: 'Pulse', value: 400 });
    const second = receipt(2, 20, 'DamageApplied', {
      spellBurstType: 'Pulse',
      value: 0,
      hitCriticalOverride: false,
    });
    const result = projectEnemyEffectViz(
      [
        ordinary,
        first,
        second,
        receipt(3, 20, 'SpellBurstApplied', { burstType: 'Pulse' }),
        receipt(4, 40, 'SpellBurstApplied', { burstType: 'Fire' }),
      ],
      90,
    );
    expect(result.damageHits).toEqual([first, second]);
    expect(result.damageHits?.[0]).toBe(first);
    expect(result.markers).toHaveLength(2);
    expect(result.markers.map(marker => marker.damageSequence)).toEqual([1, 2]);
    expect(result.markers.map(marker => marker.hasOverride)).toEqual([false, true]);
    expect(result.markers.every(marker => marker.frame === 20)).toBe(true);
  });
  it('只显示复合附着的触发标记，不伪造持续时间', () => {
    const result = projectEnemyEffectViz(
      [
        receipt(0, 20, 'ElementalInflictionApplied', {
          requestedElement: 'electric',
          outcomeKind: 'compoundStatus',
          currentLayers: 0,
        }),
        receipt(1, 30, 'ElementalInflictionApplied', {
          requestedElement: 'electric',
          outcomeKind: 'attachmentOnly',
          currentLayers: 1,
        }),
        receipt(2, 40, 'ElementalInflictionApplied', {
          requestedElement: 'electric',
          outcomeKind: 'burst',
          currentLayers: 2,
        }),
      ],
      90,
    );
    expect(result).toEqual({
      markers: [{ frame: 20, kind: 'attachmentTrigger', element: 'electric' }],
    });
  });

  it('多目标共用投影与分别投影的输出一致', () => {
    const entries = [
      receipt(0, 5, 'ElementalInflictionApplied', {
        requestedElement: 'electric',
        outcomeKind: 'compoundStatus',
      }),
      {
        ...receipt(1, 10, 'DamageApplied', { spellBurstType: 'Fire', value: 20 }),
        targetId: 'other',
      },
      receipt(2, 12, 'DamageApplied', { spellBurstType: 'Pulse', value: 0 }),
    ];
    const shared = projectTimelineEffects(entries, 90, {
      targetIds: ['enemy', 'other', 'unused'],
    }).enemies;
    for (const id of ['enemy', 'other', 'unused']) {
      expect(shared.get(id)).toEqual(projectEnemyEffectViz(entries, 90, new Map(), id));
    }
  });
});
