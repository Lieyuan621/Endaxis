import { restoreAndAdvance } from '../testSupport/battleFixture';
import { createNodeBattle } from '../nodeSimulation';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { operatorOwner } from '../../../core/project/scenarioMarkers';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import type { TrackDocument } from '../../../core/project/schema';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

it.each([null, 0])('别礼开场普攻夹战技：切入帧 %s 决定旁路，不隐式切主控', async switchFrame => {
  const scenario = createEmptyScenario('last-rite-control', '公开轴主控最小对照');
  scenario.battle.automaticControlSwitches = false;
  const track: TrackDocument = createTestTrack('last-rite', 'last-rite', {
    skillCasts: [
      {
        id: 'a1',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: 'chr_0026_lastrite_attack1',
        },
        placement: { startFrame: 3 },
      },
      {
        id: 'battle',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'battleSkill',
          skillKey: 'chr_0026_lastrite_normal_skill',
        },
        placement: { startFrame: 16 },
      },
      {
        id: 'a2',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: 'chr_0026_lastrite_attack2',
        },
        placement: { startFrame: 24 },
      },
    ],
  });
  scenario.tracks[3] = track;
  scenario.tracks[0] = {
    ...structuredClone(track),
    id: 'arcane',
    operator: { ...track.operator!, operatorSlug: 'arcane' },
    skillCasts: [],
  };
  if (switchFrame !== null)
    scenario.markers.push({
      kind: 'controlSwitch' as const,
      id: 'control',
      frame: switchFrame,
      owner: operatorOwner(scenario, 3),
    });
  const before = structuredClone(scenario);
  const run = await createEditorSimulationService().simulate(scenario, 60);
  const runReceipts = run.receiptHistory.toArray();
  const controlled = switchFrame !== null;
  expect(
    runReceipts.filter(e => e.event === 'UltimateEnergyChanged' && e.targetId === 'arcane'),
  ).toContainEqual(
    expect.objectContaining({ data: expect.objectContaining({ actualValue: 6.5 }) }),
  );
  expect(run.executionDiagnostics).toEqual([]);
  expect(
    runReceipts.some(e => e.event === 'SkillSwitchedToBuff' && e.data?.castId === 'battle'),
  ).toBe(controlled);
  expect(
    runReceipts.some(
      e => e.event === 'SkillInterrupted' && e.frame === 16 && e.data?.castId === 'a1',
    ),
  ).toBe(!controlled);
  expect(
    runReceipts.some(
      e => e.event === 'SkillInputResolvedToDifferentSkill' && e.data?.castId === 'a2',
    ),
  ).toBe(!controlled);
  // 主控还有原生停帧，旧轴固定间隔不因此自动成为有效间隔；强制输入仍执行 A2。
  expect(
    runReceipts.find(e => e.event === 'SkillInputProcessed' && e.data?.castId === 'a2')?.data,
  ).toMatchObject({ skillId: 'chr_0026_lastrite_attack2', accepted: true });
  expect(runReceipts.some(e => e.frame < 0)).toBe(false);
  expect(scenario).toEqual(before);
  // 战技条件已创建后保存，再执行重击；恢复要保留 Buff 条件实例及变量。
  const followup = structuredClone(scenario);
  followup.tracks[3]!.operator!.potential = 1;
  followup.tracks[3]!.skillCasts.push({
    id: 'heavy',
    source: {
      kind: 'operatorSkill',
      skillGroupKey: 'basicAttack',
      skillKey: 'chr_0026_lastrite_attack4',
    },
    placement: { startFrame: 100 },
  });
  const original = createNodeBattle(gameDataRepository, followup);
  original.advance(60);
  const uninterrupted = restoreAndAdvance(original, 220);
  const full = original.collectResult();
  expect(
    full.receiptHistory
      .toArray()
      .some(e => e.event === 'DamageApplied' && e.data?.castId === 'heavy'),
  ).toBe(true);
  expect(uninterrupted).toEqual(full);
});
