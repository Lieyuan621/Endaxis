import { it, expect } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { firstScenarioEnemy } from '../../../core/project/level';
import type { ScenarioDocument } from '../../../core/project/schema';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { createNodeBattle } from '../nodeSimulation';
import { restoreAndAdvance, skillCast } from '../testSupport/battleFixture';

function twoEnemies() {
  const scenario = createEmptyScenario('multi', '多目标');
  const first = firstScenarioEnemy(scenario);
  const second = { ...structuredClone(first), id: 'enemy:second' };
  scenario.level = { kind: 'multiEnemies', enemies: [first, second] };
  return { scenario, first, second };
}

function simulate(scenario: ScenarioDocument, cut: number, end: number) {
  const session = createNodeBattle(gameDataRepository, scenario, end);
  session.advance(cut);
  const direct = restoreAndAdvance(session, end);
  expect(session.collectResult()).toEqual(direct);
  return direct.receiptHistory.toArray();
}

it.each([1, 2, 3, 4])('莱万汀强化 A%i 按目标分别计数，切面恢复保持双目标命中', stage => {
  const { scenario } = twoEnemies();
  scenario.tracks[0] = createTestTrack('laevatain', 'laevatain', {
    skillCasts: [
      skillCast('enhanced', 'enhancedBasicAttack', `chr_0016_laevat_ult_attack${stage}`, 0),
    ],
  });
  const hits = simulate(scenario, 1, 90).filter(e => e.event === 'DamageApplied');
  const primary = hits.filter(entry => entry.targetId === 'enemy');
  const secondary = hits.filter(entry => entry.targetId === 'enemy:second');
  expect(primary.length).toBeGreaterThan(0);
  expect(secondary.map(entry => entry.frame)).toEqual(primary.map(entry => entry.frame));
  if (stage === 1) expect(primary).toHaveLength(1);
});

it.each(
  (['battleSkill', 'ultimate'] as const).flatMap(skillGroupKey =>
    [false, true].map(primaryAway => ({ skillGroupKey, primaryAway })),
  ),
)(
  '佩丽卡 $skillGroupKey 按命中时在场敌人查询（首敌切出：$primaryAway）',
  ({ skillGroupKey, primaryAway }) => {
    const { scenario, first } = twoEnemies();
    const skill =
      skillGroupKey === 'battleSkill'
        ? 'chr_0004_pelica_normal_skill'
        : 'chr_0004_pelica_ultimate_skill';
    scenario.tracks[0] = createTestTrack('perlica', 'perlica', {
      skillCasts: [skillCast('battle', skillGroupKey, skill, 0)],
    });
    if (primaryAway)
      first.enemy.lifecycle = {
        spawnFrame: 0,
        presenceChanges: [{ id: 'out', frame: 10, present: false }],
      };
    const hits = simulate(scenario, 8, 180).filter(e => e.event === 'DamageApplied');
    expect(hits.map(entry => entry.targetId).sort()).toEqual(
      primaryAway ? ['enemy:second'] : ['enemy', 'enemy:second'],
    );
  },
);

it.each([false, true])(
  '伊冯击杀监听只在真实死亡后返还能量，切面恢复保持订阅（自动死亡=%s）',
  automaticDeath => {
    const { scenario, first } = twoEnemies();
    first.enemy.editable.hp = 1;
    scenario.battle.enemyAutomaticDeath = automaticDeath;
    scenario.tracks[0] = createTestTrack('yvonne', 'yvonne', {
      initialState: { ultimateEnergy: 220 },
      skillCasts: [
        // 当前潜能表不启用这条原生分支，显式开启以验证击杀监听及注销。
        {
          ...skillCast('ultimate', 'ultimate', 'chr_0017_yvonne_ultimate_skill', 0),
          simulationInputs: { initialBlackboard: { has_potential4: 1 } },
        },
        skillCast('enhanced', 'enhancedBasicAttack', 'chr_0017_yvonne_ult_attack1_1', 90),
      ],
    });
    const receipts = simulate(scenario, 80, 600);
    expect(
      receipts.some(
        entry =>
          entry.event === 'EnemyLifecycleChanged' &&
          entry.targetId === 'enemy' &&
          entry.data?.current === 'dead',
      ),
    ).toBe(automaticDeath);
    expect(
      receipts.some(
        entry => entry.event === 'UltimateEnergyChanged' && entry.data?.requestedValue === 66,
      ),
    ).toBe(automaticDeath);
    expect(
      receipts.some(
        entry =>
          entry.event === 'BuffCreated' &&
          entry.data?.buffId === 'buff_chr_0017_yvonne_ultimate_skill_potential4_valid',
      ),
    ).toBe(true);
  },
);

it.each([0, 1, 2])(
  '佩丽卡连携向另一名敌人弹射一次，限数与实体黑板在切面恢复后保持（额外敌人=%i）',
  count => {
    const scenario = createEmptyScenario('chain', '连携弹射');
    const first = firstScenarioEnemy(scenario);
    scenario.level = {
      kind: 'multiEnemies',
      enemies: [
        first,
        ...Array.from({ length: count }, (_, i) => ({
          ...structuredClone(first),
          id: `enemy:extra-${i}`,
        })),
      ],
    };
    scenario.tracks[0] = createTestTrack('perlica', 'perlica', {
      operator: { talentStates: { 0: 2, 1: 1 } },
      skillCasts: [skillCast('combo', 'comboSkill', 'chr_0004_pelica_combo_skill', 60)],
    });
    scenario.tracks[1] = createTestTrack('prepare-no-guard', 'rossi', {
      skillCasts: [skillCast('prepare', 'battleSkill', 'chr_0028_wulfa_normal_skill', 0)],
    });
    const hits = simulate(scenario, 88, 180).filter(
      e => e.event === 'DamageApplied' && e.sourceId === 'perlica',
    );
    expect(hits.map(entry => [entry.frame, entry.targetId])).toEqual(
      count === 0
        ? [[87, 'enemy']]
        : [
            [87, 'enemy'],
            [89, 'enemy:extra-0'],
          ],
    );
  },
);

it.each([false, true])(
  '主目标按轨道顺序、切换标记和死亡切出选择，切面恢复一致（删除初始敌人=%s）',
  withoutInitialEnemy => {
    const { scenario, first, second } = twoEnemies();
    scenario.tracks[0] = createTestTrack('perlica', 'perlica', {
      skillCasts: [0, 90, 180].map((frame, index) =>
        skillCast(`target-hit-${index}`, 'basicAttack', 'chr_0004_pelica_attack1', frame),
      ),
    });
    const third = { ...structuredClone(first), id: 'enemy:third' };
    second.enemy.lifecycle = {
      spawnFrame: 0,
      presenceChanges: [{ id: 'leave', frame: 50, present: false }],
    };
    third.enemy.lifecycle = { spawnFrame: 0, presenceChanges: [], deathFrame: 140 };
    scenario.level = {
      kind: 'multiEnemies',
      enemies: withoutInitialEnemy ? [second, third] : [second, third, first],
    };
    scenario.markers = [{ kind: 'enemyTargetSwitch', id: 'switch', frame: 60, enemyId: third.id }];
    const hits = simulate(scenario, 55, 240).filter(e => e.event === 'DamageApplied');
    expect(hits.map(hit => hit.targetId)).toEqual(
      withoutInitialEnemy
        ? ['enemy:second', 'enemy:third']
        : ['enemy:second', 'enemy:third', 'enemy'],
    );
  },
);

it.each([
  { primarySpawn: 0, secondarySpawn: 0 },
  { primarySpawn: 108, secondarySpawn: 0 },
  { primarySpawn: 108, secondarySpawn: 120 },
])(
  '祀战技能力实体使用有效主目标（出生帧 $primarySpawn / $secondarySpawn）',
  ({ primarySpawn, secondarySpawn }) => {
    const { scenario, first, second } = twoEnemies();
    scenario.tracks[0] = createTestTrack('si', 'si', {
      skillCasts: [skillCast('si-battle', 'battleSkill', 'chr_0036_jsspsi_normal_skill', 29)],
    });
    first.enemy.lifecycle = { spawnFrame: primarySpawn, presenceChanges: [] };
    second.enemy.lifecycle = { spawnFrame: secondarySpawn, presenceChanges: [] };
    scenario.markers = [{ kind: 'enemyTargetSwitch', id: 'switch', frame: 22, enemyId: second.id }];
    const receipts = simulate(scenario, 40, 100);
    const hits = receipts.filter(e => e.event === 'DamageApplied');
    const attachments = receipts.filter(e => e.event === 'ElementalInflictionApplied');
    if (secondarySpawn === 0) {
      expect(hits.length).toBeGreaterThan(0);
      expect(attachments.length).toBeGreaterThan(0);
      expect(new Set([...hits, ...attachments].map(e => e.targetId))).toEqual(
        new Set(['enemy:second']),
      );
    } else {
      expect(hits).toEqual([]);
      expect(attachments).toEqual([]);
    }
  },
);

it.each([0, 120])('祀 A1 持续命中盒查询真实在场集合（首敌出生 %s）', primarySpawn => {
  const { scenario, first } = twoEnemies();
  scenario.tracks[0] = createTestTrack('si', 'si', {
    skillCasts: [skillCast('si-attack', 'basicAttack', 'chr_0036_jsspsi_attack1', 0)],
  });
  first.enemy.lifecycle = { spawnFrame: primarySpawn, presenceChanges: [] };
  const hits = simulate(scenario, 3, 60).filter(e => e.event === 'DamageApplied');
  const secondary = hits.filter(hit => hit.targetId === 'enemy:second');
  expect(secondary.length).toBeGreaterThan(0);
  expect(hits.filter(hit => hit.targetId === 'enemy').map(hit => hit.frame)).toEqual(
    primarySpawn === 0 ? secondary.map(hit => hit.frame) : [],
  );
});

it.each([
  { exits: 0, targets: ['enemy', 'enemy:second'] },
  { exits: 1, targets: ['enemy:second'] },
  { exits: 2, targets: [] },
])('狼卫连携在触发目标离场后改选主目标，无目标时不发射（离场 $exits 名）', ({ exits, targets }) => {
  const { scenario, first, second } = twoEnemies();
  scenario.tracks[0] = createTestTrack('wulfgard', 'wulfgard', {
    skillCasts: [
      skillCast('battle', 'battleSkill', 'chr_0006_wolfgd_normal_skill', 0),
      skillCast('combo', 'comboSkill', 'chr_0006_wolfgd_combo_skill', 96),
    ],
  });
  for (const target of [first, second].slice(0, exits)) {
    target.enemy.lifecycle = {
      spawnFrame: 0,
      presenceChanges: [{ id: `out-${target.id}`, frame: 80, present: false }],
    };
  }
  const receipts = simulate(scenario, 79, 180);
  expect(receipts.some(e => e.event === 'ComboWindowOpened' && e.frame < 80)).toBe(true);
  expect(receipts.some(e => e.event === 'SkillStarted' && e.data?.castId === 'combo')).toBe(true);
  expect(
    receipts.filter(e => e.event === 'ProjectileLaunched' && e.data?.castId === 'combo'),
  ).toHaveLength(targets.length ? 1 : 0);
  const hits = receipts.filter(e => e.event === 'DamageApplied' && e.data?.castId === 'combo');
  expect([...new Set(hits.map(hit => hit.targetId))]).toEqual(targets);
});

it('两个敌人的附着实例号相同时，伊冯同帧消耗仍分别触发祀的连携', () => {
  const { scenario } = twoEnemies();
  scenario.tracks[0] = createTestTrack('tangtang', 'tangtang', {
    skillCasts: [skillCast('attach', 'battleSkill', 'chr_0027_tangtang_normal_skill', 0)],
  });
  scenario.tracks[1] = createTestTrack('yvonne', 'yvonne', {
    skillCasts: [skillCast('consume', 'battleSkill', 'chr_0017_yvonne_normal_skill', 80)],
  });
  scenario.tracks[2] = createTestTrack('si', 'si');
  const receipts = simulate(scenario, 95, 130);
  const consumed = receipts.filter(e => e.event === 'BuffConsumed' && e.data?.castId === 'consume');
  expect(consumed.map(e => e.targetId).sort()).toEqual(['enemy', 'enemy:second']);
  expect(new Set(consumed.map(e => e.data?.instanceId)).size).toBe(1);
  expect(
    receipts.filter(e => e.event === 'ComboWindowOpened' && e.sourceId === 'si').map(e => e.frame),
  ).toEqual([consumed[0]!.frame, consumed[0]!.frame]);
});

function withSoulPart() {
  const { scenario, first } = twoEnemies();
  scenario.tracks[0] = createTestTrack('si', 'si', {
    skillCasts: [
      skillCast('place', 'battleSkill', 'chr_0036_jsspsi_normal_skill', 0),
      skillCast('return', 'battleSkill', 'chr_0036_jsspsi_normal_skill_1', 43),
    ],
  });
  // 主体临时离场，使攻击选中留在场上的独立部位。
  first.enemy.lifecycle = {
    spawnFrame: 0,
    presenceChanges: [{ id: 'out', frame: 80, present: false }],
  };
  return { scenario, first };
}

it('伤害从墨影转移到主体时，事件按原部位的标签找到墨影', () => {
  const { scenario, first } = withSoulPart();
  scenario.tracks[1] = createTestTrack('arcane', 'arcane', {
    skillCasts: [skillCast('attack', 'basicAttack', 'chr_0032_lizhiyan_attack1', 113)],
  });
  const receipts = simulate(scenario, 110, 140);
  const part = receipts.find(
    e => e.event === 'DamageApplied' && e.targetId === first.id && e.data?.transferredSourceId,
  )?.data?.transferredSourceId;
  expect(part).toBeDefined();
  const link = receipts.find(
    e => e.event === 'BuffCreated' && e.data?.buffId === 'buff_chr_0036_jsspsi_xianjing_linkline_2',
  );
  expect(link?.sourceId).toBe(first.id);
  expect(link?.targetId).toBe(part);
});

it('汤汤命中墨影时，寒冷爆发挂在主体上，切面恢复后的延迟伤害仍指向原部位', () => {
  const { scenario, first } = withSoulPart();
  scenario.tracks[1] = createTestTrack('tangtang', 'tangtang', {
    skillCasts: [skillCast('ice', 'battleSkill', 'chr_0027_tangtang_normal_skill', 82)],
  });
  const events = simulate(scenario, 120, 150);
  const damage = events.filter(e => e.event === 'DamageApplied' && e.targetId === first.id);
  const source = damage.find(e => e.data?.castId === 'ice')?.data?.transferredSourceId;
  expect(source).toBeDefined();
  const burst = damage.find(e => e.data?.buffId === 'buff_common_cryst_cryst_triggered');
  expect(burst?.frame).toBeGreaterThan(120);
  expect(burst?.data?.transferredSourceId).toBe(source);
});
