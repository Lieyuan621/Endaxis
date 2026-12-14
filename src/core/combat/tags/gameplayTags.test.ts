import { describe, expect, it } from 'vitest';
import { matchesGameplayTag, queryGameplayTags, assertGameplayTag } from './gameplayTags';

describe('GameplayTag', () => {
  it('运行时只接受可读路径，不接受数字身份或占位符', () => {
    expect(() => assertGameplayTag('Combat/Buff/Pulse')).not.toThrow();
    for (const value of ['123456789', '-1', '', 'unknown:123', 'A//B']) {
      expect(() => assertGameplayTag(value)).toThrow(/可读路径/);
    }
    expect(() => assertGameplayTag(42)).toThrow(/可读路径/);
  });

  it('非精确查询允许子标签匹配父标签', () => {
    const child = 'Combat/Buff/Pulse';
    const parent = 'Combat/Buff';

    expect(matchesGameplayTag(child, parent)).toBe(true);
    expect(matchesGameplayTag(child, parent, true)).toBe(false);
  });

  it('支持原生四种容器查询语义', () => {
    const pulse = 'Combat/Buff/Pulse';
    const heat = 'Combat/Buff/Heat';
    const missing = 'Combat/Buff/Nature';

    expect(queryGameplayTags([pulse, heat], [pulse, missing], 'hasAny')).toBe(true);
    expect(queryGameplayTags([pulse, heat].values(), [pulse, heat], 'hasAll')).toBe(true);
    expect(queryGameplayTags([pulse, pulse], [pulse], 'exact')).toBe(true);
    expect(queryGameplayTags([pulse], ['Combat/Buff'], 'exact')).toBe(false);
    expect(queryGameplayTags([pulse], [missing], 'exceptAny')).toBe(true);
    expect(queryGameplayTags([pulse], [pulse, missing], 'exceptAll')).toBe(true);
  });
});
