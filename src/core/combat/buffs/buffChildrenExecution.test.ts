import { expect, it, vi } from 'vitest';
import { BuffChildren } from './buffChildren';

it('跨目标恢复子 Buff 时，失败不遗留订阅，重试后仅清理仍由本分支持有的子实例', () => {
  const saved = ['a', 'b'].map(ownerId => ({ ownerId, instanceId: 1 }));
  const bindFinishedCallback = vi.fn(() => ({ dispose: vi.fn() }));
  const finish = vi.fn(() => true);
  expect(() =>
    BuffChildren.restore(saved, reference =>
      reference.ownerId === 'a'
        ? { reference, isRecycled: false, finish, bindFinishedCallback }
        : undefined,
    ),
  ).toThrow('missing');
  expect(bindFinishedCallback).not.toHaveBeenCalled();
  const children = BuffChildren.restore(saved, reference => ({
    reference,
    isRecycled: false,
    finish,
    bindFinishedCallback,
  }));
  children.finish();
  expect(finish).toHaveBeenCalledTimes(2);
  expect(saved).toHaveLength(0);
});
