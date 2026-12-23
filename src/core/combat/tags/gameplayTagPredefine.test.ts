import { describe, expect, it } from 'vitest';
import { GameplayTagPredefine } from './gameplayTagPredefine';
const knockDown = 'Status/Immobilized/KnockDown';
describe('预定义标签', () => {
  it('未定义的标签和查询必须明确报错', () => {
    const table = new GameplayTagPredefine({
      tags: { KnockDown: knockDown },
      queries: {},
      immunityQueries: [],
    });
    expect(table.getTag('KnockDown')).toBe(knockDown);
    expect(() => table.getTag('Unknown')).toThrow('missing predefined gameplay tag');
    expect(() => table.getQuery('Unknown')).toThrow('missing predefined gameplay tag query');
  });
  it('重复免疫身份不能覆盖，数字串不允许进入运行时', () => {
    expect(
      () =>
        new GameplayTagPredefine({ tags: { X: '2147483648' }, queries: {}, immunityQueries: [] }),
    ).toThrow('可读路径');
    const entry = { tag: knockDown, query: { queryType: 'hasAny' as const, tags: [] } };
    expect(
      () => new GameplayTagPredefine({ tags: {}, queries: {}, immunityQueries: [entry, entry] }),
    ).toThrow('duplicate immunity');
  });
});
