import { describe, expect, it } from 'vitest';
import { parseBattleInputRecording } from '../../core/input-recording/battleInputRecording';
import fixture from '../../core/input-recording/fixtures/battle-input-v1.json';
import { createEmptyProject } from '../../core/project/createProject';
import { firstScenarioEnemy } from '../../core/project/level';
import { parseProjectDocument, serializeProjectDocument } from '../../core/project/serialization';
import type { ScenarioDocument, SkillCastDocument } from '../../core/project/schema';
import { gameDataRepository } from '../../data/gameDataRepository';
import { perlica } from '../../data/operators/perlica.generated';
import { createDefaultOperatorInstance } from './loadoutBuildFactory';
import {
  applyRecordedInputInference,
  prepareRecordedInputInference,
} from './recordedInputScenarioEditing';
import type {
  RecordedPlayerActions,
  RecordedSkillAction,
} from '../simulation/replayBattleInputRecording';

const recording = parseBattleInputRecording(fixture);
const options = { offsetFrames: 0, fromFrame: 0 };
let nextId = 0;
const author = {
  repository: gameDataRepository,
  allocateCastId: () => `cast-${++nextId}`,
  allocateMarkerId: () => `marker-${++nextId}`,
};
const trackId = 'track:player';
function setup() {
  const project = createEmptyProject({ createdWith: 'test' });
  const scenario = project.scenarios[0]!;
  scenario.battle.durationFrames = 45;
  scenario.tracks[0] = {
    id: trackId,
    operator: createDefaultOperatorInstance(perlica),
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy: 0 },
    skillCasts: [],
  };
  return { project, scenario };
}
function skill(frame: number, skillId: string, pressIndex: number): RecordedSkillAction {
  return { operatorId: trackId, frame, skillId, action: 'basicAttack', pressIndex };
}
const first = skill(2, 'chr_0004_pelica_attack1', 0);
const second = skill(10, 'chr_0004_pelica_attack2', 4);
const actions: RecordedPlayerActions = {
  skills: [first, second],
  controlSwitches: [],
  dodges: [{ operatorId: trackId, frame: 12, pressIndex: 5, direction: 'forward' }],
  jumps: [{ operatorId: trackId, frame: 18, pressIndex: 6 }],
};
function note(id: string, frame: number): SkillCastDocument {
  return {
    id,
    source: { kind: 'custom', actionType: 'note', name: 'manual' },
    placement: { startFrame: frame },
  };
}
function materialize(scenario: ScenarioDocument) {
  return applyRecordedInputInference(
    prepareRecordedInputInference(scenario, recording, options),
    actions,
    author,
  );
}

describe('录制转为普通方案内容', () => {
  it('重新导入先清整条旧轴，保留循环分界及环境，正式存档只携带录制与起点', () => {
    const { project, scenario } = setup();
    const firstRun = materialize(scenario);
    const old = firstRun.tracks[0]!.skillCasts[0]!;
    firstRun.tracks[0]!.skillCasts.push({ ...note('manual', -3), presentation: { locked: true } });
    firstRun.markers.push({ kind: 'cycleBoundary', id: 'cycle', frame: 5 });
    const key = JSON.stringify([
      ['action', trackId, old.id],
      ['hit', trackId, firstScenarioEnemy(scenario).id, 0],
    ]);
    firstRun.battle.hitCriticalOverrides = { [key]: false };
    const saved = parseProjectDocument(
      serializeProjectDocument({ ...project, scenarios: [firstRun] }),
    );
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    const loaded = saved.value.scenarios[0]!;
    expect(loaded.inputRecording).toEqual({ startFrame: 0, recording });
    const prepared = prepareRecordedInputInference(loaded, recording, options);
    expect(prepared.scenario.inputRecording).toBeUndefined();
    const result = applyRecordedInputInference(prepared, actions, author);
    expect(result.tracks[0]!.skillCasts.map(c => c.placement)).toEqual([
      { startFrame: 2 },
      { startFrame: 10 },
    ]);
    expect(result.tracks[0]!.skillCasts.some(c => c.id === old.id || c.id === 'manual')).toBe(
      false,
    );
    expect(result.markers.map(m => m.kind)).toEqual(['cycleBoundary', 'dodge']);
    expect(result.level).toEqual(loaded.level);
    expect(result.tracks[0]!.operator).toEqual(loaded.tracks[0]!.operator);
    expect(result.battle.hitCriticalOverrides).toBeUndefined();
  });
  it('局部重推保留以前的作者操作，清理以后的全部动作、跨线的极限闪避成功与悬空引用', () => {
    const { scenario } = setup();
    const scene = materialize(scenario);
    const [early, late] = scene.tracks[0]!.skillCasts;
    early!.presentation = { locked: true };
    scene.tracks[0]!.skillCasts.push(
      { ...note('manual', 11), presentation: { locked: true } },
      { ...note('child', 17), placement: { afterCastId: late!.id } },
    );
    scene.markers.push(
      { kind: 'cycleBoundary', id: 'cycle', frame: 13 },
      { kind: 'operatorHit', id: 'hit', frame: 7, owner: { scope: 'operator', trackId } },
      {
        kind: 'pickup',
        id: 'pickup',
        frame: 6,
        owner: { scope: 'operator', trackId },
        group: 'drop',
      },
      {
        kind: 'dodge',
        id: 'before',
        frame: 5,
        owner: { scope: 'operator', trackId },
        direction: 'forward',
        mode: { kind: 'perfectDodge', successDelayFrames: 3 },
      },
    );
    const key = JSON.stringify([
      ['action', trackId, late!.id],
      ['hit', trackId, firstScenarioEnemy(scene).id, 0],
    ]);
    scene.battle.hitCriticalOverrides = { [key]: false };
    scene.connections.push({
      id: 'edge',
      consumption: false,
      from: { kind: 'skillCast', skillCastId: early!.id },
      to: { kind: 'skillCast', skillCastId: late!.id },
    });
    const prepared = prepareRecordedInputInference(scene, recording, {
      ...options,
      fromFrame: 7,
      castStartFrames: new Map([['child', 17]]),
    });
    expect(prepared.scenario.tracks[0]!.skillCasts).toEqual([early]);
    expect(prepared.scenario.connections).toEqual([]);
    expect(prepared.scenario.markers.map(m => m.id)).toEqual(['cycle', 'pickup', 'before']);
    expect(prepared.scenario.markers.at(-1)).toMatchObject({ mode: { kind: 'dodge' } });
    expect(prepared.scenario.battle.hitCriticalOverrides).toBeUndefined();
    const written = applyRecordedInputInference(prepared, { ...actions, skills: [second] }, author);
    expect(written.tracks[0]!.skillCasts[0]).toEqual(early);
    expect(written.tracks[0]!.skillCasts).toHaveLength(2);
  });
  it('继承方案从继承帧开始推演并保留历史，没有单独使用来源方案', () => {
    const { scenario } = setup();
    scenario.inheritance = { frame: 8, sourceScenarioId: 'parent' };
    scenario.tracks[0]!.skillCasts.push(note('history', 2), note('after', 15));
    const prepared = prepareRecordedInputInference(scenario, recording, options);
    expect(prepared.replayOptions.fromFrame).toBe(8);
    expect(prepared.scenario.tracks[0]!.skillCasts.map(c => c.id)).toEqual(['history']);
    expect(prepared.scenario.inheritance).toEqual(scenario.inheritance);
  });
  it('正偏移在原方案末尾截断，显式模拟终止线不变，非法偏移与重推起点不能通过', () => {
    const { scenario } = setup();
    scenario.battle.simulationRange = { endFrame: 10 };
    const prepared = prepareRecordedInputInference(
      scenario,
      { ...recording, durationUs: 3000000 },
      { ...options, offsetFrames: 20 },
    );
    expect(prepared.scenario.battle.durationFrames).toBe(45);
    expect(prepared.replayOptions.endFrame).toBe(45);
    expect(prepared.scenario.battle.simulationRange).toEqual({ endFrame: 10 });
    for (const invalid of [{ fromFrame: -1 }, { offsetFrames: 1.3 }, { offsetFrames: 18001 }]) {
      expect(() =>
        prepareRecordedInputInference(scenario, recording, { ...options, ...invalid }),
      ).toThrow();
    }
  });
});
