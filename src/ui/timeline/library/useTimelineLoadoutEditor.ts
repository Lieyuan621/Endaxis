import { resolveGearArtificingLevels } from '../../../core/game-data/buildProgression';
import { TRACK_GEAR_SLOT_TYPES, type TrackGearSlot } from '../../../core/project/trackEquipment';
import { scenarioBuildInputs } from '../../../application/simulation/scenarioBuildInputs';
import { sameDocumentValue } from '../../../core/sameDocumentValue';
import type { ScenarioBuildAttributes } from '../../../application/simulation/scenarioBuildAttributes';
/**
 * 协调时间轴页面中的干员、武器和装备选择与编辑。
 * 它只持有弹窗等临时 UI 状态，所有持久化修改都通过场景会话提交，定义筛选也集中在这里完成。
 */
import { computed, shallowRef, type Ref } from 'vue';
import {
  applyOperatorBuildPreset,
  type OperatorBuildPreset,
} from '../../../application/editor/operatorBuildPreset';
import {
  createDefaultGearInstance,
  createDefaultOperatorInstance,
  createDefaultWeaponInstance,
} from '../../../application/editor/loadoutBuildFactory';
import type {
  ScenarioCommand,
  ScenarioEditingSession,
} from '../../../application/editor/scenarioEditorSession';
import type {
  GameDataBrowser,
  GameDataRepository,
} from '../../../core/game-data/gameDataRepository';
import type { ScenarioDocument, TrackIndex } from '../../../core/project/schema';
import {
  resolveOperatorPanel,
  type ResolvedOperatorPanel,
} from '../../../core/compiler/resolveOperatorPanel';
import {
  resolveTrackLoadout,
  resolveLoadoutBuilds,
} from '../../../core/compiler/resolveScenarioBuilds';
import {
  setTrackGear,
  setTrackOperator,
  setTrackWeapon,
  updateTrackGearArtificing,
  updateTrackOperatorInstance,
  updateTrackWeaponInstance,
  type GearArtificingChanges,
  type OperatorInstanceChanges,
  type WeaponInstanceChanges,
} from '../../../application/editor/trackCommands';
import { useTrackProjections } from '../useTrackProjections';
import { projectTrackLoadoutBuilds } from './loadoutBuildViewModel';
import type { TimelineDocumentIdAllocator } from '../../../application/editor/projectDocumentIdAllocator';
type TimelineGameData = GameDataRepository & GameDataBrowser;

export type LoadoutSection = 'operator' | 'weapon' | 'gear';

export type LoadoutDialogContent =
  | { readonly kind: 'operator' | 'weapon' | 'panel' }
  | { readonly kind: 'gear'; readonly slot: TrackGearSlot }
  | { readonly kind: 'build'; readonly section?: LoadoutSection };
export type LoadoutDialog = { readonly trackIndex: TrackIndex } & LoadoutDialogContent;

export interface TimelineLoadoutEditorOptions {
  readonly scenario: Readonly<Ref<ScenarioDocument>>;
  readonly session: ScenarioEditingSession;
  readonly selectedTrack: Readonly<Ref<TrackIndex>>;
  readonly activateTrack: (trackIndex: TrackIndex, selectWholeTrack: boolean) => void;
  readonly gameData: TimelineGameData;
  /** 项目级自定义定义变更时，使仅依赖场景文档的投影重新计算。 */
  readonly definitionRevision?: Readonly<Ref<number>>;
  /** 创建轨道等持久化身份时的稳定 ID 分配器。 */
  readonly ids: TimelineDocumentIdAllocator;
}

export function useTimelineLoadoutEditor(options: TimelineLoadoutEditorOptions) {
  const loadoutDialog = shallowRef<LoadoutDialog | null>(null);
  const editTrack = computed(() => loadoutDialog.value?.trackIndex ?? options.selectedTrack.value);

  function commit(commandName: string, command: ScenarioCommand): void {
    options.session.commit(commandName, command);
  }

  const loadouts = useTrackProjections(
    options.scenario,
    (track, index) => {
      void options.definitionRevision?.value;
      const loadout = resolveTrackLoadout(track, index, options.gameData);
      return { loadout, model: projectTrackLoadoutBuilds(loadout) };
    },
    (a, b) =>
      a.id === b.id &&
      a.operator === b.operator &&
      a.weapon === b.weapon &&
      a.gears === b.gears &&
      a.initialState === b.initialState &&
      (a.operator !== null || a.skillCasts.length === b.skillCasts.length),
  );
  const loadoutModels = computed(() => loadouts.value.map(item => item.model));
  const selectedLoadoutModel = computed(() => loadoutModels.value[editTrack.value]!);
  const selectableOperators = computed(() => {
    void options.definitionRevision?.value;
    return options.gameData.getOperators();
  });
  const selectableWeapons = computed(() => {
    const operator = selectedLoadoutModel.value.operator?.definition;
    return operator
      ? options.gameData.getWeapons().filter(weapon => weapon.weaponType === operator.weaponType)
      : [];
  });
  const selectableGears = computed(() => {
    const target = loadoutDialog.value;
    if (target?.kind !== 'gear') return [];
    const slotType = TRACK_GEAR_SLOT_TYPES[target.slot];
    return options.gameData.getGears().filter(gear => gear.slotType === slotType);
  });
  const selectedGearBuild = computed(() => {
    const target = loadoutDialog.value;
    return target?.kind === 'gear' ? selectedLoadoutModel.value.gears[target.slot] : null;
  });

  const publishedBuild = shallowRef<{
    inputs: ReturnType<typeof scenarioBuildInputs>;
    attributes: ScenarioBuildAttributes;
  }>();
  const currentBuild = computed(() => scenarioBuildInputs(options.scenario.value));
  const buildAttributes = computed(() => {
    const build = publishedBuild.value;
    return build && sameDocumentValue(build.inputs, currentBuild.value)
      ? build.attributes
      : undefined;
  });
  const buildPreview = {
    needsUpdate(source: ScenarioDocument) {
      return !sameDocumentValue(publishedBuild.value?.inputs, scenarioBuildInputs(source));
    },
    publish(source: ScenarioDocument, attributes: ScenarioBuildAttributes) {
      const inputs = scenarioBuildInputs(source);
      if (sameDocumentValue(inputs, currentBuild.value))
        publishedBuild.value = { inputs, attributes };
    },
    clear() {
      publishedBuild.value = undefined;
    },
  };
  const panelResolution = computed<{
    readonly panels: ReadonlyMap<TrackIndex, ResolvedOperatorPanel>;
    readonly error: string | null;
  }>(() => {
    void options.definitionRevision?.value;
    try {
      return {
        panels: new Map(
          resolveLoadoutBuilds(
            loadouts.value.map(item => item.loadout),
            options.gameData,
          ).map(build => [build.trackIndex, resolveOperatorPanel(build)]),
        ),
        error: null,
      };
    } catch (error) {
      return {
        panels: new Map(),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
  const selectedPanel = computed(() => panelResolution.value.panels.get(editTrack.value) ?? null);

  function openLoadoutDialog(target: LoadoutDialog): void {
    const { kind, trackIndex } = target;
    if (kind === 'panel' && !panelResolution.value.panels.has(trackIndex)) return;
    if (kind !== 'operator' && options.scenario.value.tracks[trackIndex]?.operator == null) return;
    if (target.kind !== 'build' || !target.section)
      options.activateTrack(trackIndex, target.kind === 'build');
    loadoutDialog.value = target;
  }

  function selectTrack(trackIndex: TrackIndex): void {
    options.activateTrack(trackIndex, true);
  }

  function selectOperator(slug: string | null): void {
    const target = loadoutDialog.value;
    if (target?.kind !== 'operator') return;
    const definition = slug === null ? null : options.gameData.getOperator(slug);
    if (slug !== null && !definition) throw new Error(`missing operator definition '${slug}'`);
    commit(definition ? 'setTrackOperator' : 'clearTrackOperator', current =>
      setTrackOperator(
        current,
        target.trackIndex,
        definition
          ? {
              id: options.ids.allocate('track'),
              operator: createDefaultOperatorInstance(definition),
              definition,
            }
          : null,
      ),
    );
    loadoutDialog.value = null;
  }

  function selectWeapon(slug: string | null): void {
    const target = loadoutDialog.value;
    if (target?.kind !== 'weapon') return;
    const weapon = slug === null ? null : options.gameData.getWeapon(slug);
    if (slug !== null && !weapon) throw new Error(`missing weapon definition '${slug}'`);
    commit(weapon ? 'setTrackWeapon' : 'clearTrackWeapon', current =>
      setTrackWeapon(
        current,
        target.trackIndex,
        weapon ? createDefaultWeaponInstance(weapon) : null,
      ),
    );
    loadoutDialog.value = null;
  }

  function switchGearDialogSlot(slot: TrackGearSlot): void {
    const target = loadoutDialog.value;
    if (target?.kind !== 'gear' || target.slot === slot) return;
    loadoutDialog.value = { ...target, slot };
  }

  function selectGear(slug: string | null, artificingTier = 0): void {
    const target = loadoutDialog.value;
    if (target?.kind !== 'gear') return;
    const gear = slug === null ? null : options.gameData.getGear(slug);
    if (slug !== null && !gear) throw new Error(`missing gear definition '${slug}'`);
    commit(gear ? 'setTrackGear' : 'clearTrackGear', current =>
      setTrackGear(
        current,
        target.trackIndex,
        target.slot,
        gear ? createDefaultGearInstance(gear, artificingTier) : null,
      ),
    );
  }

  function changeGearRefineTier(artificingTier: number): void {
    const target = loadoutDialog.value;
    const build = selectedGearBuild.value;
    if (target?.kind !== 'gear' || build === null) return;
    commit('changeGearRefineTier', current =>
      updateTrackGearArtificing(current, target.trackIndex, {
        [target.slot]: resolveGearArtificingLevels(build.definition, artificingTier),
      }),
    );
  }

  function updateWeaponBuild(changes: WeaponInstanceChanges): void {
    commit('updateTrackWeaponInstance', current =>
      updateTrackWeaponInstance(current, editTrack.value, changes),
    );
  }

  function updateOperatorBuild(changes: OperatorInstanceChanges): void {
    commit('updateTrackOperatorInstance', current => {
      const index = editTrack.value;
      const instance = current.tracks[index]?.operator;
      if (instance == null) return current;
      return updateTrackOperatorInstance(
        current,
        index,
        changes,
        options.gameData.getOperator(instance.operatorSlug) ?? undefined,
      );
    });
  }

  function applyBuildPreset(preset: OperatorBuildPreset): void {
    const index = options.selectedTrack.value;
    commit('applyOperatorBuildPreset', current =>
      applyOperatorBuildPreset(current, index, preset, options.gameData, options.ids),
    );
    options.activateTrack(index, false);
  }

  function updateGearBuild(changes: GearArtificingChanges): void {
    commit('updateTrackGearArtificing', current =>
      updateTrackGearArtificing(current, editTrack.value, changes),
    );
  }

  return {
    loadoutDialog,
    openLoadoutDialog,
    loadoutModels,
    selectedLoadoutModel,
    selectableOperators,
    selectableWeapons,
    selectableGears,
    selectedGearBuild,
    panelResolution,
    buildAttributes,
    buildPreview,
    selectedPanel,
    selectTrack,
    selectOperator,
    selectWeapon,
    switchGearDialogSlot,
    selectGear,
    changeGearRefineTier,
    updateWeaponBuild,
    updateOperatorBuild,
    updateGearBuild,
    applyBuildPreset,
  };
}
