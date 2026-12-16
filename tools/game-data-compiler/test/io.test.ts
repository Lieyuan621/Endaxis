import fs from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renameWithRetry, runConcurrent } from '../src/io.ts';

vi.mock('node:fs/promises', () => ({ default: { rename: vi.fn() } }));
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('公共原子发布 IO', () => {
  it.each(['EPERM', 'EBUSY'])('遇到 %s 只重试相同源和目标', async code => {
    vi.mocked(fs.rename).mockRejectedValueOnce({ code }).mockResolvedValueOnce(undefined);
    await renameWithRetry('source', 'target');
    expect(vi.mocked(fs.rename).mock.calls).toEqual([
      ['source', 'target'],
      ['source', 'target'],
    ]);
  });

  it('持续占用重试耗尽后报错，不另建目录或吞错', async () => {
    vi.useFakeTimers();
    const error = { code: 'EPERM' };
    vi.mocked(fs.rename).mockRejectedValue(error);
    const result = renameWithRetry('source', 'target');
    const expectation = expect(result).rejects.toBe(error);
    await vi.runAllTimersAsync();
    await expectation;
    expect(fs.rename).toHaveBeenCalledTimes(121);
  });

  it('目标冲突等非占用错误立即报错', async () => {
    const error = { code: 'EEXIST' };
    vi.mocked(fs.rename).mockRejectedValue(error);
    await expect(renameWithRetry('source', 'target')).rejects.toBe(error);
    expect(fs.rename).toHaveBeenCalledTimes(1);
  });
});

describe('批量读写', () => {
  it('拒绝会让非空批次静默跳过的并发数', async () => {
    await expect(runConcurrent([1], 0, async () => {})).rejects.toThrow(/workers/);
  });

  it('一项失败后等待其他在途任务结束，停止领取新任务', async () => {
    const seen: number[] = [];
    await expect(
      runConcurrent([1, 2, 3], 2, async n => {
        seen.push(n);
        if (n === 1) throw new Error('write failed');
        await Promise.resolve();
        seen.push(-n);
      }),
    ).rejects.toThrow('write failed');
    expect(seen).toEqual([1, 2, -2]);
  });
});
