import { createTestTrack } from '../../../core/project/fixtures/track';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { arcane } from '../../../data/operators/arcane.generated';
import { placeSkillGroup } from '../../editor/skillGroupPlacement';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

it('诀处决按原生分段与目标触发间隔执行，不合并成旧版单次伤害', async () => {
  let scenario = createEmptyScenario('arcane-finisher', '诀处决');
  scenario.tracks[0] = createTestTrack('arcane', arcane.slug);
  let id = 0;
  scenario = placeSkillGroup({
    scenario,
    trackIndex: 0,
    operator: arcane,
    skillGroupKey: 'finisher',
    startFrame: 1,
    ids: { allocate: kind => `${kind}:${++id}` },
  }).scenario;
  const runReceipts = (
    await createEditorSimulationService().simulate(scenario, 200)
  ).receiptHistory.toArray();
  const damage = runReceipts.filter(e => e.event === 'DamageApplied');
  expect(damage).toHaveLength(6);
  expect(damage.every(e => e.data?.skillType === 'finisher')).toBe(true);
  const base = damage.map(e => e.data?.baseDamage as number);
  for (const value of base.slice(0, 5)) expect(value).toBeCloseTo(base[0]!, 4);
  expect(base[5]! / base[0]!).toBeCloseTo(5, 5);
  expect(new Set(damage.map(e => e.data?.castId)).size).toBe(1);
  // 原生时间轴包含结束帧：局部 32 帧立即命中，35 帧已超过 0.067 秒间隔。
  expect(damage.map(hit => hit.frame)).toEqual([8, 11, 14, 33, 36, 37]);
});
