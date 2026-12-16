import { ref, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createScenarioEditorSession } from '../../../test/scenarioEditorSession';
import { createEmptyScenario } from '../../../core/project/createProject';
import type { ScenarioDocument, TrackIndex } from '../../../core/project/schema';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { captureOperatorBuild } from '../../../application/editor/operatorBuildPreset';
import { perlica, zhuangFangyi } from '../../../data/operators/index';
import { applyInitialUltimateEnergyPreset } from '../../../application/editor/initialUltimateEnergy';
import {
  projectOperatorProgressionChange,
  projectWeaponPotentialChange,
} from './loadoutBuildProgression';
import { useTimelineLoadoutEditor } from './useTimelineLoadoutEditor';

function createEditor(gameData = gameDataRepository, definitionRevision = ref(0)) {
  const initial = createEmptyScenario('scenario:loadout', '配装场景');
  const session = createScenarioEditorSession(initial);
  const scenario = shallowRef<ScenarioDocument>(initial);
  session.subscribe(snapshot => {
    scenario.value = snapshot.scenario;
  });
  const selectedTrack = ref<TrackIndex>(0);
  let nextId = 0;
  const activateTrack = vi.fn((index: TrackIndex, _selectWholeTrack: boolean) => {
    selectedTrack.value = index;
  });
  return {
    scenario,
    session,
    selectedTrack,
    activateTrack,
    editor: useTimelineLoadoutEditor({
      scenario,
      session,
      selectedTrack,
      activateTrack,
      gameData,
      definitionRevision,
      ids: { allocate: kind => `${kind}:${++nextId}` },
    }),
  };
}

describe('useTimelineLoadoutEditor', () => {
  it('满充能跟随换人、养成和应用预设后的实际能量上限', () => {
    const { session, scenario, editor } = createEditor();
    session.commit('full', current =>
      applyInitialUltimateEnergyPreset(current, 'full', [null, null, null, null]),
    );
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(zhuangFangyi.slug);
    const track = () => scenario.value.tracks[0]!;
    const build = captureOperatorBuild(track());
    build.operator.potential = 0;
    expect(track().initialState.ultimateEnergy).toBeGreaterThan(0);
    editor.updateOperatorBuild({ potential: 4 });
    expect(track().initialState.ultimateEnergy).toBe(204);
    editor.updateOperatorBuild({ potential: 0 });
    expect(track().initialState.ultimateEnergy).toBe(240);
    editor.updateOperatorBuild({ potential: 4 });
    editor.applyBuildPreset({ id: 'full', name: 'full', build });
    expect(track().initialState.ultimateEnergy).toBe(240);
    session.undo();
    expect(track().initialState.ultimateEnergy).toBe(204);
  });
  it('开场属性只复用相同的构筑和初始化条件，不保留技能、标记和敌人出入场时间', () => {
    const { editor, scenario } = createEditor();
    const { buildPreview, buildAttributes } = editor;
    const source = scenario.value;
    const earlier = { enemies: new Map(), operators: new Map(), operatorModifiers: new Map() };
    buildPreview.publish(source, earlier);
    const edited = structuredClone(source);
    edited.battle.durationFrames += 30;
    edited.battle.prepFrames += 10;
    edited.battle.hitCriticalOverrides = { test: true };
    if (edited.level.kind === 'singleEnemy')
      edited.level.enemy.enemy.lifecycle = { spawnFrame: 33, presenceChanges: [] };
    expect(buildPreview.needsUpdate(edited)).toBe(false);
    const next = structuredClone(edited);
    next.battle.resourceRules.initialSp = 41;
    expect(buildPreview.needsUpdate(next)).toBe(true);
    scenario.value = next;
    expect(buildAttributes.value).toBeUndefined();
    buildPreview.publish(edited, earlier);
    expect(buildAttributes.value).toBeUndefined();
    edited.battle.random = { mode: 'sampled', globalSeed: 381 };
    expect(buildPreview.needsUpdate(edited)).toBe(true);
  });
  it('换装后旧构筑不可见，迟到的开场属性不能覆盖新构筑', () => {
    const { editor, scenario } = createEditor();
    const previous = scenario.value;
    const earlier = { enemies: new Map(), operators: new Map(), operatorModifiers: new Map() };
    const current = { ...earlier, operators: new Map([['caster', { Atk: 100 }]]) };
    const { buildPreview, buildAttributes } = editor;
    buildPreview.publish(previous, earlier);
    expect(buildPreview.needsUpdate({ ...previous, name: '另一个名称' })).toBe(false);
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    expect(buildAttributes.value).toBeUndefined();
    buildPreview.publish(scenario.value, current);
    buildPreview.publish(previous, earlier);
    expect(buildAttributes.value).toBe(current);
    buildPreview.clear();
    expect(buildPreview.needsUpdate(scenario.value)).toBe(true);
  });

  it('预设直接填充空轨道，统一选择干员与配装，并可一次撤销', () => {
    const { editor, scenario, session } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    const build = captureOperatorBuild(scenario.value.tracks[0]!);
    editor.selectTrack(1);
    editor.applyBuildPreset({ id: 'preset', name: 'Preset', build });
    expect(scenario.value.tracks[1]?.operator).toEqual(build.operator);
    expect(scenario.value.tracks[1]?.operator).not.toBe(build.operator);
    expect(session.snapshot.lastCommand).toBe('applyOperatorBuildPreset');
    session.undo();
    expect(scenario.value.tracks[1]).toBeNull();
    expect(scenario.value.tracks[0]?.operator?.operatorSlug).toBe(perlica.slug);
  });

  it('用其他干员的预设换人保留整套构筑，可一次撤销，清空时不分配身份', () => {
    const { editor, scenario, session } = createEditor();
    function select(slug: string | null) {
      editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
      editor.selectOperator(slug);
    }
    select(perlica.slug);
    const build = captureOperatorBuild(scenario.value.tracks[0]!);
    build.operator.potential = 2;
    select(null);
    select(zhuangFangyi.slug);
    const before = scenario.value;
    expect(before.tracks[0]?.id).toBe('track:2');
    editor.applyBuildPreset({ id: 'other', name: 'Other', build });
    expect(scenario.value.tracks[0]).toMatchObject({ id: 'track:3', ...build });
    expect(scenario.value.tracks[0]?.operator).not.toBe(build.operator);
    session.undo();
    expect(scenario.value).toEqual(before);
  });

  it('空轨道切换只改变选中轨道并清除技能选择，不打开面板或写入历史', () => {
    const { editor, activateTrack, selectedTrack, session } = createEditor();

    editor.selectTrack(2);

    expect(selectedTrack.value).toBe(2);
    expect(activateTrack).toHaveBeenCalledWith(2, true);
    expect(editor.loadoutDialog.value).toBeNull();
    expect(activateTrack).toHaveBeenCalledOnce();
    expect(session.snapshot.revision).toBe(0);
  });

  it('已配置轨道的选择也清除技能选择，选择器只由显式入口打开', () => {
    const { editor, activateTrack, session } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    activateTrack.mockClear();
    editor.selectTrack(0);
    expect(activateTrack).toHaveBeenCalledOnce();
    expect(editor.loadoutDialog.value).toBeNull();
    expect(session.snapshot.revision).toBe(1);
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    expect(editor.loadoutDialog.value).toEqual({ kind: 'operator', trackIndex: 0 });
    expect(activateTrack).toHaveBeenLastCalledWith(0, false);
  });

  it('选择干员只提交一次完整实例修改', () => {
    const { editor, scenario, session } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });

    editor.selectOperator(perlica.slug);

    expect(session.snapshot.revision).toBe(1);
    expect(session.snapshot.lastCommand).toBe('setTrackOperator');
    expect(scenario.value.tracks[0]?.id).toBe('track:1');
    expect(scenario.value.tracks[0]?.operator?.operatorSlug).toBe(perlica.slug);
    expect(editor.loadoutDialog.value).toBeNull();
  });

  it('没有干员的轨道不能打开武器或装备选择', () => {
    const { editor } = createEditor();

    editor.openLoadoutDialog({ kind: 'weapon', trackIndex: 0 });
    expect(editor.loadoutDialog.value).toBeNull();
    editor.openLoadoutDialog({ kind: 'gear', trackIndex: 0, slot: 'armor' });
    expect(editor.loadoutDialog.value).toBeNull();
  });

  it('单件装备逐词条精锻只提交一次场景历史', () => {
    const { editor, scenario, session } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    const gear = gameDataRepository.getGear('item_equip_t4_suit_atk02_body_04');
    expect(gear).toBeDefined();
    editor.openLoadoutDialog({ kind: 'gear', trackIndex: 0, slot: 'armor' });
    editor.selectGear(gear!.slug, 0);
    const levels = gear!.traits.map((trait, index) =>
      Math.min(index + 1, Math.max(0, trait.levelCount - 1)),
    );

    editor.updateGearBuild({ armor: levels });

    expect(session.snapshot.lastCommand).toBe('updateTrackGearArtificing');
    expect(session.snapshot.revision).toBe(3);
    expect(scenario.value.tracks[0]?.gears.armor?.artificingLevels).toEqual(levels);
  });

  it('整套精锻只写一条历史，撤销和重做覆盖全部装备槽', () => {
    const { editor, scenario, session } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    editor.openLoadoutDialog({ kind: 'gear', trackIndex: 0, slot: 'armor' });
    editor.selectGear('item_equip_t4_suit_burst01_body_01', 0);
    editor.switchGearDialogSlot('gloves');
    editor.selectGear('item_equip_t4_suit_usp02_hand_01', 1);
    const initial = scenario.value.tracks[0]!.gears;
    const before = session.snapshot.revision;
    const max = [3, 3, 3];
    editor.updateGearBuild({ armor: max, gloves: max });
    max[0] = 0;
    const full = scenario.value.tracks[0]!.gears;
    expect(full).toMatchObject({
      armor: { artificingLevels: [3, 3, 3] },
      gloves: { artificingLevels: [3, 3, 3] },
      accessory1: null,
      accessory2: null,
    });
    expect(session.snapshot.revision).toBe(before + 1);
    session.undo();
    expect(scenario.value.tracks[0]!.gears).toEqual(initial);
    session.redo();
    expect(scenario.value.tracks[0]!.gears).toEqual(full);
  });

  it('干员等级联动作为一次实例修改进入历史', () => {
    const { editor, scenario, session } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    const operator = editor.selectedLoadoutModel.value!.operator!;

    editor.updateOperatorBuild(projectOperatorProgressionChange(operator, 1, true));

    expect(session.snapshot.lastCommand).toBe('updateTrackOperatorInstance');
    expect(session.snapshot.revision).toBe(2);
    expect(scenario.value.tracks[0]?.operator).toMatchObject({
      level: 1,
      promoted: false,
      trustLevel: 0,
    });
  });

  it('弹窗锁定打开时的轨道，切换面板后忽略先前选择器的回调', () => {
    const { editor, selectedTrack, scenario, session } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    editor.openLoadoutDialog({ kind: 'weapon', trackIndex: 0 });
    const weapon = editor.selectableWeapons.value[0]!;
    editor.openLoadoutDialog({ kind: 'gear', trackIndex: 0, slot: 'armor' });
    editor.selectWeapon(weapon.slug);
    expect(session.snapshot.revision).toBe(1);
    editor.openLoadoutDialog({ kind: 'build', trackIndex: 0 });
    selectedTrack.value = 1;
    editor.updateOperatorBuild({ level: 20 });
    expect(scenario.value.tracks[0]?.operator?.level).toBe(20);
    expect(scenario.value.tracks[1]?.operator).toBeUndefined();
  });

  it('武器潜能联动作为一次实例修改进入历史', () => {
    const { editor, scenario, session } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    editor.openLoadoutDialog({ kind: 'weapon', trackIndex: 0 });
    const weaponDefinition = editor.selectableWeapons.value[0];
    expect(weaponDefinition).toBeDefined();
    editor.selectWeapon(weaponDefinition!.slug);
    const weapon = editor.selectedLoadoutModel.value!.weapon!;

    editor.updateWeaponBuild(projectWeaponPotentialChange(weapon, 2));

    expect(session.snapshot.lastCommand).toBe('updateTrackWeaponInstance');
    expect(session.snapshot.revision).toBe(3);
    expect(scenario.value.tracks[0]?.weapon?.potential).toBe(2);
  });

  it('移动技能不重复读取构筑，换装和切换定义立即使详情更新', () => {
    const getOperator = vi.fn((slug: string) => gameDataRepository.getOperator(slug));
    const revision = ref(0);
    const { editor, scenario } = createEditor({ ...gameDataRepository, getOperator }, revision);
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    const first = editor.selectedPanel.value;
    expect(first).not.toBeNull();
    const track = scenario.value.tracks[0]!;
    getOperator.mockClear();
    const moved = {
      ...track,
      skillCasts: [
        {
          id: 'a',
          source: {
            kind: 'operatorSkill' as const,
            skillGroupKey: 'basicAttack',
            skillKey: perlica.skillGroups[0]!.skillIds[0]!,
          },
          placement: { startFrame: 24 },
        },
      ],
    };
    scenario.value = { ...scenario.value, tracks: [moved, null, null, null] };
    expect(editor.selectedPanel.value).toBe(first);
    expect(editor.selectedLoadoutModel.value.operator?.definition).toBe(perlica);
    expect(getOperator).not.toHaveBeenCalled();
    revision.value++;
    expect(editor.selectedPanel.value).not.toBe(first);
    expect(getOperator).toHaveBeenCalledTimes(1);
    const current = editor.selectedPanel.value;
    editor.openLoadoutDialog({ kind: 'weapon', trackIndex: 0 });
    editor.selectWeapon(editor.selectableWeapons.value[0]!.slug);
    expect(editor.selectedPanel.value).not.toBeNull();
    expect(editor.selectedPanel.value).not.toBe(current);
  });

  it('装错武器仍能查看和移除，修正后恢复属性详情', () => {
    const { editor } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);
    const wrong = gameDataRepository
      .getWeapons()
      .find(item => item.weaponType !== perlica.weaponType)!;
    editor.openLoadoutDialog({ kind: 'weapon', trackIndex: 0 });
    editor.selectWeapon(wrong.slug);
    expect(editor.selectedLoadoutModel.value.weapon?.definition).toBe(wrong);
    expect(editor.selectedPanel.value).toBeNull();
    expect(editor.panelResolution.value.error).toContain('incompatible');
    editor.openLoadoutDialog({ kind: 'weapon', trackIndex: 0 });
    editor.selectWeapon(null);
    expect(editor.panelResolution.value.error).toBeNull();
    expect(editor.selectedPanel.value).not.toBeNull();
  });

  it('属性详情使用当前构筑解析出的面板', () => {
    const { editor, activateTrack } = createEditor();
    editor.openLoadoutDialog({ kind: 'operator', trackIndex: 0 });
    editor.selectOperator(perlica.slug);

    expect(editor.panelResolution.value.error).toBeNull();
    expect(editor.panelResolution.value.panels.get(0)?.attack).toBeCloseTo(706.293, 3);

    editor.openLoadoutDialog({ kind: 'panel', trackIndex: 0 });

    expect(editor.loadoutDialog.value).toEqual({ kind: 'panel', trackIndex: 0 });
    expect(editor.selectedPanel.value).toBe(editor.panelResolution.value.panels.get(0));
    expect(activateTrack).toHaveBeenCalledTimes(2);
  });
});
