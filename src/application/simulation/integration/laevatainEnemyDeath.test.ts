import { restoreAndAdvance } from '../testSupport/battleFixture';
import { createNodeBattle } from '../nodeSimulation';
import { expect, it } from 'vitest';
import { firstScenarioEnemy } from '../../../core/project/level';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { laevatainDeathScenario } from '../testSupport/combatCallbackScenarios';

it.each([
  { spawnFrame: 0, automaticDeath: false },
  { spawnFrame: 10, automaticDeath: false },
  { spawnFrame: 0, automaticDeath: true },
  { spawnFrame: 10, automaticDeath: true },
])(
  '莱万汀吸收手动死亡的非主目标身上的灼热附着（$spawnFrame, 自动死亡 $automaticDeath）',
  ({ spawnFrame, automaticDeath }) => {
    const scenario = laevatainDeathScenario(spawnFrame, automaticDeath);
    const track = scenario.tracks[0]!;
    const session = createNodeBattle(gameDataRepository, scenario);
    session.advance(5);
    const uninterrupted = restoreAndAdvance(session, 40);
    expect(uninterrupted).toEqual(session.collectResult());
    const entries = session.collectResult().receiptHistory.toArray();
    expect(
      entries.some(
        entry =>
          entry.event === 'BuffApplied' && entry.targetId === firstScenarioEnemy(scenario).id,
      ),
    ).toBe(true);
    const released = entries.filter(
      entry => entry.event === 'BuffReleased' && entry.targetId === 'enemy:second',
    );
    expect(released.length).toBeGreaterThan(0);
    expect(released.every(entry => entry.frame === 30)).toBe(true);
    expect(entries.findIndex(entry => entry.event === 'BuffAbsorbed')).toBeLessThan(
      entries.indexOf(released[0]!),
    );
    const afterDeath = restoreAndAdvance(session, 60);
    expect(afterDeath).toEqual(session.collectResult());
    expect(
      afterDeath.receiptHistory
        .toArray()
        .some(e => e.frame > 30 && e.event === 'BuffApplied' && e.targetId === 'enemy:second'),
    ).toBe(false);
    expect(entries.filter(e => e.event === 'BuffAbsorbed')).toMatchObject([
      {
        frame: 30,
        sourceId: track.id,
        targetId: 'enemy:second',
        data: { buffId: 'buff_common_energy_shard_attached_fire', layers: 1 },
      },
    ]);
    expect(
      entries.filter(
        e => e.event === 'BuffApplied' && e.data?.buffId === 'buff_chr_0016_laevat_energy',
      ),
    ).toMatchObject([
      {
        frame: 30,
        targetId: track.id,
        data: { layers: 1 },
      },
    ]);
  },
);
