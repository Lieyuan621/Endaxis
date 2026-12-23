import { restoreAndAdvance } from '../testSupport/battleFixture';
import { createNodeBattle } from '../nodeSimulation';
import { expect, it } from 'vitest';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { kayProjectileScenario } from '../testSupport/combatCallbackScenarios';

it('小刻天赋 2 收到触发 Buff 后执行掉落物投射回调，恢复切面后结果一致', () => {
  const scenario = kayProjectileScenario();
  const session = createNodeBattle(gameDataRepository, scenario);
  session.advance(5);
  const uninterrupted = restoreAndAdvance(session, 70);
  expect(session.collectResult().receiptHistory.toArray()).toContainEqual(
    expect.objectContaining({
      event: 'AbilityEntitySpawned',
      data: expect.objectContaining({
        abilityEntityId: 'abilityentity_chr_0040_sweetpie_ult_weapon_2_leave',
      }),
    }),
  );
  expect(uninterrupted).toEqual(session.collectResult());
});
