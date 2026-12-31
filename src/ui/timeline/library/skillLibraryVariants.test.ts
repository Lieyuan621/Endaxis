import { expect, it } from 'vitest';
import { placeSkillGroup } from '../../../application/editor/skillGroupPlacement';
import { createNodeSimulation } from '../../../application/simulation/nodeSimulation';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { projectSkillCastTiming } from '../../../core/projection/timelineDisplayTime';
import { groupTimelineReceipts } from '../../../core/projection/timelineReceipts';
import { gameDataRepository } from '../../../data/gameDataRepository';
import {
  camille,
  laevatain,
  liino,
  tangtang,
  typhoeus,
  yvonne,
  zhuangFangyi,
} from '../../../data/operators';
import { projectTimelineTrack } from '../timelineEditorViewModel';
import {
  collectBasicAttackBindings,
  groupSkillLibrary,
  indexBasicAttackChanges,
  recommendLibraryEntry,
} from './skillLibraryVariants';
import { indexSkillSlotChanges, lastSkillActionFrame } from './skillSlotTimeline';

const service = createNodeSimulation(gameDataRepository);

it.each([
  [typhoeus, 'battleSkill', 0, ['enhancedBasicAttack', 'floatingComboSkill']],
  [laevatain, 'ultimate', 300, ['enhancedBasicAttack', 'enhancedBattleSkill']],
  [yvonne, 'ultimate', 220, ['enhancedBasicAttack']],
  [
    zhuangFangyi,
    'ultimate',
    240,
    ['enhancedBasicAttack', 'enhancedBattleSkill', 'enhancedComboSkill'],
  ],
  [camille, 'ultimate', 130, ['replacementBattleSkill']],
  [liino, 'battleSkill', 0, ['stanceTermination']],
] as const)(
  '$0.slug 的变种取自实际模拟，按接续位置推荐，状态结束后恢复',
  async (operator, trigger, energy, expected) => {
    const scenario = createEmptyScenario(operator.slug, operator.slug);
    scenario.battle.durationFrames = 900;
    const operatorId = 'track:1';
    const track = createTestTrack(operatorId, operator.slug, {
      initialState: { ultimateEnergy: energy },
    });
    scenario.tracks[0] = track;
    const { skillLibrary } = projectTimelineTrack(track, 0, gameDataRepository);
    const groups = groupSkillLibrary(skillLibrary);
    expect(groups).toHaveLength(skillLibrary.length - expected.length);
    const inputs: [string, number][] = [[trigger, 0]];
    if (operator === liino) inputs.push(['stanceTermination', 120]);
    let next = scenario;
    for (const [skillGroupKey, startFrame] of inputs) {
      next = placeSkillGroup({
        scenario: next,
        trackIndex: 0,
        operator,
        skillGroupKey,
        startFrame,
        ids: { allocate: () => skillGroupKey },
      }).scenario;
    }
    const run = await service.simulate(next, 900);
    const { actions, effects } = groupTimelineReceipts(run.receiptHistory.toArray());
    const slotAtFrame = indexSkillSlotChanges(actions);
    const basicAttackAtFrame = indexBasicAttackChanges(
      collectBasicAttackBindings(operator),
      operatorId,
      effects,
    );
    const variantsAt = (frame: number) =>
      groups
        .map(group =>
          recommendLibraryEntry(group, operator, {
            frame,
            operatorId,
            slotAtFrame,
            basicAttack: basicAttackAtFrame(frame),
          }),
        )
        .filter(entry => entry.nameKey)
        .map(entry => entry.skillGroupKey);
    const last = lastSkillActionFrame(projectSkillCastTiming(actions));
    expect(variantsAt(-1)).toEqual([]);
    expect(variantsAt(operator === liino ? 119 : last)).toEqual(expected);
    expect(variantsAt(operator === liino ? last : 900)).toEqual([]);
  },
);

it('同一干员的多次浮空分别结束，其他干员、禁用和释放的实例不影响取样', () => {
  const buffId = 'buff_chr_0034_typhoea_floatingmode';
  const change = (frame: number, instanceId: number, enabled = true, targetId = 'a') => ({
    sequence: frame,
    frame,
    time: frame / 30,
    event: 'BuffApplied' as const,
    targetId,
    data: { buffId, instanceId, enabled },
  });
  const at = indexBasicAttackChanges(collectBasicAttackBindings(typhoeus), 'a', [
    change(0, 1, true, 'b'),
    change(2, 2),
    change(6, 3),
    { ...change(7, 2), event: 'BuffFinished' },
    { ...change(8, 3, false), event: 'BuffEnabledChanged' },
    { ...change(9, 3), event: 'BuffEnabledChanged' },
    { ...change(10, 3), event: 'BuffReleased' },
  ]);
  expect(at(1)).toBeUndefined();
  expect(at(7)).toEqual({ kind: 'mode', skillKey: 'chr_0034_typhoea_floating_attack1' });
  expect(at(8)).toBeUndefined();
  expect(at(9)).toBe(at(7));
  expect(at(10)).toBeUndefined();
});

const normalHeavy = 'chr_0017_yvonne_attack5';
const enhancedHeavy = 'chr_0017_yvonne_ult_attack_end';

async function yvonneAttackAt(
  talent: number,
  options: { cold?: boolean; ultimate?: boolean; consume?: boolean } = {},
) {
  let scenario = createEmptyScenario('yvonne-routing', '伊冯普攻推荐');
  scenario.battle.durationFrames = 650;
  scenario.tracks[0] = createTestTrack('yv', yvonne.slug, {
    operator: { talentStates: { 0: talent } },
    initialState: { ultimateEnergy: 220 },
  });
  scenario.tracks[1] = createTestTrack('tt', tangtang.slug);
  const place = (
    trackIndex: 0 | 1,
    skillGroupKey: string,
    startFrame: number,
    skillKey?: string,
  ) => {
    scenario = placeSkillGroup({
      scenario,
      trackIndex,
      operator: trackIndex === 0 ? yvonne : tangtang,
      skillGroupKey,
      startFrame,
      skillKey,
      ids: { allocate: () => `cast-${startFrame}` },
    }).scenario;
  };
  if (options.cold !== false) place(1, 'battleSkill', 0);
  place(0, 'battleSkill', 80);
  if (options.ultimate) place(0, 'ultimate', 120);
  if (options.consume) place(0, 'basicAttack', 240, normalHeavy);
  const run = await service.simulate(scenario, 650);
  const { effects } = groupTimelineReceipts(run.receiptHistory.toArray());
  return indexBasicAttackChanges(collectBasicAttackBindings(yvonne), 'yv', effects);
}

it.each([1, 2])('科技连击 %i 级实际冻结后才能直接重击，未使用会到期', async level => {
  const at = await yvonneAttackAt(level);
  expect(at(106)).toBeUndefined();
  expect(at(107)).toEqual({ kind: 'override', skillKey: normalHeavy });
  expect(at(555)).toBe(at(107));
  expect(at(556)).toBeUndefined();
});

it('天赋关闭或战技未造成专属冻结时保留原普攻', async () => {
  expect((await yvonneAttackAt(0))(115)).toBeUndefined();
  expect((await yvonneAttackAt(2, { cold: false }))(115)).toBeUndefined();
});

it('科技连击优先于强化模式和后登记的收尾，消费后恢复强化组，再切到强化重击', async () => {
  const pending = await yvonneAttackAt(2, { ultimate: true });
  const consumed = await yvonneAttackAt(2, { ultimate: true, consume: true });
  expect(pending(391)).toEqual({ kind: 'override', skillKey: normalHeavy });
  expect(consumed(240)).toEqual({ kind: 'override', skillKey: normalHeavy });
  expect(consumed(261)).toEqual({ kind: 'mode', skillKey: 'chr_0017_yvonne_ult_attack1_1' });
  expect(consumed(391)).toEqual({ kind: 'override', skillKey: enhancedHeavy });
  expect(consumed(480)).toBeUndefined();
});
