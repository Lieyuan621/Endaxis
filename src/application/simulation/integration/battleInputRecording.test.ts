import { createTestTrack } from '../../../core/project/fixtures/track';
import { describe, expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { operatorOwner } from '../../../core/project/scenarioMarkers';
import { firstScenarioEnemy } from '../../../core/project/level';
import { parseBattleInputRecording } from '../../../core/input-recording/battleInputRecording';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { projectHitDamageReceipts } from '../../../core/projection/hitEffectProjection';
import { ActionExecutionTrace } from '../../../core/combat/actions/actionExecutionTrace';
import { perlica } from '../../../data/operators/perlica.generated';
import { rossi } from '../../../data/operators/rossi.generated';
import { ardelia } from '../../../data/operators/ardelia.generated';
import { minghe } from '../../../data/operators/minghe.generated';
import { lifeng } from '../../../data/operators/lifeng.generated';
import { lastRite } from '../../../data/operators/last-rite.generated';
import { laevatain } from '../../../data/operators/laevatain.generated';
import { akekuri } from '../../../data/operators/akekuri.generated';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { CONTINGENCY_CONTRACT_MECHANIC_PREFIX } from '../../../data/contingencyContract/contingencyContractAdapter';
import { createScenarioSimulationService } from '../createScenarioSimulationService';
import {
  materializeRecordedSkills,
  prepareRecordedInputInference,
  applyRecordedInputInference,
} from '../../editor/recordedInputScenarioEditing';
import { projectRecordedPlayerActions, type RecordedSkillAction } from '../recordedPlayerActions';
import { CombatInputSchedule } from '../combatInputSchedule';
import { replayBattleInputRecording } from '../replayBattleInputRecording';

function scene(operators = [perlica, rossi]) {
  const scenario = createEmptyScenario('recording', '操作输入');
  scenario.battle.durationFrames = 100;
  for (const [i, definition] of operators.entries()) {
    scenario.tracks[i] = createTestTrack(definition.slug, definition.slug);
  }
  return scenario;
}

function recording(kind: 'mouse' | 'gamepad', downUs: number, upUs: number) {
  const control = { device: kind, code: kind === 'mouse' ? 'Button0' : 'A' };
  return parseBattleInputRecording({
    kind: 'battleInputRecording',
    version: 1,
    durationUs: upUs,
    devices: [{ id: kind, kind }],
    bindings: [{ action: 'attack', controls: [control] }],
    initial: [],
    samples: [
      { timeUs: downUs, changes: [{ ...control, value: 1 }] },
      { timeUs: upUs, changes: [{ ...control, value: 0 }] },
    ],
  });
}

function commands(samples: readonly { timeUs: number; press?: string[]; release?: string[] }[]) {
  const control = (code: string) => ({ device: code === 'Button0' ? 'mouse' : 'keyboard', code });
  return parseBattleInputRecording({
    kind: 'battleInputRecording',
    version: 1,
    durationUs: samples.at(-1)!.timeUs,
    devices: [
      { id: 'mouse', kind: 'mouse' },
      { id: 'keyboard', kind: 'keyboard' },
    ],
    bindings: [
      { action: 'attack', controls: [control('Button0')] },
      { action: 'dash', controls: [control('ShiftLeft')] },
      { action: 'moveForward', controls: [control('KeyW')] },
      { action: 'combo', controls: [control('KeyE')] },
      { action: 'slotUltimate2', controls: [control('KeyT')] },
      ...[1, 2, 3, 4].map(slot => ({
        action: `slotSkill${slot}`,
        controls: [control(`Digit${slot}`)],
      })),
      ...[1, 2, 3, 4].map(slot => ({ action: `switch${slot}`, controls: [control(`F${slot}`)] })),
    ],
    initial: [],
    samples: samples.map(sample => ({
      timeUs: sample.timeUs,
      changes: [
        ...(sample.press ?? []).map(code => ({ ...control(code), value: 1 })),
        ...(sample.release ?? []).map(code => ({ ...control(code), value: 0 })),
      ],
    })),
  });
}

function combatEffects(entries: Iterable<CombatReceiptEntry>) {
  return [...entries]
    .filter(e =>
      ['DamageApplied', 'SpChanged', 'UltimateEnergyChanged', 'SkillCostApplied'].includes(e.event),
    )
    .map(({ event, frame, sourceId, targetId, data }) => [
      event,
      frame,
      sourceId,
      targetId,
      data?.skillId,
      data?.value,
      data?.actualValue,
      data?.currentValue,
      data?.nonReturnedSpCost,
      data?.remainingSp,
      data?.remainingUltimateEnergy,
    ]);
}

function replayAfter(
  scenario: ReturnType<typeof scene>,
  input: ReturnType<typeof recording>,
  actions: readonly RecordedSkillAction[],
  fromFrame: number,
) {
  const skills = actions.filter(action => action.frame < fromFrame);
  let index = 0;
  const written = materializeRecordedSkills(
    scenario,
    skills,
    gameDataRepository,
    () => `written:${index++}`,
  );
  return {
    scenario: written,
    replay: () =>
      replayBattleInputRecording(service, written, input, 0, {
        fromFrame,
      }),
  };
}

const service = createScenarioSimulationService(gameDataRepository);
describe('录制操作与手排共用战斗', () => {
  it('切面追加同帧操作时，保留已有的按下、松开和闪避声明', () => {
    const operatorId = perlica.slug;
    const base = new CombatInputSchedule(service.createInputCombatSession(scene()), {
      inputs: [
        { frame: 1, attackButtonChanges: [{ kind: 'press', pressIndex: 0 }] },
        {
          frame: 35,
          skillButtonEvents: [
            { kind: 'press', pressIndex: 1, timeUs: 1140000, operatorId: rossi.slug },
          ],
        },
        {
          frame: 80,
          dodges: [{ kind: 'dash', dodgeId: 'dash', operatorId, direction: 'forward' }],
        },
      ],
    });
    const added = base.save().fork({
      inputs: [
        { frame: 1, attackButtonChanges: [{ kind: 'release' }] },
        {
          frame: 35,
          skillButtonEvents: [
            { kind: 'release', pressIndex: 1, timeUs: 1150000, operatorId: rossi.slug },
          ],
        },
        { frame: 80, dodges: [{ kind: 'perfectDodgeSuccess', dodgeId: 'dash', operatorId }] },
      ],
    });
    added.advanceToFrame(85);
    const history = added.session.runtime.readHistory().toArray();
    expect(
      history
        .filter(item => item.event === 'PlayerSkillStarted')
        .map(item => item.data?.pressIndex),
    ).toEqual([0, 1]);
    const { dodges } = added.session.runtime.readState().inputs;
    expect(dodges.executedDashIds.has('dash')).toBe(true);
    expect(dodges.declaredSuccessIds.has('dash')).toBe(true);
    expect(base.session.runtime.initialInputPending).toBe(true);
  });

  it('转换覆盖正常模拟终止线后的按键；负偏移裁掉片头点击并带入跨越零帧的长按', () => {
    const scenario = scene([perlica]);
    scenario.battle.simulationRange = { endFrame: 2 };
    const input = recording('mouse', 1_000_000, 1_001_000);
    const prepared = prepareRecordedInputInference(scenario, input, {
      offsetFrames: 4,
      fromFrame: 0,
    });
    const result = replayBattleInputRecording(
      service,
      prepared.scenario,
      input,
      4,
      prepared.replayOptions,
    );
    expect(result.skills.map(a => a.frame)).toEqual([34]);
    const project = applyRecordedInputInference(prepared, result, {
      repository: gameDataRepository,
      allocateCastId: () => 'new',
      allocateMarkerId: () => 'marker',
    });
    expect(project.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(34);
    expect(project.battle.simulationRange).toEqual({ endFrame: 2 });
    expect(
      replayBattleInputRecording(service, scenario, recording('mouse', 0, 50000), -4).skills,
    ).toEqual([]);
    expect(
      replayBattleInputRecording(service, scenario, recording('mouse', 0, 500000), -4).skills[0],
    ).toMatchObject({ frame: 0, pressIndex: 0 });
  });
  it('从指定帧重推时延续已有普攻连段，不重复生成此前的动作', () => {
    const scenario = scene([perlica]);
    const input = commands([
      { timeUs: 0, press: ['Button0'] },
      { timeUs: 1000, release: ['Button0'] },
      { timeUs: 700000, press: ['Button0'] },
      { timeUs: 701000, release: ['Button0'] },
    ]);
    const original = replayBattleInputRecording(service, scenario, input);
    expect(original.skills).toHaveLength(2);
    const history = materializeRecordedSkills(
      scenario,
      original.skills.slice(0, 1),
      gameDataRepository,
      () => 'history',
    );
    const prepared = prepareRecordedInputInference(history, input, {
      offsetFrames: 0,
      fromFrame: 10,
    });
    const rebuilt = replayBattleInputRecording(
      service,
      prepared.scenario,
      input,
      0,
      prepared.replayOptions,
    );
    expect(rebuilt.skills).toEqual(original.skills.slice(1));
    const written = applyRecordedInputInference(prepared, rebuilt, {
      repository: gameDataRepository,
      allocateCastId: () => 'new',
      allocateMarkerId: () => 'marker',
    });
    expect(written.tracks[0]!.skillCasts.map(c => c.id)).toEqual(['history', 'new']);
  });
  it('短按指定非主控队员，松手时实际扣费且不切换主控；无法支付时不生成技能', () => {
    const scenario = scene();
    const input = commands([
      { timeUs: 1, press: ['Digit2'] },
      { timeUs: 35000, release: ['Digit2'] },
    ]);
    const replay = replayBattleInputRecording(service, scenario, input);
    expect(replay.skills).toHaveLength(1);
    expect(replay.skills[0]).toMatchObject({
      action: 'battleSkill',
      operatorId: rossi.slug,
      frame: 2,
      pressIndex: 0,
    });
    expect(replay.session.runtime.readState().inputs.control.get(perlica.slug)).toBe(true);
    const materialized = materializeRecordedSkills(
      scenario,
      replay.skills,
      gameDataRepository,
      () => 'skill',
    );
    const fixed = service.createCombatSession(materialized);
    fixed.advanceToFrame(scenario.battle.durationFrames);
    expect(combatEffects(fixed.runtime.readHistory().entries())).toEqual(
      combatEffects(replay.session.runtime.readHistory().entries()),
    );
    scenario.battle.resourceRules.initialSp = 0;
    scenario.battle.resourceRules.spRecoveryPerSecond = 0;
    const blocked = replayBattleInputRecording(service, scenario, input);
    expect(blocked.skills).toEqual([]);
    expect(
      [...blocked.session.runtime.readHistory().entries()].some(
        e => e.event === 'SkillCostApplied',
      ),
    ).toBe(false);
  });
  it('长按能量已满的非主控在越过 0.25 秒后开大，自切主控保留来源，松手不重复', () => {
    const scenario = scene([perlica, laevatain]);
    scenario.battle.automaticControlSwitches = false;
    scenario.tracks[1]!.initialState.ultimateEnergy = 300;
    const input = commands([
      { timeUs: 1, press: ['Digit2'] },
      { timeUs: 700000, release: ['Digit2'] },
    ]);
    const replay = replayBattleInputRecording(service, scenario, input);
    expect(replay.skills).toEqual([
      {
        castId: expect.any(String),
        action: 'ultimate',
        operatorId: laevatain.slug,
        skillId: 'chr_0016_laevat_ultimate_skill',
        frame: 8,
        pressIndex: 0,
      },
    ]);
    expect(replay.controlSwitches).toEqual([]);
    expect([...replay.session.runtime.readHistory().entries()]).toContainEqual(
      expect.objectContaining({
        event: 'SkillControlSwitched',
        sourceId: laevatain.slug,
        frame: 8,
      }),
    );
  });
  it.each([
    [250000, 'battleSkill'],
    [250001, 'ultimate'],
  ])('松手前实际按住 %i 微秒时以原生阈值选择 %s', (holdUs, action) => {
    const scenario = scene([perlica]);
    scenario.tracks[0]!.initialState.ultimateEnergy = 80;
    const replay = replayBattleInputRecording(
      service,
      scenario,
      commands([
        { timeUs: 0, press: ['Digit1'] },
        { timeUs: Number(holdUs), release: ['Digit1'] },
      ]),
    );
    expect(replay.skills.map(s => s.action)).toEqual([action]);
  });
  it('重推时重新求值跨界长按，保留的终结技不会额外触发战技，移除它后可按当前能量解释松手', () => {
    const scenario = scene([perlica]);
    scenario.tracks[0]!.initialState.ultimateEnergy = 80;
    const input = commands([
      { timeUs: 0, press: ['Digit1'] },
      { timeUs: 600000, release: ['Digit1'] },
    ]);
    const before = replayBattleInputRecording(service, scenario, input, 0, { fromFrame: 5 });
    expect(before.skills.map(x => [x.frame, x.action])).toEqual([[8, 'ultimate']]);
    const after = replayAfter(scenario, input, before.skills, 10);
    expect(after.replay().skills).toEqual([]);
    after.scenario.tracks[0]!.initialState.ultimateEnergy = 0;
    after.scenario.tracks[0]!.skillCasts = [];
    expect(after.replay().skills).toMatchObject([{ action: 'battleSkill', frame: 18 }]);
  });
  it('无终结技能量时长按不会在 0.25 秒自动提交战技；0.75 秒以内松手可放，超过则取消', () => {
    const scenario = scene([perlica]);
    for (const [end, count] of [
      [500000, 1],
      [750000, 1],
      [750001, 0],
    ] as const) {
      const replay = replayBattleInputRecording(
        service,
        scenario,
        commands([
          { timeUs: 0, press: ['Digit1'] },
          { timeUs: end, release: ['Digit1'] },
        ]),
      );
      expect(replay.skills).toHaveLength(count);
      if (count)
        expect(replay.skills[0]).toMatchObject({
          action: 'battleSkill',
          frame: Math.ceil((end * 30) / 1e6),
        });
    }
  });
  it('连携键只消费实际候选；秋栗造成中间失衡开启窗口后可施放，固化后冷却与实际伤害相同', () => {
    const scenario = scene([perlica, akekuri]);
    const stagger = firstScenarioEnemy(scenario).enemy.editable.stagger;
    stagger.maximum = 20;
    stagger.knotThresholds = [0.25, 0.5];
    const input = commands([
      { timeUs: 1, press: ['KeyE', 'Digit2'] },
      { timeUs: 1000, release: ['KeyE', 'Digit2'] },
      { timeUs: 2600000, press: ['KeyE'] },
      { timeUs: 2601000, release: ['KeyE'] },
      { timeUs: 2700000, press: ['KeyE'] },
    ]);
    const replay = replayBattleInputRecording(service, scenario, input);
    expect(replay.skills.map(s => [s.action, s.operatorId, s.frame])).toEqual([
      ['battleSkill', akekuri.slug, 1],
      ['comboSkill', akekuri.slug, 78],
    ]);
    let n = 0;
    const written = materializeRecordedSkills(
      scenario,
      replay.skills,
      gameDataRepository,
      () => `cast-${n++}`,
    );
    const fixed = service.createCombatSession(written);
    fixed.advanceToFrame(scenario.battle.durationFrames);
    expect(fixed.runtime.readState().operators.get(akekuri.slug)!.cooldowns).toEqual(
      replay.session.runtime.readState().operators.get(akekuri.slug)!.cooldowns,
    );
    expect(combatEffects(fixed.runtime.readHistory().entries())).toEqual(
      combatEffects(replay.session.runtime.readHistory().entries()),
    );
    written.battle.durationFrames = scenario.battle.durationFrames;
    const sameFrame = replayBattleInputRecording(service, written, input);
    expect(sameFrame.skills).toEqual([]);
  });
  it('黎风连携在冷却确认前可以接受录制输入，且不会重复预留冷却或误报', () => {
    const scenario = scene([lifeng]);
    scenario.battle.durationFrames = 165;
    scenario.tracks[0]!.skillCasts = [
      {
        id: 'battle',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'battleSkill',
          skillKey: 'chr_0015_lifeng_normal_skill',
        },
        placement: { startFrame: 0 },
      },
      {
        id: 'heavy',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: 'chr_0015_lifeng_attack5',
        },
        placement: { startFrame: 90 },
      },
    ];
    scenario.markers.push({
      id: 'cooldown',
      kind: 'comboCooldownControl',
      owner: { scope: 'team' },
      mode: 'cooldown',
      frame: 148,
    });
    const replay = replayBattleInputRecording(
      service,
      scenario,
      commands([{ timeUs: 5_000_000, press: ['KeyE'] }]),
    );
    expect(replay.skills).toMatchObject([{ action: 'comboSkill', frame: 150 }]);
    const events = [...replay.session.runtime.readHistory().entries()]
      .filter(e => e.data?.castId === replay.skills[0]!.castId)
      .map(e => e.event);
    expect(events).toContain('SkillStarted');
    expect(events).not.toContain('SkillCooldownUnavailableAtStart');
    expect(events).not.toContain('SkillCooldownReserved');
  });
  it('独立终结技在按下时直接尝试；无法支付时没有战技回退，松开不重发', () => {
    const scenario = scene([rossi, perlica]);
    const input = commands([
      { timeUs: 34000, press: ['KeyT'] },
      { timeUs: 500000, release: ['KeyT'] },
    ]);
    expect(replayBattleInputRecording(service, scenario, input).skills).toEqual([]);
    scenario.tracks[1]!.initialState.ultimateEnergy = 80;
    const replay = replayBattleInputRecording(service, scenario, input);
    expect(replay.skills).toEqual([
      {
        castId: expect.any(String),
        frame: 2,
        action: 'ultimate',
        operatorId: perlica.slug,
        skillId: 'chr_0004_pelica_ultimate_skill',
        pressIndex: 0,
      },
    ]);
  });
  it('同帧内独立终结技按下和槽位短按松开按实际采样先后受理', () => {
    const scenario = scene([rossi, perlica]);
    scenario.tracks[1]!.initialState.ultimateEnergy = 80;
    const run = (ultimateFirst: boolean) =>
      replayBattleInputRecording(
        service,
        scenario,
        commands([
          { timeUs: 1, press: ['Digit2'] },
          { timeUs: 35_000, ...(ultimateFirst ? { press: ['KeyT'] } : { release: ['Digit2'] }) },
          { timeUs: 60_000, ...(ultimateFirst ? { release: ['Digit2'] } : { press: ['KeyT'] }) },
          { timeUs: 80_000, release: ['KeyT'] },
        ]),
      );
    const ultimateFirst = run(true),
      normalFirst = run(false);
    expect(ultimateFirst.skills.map(a => [a.frame, a.action])).toEqual([[2, 'ultimate']]);
    expect(normalFirst.skills[0]).toMatchObject({ frame: 2, action: 'battleSkill' });
  });

  it('主控战技可短暂缓存到接续窗，非主控在相同帧位只尝试一次', () => {
    for (const controlled of [true, false]) {
      const scenario = scene(controlled ? [perlica, rossi] : [rossi, perlica]);
      const index = controlled ? 0 : 1;
      scenario.tracks[index]!.skillCasts = [
        {
          id: 'first',
          source: {
            kind: 'operatorSkill',
            skillGroupKey: 'battleSkill',
            skillKey: 'chr_0004_pelica_normal_skill',
            action: 'battleSkill',
          },
          placement: { startFrame: 0 },
        },
      ];
      const frame = 27;
      const first = firstScenarioEnemy(scenario);
      scenario.level = {
        kind: 'multiEnemies',
        enemies: [first, { ...structuredClone(first), id: 'enemy:second' }],
      };
      scenario.markers.push({
        kind: 'enemyTargetSwitch',
        id: 'retarget',
        frame: frame + 1,
        enemyId: 'enemy:second',
      });
      const key = `Digit${index + 1}`;
      const input = commands([
        { timeUs: Math.floor(((frame - 1) * 1e6) / 30) + 1, press: [key] },
        { timeUs: Math.floor((frame * 1e6) / 30), release: [key] },
      ]);
      const replay = replayBattleInputRecording(service, scenario, input, 0, {
        endFrame: frame + 3,
      });
      if (!controlled) expect(replay.skills).toEqual([]);
      else {
        expect(replay.skills).toHaveLength(1);
        expect(replay.skills[0]!.frame).toBeGreaterThan(frame);
        expect(replay.skills[0]!.frame).toBeLessThanOrEqual(frame + 2);
        const skills = replay.session.runtime.readState().operators.get(perlica.slug)!.skills;
        expect(
          [...skills.values()].find(
            skill => skill.execution.castStartFrame === replay.skills[0]!.frame,
          )!.execution.inputTargets,
        ).toEqual([{ kind: 'enemy', enemyId: first.id }]);
        expect(
          replayBattleInputRecording(service, scenario, input, 0, { fromFrame: frame + 1 }).skills,
        ).toEqual(replay.skills);
      }
    }
  });
  it('明河连携授予的二段战技沿用换槽 Buff 的半秒缓存', () => {
    const scenario = scene([minghe]);
    scenario.tracks[0]!.skillCasts = [
      {
        id: 'combo',
        source: {
          kind: 'operatorSkill',
          action: 'comboSkill',
          skillGroupKey: 'comboSkill',
          skillKey: 'chr_0037_minghe_combo_skill',
        },
        placement: { startFrame: 0 },
      },
    ];
    const timeline = service.createCombatSession(scenario);
    timeline.advanceToFrame(100);
    const changed = [...timeline.runtime.readHistory().entries()].find(
      e =>
        e.event === 'SkillSlotChanged' &&
        e.data?.targetSkillKey === 'chr_0037_minghe_normalskill_2',
    )!;
    const frame = changed.frame + 1;
    const timeUs = Math.floor((frame * 1e6) / 30);
    const input = commands([
      { timeUs: timeUs - 1, press: ['Digit1'] },
      { timeUs, release: ['Digit1'] },
    ]);
    const pending = replayBattleInputRecording(service, scenario, input, 0, { endFrame: frame });
    expect(pending.session.runtime.readState().inputs.pendingSlotSkill).toMatchObject({
      skillId: 'chr_0037_minghe_normalskill_2',
      remainingSeconds: 0.5,
    });
    const { skills } = replayBattleInputRecording(service, scenario, input);
    expect(skills.map(s => s.skillId)).toEqual(['chr_0037_minghe_normalskill_2']);
    expect(skills[0]!.frame - frame).toBeGreaterThan(3);
  });
  it('录制中再次施放同一战技会打断旧施放，固化前后的扣费与命中一致', () => {
    const scenario = scene([perlica]);
    const input = commands([
      { timeUs: 1, press: ['Digit1'] },
      { timeUs: 1000, release: ['Digit1'] },
      { timeUs: 1010000, press: ['Digit1'] },
      { timeUs: 1020000, release: ['Digit1'] },
    ]);
    const replay = replayBattleInputRecording(service, scenario, input);
    expect(replay.skills.map(s => [s.frame, s.skillId])).toEqual([
      [1, 'chr_0004_pelica_normal_skill'],
      [31, 'chr_0004_pelica_normal_skill'],
    ]);
    const entries = [...replay.session.runtime.readHistory().entries()];
    expect(entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillInterrupted',
        frame: 31,
        data: expect.objectContaining({ reason: 'castNextSkill' }),
      }),
    );
    let n = 0;
    const written = materializeRecordedSkills(
      scenario,
      replay.skills,
      gameDataRepository,
      () => `confirmed-${n++}`,
    );
    const fixed = service.createCombatSession(written);
    fixed.advanceToFrame(scenario.battle.durationFrames);
    expect(combatEffects(fixed.runtime.readHistory().entries())).toEqual(combatEffects(entries));
  });
  it('普通闪避按场上主控受理；连按过早不重复扣费，按住移动为前闪', () => {
    const input = commands([
      { timeUs: 1000, press: ['F2'] },
      { timeUs: 31000, release: ['F2'], press: ['ShiftLeft'] },
      { timeUs: 34000, release: ['ShiftLeft'] },
      { timeUs: 66000, press: ['ShiftLeft'] },
      { timeUs: 99000, release: ['ShiftLeft'] },
      { timeUs: 999999, press: ['KeyW', 'ShiftLeft'] },
    ]);
    const replay = replayBattleInputRecording(service, scene(), input);
    expect(replay.dodges).toEqual([
      { frame: 1, pressIndex: 1, operatorId: rossi.slug, direction: 'backward' },
      { frame: 30, pressIndex: 5, operatorId: rossi.slug, direction: 'forward' },
    ]);
    const state = replay.session.runtime.readState();
    expect(state.inputs.dodges.executedDashIds.size).toBe(2);
    expect(state.shared.resources.dashEnergy.spent).toBe(2);
    expect(
      [...replay.session.runtime.readHistory().entries()].some(e =>
        e.event.startsWith('PerfectDodge'),
      ),
    ).toBe(false);
  });

  it('禁锢拒绝录制闪避，保留正在施放的普攻及体力；同帧手排声明仍可强制执行', () => {
    const scenario = scene();
    scenario.mechanics.selections = [
      {
        id: 'disable-dash',
        mechanicId: `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}101303`,
        enabled: true,
        parameters: {},
      },
    ];
    const input = commands([
      { timeUs: 0, press: ['Button0'] },
      { timeUs: 1, release: ['Button0'] },
      { timeUs: 66000, press: ['ShiftLeft'] },
    ]);
    const replay = replayBattleInputRecording(service, scenario, input, 0, { endFrame: 2 });
    expect(replay.dodges).toEqual([]);
    const state = replay.session.runtime.readState();
    expect(state.inputs.dodges.executedDashIds.size).toBe(0);
    expect(state.shared.resources.dashEnergy.spent).toBe(0);
    expect(replay.skills.map(a => a.skillId)).toEqual(['chr_0004_pelica_attack1']);
    expect(state.operators.get(perlica.slug)!.ability.currentSkillKey).not.toBeNull();
    scenario.markers.push({
      kind: 'dodge',
      id: 'authored',
      frame: 2,
      owner: operatorOwner(scenario, 0),
      direction: 'forward',
      mode: { kind: 'dodge' },
    });
    const forced = replayBattleInputRecording(service, scenario, input);
    expect(forced.dodges).toEqual([]);
    expect(
      [...forced.session.runtime.readHistory().entries()].filter(
        e => e.event === 'DashInputExecuted',
      ),
    ).toHaveLength(1);
  });

  it('原地按闪避时按实际在场目标决定方向，敌人未出生时前闪，出生后后撤', () => {
    const scenario = scene();
    const first = firstScenarioEnemy(scenario);
    first.enemy.lifecycle = { spawnFrame: 10, presenceChanges: [] };
    scenario.level = { kind: 'multiEnemies', enemies: [first] };
    const input = commands([
      { timeUs: 31000, press: ['ShiftLeft'] },
      { timeUs: 32000, release: ['ShiftLeft'] },
      { timeUs: 999999, press: ['ShiftLeft'] },
    ]);
    expect(
      replayBattleInputRecording(service, scenario, input).dodges.map(d => [d.frame, d.direction]),
    ).toEqual([
      [1, 'forward'],
      [30, 'backward'],
    ]);
  });

  it('洛茜 A1 后的普通闪避固化为标记，保留 A2 接续、闪避 Buff 和实算伤害', () => {
    const scenario = scene([rossi]);
    scenario.tracks[0]!.operator!.talentStates = { 0: 2, 1: 2 };
    const input = commands([
      { timeUs: 0, press: ['Button0'] },
      { timeUs: 1000, release: ['Button0'] },
      { timeUs: 299999, press: ['ShiftLeft'] },
      { timeUs: 300000, release: ['ShiftLeft'] },
      { timeUs: 699999, press: ['Button0'] },
      { timeUs: 700001, release: ['Button0'] },
    ]);
    const original = replayBattleInputRecording(service, scenario, input);
    expect(original.skills.map(action => action.skillId)).toEqual([
      'chr_0028_wulfa_attack1',
      'chr_0028_wulfa_attack2',
    ]);
    expect(original.dodges).toHaveLength(1);
    const fixed = replayAfter(scenario, input, original.skills, 101);
    const { frame, direction } = original.dodges[0]!;
    fixed.scenario.markers.push({
      kind: 'dodge',
      id: 'fixed-dash',
      frame,
      direction,
      owner: operatorOwner(fixed.scenario, 0),
      mode: { kind: 'dodge' },
    });
    const replay = fixed.replay();
    const effects = (session: typeof replay.session) =>
      [...session.runtime.readHistory().entries()]
        .filter(e => ['BuffApplied', 'BuffFinished', 'DashInputExecuted'].includes(e.event))
        .map(e => [
          e.frame,
          e.event,
          e.sourceId,
          e.targetId,
          e.data?.buffId,
          e.data?.direction,
          e.data?.interruptedSkillId,
        ]);
    expect(effects(original.session).some(e => e[1] === 'BuffApplied' && e[0] === frame)).toBe(
      true,
    );
    expect(effects(replay.session)).toEqual(effects(original.session));
    expect(combatEffects(replay.session.runtime.readHistory().entries())).toEqual(
      combatEffects(original.session.runtime.readHistory().entries()),
    );
    expect(replay.dodges).toEqual([]);
  });
  it('同帧切人与普攻从新主控出手，固化后逐帧主控、伤害及费用相同', () => {
    const scenario = scene();
    scenario.battle.automaticControlSwitches = false;
    const input = commands([
      { timeUs: 1000, press: ['F2'] },
      { timeUs: 31000, release: ['F2'], press: ['Button0'] },
      { timeUs: 32000, release: ['Button0'] },
      { timeUs: 900000, press: ['F2'] },
      { timeUs: 999999, release: ['F2'] },
    ]);
    const replay = replayBattleInputRecording(service, scenario, input);
    expect(replay.controlSwitches).toEqual([{ frame: 1, operatorId: rossi.slug, pressIndex: 0 }]);
    expect(replay.skills).toEqual([expect.objectContaining({ frame: 1, operatorId: rossi.slug })]);
    const fixed = replayAfter(scenario, input, replay.skills, 2);
    fixed.scenario.markers.push({
      kind: 'controlSwitch',
      id: 'switch',
      frame: 1,
      owner: operatorOwner(fixed.scenario, 1),
    });
    const result = fixed.replay();
    expect(result.controlSwitches).toEqual([]);
    expect(result.skills).toEqual([]);
    expect(combatEffects(result.session.runtime.readHistory().entries())).toEqual(
      combatEffects(replay.session.runtime.readHistory().entries()),
    );
    expect(result.session.runtime.readState().inputs.control).toEqual(
      replay.session.runtime.readState().inputs.control,
    );
    fixed.scenario.markers = fixed.scenario.markers.filter(
      marker => marker.kind !== 'controlSwitch',
    );
    expect(fixed.replay().controlSwitches).toEqual([
      { frame: 30, operatorId: rossi.slug, pressIndex: 3 },
    ]);
  });
  it('按住切人键时普攻仍由原主控释放；跨过重推起点后的松开才切换', () => {
    const scenario = scene();
    const input = commands([
      { timeUs: 0, press: ['F2'] },
      { timeUs: 90000, press: ['Button0'] },
      { timeUs: 91000, release: ['Button0'] },
      { timeUs: 600000, release: ['F2'] },
      { timeUs: 700000, press: ['Button0'] },
      { timeUs: 701000, release: ['Button0'] },
    ]);
    const full = replayBattleInputRecording(service, scenario, input);
    expect(full.controlSwitches).toEqual([{ operatorId: rossi.slug, frame: 18, pressIndex: 0 }]);
    expect(full.skills.map(a => [a.frame, a.operatorId])).toEqual([
      [3, perlica.slug],
      [21, rossi.slug],
    ]);
    const prefix = replayAfter(scenario, input, full.skills, 10);
    const replay = prefix.replay();
    expect(replay.controlSwitches).toEqual(full.controlSwitches);
    expect(replay.skills).toEqual(full.skills.slice(1));
  });
  it('切人逐帧只收最后一次请求，同采样多槽、空槽、已有手排切换时不固化录制请求', () => {
    const scenario = scene([perlica, rossi, minghe]);
    const input = commands([
      { timeUs: 1000, press: ['F2'] },
      { timeUs: 2000, press: ['F3'] },
      { timeUs: 3000, release: ['F2'] },
      { timeUs: 33000, release: ['F3'] },
      { timeUs: 34000, press: ['F2', 'F1'] },
      { timeUs: 71000, release: ['F1', 'F2'] },
      { timeUs: 100001, press: ['F2'] },
      { timeUs: 100002, press: ['F4'] },
      { timeUs: 100003, release: ['F2'] },
      { timeUs: 100004, release: ['F4'] },
    ]);
    expect(replayBattleInputRecording(service, scenario, input).controlSwitches).toEqual([
      { frame: 1, operatorId: minghe.slug, pressIndex: 1 },
    ]);
    scenario.markers.push({
      kind: 'controlSwitch',
      id: 'authored',
      frame: 1,
      owner: operatorOwner(scenario, 1),
    });
    const fixed = replayBattleInputRecording(service, scenario, input);
    expect(fixed.controlSwitches).toEqual([]);
    expect(fixed.session.runtime.readState().inputs.control.get(rossi.slug)).toBe(true);
  });
  it('同一帧的物品、切人、闪避和受击在整轴和逐帧执行中顺序相同，且不能混用两套输入', () => {
    const scenario = scene();
    const owner = operatorOwner(scenario, 1);
    const frame = 2;
    scenario.markers.push(
      { kind: 'operatorHit', frame, id: 'hit', owner },
      { kind: 'controlSwitch', frame, id: 'switch', owner },
      {
        kind: 'dodge',
        frame,
        id: 'dodge',
        owner,
        direction: 'forward',
        mode: { kind: 'perfectDodge', successDelayFrames: 2 },
      },
      {
        kind: 'consumableUse',
        frame,
        id: 'item',
        owner,
        consumableId: gameDataRepository.getConsumables()[0]!.id,
      },
    );
    for (const marker of scenario.markers) {
      const fixed = service.createCombatSession({ ...scenario, markers: [marker] });
      expect(() => new CombatInputSchedule(fixed), marker.kind).toThrow(
        'without prearranged inputs',
      );
    }
    const fixed = service.createCombatSession(scenario);
    fixed.advanceToFrame(10);
    const inputs = service.compileFixedInputs(scenario);
    const driver = service.createScheduledCombat(scenario, { inputs });
    driver.advanceToFrame(frame);
    const branch = driver.save().fork();
    for (const run of [driver, branch]) {
      run.advanceToFrame(10);
      expect(run.session.runtime.readHistory().toArray()).toEqual(
        fixed.runtime.readHistory().toArray(),
      );
    }
  });

  it.each([-12, 0])('开场第 %i 帧指定主控不会阻止按键立即切回第一轨', frame => {
    const scenario = scene();
    scenario.battle.prepFrames = 30;
    scenario.markers.push({
      kind: 'controlSwitch',
      id: 'initial-control',
      frame,
      owner: operatorOwner(scenario, 1),
    });
    const keys = commands([
      { timeUs: 40000, press: ['F1'] },
      { timeUs: 60000, release: ['F1'] },
    ]);
    const result = replayBattleInputRecording(service, scenario, keys);
    expect(result.controlSwitches.map(action => action.operatorId)).toEqual([perlica.slug]);
  });

  it('轮换主控在松键时根据当前队伍顺序切人', () => {
    const keys = commands([
      { timeUs: 1000, press: ['KeyQ'] },
      { timeUs: 2000, release: ['KeyQ'] },
      { timeUs: 40000, press: ['KeyQ'] },
      { timeUs: 41000, release: ['KeyQ'] },
    ]);
    const input = parseBattleInputRecording({
      ...keys,
      bindings: [{ action: 'switchNext', controls: [{ device: 'keyboard', code: 'KeyQ' }] }],
    });
    const result = replayBattleInputRecording(service, scene([perlica, rossi, minghe]), input);
    expect(result.controlSwitches.map(entry => entry.operatorId)).toEqual([
      rossi.slug,
      minghe.slug,
    ]);
  });
  it('同一采样松开同槽的两个切人绑定，只产生一次该槽的主控切换', () => {
    const keys = commands([
      { timeUs: 1000, press: ['F2'] },
      { timeUs: 2000, press: ['KeyT'] },
      { timeUs: 32000, release: ['F2', 'KeyT'] },
    ]);
    const input = parseBattleInputRecording({
      ...keys,
      bindings: [
        ...keys.bindings,
        { action: 'switch2', controls: [{ device: 'keyboard', code: 'KeyT' }] },
      ],
    });
    expect(replayBattleInputRecording(service, scene(), input).controlSwitches).toEqual([
      { frame: 1, operatorId: rossi.slug, pressIndex: 1 },
    ]);
  });
  it('终结技自身切主控和演出期间的按键不会生成玩家切换回执', () => {
    const scenario = scene([perlica, laevatain]);
    scenario.battle.automaticControlSwitches = false;
    scenario.tracks[1]!.initialState.ultimateEnergy = 200;
    scenario.tracks[1]!.skillCasts.push({
      id: 'ult',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'ultimate',
        skillKey: 'chr_0016_laevat_ultimate_skill',
      },
      placement: { startFrame: 0 },
    });
    const input = commands([
      { timeUs: 10000, press: ['F1'] },
      { timeUs: 11000, release: ['F1'] },
    ]);
    const replay = replayBattleInputRecording(service, scenario, input);
    expect(replay.controlSwitches).toEqual([]);
    expect([...replay.session.runtime.readHistory().entries()]).toContainEqual(
      expect.objectContaining({ event: 'SkillControlSwitched', sourceId: laevatain.slug }),
    );
    expect(replay.session.runtime.readState().inputs.control.get(laevatain.slug)).toBe(true);
  });
  it('普通切换只给刚退出的干员一秒再选冷却，固化前段仍保留个人冷却', () => {
    const scenario = scene([perlica, rossi, minghe]);
    const presses: readonly [number, string][] = [
      [1, 'F2'],
      [40000, 'F1'],
      [90000, 'F3'],
      [991000, 'F1'],
      [1010000, 'F1'],
      [1040000, 'F2'],
      [1085000, 'F2'],
    ];
    const input = commands(
      presses.flatMap(([timeUs, key]) => [
        { timeUs, press: [key] },
        { timeUs: timeUs + 1, release: [key] },
      ]),
    );
    const full = replayBattleInputRecording(service, scenario, input);
    expect(full.controlSwitches.map(action => [action.frame, action.operatorId])).toEqual([
      [1, rossi.slug],
      [3, minghe.slug],
      [31, perlica.slug],
      [33, rossi.slug],
    ]);
    const prefix = replayAfter(scenario, input, full.skills, 2);
    prefix.scenario.markers.push({
      kind: 'controlSwitch',
      frame: 1,
      id: 'first',
      owner: operatorOwner(prefix.scenario, 1),
    });
    const replay = prefix.replay();
    expect(replay.controlSwitches).toEqual(full.controlSwitches.slice(1));
  });
  it('转换后的普通方案可以独立执行来源溯源，正式回执不含录制输入', async () => {
    const scenario = scene([perlica]);
    const input = recording('mouse', 31000, 32000);
    const predicted = replayBattleInputRecording(service, scenario, input);
    const written = materializeRecordedSkills(
      scenario,
      predicted.skills,
      gameDataRepository,
      () => 'cast',
    );
    const run = await service.simulate(written, written.battle.durationFrames);
    expect(projectRecordedPlayerActions(run.receiptEntries).skills).toEqual([]);
    const trace = new ActionExecutionTrace('cast');
    expect(service.diagnoseExecution(written, trace).receiptEntries).toEqual(run.receiptEntries);
    expect(trace.records.some(r => r.phase === 'execute' && r.receiptEnd > r.receiptStart)).toBe(
      true,
    );
  });
  it('重推起点左侧的短按预输入可在右侧窗口开启时起手，确认后即使删除或移动技能也不会重放', () => {
    const scenario = scene([perlica]);
    scenario.tracks[0]!.skillCasts.push({
      id: 'a1',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'basicAttack',
        skillKey: 'chr_0004_pelica_attack1',
        action: 'basicAttack',
      },
      placement: { startFrame: 0 },
    });
    const input = recording('mouse', 445000, 446000);
    const original = replayBattleInputRecording(service, scenario, input);
    expect(original.skills).toHaveLength(1);
    const attack = original.skills[0]!;
    expect(attack.skillId).toBe('chr_0004_pelica_attack2');
    expect(attack.frame).toBeGreaterThan(14);
    const pending = replayAfter(scenario, input, original.skills, attack.frame);
    expect(pending.replay().skills).toEqual(original.skills);
    const fixed = replayAfter(scenario, input, original.skills, attack.frame + 1);
    const result = fixed.replay();
    expect(result.skills).toEqual([]);
    expect(combatEffects(result.session.runtime.readHistory().entries())).toEqual(
      combatEffects(original.session.runtime.readHistory().entries()),
    );
    const fixedCast = fixed.scenario.tracks[0]!.skillCasts[1]!;
    fixedCast.placement = { startFrame: attack.frame - 1 };
    expect(fixed.replay().skills).toEqual([]);
    fixed.scenario.tracks[0]!.skillCasts.splice(1, 1);
    const deleted = fixed.replay();
    expect(deleted.skills).toEqual([]);
    expect(
      [...deleted.session.runtime.readHistory().entries()].some(
        e => e.event === 'SkillStarted' && e.data?.skillId === attack.skillId,
      ),
    ).toBe(false);
  });
  it('录制切人成功会清除上一位主控尚未起手的短按请求', () => {
    const scenario = scene();
    scenario.tracks[0]!.skillCasts.push({
      id: 'a1',
      placement: { startFrame: 0 },
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'basicAttack',
        skillKey: 'chr_0004_pelica_attack1',
        action: 'basicAttack',
      },
    });
    const input = commands([
      { timeUs: 445000, press: ['Button0'] },
      { timeUs: 446000, release: ['Button0'] },
      { timeUs: 480000, press: ['F2'] },
      { timeUs: 481000, release: ['F2'] },
    ]);
    const replay = replayBattleInputRecording(service, scenario, input);
    expect(replay.controlSwitches).toEqual([{ frame: 15, operatorId: rossi.slug, pressIndex: 2 }]);
    expect(replay.skills).toEqual([]);
  });
  it('按住跨过重推起点后继续普攻，可由手排切人改变执行者', () => {
    const scenario = scene();
    scenario.markers.push({
      kind: 'controlSwitch',
      id: 'switch',
      frame: 1,
      owner: operatorOwner(scenario, 1),
    });
    const input = recording('gamepad', 31000, 2200000);
    const original = replayBattleInputRecording(service, scenario, input);
    expect(original.skills.length).toBeGreaterThan(2);
    const cut = original.skills[1]!.frame + 1;
    const fixed = replayAfter(scenario, input, original.skills, cut);
    const replayed = fixed.replay();
    expect(replayed.skills).toEqual(original.skills.filter(action => action.frame >= cut));
    expect(combatEffects(replayed.session.runtime.readHistory().entries())).toEqual(
      combatEffects(original.session.runtime.readHistory().entries()),
    );
    fixed.scenario.markers.push({
      kind: 'controlSwitch',
      id: 'redirect',
      frame: cut,
      owner: operatorOwner(fixed.scenario, 0),
    });
    const edited = fixed.replay();
    expect(edited.skills[0]).toMatchObject({
      frame: cut,
      operatorId: perlica.slug,
      pressIndex: 0,
    });
    expect(edited.skills.every(action => action.operatorId === perlica.slug)).toBe(true);
  });
  it('遵守模拟终止线并执行保留的连续组', () => {
    const scenario = scene([perlica]);
    const [first, second] = ['chr_0004_pelica_attack1', 'chr_0004_pelica_attack2'];
    for (const [id, frame, skillKey] of [
      ['first', -8, first],
      ['second', 80, second],
    ] as const) {
      scenario.tracks[0]!.skillCasts.push({
        id,
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: skillKey!,
          action: 'basicAttack',
        },
        placement: id === 'second' ? { afterCastId: 'first' } : { startFrame: frame },
      });
    }
    const click = recording('mouse', 1500000, 1501000);
    const endFrame = 40;
    const result = replayBattleInputRecording(service, scenario, click, 0, {
      endFrame,
      fromFrame: 42,
    });
    expect(result.session.runtime.frame).toBe(endFrame);
    const entries = [...result.session.runtime.readHistory().entries()];
    const starts = entries.filter(
      e => e.event === 'SkillStarted' && ['first', 'second'].includes(String(e.data?.castId)),
    );
    expect(starts.map(e => e.data?.castId)).toEqual(['first', 'second']);
    expect(starts[0]!.frame).toBe(-8);
    expect(starts[1]!.frame).toBeGreaterThan(starts[0]!.frame);
    expect(starts[1]!.frame).toBeLessThan(endFrame);
    expect(projectRecordedPlayerActions(entries).skills).toEqual([]);
  });
  it('别礼终结技将普攻映射到连携；固化后仍识别为同一次按键施放', () => {
    const scenario = scene([lastRite]);
    scenario.battle.durationFrames = 230;
    scenario.tracks[0]!.initialState.ultimateEnergy = 240;
    scenario.tracks[0]!.skillCasts.push({
      id: 'ultimate',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'ultimate',
        skillKey: 'chr_0026_lastrite_ultimate_skill',
      },
      placement: { startFrame: 0 },
    });
    const original = replayBattleInputRecording(
      service,
      scenario,
      recording('mouse', 1_000_000, 6_000_000),
    );
    const combo = original.skills.find(
      action => action.skillId === 'chr_0026_lastrite_combo_skill',
    );
    expect(combo).toBeDefined();
    let nextId = 0;
    const written = materializeRecordedSkills(
      scenario,
      original.skills,
      gameDataRepository,
      () => `input:${nextId++}`,
    );
    const session = service.createCombatSession(written);
    session.advanceToFrame(written.battle.durationFrames);
    const receipts = [...session.runtime.readHistory().entries()];
    expect(
      receipts.some(
        e =>
          e.frame === combo!.frame &&
          ['SkillInputResolutionUnknown', 'SkillInputResolvedToDifferentSkill'].includes(e.event),
      ),
    ).toBe(false);
    expect(combatEffects(receipts)).toEqual(
      combatEffects(original.session.runtime.readHistory().entries()),
    );
  });
  it.each([
    {
      operator: ardelia,
      skillId: 'chr_0025_ardelia_attack1',
      next: { skillId: 'chr_0025_ardelia_attack2', cacheTimeSeconds: 0.1 },
    },
    {
      operator: minghe,
      skillId: 'chr_0037_minghe_attack2',
      next: { skillId: 'chr_0037_minghe_attack3', cacheEndByAction: false },
    },
  ])('$skillId 按正式配置登记接续普攻的缓存', ({ operator, skillId, next }) => {
    const scenario = scene([operator]);
    scenario.tracks[0]!.skillCasts.push({
      id: 'first',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'basicAttack',
        skillKey: skillId,
        action: 'basicAttack',
      },
      placement: { startFrame: 0 },
    });
    const session = service.createCombatSession(scenario);
    for (let frame = 0; frame <= scenario.battle.durationFrames; frame++) {
      session.advanceToFrame(frame);
      const skills = session.runtime.readState().operators.get(operator.slug)!.skills;
      for (const skill of skills.values()) {
        const mapping = [...skill.execution.basicAttackMappings.values()].find(
          m => m.skillId === next.skillId,
        );
        if (mapping) {
          expect(mapping).toMatchObject(next);
          return;
        }
      }
    }
    throw new Error(`未执行 ${skillId} 的接续映射`);
  });
  it.each(['mouse', 'gamepad'] as const)('%s 单击独立施放普攻，方案里不需要技能块', device => {
    const scenario = scene();
    const { skills: actions, session } = replayBattleInputRecording(
      service,
      scenario,
      recording(device, 31000, 32000),
    );
    expect(actions).toEqual([
      {
        castId: expect.any(String),
        frame: 1,
        operatorId: perlica.slug,
        skillId: 'chr_0004_pelica_attack1',
        action: 'basicAttack',
        pressIndex: 0,
      },
    ]);
    expect([...session.runtime.readHistory().entries()]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: 'SkillStarted', frame: 1, sourceId: perlica.slug }),
      ]),
    );
    expect(scenario.tracks[0]?.skillCasts).toEqual([]);
    const written = materializeRecordedSkills(scenario, actions, gameDataRepository, () => 'tap');
    const replay = service.createCombatSession(written);
    replay.advanceToFrame(written.battle.durationFrames);
    const previewHits = projectHitDamageReceipts([...session.runtime.readHistory().entries()]);
    expect(previewHits).toEqual([
      expect.objectContaining({ castId: actions[0]!.castId, hitId: expect.any(String) }),
    ]);
    const fixedHits = projectHitDamageReceipts([...replay.runtime.readHistory().entries()]);
    expect(fixedHits).toEqual([
      expect.objectContaining({
        castId: 'tap',
        frame: previewHits[0]!.frame,
        stepKey: previewHits[0]!.stepKey,
      }),
    ]);
    const effects = combatEffects(session.runtime.readHistory().entries());
    expect(combatEffects(replay.runtime.readHistory().entries())).toEqual(effects);
    expect(replay.runtime.readState().inputs.control).toEqual(
      session.runtime.readState().inputs.control,
    );
  });
  it('手排切人和录制同帧时由新主控出手，持续按住产生连续普攻', () => {
    const scenario = scene();
    scenario.markers.push({
      kind: 'controlSwitch',
      id: 'switch',
      frame: 1,
      owner: operatorOwner(scenario, 1),
    });
    scenario.markers.push({
      kind: 'controlSwitch',
      id: 'switch-back',
      frame: 62,
      owner: operatorOwner(scenario, 0),
    });
    scenario.tracks[0]!.skillCasts.push({
      id: 'paid',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'battleSkill',
        skillKey: 'chr_0004_pelica_normal_skill',
      },
      placement: { startFrame: 68 },
    });
    const held = recording('gamepad', 31000, 1500000);
    const { skills: actions, session: original } = replayBattleInputRecording(
      service,
      scenario,
      held,
    );
    expect(actions[0]).toMatchObject({ frame: 1, operatorId: rossi.slug });
    expect(new Set(actions.map(action => action.skillId)).size).toBeGreaterThan(1);
    expect(
      actions.every(action => action.operatorId === rossi.slug && action.pressIndex === 0),
    ).toBe(true);
    let nextId = 0;
    const written = materializeRecordedSkills(
      scenario,
      actions,
      gameDataRepository,
      () => `input:${nextId++}`,
    );
    const session = service.createCombatSession(written);
    for (const frame of [0, 1, 61, 62]) {
      const prefix = structuredClone(scenario);
      prefix.battle.durationFrames = frame;
      const { session: recorded } = replayBattleInputRecording(service, prefix, held);
      session.advanceToFrame(frame);
      expect(session.runtime.readState().inputs.control).toEqual(
        recorded.runtime.readState().inputs.control,
      );
      expect(session.runtime.readState().inputs.control.get(rossi.slug)).toBe(
        frame >= 1 && frame < 62,
      );
    }
    session.advanceToFrame(written.battle.durationFrames);
    const runtimeHistory = [...original.runtime.readHistory().entries()];
    expect(
      runtimeHistory.some(e => e.event === 'SpChanged' && Number(e.data?.actualValue) < 0),
    ).toBe(true);
    expect(combatEffects(session.runtime.readHistory().entries())).toEqual(
      combatEffects(runtimeHistory),
    );
    const castStarts = [...session.runtime.readHistory().entries()].filter(
      e =>
        e.event === 'SkillStarted' &&
        typeof e.data?.castId === 'string' &&
        e.data.castId.startsWith('input:'),
    );
    expect(castStarts.map(e => [e.frame, e.sourceId, e.data?.skillId])).toEqual(
      actions.map(action => [action.frame, action.operatorId, action.skillId]),
    );
    expect(scenario.tracks[1]?.skillCasts).toEqual([]);
  });
});
