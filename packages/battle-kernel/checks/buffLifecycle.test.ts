import { expect, it } from 'vitest';
import { createNodeBattle } from '../../../src/application/simulation/nodeSimulation';
import {
  restoreAndAdvance,
  skillCast,
} from '../../../src/application/simulation/testSupport/battleFixture';
import { createEmptyScenario } from '../../../src/core/project/createProject';
import { createTestTrack } from '../../../src/core/project/fixtures/track';
import { gameDataRepository } from '../../../src/data/gameDataRepository';
import { skillFixture } from '../../../src/test/skillFixture';

it('备用箭未满时补箭保留计时，补满再扣一层后等待完整周期', () => {
  const buffId = 'buff_chr_0034_typhoea_passive_arrowrecover_exitfight';
  const key = 'chr_0034_typhoea_attack1';
  const scenario = createEmptyScenario('arrows', '定时成长');
  const cast = skillCast('arrows', 'basicAttack', key, 0);
  cast.customDefinition = skillFixture({
    key,
    timelineBlockFrames: 111,
    scheduledSequences: [
      ...[0, 60, 96].map(startFrame => ({ startFrame, sequence: { $sequence: 'add' } })),
      { startFrame: 110, sequence: { $sequence: 'spend' } },
    ],
    actionGraph: {
      main: {
        nodes: {
          add: {
            action: {
              kind: 'applyBuff',
              parameters: { buffs: [{ buffId }], targets: { kind: 'owner' } },
            },
            next: null,
          },
          spend: {
            action: {
              kind: 'finishBuffsById',
              parameters: {
                targets: { kind: 'owner' },
                finishSource: { kind: 'source' },
                buffIds: [buffId],
                reason: 'other',
                count: { kind: 'constant', value: 1 },
              },
            },
            next: null,
          },
        },
      },
      macros: {},
    },
  });
  scenario.tracks[0] = createTestTrack('archer', 'typhoeus', { skillCasts: [cast] });
  const battle = createNodeBattle(gameDataRepository, scenario, 210);
  battle.advance(89);
  const direct = restoreAndAdvance(battle, 210);
  expect(battle.collectResult()).toEqual(direct);
  expect(
    direct.receiptHistory
      .toArray()
      .flatMap(entry =>
        entry.event === 'BuffStackChanged' && entry.data?.buffId === buffId
          ? [[entry.frame, entry.data.layers]]
          : [],
      ),
  ).toEqual([
    [60, 2],
    [90, 3],
    [96, 4],
    [110, 3],
    [200, 4],
  ]);
});
