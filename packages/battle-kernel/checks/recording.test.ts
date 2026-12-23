import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyRecordedInputInference,
  prepareRecordedInputInference,
} from '../../../src/application/editor/recordedInputScenarioEditing';
import { EditorSimulation } from '../../../src/application/simulation/editorSimulation';
import { type BattleInputReplayOptions } from '../../../src/application/simulation/replayBattleInputRecording';
import { mingheThunderScenario } from '../../../src/application/simulation/testSupport/combatCallbackScenarios';
import { createReceiptPrefixLookup } from '../../../src/core/combat/receipt/combatReceiptHistory';
import type { GameDataRepository } from '../../../src/core/game-data/gameDataRepository';
import { parseBattleInputRecording } from '../../../src/core/input-recording/battleInputRecording';
import { createEmptyScenario } from '../../../src/core/project/createProject';
import { createTestTrack } from '../../../src/core/project/fixtures/track';
import { firstScenarioEnemy } from '../../../src/core/project/level';
import type { ScenarioDocument } from '../../../src/core/project/schema';
import { createProjectGameDataRepository } from '../../../src/data/projectGameDataRepository';

let module: WebAssembly.Module;
let repository: GameDataRepository;
beforeAll(async () => {
  module = new WebAssembly.Module(
    readFileSync(new URL('../compiled/battle.wasm', import.meta.url)),
  );
  repository = await createProjectGameDataRepository(
    ['perlica', 'minghe', 'rossi', 'laevatain'].map(operatorSlug => ({ operatorSlug })),
  );
});

const bindings = {
  jump: 'Space',
  attack: 'Button0',
  slotSkill1: 'Digit1',
  slotSkill2: 'Digit2',
  slotUltimate2: 'KeyT',
  combo: 'KeyE',
  dash: 'ShiftLeft',
  switchNext: 'Tab',
};

// 每项给出动作、按下帧及可选的松开帧。短按的按下和松开位于同一帧。
function recording(...presses: [keyof typeof bindings, number, number?][]) {
  const control = (code: string) => ({ device: code === 'Button0' ? 'mouse' : 'keyboard', code });
  const samples = presses
    .flatMap(([key, down, up = down]) =>
      [down, up].map((frame, i) => ({
        timeUs: Math.floor((frame * 1e6) / 30) - (1 - i),
        changes: [{ ...control(bindings[key]), value: 1 - i }],
      })),
    )
    .sort((a, b) => a.timeUs - b.timeUs);
  return parseBattleInputRecording({
    kind: 'battleInputRecording',
    version: 1,
    durationUs: samples.at(-1)!.timeUs,
    devices: [
      { kind: 'keyboard', id: 'keyboard' },
      { kind: 'mouse', id: 'mouse' },
    ],
    bindings: Object.entries(bindings).map(([action, code]) => ({
      action,
      controls: [control(code)],
    })),
    initial: [],
    samples,
  });
}

function createReplay() {
  let clock = 0;
  const service = new EditorSimulation(repository, module, () => (clock += 30));
  const reference = new EditorSimulation(repository, module);
  function check(
    scenario: ScenarioDocument,
    input: ReturnType<typeof recording>,
    options: BattleInputReplayOptions = {},
    offset = 0,
  ) {
    return service.inferRecordedActions(scenario, input, offset, options);
  }
  return { check, service, reference };
}

function solo() {
  const scenario = createEmptyScenario('recording', '回放');
  scenario.tracks[0] = createTestTrack('first', 'perlica');
  scenario.battle.durationFrames = 120;
  return scenario;
}

describe('Wasm 按键回放', () => {
  it('前段仍在施放时受理同名新施放，手排前缀中的短按可延续到接续窗', () => {
    const { check } = createReplay();
    const scene = solo();
    const replay = check(scene, recording(['slotSkill1', 1], ['slotSkill1', 31]));
    expect(replay.skills.map(s => s.frame)).toEqual([1, 31]);
    scene.tracks[0]!.skillCasts = [
      {
        id: 'authored',
        placement: { startFrame: 0 },
        source: {
          kind: 'operatorSkill',
          action: 'battleSkill',
          skillGroupKey: 'battleSkill',
          skillKey: replay.skills[0]!.skillId,
        },
      },
    ];
    const before = recording(['slotSkill1', 27]);
    expect(check(scene, before, { fromFrame: 28 }).skills.map(s => s.frame)).toEqual([29]);
  });

  it('敌人可处决时，地面普攻选出处决，空中普攻仍接入下落攻击', () => {
    const { check } = createReplay();
    const scene = solo();
    scene.battle.durationFrames = 270;
    const { stagger } = firstScenarioEnemy(scene).enemy.editable;
    stagger.maximum = 1;
    stagger.brokenDurationFrames = 300;
    const ground = check(scene, recording(['slotSkill1', 1], ['attack', 125]));
    expect(ground.skills[1]?.skillId).toBe('chr_0004_pelica_power_attack');
    const air = check(scene, recording(['slotSkill1', 1], ['jump', 120], ['attack', 125, 255]));
    expect(air.skills[1]).toMatchObject({ frame: 125, jumpFrame: 120 });
    expect(air.skills[2]?.skillId).toBe('chr_0004_pelica_power_attack');
  });

  it('复用构筑时只避开已提交的施放 ID，尚未执行的排程不占用回放 ID', async () => {
    const { check, service } = createReplay();
    const scene = solo();
    const keys = recording(['attack', 60]);
    const id = check(scene, keys).skills[0]!.castId;
    const cast = {
      id: 'original',
      source: {
        kind: 'operatorSkill' as const,
        skillGroupKey: 'basicAttack',
        skillKey: 'chr_0004_pelica_attack1',
      },
      placement: { startFrame: 100 },
    };
    scene.tracks[0]!.skillCasts = [cast];
    try {
      await service.simulate(scene, 120);
      scene.tracks[0]!.skillCasts = [{ ...cast, id }];
      expect(check(scene, keys).skills[0]!.castId).toBe(id);
      scene.tracks[0]!.skillCasts = [{ ...cast, id, placement: { startFrame: 1 } }];
      expect(check(scene, keys).skills[0]!.castId).toBe(id + '/1');
      scene.tracks[0]!.skillCasts = [cast];
      expect(check(scene, keys).skills[0]!.castId).toBe(id);
    } finally {
      service.clearCache();
    }
  });

  it('再次推演越过起跳的部分，已经写回的下落块不会再消费一次普攻', () => {
    const { check } = createReplay();
    const source = solo();
    const keys = recording(['jump', 3], ['attack', 12], ['attack', 80]);
    const first = check(source, keys);
    expect(first.skills[0]).toMatchObject({ frame: 12, jumpFrame: 3 });
    const prepare = prepareRecordedInputInference(source, keys, { fromFrame: 0, offsetFrames: 0 });
    let id = 0;
    const written = applyRecordedInputInference(prepare, first, {
      repository,
      allocateCastId: () => 'cast' + ++id,
      allocateMarkerId: () => 'marker' + ++id,
    });
    expect(written.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(3);
    const next = prepareRecordedInputInference(written, keys, { fromFrame: 7, offsetFrames: 0 });
    expect(check(next.scenario, keys, next.replayOptions).skills.map(s => s.frame)).toEqual([80]);
  });

  it('换槽后的战技保持半秒预输入，回放不污染下一次预览的切面', async () => {
    const { check, service, reference } = createReplay();
    const scene = mingheThunderScenario(repository);
    try {
      const run = await service.simulate(scene, 900);
      const prefix = createReceiptPrefixLookup(run.receiptHistory);
      const probe = structuredClone(scene);
      const track = probe.tracks[0]!;
      track.skillCasts = [track.skillCasts[1]!];
      track.skillCasts[0]!.placement = { startFrame: 0 };
      const source = await reference.simulate(probe, 100);
      const change = source.receiptHistory
        .toArray()
        .find(
          e =>
            e.event === 'SkillSlotChanged' &&
            e.data?.targetSkillKey === 'chr_0037_minghe_normalskill_2',
        )!;
      const at = change.frame + 1;
      const skills = check(probe, recording(['slotSkill1', at])).skills;
      expect(skills[0]!.frame - at).toBeGreaterThan(3);
      expect(skills[0]!.skillId).toBe(change.data?.targetSkillKey);
      check(scene, recording(['attack', 2, 700], ['combo', 120], ['dash', 600]));
      scene.tracks[0]!.skillCasts[3]!.placement = { startFrame: 455 };
      const after = await service.simulate(scene, 900);
      expect(prefix(after.receiptHistory)).toBeGreaterThan(0);
      expect(after.receiptHistory.toArray()).toStrictEqual(
        (await reference.simulate(scene, 900)).receiptHistory.toArray(),
      );
    } finally {
      service.clearCache();
    }
  });

  it('长按、轮换主控、闪避、终结技演出按采样顺序处理，支持负偏移和截断', () => {
    const { check } = createReplay();
    const scene = solo();
    scene.tracks[1] = createTestTrack('second', 'laevatain', {
      initialState: { ultimateEnergy: 300 },
    });
    scene.tracks[2] = createTestTrack('third', 'rossi');
    scene.battle.durationFrames = 420;
    const keys = recording(
      ['slotSkill2', 1, 19],
      ['attack', 7, 389],
      ['switchNext', 12],
      ['switchNext', 47],
      ['dash', 48],
      ['dash', 50],
      ['switchNext', 110],
      ['combo', 116],
      ['slotUltimate2', 120],
      ['switchNext', 270],
      ['dash', 272],
      ['dash', 273],
      ['slotSkill1', 290],
      ['combo', 315],
    );
    const full = check(scene, keys);
    expect(full.controlSwitches.length).toBeGreaterThan(0);
    expect(full.dodges.length).toBeGreaterThan(0);
    expect(full.skills.some(s => s.action === 'ultimate')).toBe(true);
    expect(full.controlSwitches.some(s => s.frame === 12)).toBe(false);
    check(scene, keys, { endFrame: 320 }, -5);
    check(scene, keys, { fromFrame: 75 }, 3);
  });
});
