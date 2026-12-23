import {
  compileBattle,
  createEmptyScenario,
  createProjectGameDataRepository,
  createTestTrack,
  firstScenarioEnemy,
  placeSkillGroup,
} from '../compiled/checks.mjs';
import { readdirSync } from 'node:fs';

// 在现有技能组上生成输入，补足项目样本没有覆盖的干员和技能变体。
// 施放条件与失败诊断均由正式模拟器处理，构造阶段不假定施放成功。
function casts(repository, slug) {
  const operator = repository.getOperator(slug);
  let source = createEmptyScenario('battle:' + slug, slug);
  source.battle.resourceRules.initialSp = 300;
  firstScenarioEnemy(source).enemy.editable.hp = 50_000_000;
  const talentStates = Object.fromEntries(operator.talents.map((t, i) => [i, t.levels]));
  const track = createTestTrack('track:' + slug, slug, {
    operator: { talentStates, potential: 5 },
  });
  source.tracks[0] = track;
  track.initialState.ultimateEnergy = compileBattle(
    repository,
    source,
    0,
  ).resources.squad[0].maxUltimateEnergy;

  let id = 0;
  const ids = { allocate: () => slug + ':' + ++id };
  const groups = [
    'battleSkill',
    'basicAttack',
    'comboSkill',
    'ultimate',
    'basicAttack',
    'battleSkill',
    'plungingAttack',
    'finisher',
  ];
  const schedule = groups
    .filter(key => operator.skillGroups.some(g => g.key === key))
    .map(key => [key]);
  for (const group of operator.skillGroups) {
    if (!groups.includes(group.key)) schedule.push([group.key]);
    for (const variant of group.variants ?? []) schedule.push([group.key, variant.key]);
  }
  source.battle.durationFrames = 210 * schedule.length + 120;
  for (const [i, [skillGroupKey, variantKey]] of schedule.entries()) {
    source = placeSkillGroup({
      scenario: source,
      trackIndex: 0,
      operator,
      skillGroupKey,
      variantKey,
      startFrame: 210 * i,
      ids,
    }).scenario;
  }
  for (const frame of [7, 21, 38, 1100]) {
    source.markers.push({
      kind: 'operatorHit',
      owner: { scope: 'operator', trackId: track.id },
      id: ids.allocate(),
      frame,
    });
  }
  return source;
}

function extraEnemies(source) {
  const first = source.level.enemy;
  const next = structuredClone(first);
  next.id = first.id + ':second';
  next.enemy.lifecycle = {
    spawnFrame: 94,
    presenceChanges: [
      { id: 'out', present: false, frame: 104 },
      { id: 'in', present: true, frame: 111 },
    ],
    deathFrame: 840,
  };
  const last = structuredClone(first);
  last.id = first.id + ':third';
  last.enemy.lifecycle = { spawnFrame: 839, presenceChanges: [] };
  last.enemy.editable.hp = 20000;
  source.level = { kind: 'multiEnemies', enemies: [first, next, last] };
  source.battle.enemyAutomaticDeath = true;
  for (const [enemy, frame] of [
    [next, 94],
    [next, 111],
    [last, 839],
    [first, 900],
  ]) {
    source.markers.push({
      kind: 'enemyTargetSwitch',
      id: 'target:' + frame,
      frame,
      enemyId: enemy.id,
    });
  }
}

export async function operatorCases() {
  const suffix = '.generated.ts';
  const slugs = readdirSync(new URL('../../../src/data/operators/', import.meta.url))
    .filter(n => n.endsWith(suffix))
    .map(n => n.slice(0, -suffix.length))
    .sort();
  if (!slugs.length) throw Error('Missing operator definitions');
  const repository = await createProjectGameDataRepository(
    slugs.map(operatorSlug => ({ operatorSlug })),
  );
  const cases = slugs.flatMap(slug =>
    ['solo', 'multi'].map(kind => ({
      name: slug + '-' + kind,
      load() {
        const scenario = casts(repository, slug);
        if (kind === 'multi') extraEnemies(scenario);
        return { repository, scenario, end: scenario.battle.durationFrames };
      },
    })),
  );
  // 覆盖回调中回收旧实体后新加 Buff 的首帧，以及恢复临界帧再次失衡。
  for (const [slug, frame] of [
    ['xaihi', 145],
    ['rossi', 300],
  ]) {
    cases.push({
      name: slug + '-recast',
      load() {
        const scenario = casts(repository, slug);
        const track = scenario.tracks[0];
        const first = track.skillCasts[0];
        track.skillCasts = [first, { ...first, id: 'recast', placement: { startFrame: frame } }];
        scenario.markers = [];
        scenario.battle.durationFrames = 655;
        Object.assign(firstScenarioEnemy(scenario).enemy.editable.stagger, {
          maximum: 1,
          knotThresholds: [],
          brokenDurationFrames: 300,
        });
        return { repository, scenario, end: scenario.battle.durationFrames };
      },
    });
  }
  return cases;
}
