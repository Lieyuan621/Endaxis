import { expect, it } from 'vitest';
import { orderComboOperators, resolveBattleSettings } from './battleSettings';

it('不指定方案设置时，模拟和面板都启用自动切换和拾取', () => {
  expect(resolveBattleSettings()).toEqual({
    automaticPickup: true,
    automaticControlSwitches: true,
    comboSkillPriorityEnabled: false,
    enemyAutomaticDeath: false,
    random: { mode: 'expected', globalSeed: 0 },
  });
});

it('连携排序忽略已退队的干员，追加新干员，不改变原轨道和空位的相对顺序', () => {
  const tracks = [null, 'a', 'b', null, 'c'];
  const priority = ['removed', 'b'];
  const byId = (id: string | null) => id;
  const order = orderComboOperators(tracks, priority, byId);
  expect(order).toEqual(['b', 'a', 'c', null, null]);
  expect(orderComboOperators(['a', 'b', 'c'], priority, byId)).toEqual(order.slice(0, 3));
  expect(tracks).toEqual([null, 'a', 'b', null, 'c']);
});
