import { matchesGameplayTag } from '../../core/combat/tags/gameplayTags';
import { describe, expect, it } from 'vitest';
import { parseGameplayTagReference, requireGameplayTag } from './gameplayTagCatalog';

describe('可读 GameplayTag 目录', () => {
  it('子路径匹配父标签，但不能误匹配同名前缀', () => {
    expect(
      matchesGameplayTag(
        requireGameplayTag('Status/Immobilized/Frozen'),
        requireGameplayTag('Status/Immobilized'),
      ),
    ).toBe(true);
    expect(matchesGameplayTag('Status/ImmobilizedOther', 'Status/Immobilized')).toBe(false);
  });
  it('编辑器支持可读自定义路径，拒绝数字串和占位符', () => {
    expect(parseGameplayTagReference('TimeDilation/Layer/Entity/HitStop')).toBe(
      'TimeDilation/Layer/Entity/HitStop',
    );
    expect(parseGameplayTagReference('Custom/MyBuff')).toBe('Custom/MyBuff');
    for (const invalid of ['-123', '2147483648', 'unknown:123'])
      expect(parseGameplayTagReference(invalid)).toBeUndefined();
  });
});
