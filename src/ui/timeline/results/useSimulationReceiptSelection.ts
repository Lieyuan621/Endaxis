import { shallowRef, watch, type WatchSource } from 'vue';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import type { SkillHitTarget } from './publishedHitDetail';

/** 技能命中按技能块定位。单条伤害按回执序号打开，重新发布后只能通过命中身份重新定位。 */
export function useSimulationReceiptSelection(
  receipts: WatchSource<readonly Pick<CombatReceiptEntry, 'sequence' | 'data'>[] | null>,
) {
  const target = shallowRef<SkillHitTarget | number | null>(null);
  watch(
    receipts,
    (next, previous) => {
      const sequence = target.value;
      if (typeof sequence !== 'number') return;
      const key = previous?.find(entry => entry.sequence === sequence)?.data?.hitIdentity;
      target.value =
        typeof key === 'string'
          ? (next?.find(entry => entry.data?.hitIdentity === key)?.sequence ?? null)
          : null;
    },
    { flush: 'sync' },
  );
  return target;
}
