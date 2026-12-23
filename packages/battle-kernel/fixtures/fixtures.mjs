import {
  createEmptyScenario,
  createProjectGameDataRepository,
  createTestTrack,
  firstScenarioEnemy,
  placeSkillGroup,
} from '../compiled/checks.mjs';

const index = await createProjectGameDataRepository(
  ['rossi', 'perlica', 'xaihi', 'antal', 'mimino'].map(operatorSlug => ({
    operatorSlug,
    weaponSlug: 'wpn_sword_0022',
  })),
);
export function prepare({
  schedule = [
    [0, 1],
    [19, 2],
    [38, 3],
  ],
  end = 300,
  skill = 12,
  trait = 4,
  seed,
  defense = 100,
  actor = 'rossi',
  party = [actor],
  automatic = true,
  weaponSlug = party.includes('rossi') ? 'wpn_sword_0022' : null,
} = {}) {
  const weapon = weaponSlug ? index.getWeapon(weaponSlug) : null;
  if (weaponSlug && !weapon) throw Error('Missing weapon definition');
  const scenario = createEmptyScenario('fixture', '内核验证');
  const s = scenario.battle;
  s.prepFrames = 0;
  s.durationFrames = end;
  s.automaticControlSwitches = automatic;
  if (seed !== undefined) s.random = { mode: 'sampled', globalSeed: seed };
  const enemy = firstScenarioEnemy(scenario).enemy.editable;
  enemy.hp = 1_000_000_000;
  enemy.defense = defense;
  let id = 0;
  for (const [slot, slug] of party.entries()) {
    const operator = index.getOperator(slug);
    if (!operator) throw Error('Missing operator ' + slug);
    const t = (scenario.tracks[slot] = createTestTrack('fixture:attacker' + (slot || ''), slug, {
      operator: {
        skillLevels: { basicAttack: skill, battleSkill: 12, comboSkill: 12, ultimate: 12 },
        talentStates: Object.fromEntries(operator.talents.map((_, index) => [index, 0])),
      },
      weapon:
        slug === 'rossi' && weapon
          ? { weaponSlug, level: 90, tuned: true, potential: 0, traitLevels: [9, 9, trait] }
          : null,
    }));
    const chain = placeSkillGroup({
      scenario,
      trackIndex: slot,
      operator,
      skillGroupKey: 'basicAttack',
      startFrame: 0,
      ids: { allocate: () => String(++id) },
    }).scenario.tracks[slot].skillCasts;
    t.skillCasts = schedule.flatMap(([frame, n, which = 0], i) =>
      which === slot
        ? [{ source: chain[n - 1].source, id: 'press-' + i, placement: { startFrame: frame } }]
        : [],
    );
  }
  return { scenario, repository: index, end };
}
