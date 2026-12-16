import { computed, effectScope, nextTick, shallowRef } from 'vue';
import { expect, it } from 'vitest';
import { useSimulationReceiptSelection } from './useSimulationReceiptSelection';
const receipts = (value: number) => [{ sequence: 1, data: { value } }];

it('强制暴击重算后按稳定命中身份重新定位，不复用旧序号', () => {
  const scope = effectScope();
  try {
    scope.run(() => {
      const published = shallowRef([{ sequence: 1, data: { hitIdentity: 'burst' } }]);
      const selected = useSimulationReceiptSelection(published);
      selected.value = 1;
      published.value = [
        { sequence: 1, data: { hitIdentity: 'other' } },
        { sequence: 8, data: { hitIdentity: 'burst' } },
      ];
      expect(selected.value).toBe(8);
      published.value = [{ sequence: 8, data: { hitIdentity: 'other' } }];
      expect(selected.value).toBeNull();
    });
  } finally {
    scope.stop();
  }
});

it('clears a reused sequence synchronously before a new run can supply different damage', () => {
  const scope = effectScope();
  try {
    scope.run(() => {
      const published = shallowRef<ReturnType<typeof receipts> | null>(receipts(100));
      const selected = useSimulationReceiptSelection(computed(() => published.value));
      const detail = computed(() => published.value?.find(e => e.sequence === selected.value));
      selected.value = 1;
      expect(detail.value?.data?.value).toBe(100);
      published.value = receipts(999);
      // No nextTick: stale selection must not read the new receipt even within this call stack.
      expect(selected.value).toBeNull();
      expect(detail.value).toBeUndefined();
      selected.value = 1;
      expect(detail.value?.data?.value).toBe(999);
      published.value = null;
      expect(selected.value).toBeNull();
    });
  } finally {
    scope.stop();
  }
});

it('keeps selection while the last successful snapshot remains published', async () => {
  const scope = effectScope();
  const published = shallowRef<ReturnType<typeof receipts> | null>(receipts(100));
  const selected = scope.run(() => useSimulationReceiptSelection(published))!;
  try {
    selected.value = 1;
    // Waiting/failed/discarded runs retain the old snapshot in useScenarioSimulation.
    published.value = published.value;
    await nextTick();
    expect(selected.value).toBe(1);
    scope.stop();
    published.value = receipts(200);
    expect(selected.value).toBe(1); // disposed editor no longer receives updates
  } finally {
    scope.stop();
  }
});

it('选择技能命中后发布新回执，保持按技能块定位', () => {
  const scope = effectScope();
  try {
    const published = shallowRef(receipts(100));
    const selected = scope.run(() => useSimulationReceiptSelection(published))!;
    const hit = { castId: 'cast', hitId: 'hit', executionFrame: 0 };
    selected.value = 1;
    selected.value = hit;
    published.value = receipts(300);
    expect(selected.value).toBe(hit);
  } finally {
    scope.stop();
  }
});
