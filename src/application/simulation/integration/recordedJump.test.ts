import { describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptyScenario } from '../../../core/project/createProject';
import {
  parseProjectDocument,
  serializeProjectDocument,
} from '../../../core/project/serialization';
import { parseBattleInputRecording } from '../../../core/input-recording/battleInputRecording';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { perlica } from '../../../data/operators/perlica.generated';
import { createDefaultOperatorInstance } from '../../editor/loadoutBuildFactory';
import {
  applyRecordedInputInference,
  prepareRecordedInputInference,
} from '../../editor/recordedInputScenarioEditing';
import { createScenarioSimulationService } from '../createScenarioSimulationService';
import { replayBattleInputRecording } from '../replayBattleInputRecording';
import { projectHitDamageReceipts } from '../../../core/projection/hitEffectProjection';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';

const service = createScenarioSimulationService(gameDataRepository);
function scenario() {
  const scene = createEmptyScenario('jump', '跳跃');
  scene.battle.durationFrames = 85;
  scene.tracks[0] = {
    id: perlica.slug,
    operator: createDefaultOperatorInstance(perlica),
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy: 0 },
    skillCasts: [],
  };
  return scene;
}

function recording(attackFrame?: number, jumpFrame = 0) {
  const jump = { device: 'kb', code: 'Space' };
  const attack = { device: 'mouse', code: 'Button0' };
  const at = (timeUs: number, control: typeof jump, value: number) => ({
    timeUs,
    changes: [{ ...control, value }],
  });
  const attackUs = Math.floor(((attackFrame ?? 0) * 1e6) / 30);
  const jumpUs = Math.floor((jumpFrame * 1e6) / 30);
  const samples = [at(jumpUs, jump, 1), at(jumpUs + 1, jump, 0)];
  if (attackFrame !== undefined) samples.push(at(attackUs, attack, 1), at(attackUs + 1, attack, 0));
  return parseBattleInputRecording({
    kind: 'battleInputRecording',
    version: 1,
    durationUs: 2e6,
    devices: [
      { id: 'kb', kind: 'keyboard' },
      { id: 'mouse', kind: 'mouse' },
    ],
    bindings: [
      { action: 'jump', controls: [jump] },
      { action: 'attack', controls: [attack] },
    ],
    initial: [],
    samples,
  });
}

function plungeEffects(entries: Iterable<CombatReceiptEntry>) {
  return [...entries]
    .filter(e => e.event === 'SkillStarted' || e.event === 'DamageApplied')
    .map(e => [e.frame, e.event, e.sourceId, e.data?.skillId, e.data?.value]);
}

describe('平地跳跃与空中普攻', () => {
  it.each([
    [1, undefined],
    [2, 'chr_0004_pelica_plunging_attack_end'],
    [9, 'chr_0004_pelica_plunging_attack_end'],
    [16, 'chr_0004_pelica_plunging_attack_end'],
    [21, 'chr_0004_pelica_plunging_attack_end'],
    [22, undefined],
    [23, 'chr_0004_pelica_attack1'],
    [30, 'chr_0004_pelica_attack1'],
  ] as const)('在起跳后第 %i 帧按普攻', (frame, skillId) => {
    const replay = replayBattleInputRecording(service, scenario(), recording(frame));
    const plunge = skillId === perlica.plungingAttack!.endSkillId;
    expect(replay.jumps).toEqual(
      plunge ? [] : [{ operatorId: perlica.slug, frame: 0, pressIndex: 0 }],
    );
    expect(replay.skills.map(a => [a.frame, a.skillId])).toEqual(skillId ? [[frame, skillId]] : []);
    const starts = [...replay.session.runtime.readHistory().entries()].filter(
      e => e.event === 'PlayerSkillStarted',
    );
    expect(starts.map(e => [e.frame, e.data?.jumpFrame])).toEqual(
      skillId ? [[frame, plunge ? 0 : undefined]] : [],
    );
  });

  const inference = { offsetFrames: 0, fromFrame: 0 };
  let nextId = 0;
  const author = {
    repository: gameDataRepository,
    allocateCastId: () => 'cast-' + ++nextId,
    allocateMarkerId: () => 'marker-' + ++nextId,
  };
  it('独立跳跃可以在录制中查看，转换不会产生项目标记', () => {
    const input = recording();
    const scene = scenario();
    const prepared = prepareRecordedInputInference(scene, input, inference);
    const solo = replayBattleInputRecording(service, scene, input);
    expect(solo.jumps).toHaveLength(1);
    expect(solo.skills).toEqual([]);
    const written = applyRecordedInputInference(prepared, solo, author);
    expect(written.markers).toEqual([]);
    expect(written.tracks[0]!.skillCasts).toEqual([]);
  });

  it('空中按下时按录制高度命中；普通下落块从起跳帧开始且使用手排时序', () => {
    const input = recording(12, 3);
    const scene = scenario();
    const prepared = prepareRecordedInputInference(scene, input, inference);
    const raw = replayBattleInputRecording(service, scene, input);
    expect(raw.skills).toMatchObject([{ frame: 12, jumpFrame: 3 }]);
    expect(raw.jumps).toEqual([]);
    const rawEntries = [...raw.session.runtime.readHistory().entries()];
    expect(plungeEffects(rawEntries).map(e => e[0])).toEqual([12, 33, 36]);
    const written = applyRecordedInputInference(prepared, raw, author);
    const [cast] = written.tracks[0]!.skillCasts;
    expect(cast).toEqual({
      id: expect.any(String),
      placement: { startFrame: 3 },
      source: {
        kind: 'operatorSkill',
        action: 'basicAttack',
        skillGroupKey: 'plungingAttack',
        skillKey: perlica.plungingAttack!.endSkillId,
      },
    });
    const session = service.createCombatSession(written);
    session.advanceToFrame(4);
    const fork = session.fork(session.runtime.save());
    session.advanceToFrame(85);
    fork.advanceToFrame(85);
    const effects = plungeEffects(session.runtime.readHistory().entries());
    expect(effects.map(e => e[0])).toEqual([5, 25, 28]);
    expect(plungeEffects(fork.runtime.readHistory().entries())).toEqual(effects);
    const rawHit = projectHitDamageReceipts(rawEntries)[0]!;
    expect(projectHitDamageReceipts([...session.runtime.readHistory().entries()])).toMatchObject([
      { castId: cast!.id, frame: 28, value: rawHit.value },
    ]);

    const project = {
      ...createEmptyProject({ createdWith: 'test' }),
      activeScenarioId: written.id,
      scenarios: [written],
    };
    const loaded = parseProjectDocument(serializeProjectDocument(project));
    if (!loaded.ok) throw new Error(JSON.stringify(loaded));
    const reopened = loaded.value.scenarios[0]!;
    const stored = reopened.inputRecording!;
    const later = prepareRecordedInputInference(reopened, stored.recording, {
      offsetFrames: stored.startFrame,
      fromFrame: 4,
    });
    const rerun = replayBattleInputRecording(
      service,
      later.scenario,
      stored.recording,
      stored.startFrame,
      later.replayOptions,
    );
    expect(rerun.skills).toEqual([]);
    expect(rerun.jumps).toEqual([]);
    expect(plungeEffects(rerun.session.runtime.readHistory().entries())).toEqual(effects);
  });

  it('起跳点在重推范围外且左侧没有下落块时，不将下落块移到攻击帧', () => {
    const input = recording(12, 3);
    const scene = scenario();
    const clipped = replayBattleInputRecording(service, scene, input, 0, { endFrame: 6 });
    expect(clipped.jumps).toMatchObject([{ frame: 3 }]);
    const authored = applyRecordedInputInference(
      prepareRecordedInputInference(scene, input, inference),
      clipped,
      author,
    );
    expect(authored.markers).toEqual([]);
    const resumed = prepareRecordedInputInference(authored, input, {
      ...inference,
      fromFrame: 7,
    });
    const actual = replayBattleInputRecording(
      service,
      resumed.scenario,
      input,
      0,
      resumed.replayOptions,
    );
    expect(actual.skills).toEqual([]);
    const final = applyRecordedInputInference(resumed, actual, author);
    expect(final.tracks[0]!.skillCasts).toEqual([]);
    expect(final.markers).toEqual([]);
  });

  it('已保留的下落块只消费原来的空中按压，持续长按仍能继续攻击', () => {
    const input = recording(12, 3);
    const held = parseBattleInputRecording({ ...input, samples: input.samples.slice(0, -1) });
    const scene = scenario();
    const initial = prepareRecordedInputInference(scene, held, inference);
    const raw = replayBattleInputRecording(service, scene, held);
    const written = applyRecordedInputInference(initial, raw, author);
    const prepared = prepareRecordedInputInference(written, held, {
      ...inference,
      fromFrame: 4,
    });
    const resumed = replayBattleInputRecording(
      service,
      prepared.scenario,
      held,
      0,
      prepared.replayOptions,
    );
    expect(resumed.jumps).toEqual([]);
    expect(resumed.skills.length).toBeGreaterThan(0);
    expect(
      resumed.skills.every(
        skill => skill.frame > 12 && skill.skillId !== perlica.plungingAttack!.endSkillId,
      ),
    ).toBe(true);
  });
});
