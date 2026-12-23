import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { scenario } from './scenario.mjs';

const specs = [
  {
    name: '投射物与子技能',
    party: [['camille', 'wpn_lance_0015']],
    schedule: [
      [10, 0, 'battleSkill'],
      [190, 0, 'battleSkill'],
    ],
  },
  {
    name: '四人连携',
    party: [
      ['endministrator', 'wpn_sword_0021'],
      ['lifeng', 'wpn_lance_0010'],
      ['chen-qianyu', 'wpn_sword_0005'],
      ['pogranichnik', 'wpn_sword_0012'],
    ],
    schedule: [
      [0, 0, 'basicAttack', 0],
      [21, 0, 'basicAttack', 1],
      [45, 0, 'basicAttack', 2],
      [70, 0, 'basicAttack', 3],
      [112, 0, 'basicAttack', 4],
      [25, 1, 'battleSkill'],
      [120, 2, 'comboSkill'],
      [155, 0, 'comboSkill'],
      [202, 1, 'comboSkill'],
      [306, 0, 'battleSkill'],
      [425, 3, 'battleSkill'],
    ],
  },
  {
    name: '战技替换',
    party: [
      ['mifu', 'wpn_claym_0017'],
      ['chen-qianyu', 'wpn_sword_0005'],
    ],
    schedule: [
      [-149, 1, 'battleSkill'],
      [-94, 1, 'battleSkill'],
      [-38, 1, 'battleSkill'],
      [0, 0, 'battleSkill', 0],
      [32, 0, 'battleSkill', 1],
      [79, 0, 'battleSkill', 2],
    ],
  },
];

export const examplesURL = new URL('../examples/Endaxis_Kernel.json', import.meta.url);
export async function createExamples(host) {
  const {
    createProjectGameDataRepository,
    createEmptyProject,
    createEmptyScenario,
    createTestTrack,
    placeSkillGroup,
    firstScenarioEnemy,
    serializeProjectDocument,
  } = host ?? (await import('../compiled/checks.mjs'));
  const operators = specs.flatMap(s =>
    s.party.map(([operatorSlug, weaponSlug]) => ({ operatorSlug, weaponSlug })),
  );
  const repo = await createProjectGameDataRepository(operators);
  const doc = createEmptyProject({
    projectId: 'kernel',
    createdWith: 'Endaxis',
    createdAt: '2026-12-20T00:00:00.000Z',
  });
  doc.scenarios = specs.map(({ name, party, schedule }, i) => {
    const s = createEmptyScenario('kernel:scenario:' + (i + 1), name);
    s.battle.durationFrames = 900;
    s.battle.resourceRules.initialSp = 300;
    firstScenarioEnemy(s).enemy.editable.hp = 10000000;
    const row = party.map(([slug, weaponSlug], slot) => {
      const operator = repo.getOperator(slug);
      const talentStates = Object.fromEntries(operator.talents.map((t, j) => [j, t.levels]));
      s.tracks[slot] = createTestTrack(s.id + ':track:' + slot, slug, {
        operator: { talentStates },
        weapon: { weaponSlug, level: 90, tuned: true, potential: 0, traitLevels: [9, 9, 4] },
      });
      return operator;
    });
    let count = 0;
    const ids = { allocate: () => s.id + ':cast:' + ++count };
    for (const [frame, slot, key, index] of schedule) {
      const track = s.tracks[slot];
      const next = placeSkillGroup({
        scenario: s,
        trackIndex: slot,
        operator: row[slot],
        skillGroupKey: key,
        startFrame: frame,
        ids,
      }).scenario.tracks[slot];
      const added = next.skillCasts.filter(x => !track.skillCasts.some(v => v.id === x.id));
      if (!added.length) throw Error('Empty group ' + key);
      track.skillCasts.push(
        ...(index === undefined ? added : [{ ...added[index], placement: { startFrame: frame } }]),
      );
    }
    return s;
  });
  return serializeProjectDocument(doc, true);
}

export function exampleInputs(data = fs.readFileSync(examplesURL, 'utf8')) {
  return specs.map((_, index) => ({ data, index, i: 'example-' + (index + 1) }));
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { compare, fresh } = await import('./support.mjs');
    const data = await createExamples();
    for (const input of exampleInputs(data)) {
      const x = await scenario(input);
      const result = await fresh(x);
      for (const k of ['availabilityDiagnostics', 'executionDiagnostics', 'comboWindowDiagnostics'])
        if (result[k].length) throw Error(x.name + ' ' + k + ' ' + JSON.stringify(result[k][0]));
      const row = await compare(x);
      console.log(x.name, row.hits, row.entries);
    }
    fs.mkdirSync(new URL('../examples/', import.meta.url), { recursive: true });
    fs.writeFileSync(examplesURL, data + '\n');
  } catch (error) {
    console.error(error.stack.slice(0, 860));
    process.exitCode = 1;
  }
}
