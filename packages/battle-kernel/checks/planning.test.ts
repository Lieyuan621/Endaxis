import { beforeAll, describe, expect, it } from 'vitest';
import {
  placeLibrarySkillGroup,
  placeSkillGroup,
} from '../../../src/application/editor/skillGroupPlacement';
import { createNodeSimulation } from '../../../src/application/simulation/nodeSimulation';
import type { GameDataRepository } from '../../../src/core/game-data/gameDataRepository';
import { createEmptyScenario } from '../../../src/core/project/createProject';
import { createTestTrack } from '../../../src/core/project/fixtures/track';
import { createProjectGameDataRepository } from '../../../src/data/projectGameDataRepository';

let repo: GameDataRepository;
beforeAll(async () => {
  repo = await createProjectGameDataRepository([
    { operatorSlug: 'lifeng' },
    { operatorSlug: 'yvonne' },
  ]);
});

function placeBasic(startFrame: number) {
  const scenario = createEmptyScenario('chain', '接续');
  scenario.battle.durationFrames = 240;
  scenario.tracks[0] = createTestTrack('track', 'lifeng');
  let id = 0;
  const placed = placeSkillGroup({
    scenario,
    trackIndex: 0,
    operator: repo.getOperator('lifeng')!,
    skillGroupKey: 'basicAttack',
    startFrame: 1,
    ids: { allocate: () => `chain:${id++}` },
  });
  placed.scenario.tracks[0]!.skillCasts.forEach((cast, index) => {
    cast.placement = { startFrame: startFrame + index * 50 };
  });
  return placed;
}

function placeEnhanced() {
  const scenario = createEmptyScenario('recursive', '强化普攻');
  scenario.battle.durationFrames = 650;
  scenario.tracks[0] = createTestTrack('track', 'yvonne');
  scenario.tracks[0].initialState.ultimateEnergy = 220;
  const operator = repo.getOperator('yvonne')!;
  const ultimate = placeSkillGroup({
    scenario,
    operator,
    trackIndex: 0,
    skillGroupKey: 'ultimate',
    startFrame: 1,
    ids: { allocate: () => 'ultimate' },
  });
  let id = 0;
  return placeLibrarySkillGroup({
    scenario: ultimate.scenario,
    operator,
    trackIndex: 0,
    skillGroupKey: 'enhancedBasicAttack',
    startFrame: 67,
    ids: { allocate: () => `stage:${id++}` },
  });
}

describe('Wasm 一次性试排', () => {
  it.each(['continuation', 'compact'] as const)(
    '跨越第零帧、终止线提前、原预览恢复（%s）',
    async mode => {
      const service = createNodeSimulation(repo);
      try {
        for (const startFrame of [-60, 1]) {
          const { scenario, skillCastIds: ids } = placeBasic(startFrame);
          const before = structuredClone(scenario);
          const baselineReceipts = (await service.simulate(scenario, 240)).receiptHistory.toArray();
          const short = await service.planSkillChain(scenario, ids, 55, undefined, mode);
          expect(short.status).toBe(startFrame < 0 ? 'planned' : 'incomplete');
          if (short.status === 'incomplete') expect(short.unresolvedCastIds).toEqual(ids.slice(-1));
          const result = await service.planSkillChain(scenario, ids, 240, undefined, mode);
          expect(result.status).toBe('planned');
          if (result.status === 'planned') {
            expect(result.scenario.tracks[0]!.skillCasts.map(c => c.placement.startFrame)).toEqual(
              [0, 27, 48, 68].map(f => f + startFrame),
            );
          }
          expect(scenario).toStrictEqual(before);
          expect((await service.simulate(scenario, 240)).receiptHistory.toArray()).toStrictEqual(
            baselineReceipts,
          );
        }
      } finally {
        service.clearCache();
      }
    },
  );

  it('伊冯按实际普攻路由反复使用强化 A5，直到重击或预留身份用完', async () => {
    const { scenario, skillCastIds: ids, extension } = placeEnhanced();
    const service = createNodeSimulation(repo);
    try {
      expect(extension).toBeDefined();
      const limited = { ...extension!, reservedCastIds: extension!.reservedCastIds.slice(0, 1) };
      const first = service.planRecursiveSkillChain(scenario, ids[0]!, limited, 650);
      expect(first.complete).toBe(false);
      const result = await service.planSkillChain(
        scenario,
        ids,
        650,
        undefined,
        'continuation',
        extension,
      );
      expect(result.status).toBe('planned');
      if (result.status === 'planned') {
        const keys = result.scenario.tracks[0]!.skillCasts.map(c =>
          c.source.kind === 'operatorSkill' ? c.source.skillKey : '',
        );
        expect(keys.filter(k => k === 'chr_0017_yvonne_ult_attack3_2').length).toBeGreaterThan(1);
        expect(keys.at(-1)).toBe(extension!.terminalSkillKey);
      }
    } finally {
      service.clearCache();
    }
  });
});
