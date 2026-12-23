import { restoreAndAdvance } from '../testSupport/battleFixture';
import { createNodeBattle } from '../nodeSimulation';
import { describe, expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { firstScenarioEnemy } from '../../../core/project/level';
import { projectTimelineEffects } from '../../../core/projection/enemyEffectViz';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { projectPhysicalStatusDisplay } from '../../../ui/timeline/results/physicalStatusDisplay';
import {
  projectTimelineHitOccurrences,
  projectTimelineHitReceipts,
  projectTimelineHitDetailEntries,
} from '../../../ui/timeline/results/timelineHitEffects';
import { placeSkillGroup } from '../../editor/skillGroupPlacement';

const operator = gameDataRepository.getOperator('mimino')!;
const weapon = gameDataRepository.getWeapon('wpn_pistol_0013')!;

function place(group: 'battleSkill' | 'basicAttack') {
  const scenario = createEmptyScenario('mimino', '米米诺');
  scenario.battle.durationFrames = 700;
  scenario.battle.resourceRules = { maxSp: 300, initialSp: 300, spRecoveryPerSecond: 0 };
  firstScenarioEnemy(scenario).enemy.editable.hp = 1_000_000;
  scenario.tracks[0] = createTestTrack('mimino', operator.slug, {
    operator: { talentStates: { 0: 2, 1: 2 } },
    initialState: { ultimateEnergy: 130 },
    weapon: {
      weaponSlug: weapon.slug,
      level: 90,
      tuned: true,
      potential: 5,
      traitLevels: weapon.traits.map(trait => trait.levelCount),
    },
  });
  scenario.tracks[1] = createTestTrack('ally', 'chen-qianyu');
  let nextId = 0;
  return placeSkillGroup({
    scenario,
    trackIndex: 0,
    operator,
    skillGroupKey: group,
    startFrame: 5,
    ids: { allocate: kind => `${kind}:${nextId++}` },
  }).scenario;
}

describe('米米诺与明日之星', () => {
  it('守备单元命中后替换战技，区域肃清给全队提供持续增益，恢复发射中的切面不丢落点', () => {
    const scenario = place('battleSkill');
    const session = createNodeBattle(gameDataRepository, scenario);
    session.advance(18);
    const uninterruptedReceipts = restoreAndAdvance(session, 175).receiptHistory.toArray();
    const entries = session.collectResult().receiptHistory.toArray();
    expect(uninterruptedReceipts).toEqual(entries);
    expect(entries.filter(x => x.event === 'SpChanged').map(x => x.data?.actualValue)).toEqual([
      -100, 50, -50,
    ]);
    const frames = (buffId: string, targetId: string, event: 'BuffApplied' | 'BuffFinished') =>
      entries
        .filter(x => x.event === event && x.targetId === targetId && x.data?.buffId === buffId)
        .map(x => x.frame);
    const skillAt = (frame: number) =>
      entries
        .filter(x => x.event === 'SkillSlotChanged' && x.sourceId === 'mimino' && x.frame <= frame)
        .at(-1)?.data?.targetSkillKey;
    expect(skillAt(22)).toBe('chr_0039_mimino_normal_skillcombo');
    expect(skillAt(34)).toBe('chr_0039_mimino_normal_skill');
    const mark = 'buff_chr_0039_mimino_normal_skill_frozen';
    expect(frames(mark, 'enemy', 'BuffApplied')).toEqual([22]);
    expect(frames(mark, 'enemy', 'BuffFinished')).toEqual([34]);
    expect(frames('buff_physical_no_guard', 'enemy', 'BuffApplied')).toEqual([34]);
    const physical = projectPhysicalStatusDisplay(entries, 175, () => 0);
    expect(physical).toMatchObject([
      { buffId: 'buff_physical_no_guard', startFrame: 34, layers: 1 },
    ]);
    const castId = scenario.tracks[0]!.skillCasts[1]!.id;
    const effects = projectTimelineEffects(entries, 175, { physicalStatuses: physical });
    const hits = projectTimelineHitReceipts(entries, undefined, effects.skillDamages);
    const markers = projectTimelineHitOccurrences(hits).get(castId);
    expect(markers).toMatchObject([{ frame: 34 }]);
    const damage = entries.find(e => e.event === 'DamageApplied' && e.frame === 34)!;
    expect(damage.data?.castId).toBe(castId);
    expect(projectTimelineHitDetailEntries(hits, castId, markers![0]!.hitId)).toContain(damage);
    expect(effects.enemies.get(undefined)?.damageHits ?? []).not.toContain(damage);
    for (const member of ['mimino', 'ally']) {
      expect(frames('buff_wpn_pistol_0013_up', member, 'BuffApplied')).toEqual([34]);
      for (const id of ['buff_common_affixes_enhance_physical', 'buff_common_affixes_shelter']) {
        expect(frames(id, member, 'BuffApplied')).toEqual([34, 124]);
        expect(frames(id, member, 'BuffFinished')).toEqual([124, 153]);
      }
    }
  });

  it.each([30, 120])(
    '守备单元落地后只生成一次临时守备区，按爆炸时在场的敌人结算（第 %i 帧出生）',
    spawnFrame => {
      const scenario = place('battleSkill');
      scenario.tracks[0]!.skillCasts.splice(1);
      const first = firstScenarioEnemy(scenario);
      first.enemy.lifecycle = { spawnFrame, presenceChanges: [] };
      scenario.level = { kind: 'multiEnemies', enemies: [first] };
      const session = createNodeBattle(gameDataRepository, scenario);
      session.advance(25);
      const uninterruptedReceipts = restoreAndAdvance(session, 200).receiptHistory.toArray();
      const entries = session.collectResult().receiptHistory.toArray();
      expect(uninterruptedReceipts).toEqual(entries);
      // 第 28 帧落地，落地技能前 30 帧按双倍速推进，故第 43 帧爆炸。
      const applied = (id: string) =>
        entries.filter(e => e.event === 'BuffApplied' && e.data?.buffId === id);
      expect(applied('buff_chr_0039_mimino_normal_skill_frozen')).toHaveLength(0);
      expect(
        applied('buff_chr_0039_mimino_normal_skill_Aura')
          .filter(e => e.targetId === 'ally')
          .map(e => e.frame),
      ).toEqual([43]);
      const hits = spawnFrame === 30 ? [43] : [];
      expect(entries.filter(e => e.event === 'DamageApplied').map(e => e.frame)).toEqual(hits);
      expect(applied('buff_physical_no_guard').map(e => e.frame)).toEqual(hits);
    },
  );

  it.each([
    { name: '持续锁定标记目标，首次射击命中', switchTarget: false, detach: 294 },
    { name: '切换主目标，直到范围攻击才命中原目标', switchTarget: true, detach: 313 },
  ])('$name 后击落守备单元，30 帧后爆炸并生成武装守备区', ({ switchTarget, detach }) => {
    const scenario = place('battleSkill');
    if (switchTarget) {
      const first = firstScenarioEnemy(scenario);
      scenario.level = {
        kind: 'multiEnemies',
        enemies: [first, { ...structuredClone(first), id: 'enemy:second' }],
      };
      scenario.markers.push({
        kind: 'enemyTargetSwitch',
        id: 'retarget',
        frame: 42,
        enemyId: 'enemy:second',
      });
    }
    const track = scenario.tracks[0]!;
    track.skillCasts.splice(1);
    track.skillCasts.push(
      {
        id: 'ult',
        placement: { startFrame: 80 },
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'ultimate',
          skillKey: 'chr_0039_mimino_ultimate_skill',
        },
      },
      {
        id: 'combo',
        placement: { startFrame: 275 },
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'comboSkill',
          skillKey: 'chr_0039_mimino_combo_skill',
        },
      },
    );
    const session = createNodeBattle(gameDataRepository, scenario);
    session.advance(650);
    const entries = session.collectResult().receiptHistory.toArray();
    expect(
      entries
        .filter(
          x =>
            x.sourceId === 'mimino' &&
            (x.event === 'ComboWindowOpened' || x.event === 'ComboWindowConsumed'),
        )
        .map(x => [x.event, x.frame]),
    ).toEqual([
      ['ComboWindowOpened', 142],
      ['ComboWindowConsumed', 275],
    ]);
    expect(
      entries.find(
        x =>
          x.event === 'BuffApplied' &&
          x.data?.buffId === 'buff_chr_0039_mimino_ultimate_skill_vulnerable_physical_kid',
      )?.buffAttributeEffects,
    ).toContainEqual(
      expect.objectContaining({
        attribute: 'physicalVulnerabilityIncrease',
        value: expect.closeTo(0.125645, 5),
      }),
    );
    const mark = 'buff_chr_0039_mimino_normal_skill_frozen';
    const hits = entries.filter(x => x.event === 'DamageApplied');
    expect(hits.find(x => x.frame >= 294 && x.targetId === 'enemy')?.frame).toBe(detach);
    expect(entries.find(x => x.event === 'BuffFinished' && x.data?.buffId === mark)).toMatchObject({
      frame: detach,
      targetId: 'enemy',
    });
    const explosion = detach + 30;
    const delayedHit = hits.find(x => x.frame === explosion && x.targetId === 'enemy')!;
    const effects = projectTimelineEffects(entries, 650, {
      targetIds: switchTarget ? ['enemy', 'enemy:second'] : ['enemy'],
    });
    expect(effects.enemies.get('enemy')?.damageDisplayOwners?.[delayedHit.sequence]?.buffId).toBe(
      mark,
    );
    // 同一次爆炸对标记目标挂在状态上，其余目标仍能从技能块查看。
    expect(effects.enemies.get('enemy')?.damageHits).toContain(delayedHit);
    const receipts = projectTimelineHitReceipts(entries, undefined, effects.skillDamages);
    const castId = track.skillCasts[0]!.id;
    const markers = projectTimelineHitOccurrences(receipts).get(castId) ?? [];
    const blast = markers.filter(hit => hit.frame === explosion);
    expect(blast.flatMap(hit => hit.label.damage.map(d => d.targetId))).toEqual(
      switchTarget ? ['enemy:second'] : [],
    );
    if (switchTarget) {
      const detail = projectTimelineHitDetailEntries(receipts, castId, blast[0]!.hitId, explosion);
      expect(detail.filter(e => e.event === 'DamageApplied').map(e => e.targetId)).toEqual([
        'enemy:second',
      ]);
    }
    expect(
      entries
        .filter(
          x =>
            (x.event === 'BuffApplied' || x.event === 'BuffFinished') &&
            x.targetId === 'ally' &&
            x.data?.buffId === 'buff_chr_0039_mimino_normal_skill_Aura02',
        )
        .map(x => [x.event, x.frame]),
    ).toEqual([
      ['BuffApplied', explosion],
      ['BuffFinished', explosion + 300],
    ]);
    expect(
      hits
        .filter(x => x.frame === explosion)
        .map(x => x.targetId)
        .sort(),
    ).toEqual(switchTarget ? ['enemy', 'enemy:second'] : ['enemy']);
  });

  it('五段普攻共命中八次，主控重击先结算 16 点失衡再结算生命伤害', () => {
    const session = createNodeBattle(gameDataRepository, place('basicAttack'));
    session.advance(120);
    const entries = session
      .collectResult()
      .receiptHistory.toArray()
      .filter(x => x.event === 'PoiseApplied' || x.event === 'DamageApplied');
    expect(entries.filter(x => x.event === 'DamageApplied')).toHaveLength(8);
    expect(entries.slice(-2)).toMatchObject([
      { event: 'PoiseApplied', frame: 98, data: { actualDelta: -16 } },
      { event: 'DamageApplied', frame: 98 },
    ]);
  });
});
