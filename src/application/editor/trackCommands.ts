/**
 * 干员轨道的替换、换位和配装编辑。换人清理原轨道引用，养成调整保留轨道身份。
 * 数值范围在这里检查，定义相关的上限由构筑校验负责。
 */
import {
  replaceTrack,
  requireTrack,
  connectionsWithoutCasts,
} from '../../core/project/scenarioTracks';
import { hasOperatorOwner, resolveScenarioMarkerTrack } from '../../core/project/scenarioMarkers';
import { mapGearSlots, type TrackGearSlot } from '../../core/project/trackEquipment';
import type {
  OperatorInstanceDocument,
  GearInstanceDocument,
  ScenarioDocument,
  TrackDocument,
  TrackIndex,
  WeaponInstanceDocument,
} from '../../core/project/schema';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';
import { reconcileBuildEnergy } from './initialUltimateEnergy';

export type OperatorInstanceChanges = Partial<
  Pick<
    OperatorInstanceDocument,
    'level' | 'promoted' | 'potential' | 'trustLevel' | 'skillLevels' | 'talentStates'
  >
>;

export type WeaponInstanceChanges = Partial<
  Pick<WeaponInstanceDocument, 'level' | 'tuned' | 'potential' | 'traitLevels'>
>;

/**
 * 交换两条轨道及其视觉顺序，所有绑定轨道的标记继续指向原来的干员。
 * 技能块和配装随轨道对象一起移动，不需要逐项改写引用。
 */
export function swapTimelineTracks(
  scenario: ScenarioDocument,
  leftIndex: TrackIndex,
  rightIndex: TrackIndex,
): ScenarioDocument {
  if (leftIndex === rightIndex) return scenario;
  const tracks: ScenarioDocument['tracks'] = [...scenario.tracks];
  [tracks[leftIndex], tracks[rightIndex]] = [tracks[rightIndex], tracks[leftIndex]];
  const markers = scenario.markers.map(marker => {
    if (!hasOperatorOwner(marker) || marker.owner.scope !== 'emptySlot') return marker;
    const index = marker.owner.trackIndex;
    if (index !== leftIndex && index !== rightIndex) return marker;
    return {
      ...marker,
      owner: { ...marker.owner, trackIndex: index === leftIndex ? rightIndex : leftIndex },
    };
  });
  return { ...scenario, tracks, markers };
}

/**
 * 更换轨道的干员实例。已有技能块依赖旧干员定义身份，因此切换或移除干员时一并清理。
 * 移除干员时同时删除指向该空轨道的输入标记；更换干员仍保留轨道上的通用输入。
 * 调用方负责提供初始养成值和轨道身份。
 */
export function setTrackOperator(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  selection: {
    readonly id: string;
    readonly operator: OperatorInstanceDocument;
    readonly definition?: OperatorDefinition;
    readonly weapon?: WeaponInstanceDocument | null;
    readonly gears?: TrackDocument['gears'];
  } | null,
): ScenarioDocument {
  const previousTrack = scenario.tracks[trackIndex];
  const previousSlug = previousTrack?.operator?.operatorSlug ?? null;
  const nextSlug = selection?.operator.operatorSlug ?? null;
  if (previousSlug === nextSlug) return scenario;

  const removedCastIds = new Set(previousTrack?.skillCasts.map(cast => cast.id) ?? []);
  const markers = scenario.markers.flatMap(marker => {
    if (
      !hasOperatorOwner(marker) ||
      resolveScenarioMarkerTrack(scenario.tracks, marker.owner) !== trackIndex
    )
      return [marker];
    if (selection === null || marker.kind === 'consumableUse') return [];
    return [{ ...marker, owner: { scope: 'operator' as const, trackId: selection.id } }];
  });
  const track =
    selection === null
      ? null
      : reconcileBuildEnergy(
          scenario,
          {
            id: selection.id,
            operator: selection.operator,
            weapon: selection.weapon ?? null,
            gears: selection.gears ?? mapGearSlots(() => null),
            initialState: { ultimateEnergy: 0 },
            skillCasts: [],
          },
          selection.definition,
        );

  const next: ScenarioDocument = {
    ...replaceTrack(scenario, trackIndex, track),
    connections: connectionsWithoutCasts(scenario, removedCastIds),
    markers,
  };
  const oldId = previousTrack?.id;
  if (oldId !== undefined && oldId !== track?.id) {
    const preset = scenario.editor.initialUltimateEnergyPreset;
    if (preset && Object.hasOwn(preset.customByTrackId, oldId)) {
      const customByTrackId = { ...preset.customByTrackId };
      delete customByTrackId[oldId];
      next.editor = { ...next.editor, initialUltimateEnergyPreset: { ...preset, customByTrackId } };
    }
    const priority = scenario.battle.comboSkillPriority;
    if (priority?.operatorOrder.includes(oldId)) {
      const operatorOrder = priority.operatorOrder.filter(id => id !== oldId);
      next.battle = { ...next.battle, comboSkillPriority: { ...priority, operatorOrder } };
    }
  }
  return next;
}

/**
 * 更换轨道武器实例。武器兼容性由定义校验和选择器负责，
 * 命令层只维护轨道实例；空轨道不能单独装备武器。
 */
export function setTrackWeapon(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  weaponInstance: WeaponInstanceDocument | null,
): ScenarioDocument {
  const track = requireTrack(scenario, trackIndex);
  if (track.weapon?.weaponSlug === weaponInstance?.weaponSlug) return scenario;
  return replaceTrack(scenario, trackIndex, { ...track, weapon: weaponInstance });
}

/**
 * 更换轨道单个装备槽的实例。槽位与装备类型的匹配
 * 由定义校验和选择器负责；命令层只维护轨道实例。
 */
export function setTrackGear(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  slot: TrackGearSlot,
  gearInstance: GearInstanceDocument | null,
): ScenarioDocument {
  const track = requireTrack(scenario, trackIndex);
  if (track.gears[slot]?.gearSlug === gearInstance?.gearSlug) return scenario;
  return replaceTrack(scenario, trackIndex, {
    ...track,
    gears: { ...track.gears, [slot]: gearInstance },
  });
}

function requireIntegerAtLeast(value: number, minimum: number, field: string): void {
  if (!Number.isInteger(value) || value < minimum) {
    throw new RangeError(`${field} must be an integer greater than or equal to ${minimum}`);
  }
}

/** 更新轨道干员实例的养成输入，不改变实例身份和干员定义身份。 */
export function updateTrackOperatorInstance(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  changes: OperatorInstanceChanges,
  definition?: OperatorDefinition,
): ScenarioDocument {
  const track = requireTrack(scenario, trackIndex);
  const instance = track.operator;
  if (instance === null) throw new Error(`track ${trackIndex} has no operator instance`);
  if (changes.level !== undefined) requireIntegerAtLeast(changes.level, 1, 'operator level');
  if (changes.potential !== undefined)
    requireIntegerAtLeast(changes.potential, 0, 'operator potential');
  if (changes.trustLevel !== undefined)
    requireIntegerAtLeast(changes.trustLevel, 0, 'operator trust level');
  for (const [key, level] of Object.entries(changes.skillLevels ?? {}))
    requireIntegerAtLeast(level, 1, `operator skill level '${key}'`);
  for (const [key, state] of Object.entries(changes.talentStates ?? {}))
    requireIntegerAtLeast(state, 0, `operator talent state '${key}'`);
  const updated = { ...instance, ...changes };
  if (changes.skillLevels) updated.skillLevels = { ...changes.skillLevels };
  if (changes.talentStates) updated.talentStates = { ...changes.talentStates };
  return replaceTrack(
    scenario,
    trackIndex,
    reconcileBuildEnergy(scenario, { ...track, operator: updated }, definition),
  );
}

/** 更新轨道已装备武器的用户输入，不改变实例身份和武器定义身份。 */
export function updateTrackWeaponInstance(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  changes: WeaponInstanceChanges,
): ScenarioDocument {
  const track = requireTrack(scenario, trackIndex);
  const instance = track.weapon;
  if (instance === null) throw new Error(`track ${trackIndex} has no weapon instance`);
  if (changes.level !== undefined) requireIntegerAtLeast(changes.level, 1, 'weapon level');
  if (changes.potential !== undefined)
    requireIntegerAtLeast(changes.potential, 0, 'weapon potential');
  changes.traitLevels?.forEach((level, index) =>
    requireIntegerAtLeast(level, 1, `weapon trait level ${index}`),
  );
  const weapon = { ...instance, ...changes };
  if (changes.traitLevels) weapon.traitLevels = [...changes.traitLevels];
  return replaceTrack(scenario, trackIndex, { ...track, weapon });
}

export type GearArtificingChanges = Partial<Record<TrackGearSlot, readonly number[]>>;

/** 一次精锻可涉及多个槽位。校验全部修改后，一次替换整轨配装。 */
export function updateTrackGearArtificing(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  changes: GearArtificingChanges,
): ScenarioDocument {
  const track = requireTrack(scenario, trackIndex);
  const gears = mapGearSlots(slot => {
    const instance = track.gears[slot];
    const levels = changes[slot];
    if (levels === undefined) return instance;
    if (instance === null) throw new Error(`track ${trackIndex} has no gear instance in '${slot}'`);
    levels.forEach((level, index) =>
      requireIntegerAtLeast(level, 0, `gear artificing level ${index}`),
    );
    return { ...instance, artificingLevels: [...levels] };
  });
  return replaceTrack(scenario, trackIndex, { ...track, gears });
}
