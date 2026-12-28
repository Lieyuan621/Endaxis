import { effectScope, nextTick, shallowRef } from 'vue';
import { expect, it, vi } from 'vitest';
import { useTimelineQuery } from './useTimelineQuery';

const { error } = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('element-plus', () => ({ ElMessage: { error } }));

it('切换命中时清除旧详情，迟到的查询和已关闭面板的错误不再显示', async () => {
  const scope = effectScope();
  const first = Promise.withResolvers<number>();
  const second = Promise.withResolvers<number>();
  const last = Promise.withResolvers<number>();
  const selected = shallowRef<number | Promise<number> | undefined>(10);
  const { result: damage, pending } = scope.run(() => useTimelineQuery(() => selected.value))!;
  try {
    expect(damage.value).toBe(10);
    expect(pending.value).toBe(false);
    selected.value = first.promise;
    await nextTick();
    expect(damage.value).toBeUndefined();
    expect(pending.value).toBe(true);
    selected.value = second.promise;
    await nextTick();
    second.resolve(200);
    await nextTick();
    first.resolve(100);
    await nextTick();
    expect(damage.value).toBe(200);
    expect(pending.value).toBe(false);
    selected.value = undefined;
    await nextTick();
    expect(damage.value).toBeUndefined();
    const failed = Promise.withResolvers<number>();
    selected.value = failed.promise;
    await nextTick();
    failed.reject(new Error('unavailable'));
    await nextTick();
    expect(error).toHaveBeenCalledExactlyOnceWith('unavailable');
    expect(pending.value).toBe(false);
    selected.value = last.promise;
    await nextTick();
  } finally {
    scope.stop();
  }
  last.reject(new Error('released'));
  await nextTick();
  expect(error).toHaveBeenCalledTimes(1);
});
