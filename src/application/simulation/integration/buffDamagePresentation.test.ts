import { createNodeSimulation } from '../nodeSimulation';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { gameDataRepository } from '../../../data/gameDataRepository';

import { projectBuffTimelineViz } from '../../../core/projection/buffTimelineViz';
import { projectEnemyEffectViz } from '../../../core/projection/enemyEffectViz';
import { findBuffDamageSegment } from '../../../ui/timeline/results/enemyBuffDamageHits';

it('links real Perlica then Wulfgard burning damage to visible status segments', async () => {
  const scenario = createEmptyScenario('burn-qa', 'burn-qa');
  scenario.battle.durationFrames = 600;
  for (const [index, slug] of ['perlica', 'wulfgard'].entries()) {
    scenario.tracks[index as 0 | 1] = createTestTrack(`track:${index}`, slug, {
      skillCasts: [
        {
          id: `cast:${index}`,
          source: {
            kind: 'operatorSkill',
            skillGroupKey: 'battleSkill',
            skillKey:
              slug === 'perlica' ? 'chr_0004_pelica_normal_skill' : 'chr_0006_wolfgd_normal_skill',
          },
          placement: { startFrame: index === 0 ? 1 : 100 },
        },
      ],
    });
  }
  const runReceipts = (
    await createNodeSimulation(gameDataRepository).simulate(scenario, 600)
  ).receiptHistory.toArray();
  const segments = projectBuffTimelineViz(runReceipts, 600);
  const hits = projectEnemyEffectViz(runReceipts, 600).damageHits ?? [];
  expect(hits.length).toBeGreaterThan(1);
  for (const hit of hits)
    expect(findBuffDamageSegment(hit, segments), JSON.stringify(hit)).toBeDefined();
});
