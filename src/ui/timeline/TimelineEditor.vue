<script setup lang="ts">
import {
  operatorOwner,
  controlSwitchInputs,
  hasOperatorOwner,
  type ScenarioMarkerDocument,
  resolveScenarioMarkerTrack,
  dodgeInputs,
  enemyTargetInputs,
  markersOfKind,
  appendScenarioMarker,
} from '../../core/project/scenarioMarkers';

import TimelineTrackMarkerPlacement from './interaction/TimelineTrackMarkerPlacement.vue';
import TimelineReceiveHitIcon from './interaction/TimelineReceiveHitIcon.vue';
import TimelinePickupIcon from './interaction/TimelinePickupIcon.vue';
import { interactionMarkerLabel } from './interaction/interactionMarkerLabel';
import { publicAssetUrl } from '../../utils/publicAssetUrl';
import {
  copyEnemyTrack,
  instantiateEnemyTrack,
  type EnemyTrackClipboard,
} from './interaction/enemyTrackClipboard';
import TimelineEnemyEffectMarkers from './results/TimelineEnemyEffectMarkers.vue';
import TimelineDamageHit from './results/TimelineDamageHit.vue';
import TimelineControlSwitchMarker from './results/TimelineControlSwitchMarker.vue';
import { firstScenarioEnemy, levelEnemies, mapLevelEnemies } from '../../core/project/level';
import { roundHitDamage } from './results/hitDamageDisplay';
import {
  EaButton,
  EaChevronIcon,
  EaDialog,
  EaNumberInput,
  EaSelect,
  type EaSelectValue,
} from '@/design-system';
import { ElLoading, ElMessage, ElMessageBox } from 'element-plus';
import {
  computed,
  defineAsyncComponent,
  h,
  nextTick,
  onMounted,
  onScopeDispose,
  provide,
  ref,
  shallowRef,
  toRaw,
  watch,
  type Component,
} from 'vue';
import { useI18n } from 'vue-i18n';
import { primaryModifier } from '../keyboard/primaryModifier';
import {
  ActiveScenarioEditorSession,
  ProjectEditorSession,
} from '../../application/editor/projectEditorSession';
import { ScenarioEditConstraintError } from '../../application/editor/scenarioEditConstraints';
import { createInheritedScenario } from '../../application/editor/scenarioInheritance';
import { replaceSkillCastDefinition } from '../../application/editor/skillGraphCommands';
import {
  AdaptiveTimelineSimulationService,
  INTERACTIVE_SIMULATION_BUDGET_MS,
} from '../../application/simulation/adaptiveTimelineSimulationService';
import { createEditorSimulationService } from '../../application/simulation/editorSimulationService';
import type { StandardPlayerDamageScenarioResult } from '../../application/simulation/runStandardPlayerDamageScenarioSimulation';
import { WorkerScenarioSimulationService } from '../../application/simulation/workerScenarioSimulationService';
import { ActionExecutionTrace } from '../../core/combat/actions/actionExecutionTrace';
import type { OperatorPanelContributionReceipt } from '../../core/compiler/resolveOperatorPanel';
import type { SkillGraphPresentation } from '../../core/project/graphPresentation';
import { getSkillCastPlacementAnchor } from '../../core/project/skillCastPlacement';
import { projectPublishedEnemyCurves } from './results/publishedEnemyCurves';
import {
  projectControlSwitchMarkers,
  projectControlSwitchWarnings,
  controlSwitchDiagnosticKey,
} from './results/controlSwitchMarkers';
import { projectCombatHudSnapshot } from '../../core/projection/combatHudSnapshot';
import { projectDodgeMarkerDiagnostics } from '../../core/projection/dodgeMarkerDiagnostics';
import { projectDodgeMarkerEffects } from '../../core/projection/dodgeMarkerEffects';
import {
  projectEnemyEffectViz,
  projectEnemyEffectVizesForTargets,
} from '../../core/projection/enemyEffectViz';
import { elementalAttachments } from '../../data/buffs/elementalAttachments';
import { CONTINGENCY_CONTRACT_MECHANIC_PREFIX } from '../../data/contingencyContract/contingencyContractAdapter';
import {
  contractInitialVariables,
  resolveContractInitialVariables,
} from '../../data/contingencyContract/definitions';
import {
  contingencyContractMechanicId,
  contingencyContractTags,
  contingencyContractSeasons,
} from '../../data/contingencyContract/contingencyContractCatalog';
import { ALL_GAME_TEXT_FAMILIES, setLocale } from '../../i18n';
import { useAppearance } from '../appearance/useAppearance';
import { ELEMENT_COLORS } from '../gameColors';
import {
  getConsumableGameDescription,
  getConsumableGameName,
  getEnemyGameName,
  getGearPieceGameName,
  getGearSetGameName,
  getOperatorCombatSkillName,
  getOperatorFormName,
  getOperatorGameName,
  getOperatorPotentialName,
  getOperatorTalentName,
  getWeaponGameName,
  getWeaponSkillName,
} from '../gameText';
import { resolveImage } from '../imageResources';
import type { InteractionLease } from '../interaction/interactionSession';
import {
  provideInteractionSession,
  useInteractionBarrier,
} from '../interaction/interactionSessionContext';
import {
  attachLibraryDragGhostHint,
  createLibraryDragGhost,
  getDefaultLibraryDragOffsets,
  LIBRARY_PLACE_CANCEL_HINT_DELAY_MS,
  positionLibraryDragGhost,
  removeLibraryDragGhost,
} from '../interaction/libraryDragGhost';
import { useAsyncModalBoundary } from '../interaction/useAsyncModalBoundary';
import { projectOperatorSkillOutcomes } from '../operators/skillOutcomeRegistry';
import { useRuntimeEnvironment } from '../useRuntimeEnvironment';
import ContingencyContractPanel from './components/ContingencyContractPanel.vue';
import { removeScenarioEnemy } from '../../core/project/enemyTargeting';
import type { StageEnemySelection } from '../../application/editor/enemyEditorCommands';
import EnemySettingsPanel from './components/EnemySettingsPanel.vue';
import GlobalResourcePanel from './components/GlobalResourcePanel.vue';
import TimelineAsyncDialogLoading from './components/TimelineAsyncDialogLoading.vue';
import TimelineCornerToolbar from './components/TimelineCornerToolbar.vue';
import TimelineCursorGuide, {
  type TimelineCursorGaugeRow,
} from './components/TimelineCursorGuide.vue';
import TimelineDodgeIcon from './interaction/TimelineDodgeIcon.vue';
import TimelineBoundaryLine from './components/TimelineBoundaryLine.vue';
import TimelineRecordingReplayPanel from './components/TimelineRecordingReplayPanel.vue';
import TimelineRecordingReplayMenuGroup from './interaction/TimelineRecordingReplayMenuGroup.vue';
import { useTimelineRecordingReplay } from './useTimelineRecordingReplay';
import type { BattleInputRecording } from '../../core/input-recording/battleInputRecording';
import type { RecordedButtonPress } from '../../core/input-recording/recordedButtonPresses';
import { skillInputTiming } from '../../data/combat/skillSettings';
import { recordedPressFrame, useRecordedControlName, type PlaybackRow } from './recordedKeycaps';
import TimelineHeaderToolbar from './components/TimelineHeaderToolbar.vue';
import TimelineRuler from './components/TimelineRuler.vue';
import type { TimelineShareTrack } from './components/TimelineShareCard.vue';
import TimelineTrackHeader from './components/TimelineTrackHeader.vue';
import TimelineWorkbenchShell from './components/TimelineWorkbenchShell.vue';
import {
  formatContingencyContractBuffSourceName,
  localizedContingencyContractTagName,
  resolveContingencyContractBuffPresentation,
} from './contingencyContractBuffPresentation';
import TimelineActionBlock from './interaction/TimelineActionBlock.vue';
import TimelineActionContextMenu from './interaction/TimelineActionContextMenu.vue';
import TimelineInspectorHeader from './interaction/TimelineInspectorHeader.vue';
import TimelineActionInspector from './interaction/TimelineActionInspector.vue';
import TimelineConnectionContextMenu from './interaction/TimelineConnectionContextMenu.vue';
import TimelineConnectionLayer from './interaction/TimelineConnectionLayer.vue';
import { isInsideTimelineDropRegion } from './interaction/timelineDropRegion';
import TimelineInteractionInspector from './interaction/TimelineInteractionInspector.vue';
import TimelineGroupInsertPrompt from './interaction/TimelineGroupInsertPrompt.vue';
import { resolveTimelineMarkerPointerFrame } from './interaction/timelineMarkerMoveGeometry';
import {
  createTimelineScrollSync,
  createTimelineVerticalScrollSync,
} from './interaction/timelineScrollSync';
import TimelineSkillCastGroupMarker from './interaction/TimelineSkillCastGroupMarker.vue';
import { projectActiveGearSetLabels } from './library/activeGearSetHint';
import { resolveOperatorPanelContributionSourceLabel } from './library/operatorPanelContributionPresentation';
import SkillLibraryCard from './library/SkillLibraryCard.vue';
import TimelineLibrarySkillInspector from './library/TimelineLibrarySkillInspector.vue';
import type { MobileLibraryEntry, MobileTrack } from './mobile/MobileTimelineWorkbench.vue';
import { operationName } from './operationNames';
import type { BuffDetailTarget } from './results/buffDetail';
import { normalizeDurationBarColorPrefs } from './results/durationBarColor';
import { durationBarColorKey } from './results/durationBarColorContext';
import SimulationPerformanceAudit from './results/SimulationPerformanceAudit.vue';
import TimelineBuffBands from './results/TimelineBuffBands.vue';
import TimelineComboWindowBands from './results/TimelineComboWindowBands.vue';
import TimelineEnemyEffects from './results/TimelineEnemyEffects.vue';
import type { EnemyDocument, EnemyLifecycleDocument } from '../../core/project/schema';
import {
  getEnemyRuntimeDefinitionId,
  getEnemySourceDefinitionId,
} from '../../core/game-data/enemyDefinition';
import { isMultiEnemyModeEnabled, requiresMultiEnemyMode } from '../../core/project/multiEnemyMode';
import TimelineEnemyOverview from './results/TimelineEnemyOverview.vue';
import TimelineEnemyStatusSections from './results/TimelineEnemyStatusSections.vue';
import TimelineOperatorPassiveUiBands from './results/TimelineOperatorPassiveUiBands.vue';
import TimelineOperatorSkillOutcomes from './results/TimelineOperatorSkillOutcomes.vue';
import TimelineResourceCurves from './results/TimelineResourceCurves.vue';
import TimelineSimulationErrorNotice from './results/TimelineSimulationErrorNotice.vue';
import TimelineTimeDilationBands from './results/TimelineTimeDilationBands.vue';
import {
  projectTimelineTrackEffectLayout,
  resizeTimelineTrackPair,
  resolveCompactTrackHeights,
  TIMELINE_TRACK_BASE_HEIGHT,
  TIMELINE_TRACK_MIN_HEIGHT,
} from './results/timelineTrackEffectLayout';
import TimelineTrackGauge from './results/TimelineTrackGauge.vue';
import { formatSkillBlockWarnings, indexSkillResourceWarnings } from './skillBlockWarnings';
import { formatTimelineFrame } from './timeFormatting';
import { resolveTimelineLayout } from './timelineLayoutPolicy';
import { useScenarioSimulation } from './useScenarioSimulation';

import { operatorReferenceChoices } from '../../application/editor/operatorReferenceChoices';
import { saveProjectTemplateDefinition } from '../../application/editor/projectTemplateCommands';
import type { ReferenceNavigationTarget } from '../../application/editor/referenceResolver';
import {
  layoutSkillGroupPlacement,
  resolveSkillGroupPlacementSkills,
  skillPlacementDisplayFrames,
} from '../../application/editor/skillGroupPlacement';
import {
  loadOperatorBuildPresets,
  saveOperatorBuildPresets,
} from '../../data/browserOperatorBuildPresets';
import {
  readOperatorPresetFile,
  serializeOperatorPresets,
  operatorPresetFilename,
} from '../../application/editor/operatorBuildPresetFile';
import type { OperatorBuildPreset } from '../../application/editor/operatorBuildPreset';
import { openProject } from '../../application/openProject';
import { captureScenarioSimulationGameData } from '../../application/simulation/scenarioSimulationGameData';
import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import {
  resolveEffectiveSkillDefinition,
  resolveSkillExecutionDefinition,
  resolveSkillTemplateDefinition,
} from '../../core/compiler/resolveSkillDefinition';
import { runtimeTargetFromEntityId } from '../../core/game-data/logicalAbilityEntity';
import type { OperationType, SkillDefinition } from '../../core/game-data/operatorDefinition';
import { listOperatorSkillDefinitionBindings } from '../../core/game-data/operatorSkillDefinitions';
import { createEmptyProject } from '../../core/project/createProject';
import { getProjectDefinitionLibrary } from '../../core/project/projectDefinitionLibrary';
import {
  PROJECT_FPS,
  type EndaxisProjectDocument,
  type ProjectDefinitionLibraryDocument,
  type ScenarioDocument,
  type TrackIndex,
} from '../../core/project/schema';
import {
  inspectProjectInput,
  parseProjectDocument,
  serializeProjectDocument,
} from '../../core/project/serialization';
import {
  getSkillCastPlacementChains,
  resolveSkillCastStartFrames,
} from '../../core/project/skillCastPlacement';
import {
  layoutBuffTimelineSegments,
  mergeOverlappingBuffTimelineSegments,
  projectBuffTimelineViz,
  type BuffTimelineSegment,
  type PositionedDisplayBuffTimelineSegment,
} from '../../core/projection/buffTimelineViz';
import { CombatObjectOrigins } from '../../core/projection/combatObjectOrigins';
import { projectComboWindowTimelineViz } from '../../core/projection/comboWindowTimelineViz';
import {
  hasHitOverride,
  projectHitDamageReceipts,
  type HitDamageReceipt,
} from '../../core/projection/hitEffectProjection';
import {
  layoutOperatorPassiveUiTimelineSegments,
  projectOperatorPassiveUiTimelineViz,
  type OperatorPassiveUiTimelineSegment,
  type PositionedOperatorPassiveUiTimelineSegment,
} from '../../core/projection/operatorPassiveUiTimelineViz';
import {
  projectPoiseBrokenSegments,
  projectPoiseKnotSegments,
} from '../../core/projection/poiseCurves';
import type { OperatorUltimateEnergyCurve } from '../../core/projection/resourceCurves';
import { projectSkillCooldownTimelineViz } from '../../core/projection/skillCooldownTimelineViz';
import { projectSkillEnhancementTimelineViz } from '../../core/projection/skillEnhancementTimelineViz';
import { projectTimelineComboCooldowns } from '../../core/projection/timelineComboCooldowns';
import {
  projectCastTimeDilationSegments,
  projectSkillCastActualDurationFrames,
  projectSkillCastActualStartFrames,
  projectSkillCastInterruptionFrames,
  projectTimelineTimeDilationBands,
} from '../../core/projection/timelineDisplayTime';
import type { ProjectGameDataRepository } from '../../data/projectGameDataRepository';
import { sharedBuffAssetId } from '../asset-workspace/workspaceReferenceChoices';
import type { WorkspaceAssetSave, WorkspaceAssetSource } from '../asset-workspace/workspaceSession';
import type { ReferenceChoices } from '../definition-editor/fieldInputConfig';
import { referenceNavigationKey } from '../field-editor/referenceNavigation';
import { getOperatorAvatarPath, getWeaponActionIconPath } from '../gameAssetPaths';
import {
  isKeyboardShortcutIsolationTarget,
  useKeyboardInputRegion,
  useKeyboardShortcutScope,
} from '../keyboard/keyboardShortcutRouter';
import { projectRossiComboSuccessCastIds } from '../operators/rossi/comboSuccessEvidence';
import {
  appendProjectScenarios,
  type ExportScenarioScope,
} from '../../application/editor/projectTransfer';
import { groupPlacedSkillSequence, placeLibrarySkillGroup } from './interaction/placeSkillGroup';
import {
  filterHideUiPlacementReceipts,
  projectHideUiPlacementIntervals,
  snapSkillPlacementDelta,
} from './interaction/hideUiPlacement';
import {
  findSkillCastGroupInsertion,
  matchingPublishedSkillCastIds,
  projectCompatibleHitFrames,
  projectMovingSkillCastStartFrames,
  projectSkillCastInputFacts,
  resolveSkillCastGroupSelection,
} from './interaction/skillCastGroupInteraction';
import { SkillPlacementTransaction } from './interaction/skillPlacementTransaction';
import {
  prepareTimeDilationDragPreview,
  projectTimeDilationDragPreview,
} from './interaction/timeDilationDragPreview';
import {
  createEmptyTimelineActionSelection,
  selectTimelineAction,
  type TimelineActionSelection,
} from './interaction/timelineActionSelection';
import {
  resolveTimelineCastAlignmentFrame,
  resolveTimelineCastAlignmentSpan,
  type TimelineCastAlignmentMode,
} from './interaction/timelineCastAlignment';
import {
  copyTimelineItems,
  pasteTimelineActions,
  type TimelineActionClipboard,
} from './interaction/timelineClipboard';
import {
  canCreateSkillCastConnection,
  createSkillCastConnection,
  removeTimelineConnection,
  retargetSkillCastConnection,
  updateTimelineConnection,
  type TimelineConnectionPort,
  type UpdateTimelineConnectionInput,
} from './interaction/timelineConnections';
import {
  addControlSwitch,
  addCycleBoundary,
  addDodgeMarker,
  placeInteractionMarker,
  applyInitialUltimateEnergyPreset,
  clearSimulationRangeBoundary,
  createSkillCastGroup,
  dissolveSkillCastGroups,
  insertSkillCastIntoGroup,
  resolveInitialUltimateEnergyPresetMode,
  canCollapseTimelinePrep,
  setBattleDurationFrames,
  setBattlePrepFrames,
  setControlSwitchTrack,
  setGlobalConfig,
  setScenarioBuffAttributes,
  setSimulationRangeBoundary,
  setSkillCastColor,
  setSkillCastDisabled,
  setHitOverride,
  setHitWeaknessBreakStagger,
  setSkillCastLocked,
  setSkillCastRandomSeed,
  setSkillCastInitialBlackboard,
  setTimelinePrepExpanded,
  setUnifiedInitialUltimateEnergy,
  swapTimelineTracks,
  updateBattleResourceRule,
  updateDodgeMarker,
  updateTrackInitialUltimateEnergy,
  type EditableBattleResourceRule,
  type TrackGearSlot,
} from './interaction/timelineDocumentCommands';
import {
  clearTimelineEditorSelection,
  createTimelineEditorSelection,
  reconcileTimelineItems,
  selectedTimelineSkills,
  selectTimelineActionsIdentity,
  selectTimelineItem,
  selectTimelineItemRange,
  selectTimelineMarkerIdentity,
  selectTimelineTrackIdentity,
  type TimelineMarkerKind,
} from './interaction/timelineEditorSelection';
import {
  collectTimelineItems,
  minimumEditableTimelineInputFrame,
  moveTimelineItems,
  planTimelineItemMove,
  removeTimelineItems,
  timelineItemKey,
  type TimelineItemKind,
  type TimelineMovePlan,
} from './interaction/timelineItems';
import { handleTimelineEditorShortcut } from './interaction/timelineKeyboardShortcuts';
import { resolveTimelineLibraryDropFrame } from './interaction/timelineLibraryDropGeometry';
import {
  COARSE_TIMELINE_SNAP_FRAMES,
  PRECISE_TIMELINE_SNAP_FRAMES,
  snapTimelineFrame,
} from './interaction/timelineSnap';
import { findAdjacentOccupiedTrack } from './interaction/timelineTrackSelection';
import { useTimelineItemMove } from './interaction/useTimelineItemMove';
import { useTimelineMarqueeGesture } from './interaction/useTimelineMarqueeGesture';
import { useTimelineViewportPan } from './interaction/useTimelineViewportPan';
import { useTimelineZoom } from './interaction/useTimelineZoom';
import { formatLegacyConversionReport } from './legacyConversionReport';
import {
  compactSkillSelectionByWidths,
  resolveCompactSkillSelection,
} from './library/compactSkillSelection';
import {
  resolveOperatorPresentationFormKey,
  resolveOperatorSkillIcon,
} from './library/operatorFormPresentation';
import { useTimelineLoadoutEditor } from './library/useTimelineLoadoutEditor';
import { embedProjectCodeInPng } from './pngProjectData';
import { createProjectDocumentIdAllocator } from './projectDocumentIdAllocator';
import {
  downloadProjectJson,
  readTimelineFile,
  selectProjectExportScope,
  useProjectFileSession,
} from './projectFileSession';
import { projectOpenFailureMessage } from './projectOpenFailureMessage';
import BattleLogPanel from './results/BattleLogPanel.vue';
import {
  collectBuffDisplayNameKeys,
  resolveBuffDisplayName,
  type BuffDisplayName,
} from './results/buffDisplayName';
import { createCombatObjectIconResolver } from './results/combatObjectIcons';
import {
  createCombatObjectNameResolver,
  type CombatObjectOwnName,
} from './results/combatObjectNames';
import {
  layoutEnemyDamageHits,
  layoutEnemyOverviewDamageHits,
} from './results/enemyDamageHitLayout';
import {
  isEnemyTimelineBuffVisible,
  layoutEnemyStatusRows,
  layoutEnemyOverviewStatuses,
} from './results/enemyStatusRows';
import {
  isPhysicalStatusRowBuff,
  projectPhysicalStatusDisplay,
} from './results/physicalStatusDisplay';
import {
  capturePublishedEquipmentSources,
  resolvePublishedBuffSource,
  resolvePublishedEquipmentTrait,
  type PublishedBuffSource,
} from './results/publishedBuffSource';
import { capturePublishedOperatorMetadata } from './results/publishedOperatorMetadata';
import { projectPublishedHitDetail } from './results/publishedHitDetail';
import {
  projectTimelineHitOccurrences,
  projectTimelineHitReceipts,
  type TimelineHitEffectLabel,
} from './results/timelineHitEffects';
import {
  shouldDisplayTimelineHitMarker,
  type TimelineHitMarkerView,
} from './results/timelineHitProjection';
import { usePublishedSimulationDisplay } from './results/usePublishedSimulationDisplay';
import { useSimulationReceiptSelection } from './results/useSimulationReceiptSelection';
import {
  addProjectScenario,
  allocateScenarioId,
  deleteActiveScenario,
  duplicateActiveScenario,
  MAX_PROJECT_SCENARIOS,
  renameActiveScenario,
  resetProjectScenarios,
  switchProjectScenario,
  type TimelineResetMode,
} from './scenarioProjectCommands';
import {
  projectTimelineEditor,
  type TimelineSkillLibraryEntryViewModel,
} from './timelineEditorViewModel';
import {
  captureTimelineLongImage,
  compressProjectCode,
  decompressProjectCode,
  downloadBlob,
  imageFilename,
} from './timelineExport';
import { buildHudPlan } from './hud/hudPlan';
import {
  createHudPackage,
  HudPackageIdentityError,
  HudPackageSizeError,
  hudPackageFilename,
} from './hud/hudPackage';
import {
  frameToTimelinePx,
  resolveTimelineCursorGuidePosition,
  timelinePxToExactFrame,
  timelinePxToFrame,
  timelineTotalWidth,
} from './timelineGeometry';
import {
  timelineOperationKeycapLabel,
  type TimelineOperationMarkerInput,
} from './timelineOperationMarkers';
import {
  indexSkillLibrarySegments,
  skillLibraryNameEntry,
  skillLibrarySegmentLabel,
  timelineSkillBlockLabel,
  timelineSkillSegmentLabel,
  type TimelineSkillSegmentLabels,
} from './timelineSkillLabels';
import { timelineVisibleSkillEnds } from './timelineVisibleSkillEnds';
import { useTimelineEnemyEditor } from './useTimelineEnemyEditor';

import ConsumableSelectionDialog from './components/ConsumableSelectionDialog.vue';
import TimelineMarkerContextMenu from './interaction/TimelineMarkerContextMenu.vue';
import { projectPublishedTimelineDamageAnalysis } from './results/timelineDamageAnalysis';
import {
  normalizeTimelineOperatorEffectsVisibility,
  toggleTimelineOperatorEffectsVisibility,
} from './results/timelineOperatorEffectsVisibility';
import {
  normalizeTimelineViewLayers,
  TIMELINE_VIEW_LAYER_IDS,
  toggleTimelineViewLayerState,
  type TimelineViewLayerId,
} from './results/timelineViewLayers';
import {
  ABILITY_ENTITY_SAMPLE_CAST_ID,
  ABILITY_ENTITY_SAMPLE_TRACK_INDEX,
} from './timelineSampleScenario';

// 定义编辑器只在用户明确打开时加载。它们会引入完整的行为编辑组件树，常驻在
// 时间轴首页既浪费内存，也会让 Vite 在首次打开页面时转换大量不会使用的源码。
function defineLazyDialog<T extends Component>(load: () => Promise<{ default: T }>) {
  return defineAsyncComponent<T>({
    loader: load,
    loadingComponent: TimelineAsyncDialogLoading,
    delay: 150,
  });
}

const contractSeason = ref(1);
const contractDecoUrl = computed(() =>
  publicAssetUrl(`/contingency_contract/${contractSeason.value}/deco_contingency.webp`),
);
function useContractDecoFallback(event: Event): void {
  const image = event.currentTarget;
  if (!(image instanceof HTMLImageElement)) return;
  const fallback = publicAssetUrl('/contingency_contract/deco_contract_0.webp');
  if (image.getAttribute('src') !== fallback) image.src = fallback;
}
const contractSeasonOptions = computed(() =>
  contingencyContractSeasons.map(season => ({ value: season.id, label: t(season.nameKey) })),
);
function selectContractSeason(value: EaSelectValue | EaSelectValue[]): void {
  if (typeof value === 'number' && contingencyContractSeasons.some(season => season.id === value))
    contractSeason.value = value;
}
const GearSelectionDialog = defineLazyDialog(() => import('./library/GearSelectionDialog.vue'));
const SkillGraphEditorDialog = defineLazyDialog(
  () => import('../action-graph/SkillGraphEditorDialog.vue'),
);
const ExecutionTraceDialog = defineLazyDialog(
  () => import('../action-graph/ExecutionTraceDialog.vue'),
);
const executionTraceRequest = shallowRef<{
  label: string;
  definition: SkillDefinition;
  presentation?: SkillGraphPresentation;
  run: () => {
    trace: ActionExecutionTrace;
    result?: StandardPlayerDamageScenarioResult;
    error?: string;
  };
} | null>(null);
function openExecutionTrace() {
  const selected = selectedCastModel.value;
  if (!selected?.currentDefinition) return;
  const source = structuredClone(toRaw(scenario.value));
  const service = createEditorSimulationService(editorGameDataRepository);
  const cast = source.tracks[selected.trackIndex]!.skillCasts.find(
    cast => cast.id === selected.cast.id,
  )!;
  const definition = selected.operator
    ? resolveSkillExecutionDefinition(
        resolveEffectiveSkillDefinition(cast, toRaw(selected.operator)),
        toRaw(selected.operator),
      )
    : (cast.customDefinition ?? toRaw(selected.currentDefinition));
  executionTraceRequest.value = {
    label: selected.label,
    definition,
    presentation:
      definition === (cast.customDefinition ?? toRaw(selected.currentDefinition))
        ? selected.cast.presentation?.graph
        : undefined,
    run: () => {
      const trace = new ActionExecutionTrace(selected.cast.id);
      try {
        const result = service.diagnoseExecution(source, trace);
        return { trace, result };
      } catch (error) {
        return { trace, error: error instanceof Error ? error.message : String(error) };
      }
    },
  };
  contextMenuTarget.value = null;
}
const AssetWorkspace = defineLazyDialog(() => import('../asset-workspace/AssetWorkspace.vue'));
const GearLoadoutBuildDialog = defineLazyDialog(
  () => import('./library/GearLoadoutBuildDialog.vue'),
);
const LoadoutBuildDialog = defineLazyDialog(() => import('./library/LoadoutBuildDialog.vue'));
type LoadoutBuildTab = 'operator' | 'weapon' | 'gear';
const showLoadoutBuildDialog = ref(false);
const activeLoadoutBuildTab = ref<LoadoutBuildTab>('operator');
const OperatorPanelDialog = defineLazyDialog(() => import('./library/OperatorPanelDialog.vue'));
const OperatorPresetsDialog = defineLazyDialog(() => import('./library/OperatorPresetsDialog.vue'));
const showOperatorPresets = ref(false);
const OperatorPresetTransferDialog = defineLazyDialog(
  () => import('./library/OperatorPresetTransferDialog.vue'),
);
const incomingPresets = shallowRef<OperatorBuildPreset[] | null>(null);
const exportTarget = ref<'project' | 'presets'>('project');
const exportOperatorSlug = ref<string>();
const exportPresetItems = shallowRef<OperatorBuildPreset[]>([]);
const exportPresetsReady = ref(false);
const exportPresetsError = ref('');
async function preparePresetExport(): Promise<void> {
  exportPresetsReady.value = false;
  exportPresetsError.value = '';
  await openAfterGameDataLoad(['operators', 'weapons', 'gears'], () => {
    try {
      exportPresetItems.value = loadOperatorBuildPresets();
      exportPresetsReady.value = true;
    } catch {
      exportPresetsError.value = t('operatorPresets.loadError');
    }
  });
  if (!exportPresetsReady.value && !exportPresetsError.value)
    exportPresetsError.value = t('operatorPresets.loadError');
}
function openFileExport(target: 'project' | 'presets' = 'project', operatorSlug?: string): void {
  exportTarget.value = target;
  exportOperatorSlug.value = operatorSlug;
  exportPresetsReady.value = false;
  exportPresetsError.value = '';
  showExportDialog.value = true;
}
function exportPresetFile(presets: OperatorBuildPreset[]): void {
  try {
    downloadProjectJson(serializeOperatorPresets(presets), operatorPresetFilename());
    showExportDialog.value = false;
  } catch {
    ElMessage.error(t('operatorPresets.exportError'));
  }
}
function importPresetSelection(selected: OperatorBuildPreset[]): void {
  try {
    const previous = loadOperatorBuildPresets();
    saveOperatorBuildPresets([
      ...previous,
      ...selected.map(p => ({ ...p, id: crypto.randomUUID() })),
    ]);
    incomingPresets.value = null;
    ElMessage.success(t('operatorPresets.imported', { count: selected.length }));
  } catch {
    ElMessage.error(t('operatorPresets.saveError'));
  }
}

const OperatorBuildDialog = defineLazyDialog(() => import('./library/OperatorBuildDialog.vue'));
const WeaponBuildDialog = defineLazyDialog(() => import('./library/WeaponBuildDialog.vue'));
const OperatorSelectionDialog = defineLazyDialog(
  () => import('./library/OperatorSelectionDialog.vue'),
);
const WeaponSelectionDialog = defineLazyDialog(() => import('./library/WeaponSelectionDialog.vue'));
const TimelineResetDialog = defineLazyDialog(() => import('./components/TimelineResetDialog.vue'));
const TimelineReceiveDialog = defineLazyDialog(
  () => import('./components/TimelineReceiveDialog.vue'),
);
// 标记详情包含来源图，只在选中标记时加载，避免布局库进入时间轴启动包。
const TimelineDocumentMarkerInspector = defineAsyncComponent(
  () => import('./interaction/TimelineDocumentMarkerInspector.vue'),
);
const TimelineHitDetailDialog = defineLazyDialog(
  () => import('./results/TimelineHitDetailDialog.vue'),
);
const TimelineBuffDetailDialog = defineLazyDialog(
  () => import('./results/TimelineBuffDetailDialog.vue'),
);
const TimelineOperatorPassiveUiDetailDialog = defineLazyDialog(
  () => import('./results/TimelineOperatorPassiveUiDetailDialog.vue'),
);
const TimelineProjectImportDialog = defineLazyDialog(
  () => import('./components/TimelineProjectImportDialog.vue'),
);
const TimelineExportDialog = defineLazyDialog(
  () => import('./components/TimelineExportDialog.vue'),
);
const TimelineSmallImageExportDialog = defineLazyDialog(
  () => import('./components/TimelineSmallImageExportDialog.vue'),
);
const DamageAnalysisDialog = defineLazyDialog(() => import('./results/DamageAnalysisDialog.vue'));
const TimelineShortcutHelpDialog = defineLazyDialog(
  () => import('./interaction/TimelineShortcutHelpDialog.vue'),
);
const MobileTimelineWorkbench = defineAsyncComponent(
  () => import('./mobile/MobileTimelineWorkbench.vue'),
);

const { t, te, locale } = useI18n({ useScope: 'global' });
const { appearance, setAppearance } = useAppearance();
const environment = useRuntimeEnvironment();
const mobileLayout = computed(() => resolveTimelineLayout(environment.value) === 'mobile');
watch(mobileLayout, isMobile => {
  if (isMobile) showLoadoutBuildDialog.value = false;
});
const TIMELINE_TRACK_HEADER_WIDTH = 180;
const TIMELINE_RULER_HEIGHT = 60;
const TIMELINE_SCROLLBAR_SIZE = 12;
const {
  timelineZoomPercent,
  pxPerFrame,
  setTimelineZoomPercent,
  updateTimelineZoomPercent,
  handleTimelineWheel,
} = useTimelineZoom({
  viewport: () => timelineScroll.value,
  prepFrames: () => scenario.value.battle.prepFrames,
  prepEndFrame: () => scenario.value.inheritance?.frame ?? 0,
  prepExpanded: () => scenario.value.editor.prepExpanded,
  trackHeaderWidth: TIMELINE_TRACK_HEADER_WIDTH,
  verticalPanEnabled: () => buffLayoutMode.value !== 'compact',
});
const CURSOR_GUIDE_STORAGE_KEY = 'endaxis:timeline-cursor-guide:v1';
const showCursorGuide = ref(window.localStorage.getItem(CURSOR_GUIDE_STORAGE_KEY) === 'true');
watch(showCursorGuide, visible =>
  window.localStorage.setItem(CURSOR_GUIDE_STORAGE_KEY, String(visible)),
);
const boxSelectEnabled = ref(false);
const connectionToolEnabled = ref(false);
const leftPanelCollapsed = ref(false);
const KEYCAP_MODE_STORAGE_KEY = 'endaxis:timeline-keycap-mode:v1';
const savedKeycapMode = window.localStorage.getItem(KEYCAP_MODE_STORAGE_KEY);
const keycapMode = ref<'keyboard' | 'gamepad'>(
  savedKeycapMode === 'gamepad' || savedKeycapMode === 'xbox' ? 'gamepad' : 'keyboard',
);
watch(keycapMode, mode => window.localStorage.setItem(KEYCAP_MODE_STORAGE_KEY, mode));
const BUFF_LAYOUT_STORAGE_KEY = 'endaxis:timeline-buff-layout:v1';
const TRACK_HEIGHTS_STORAGE_KEY = 'endaxis:timeline-compact-track-heights:v1';
const buffLayoutMode = ref<'compact' | 'loose'>(
  window.localStorage.getItem(BUFF_LAYOUT_STORAGE_KEY) === 'loose' ? 'loose' : 'compact',
);
watch(buffLayoutMode, mode => {
  window.localStorage.setItem(BUFF_LAYOUT_STORAGE_KEY, mode);
  if (mode !== 'compact') return;
  void nextTick(() => {
    if (timelineScroll.value !== null) timelineScroll.value.scrollTop = 0;
    timelineScrollTop.value = 0;
  });
});
const DURATION_COLOR_STORAGE_KEY = 'endaxis:timeline-duration-bar-color:v1';
const durationBarColor = ref(
  normalizeDurationBarColorPrefs(
    (() => {
      try {
        return JSON.parse(window.localStorage.getItem(DURATION_COLOR_STORAGE_KEY) ?? 'null');
      } catch {
        return undefined;
      }
    })(),
  ),
);
provide(durationBarColorKey, durationBarColor);
watch(
  durationBarColor,
  value => {
    try {
      window.localStorage.setItem(DURATION_COLOR_STORAGE_KEY, JSON.stringify(value));
    } catch {
      /* Display settings remain usable when browser storage is unavailable. */
    }
  },
  { deep: true },
);
function loadCompactTrackHeights(): readonly number[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(TRACK_HEIGHTS_STORAGE_KEY) ?? '[]',
    );
    if (!Array.isArray(parsed) || parsed.length !== 4) throw new Error('invalid track heights');
    return parsed.map(value =>
      typeof value === 'number' && Number.isFinite(value)
        ? Math.max(TIMELINE_TRACK_MIN_HEIGHT, Math.round(value))
        : TIMELINE_TRACK_BASE_HEIGHT,
    );
  } catch {
    return Array.from({ length: 4 }, () => TIMELINE_TRACK_BASE_HEIGHT);
  }
}
const compactTrackHeights = ref(loadCompactTrackHeights());
watch(compactTrackHeights, heights =>
  window.localStorage.setItem(TRACK_HEIGHTS_STORAGE_KEY, JSON.stringify(heights)),
);
const VIEW_LAYERS_STORAGE_KEY = 'endaxis:timeline-view-layers:v1';
function loadTimelineViewLayers() {
  try {
    const raw = window.localStorage.getItem(VIEW_LAYERS_STORAGE_KEY);
    return normalizeTimelineViewLayers(raw === null ? null : JSON.parse(raw));
  } catch {
    return normalizeTimelineViewLayers(null);
  }
}
const timelineViewLayers = ref(loadTimelineViewLayers());
watch(
  timelineViewLayers,
  layers => window.localStorage.setItem(VIEW_LAYERS_STORAGE_KEY, JSON.stringify(layers)),
  { deep: true },
);
function toggleTimelineViewLayer(layerId: TimelineViewLayerId): void {
  timelineViewLayers.value = toggleTimelineViewLayerState(timelineViewLayers.value, layerId);
}
const OPERATOR_EFFECTS_STORAGE_KEY = 'endaxis:timeline-operator-effects:v1';
function loadTimelineOperatorEffectsVisibility() {
  try {
    const raw = window.localStorage.getItem(OPERATOR_EFFECTS_STORAGE_KEY);
    return normalizeTimelineOperatorEffectsVisibility(raw === null ? null : JSON.parse(raw));
  } catch {
    return normalizeTimelineOperatorEffectsVisibility(null);
  }
}
const operatorEffectsVisibility = ref(loadTimelineOperatorEffectsVisibility());
watch(operatorEffectsVisibility, visibility =>
  window.localStorage.setItem(OPERATOR_EFFECTS_STORAGE_KEY, JSON.stringify(visibility)),
);
function isOperatorEffectsVisible(trackIndex: TrackIndex): boolean {
  return operatorEffectsVisibility.value[trackIndex] !== false;
}
function toggleOperatorEffectsVisibility(trackIndex: number): void {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex > 3) return;
  operatorEffectsVisibility.value = toggleTimelineOperatorEffectsVisibility(
    operatorEffectsVisibility.value,
    trackIndex as TrackIndex,
  );
}
async function selectTimelineLocale(next: 'zh-CN' | 'en'): Promise<void> {
  if (locale.value === next) return;
  await setLocale(next, ALL_GAME_TEXT_FAMILIES);
}
const timelineSelection = shallowRef(
  createTimelineEditorSelection(ABILITY_ENTITY_SAMPLE_TRACK_INDEX, {
    selectedIds: new Set([ABILITY_ENTITY_SAMPLE_CAST_ID]),
    primaryId: ABILITY_ENTITY_SAMPLE_CAST_ID,
  }),
);
const selectedTrack = computed<TrackIndex>({
  get: () => timelineSelection.value.activeTrackIndex,
  set: trackIndex => {
    timelineSelection.value = selectTimelineTrackIdentity(timelineSelection.value, trackIndex);
  },
});
const timelineItems = computed(() => collectTimelineItems(scenario.value));
const itemSelection = computed(() => timelineSelection.value.items);
const primaryItem = computed(() =>
  itemSelection.value.primaryId === null
    ? null
    : (timelineItems.value.get(itemSelection.value.primaryId) ?? null),
);
const actionSelection = computed(() =>
  selectedTimelineSkills(itemSelection.value, timelineItems.value),
);
const selectedItems = computed(() =>
  [...itemSelection.value.selectedIds].flatMap(key => {
    const item = timelineItems.value.get(key);
    return item ? [item] : [];
  }),
);
const onlySkillsSelected = computed(
  () =>
    selectedItems.value.length > 0 && selectedItems.value.every(item => item.ref.kind === 'skill'),
);
const selectedCastId = computed(() => actionSelection.value.primaryId);
const showDamageAnalysis = ref(false);
const showExportDialog = ref(false);
const renderAllTimelineEffects = ref(false);
const showReceiveDialog = ref(false);
const receivingProjectCode = ref(false);
const showSmallImageExport = ref(false);
const smallImageExportInitial = ref({ filename: '', duration: 60 });
const showShortcutHelp = ref(false);
const buffDetailTarget = ref<BuffDetailTarget | null>(null);
const passiveUiDetailSegment = ref<PositionedOperatorPassiveUiTimelineSegment | null>(null);
const passiveUiDetailTitle = ref('');
const projectDefinitionLibrary = shallowRef<ProjectDefinitionLibraryDocument>({
  operators: {},
  weapons: {},
  gears: {},
  gearSets: {},
});
const operatorDefinitionRevision = ref(0);
const hoveredCastId = ref<string | null>(null);
const enemyTrackClipboard = shallowRef<EnemyTrackClipboard | null>(null);
const timelineClipboard = shallowRef<TimelineActionClipboard | null>(null);
const projectFileInput = ref<HTMLInputElement | null>(null);
const cursorFrame = ref(30);
const cursorGuide = ref<{ leftPx: number; sampleFrame: number } | null>(null);
const timelinePointerClientX = ref<number | null>(null);
const snapFrames = ref<number>(PRECISE_TIMELINE_SNAP_FRAMES);
const timelineSurface = ref<HTMLElement | null>(null);
const timelineScroll = ref<HTMLElement | null>(null);
const timelineHorizontalScrollbar = ref<HTMLElement | null>(null);
const timelineVerticalScrollbar = ref<HTMLElement | null>(null);
const timelineScrollLeft = ref(0);
// 把逐像素滚动更新留给小组件；父模板只依赖分桶后的可见窗口。
const timelineScrollState = { left: timelineScrollLeft };
const timelineScrollTop = ref(0);
const timelineViewportWidth = ref(1200);
const timelineViewportHeight = ref(0);
const EFFECT_WINDOW_STEP_PX = 256;
const effectViewportBucketPx = computed(
  () =>
    Math.floor(
      Math.max(0, timelineScrollLeft.value - TIMELINE_TRACK_HEADER_WIDTH) / EFFECT_WINDOW_STEP_PX,
    ) * EFFECT_WINDOW_STEP_PX,
);
const visibleEffectLeftPx = computed(() =>
  Math.max(0, effectViewportBucketPx.value - EFFECT_WINDOW_STEP_PX),
);
const visibleEffectRightPx = computed(
  () => effectViewportBucketPx.value + timelineViewportWidth.value + EFFECT_WINDOW_STEP_PX * 2,
);
const visibleEnemyEffectRightPx = computed(
  () => effectViewportBucketPx.value + timelineViewportWidth.value + EFFECT_WINDOW_STEP_PX,
);
const displayedCompactTrackHeights = computed(() =>
  resolveCompactTrackHeights(
    compactTrackHeights.value,
    timelineViewportHeight.value - TIMELINE_RULER_HEIGHT,
  ),
);
const timelineVerticalScrollbarWidth = ref(0);
const timelineVerticalScrollRange = ref(0);
const timelineVerticalScrollbarHeight = computed(() =>
  Math.max(0, timelineViewportHeight.value - TIMELINE_RULER_HEIGHT - TIMELINE_SCROLLBAR_SIZE),
);
const connectionDrag = ref<{
  /** 面板按钮启动的连线等待下一次点击目标，因此没有固定 pointerId。 */
  pointerId: number | null;
  lease: InteractionLease;
  skillCastId: string;
  existingConnectionId?: string;
  port: TimelineConnectionPort;
  pointer: { x: number; y: number };
} | null>(null);
const selectedConnectionId = ref<string | null>(null);
const connectionContextTarget = ref<{ id: string; x: number; y: number } | null>(null);
const contextConnection = computed(() =>
  scenario.value.connections.find(
    connection => connection.id === connectionContextTarget.value?.id,
  ),
);
type TimelineDragPayload = { kind: 'trackOrder'; trackIndex: TrackIndex };

const dragPayload = ref<TimelineDragPayload | null>(null);
const trackOrderDropTarget = ref<TrackIndex | null>(null);
interface TimelineLibraryPlacement {
  readonly entryKey: string;
  readonly skillGroupKey: string;
  readonly operationType: OperationType;
  readonly variantKey?: string;
  readonly skillKey?: string;
}
const libraryPlacement = ref<TimelineLibraryPlacement | null>(null);
const selectedConsumableUseId = computed<string | null>({
  get: () => (primaryItem.value?.ref.kind === 'consumableUse' ? primaryItem.value.ref.id : null),
  set: id => {
    if (id === null) {
      if (primaryItem.value?.ref.kind === 'consumableUse') clearTimelineSelection();
    } else selectItem('consumableUse', id);
  },
});
const consumableDialogTarget = ref<{ trackIndex: TrackIndex; frame: number } | null>(null);
const workbenchInputRegion = useKeyboardInputRegion({
  label: 'timeline-workbench',
  parent: null,
  active: () => true,
});
const interactionSession = provideInteractionSession(workbenchInputRegion);
// 两套工作台更换时结束旧 DOM 上的手势，避免旋转后残留拖动预览或提交旧指针事件。
watch(mobileLayout, () => interactionSession.cancel(), { flush: 'sync' });
const serviceModalBoundary = useAsyncModalBoundary(interactionSession, workbenchInputRegion);
const trackDropRegions = new Map<TrackIndex, HTMLElement>();
function registerTrackDropRegion(trackIndex: TrackIndex, element: unknown): void {
  if (element instanceof HTMLElement) trackDropRegions.set(trackIndex, element);
  else trackDropRegions.delete(trackIndex);
}
let libraryPlacementLease: InteractionLease | null = null;
let trackOrderLease: InteractionLease | null = null;
const selectedLibrarySkill = ref<{ entryKey: string; skillKey?: string } | null>(null);
let lastPlacementPointer: { x: number; y: number } | null = null;
const alignmentGuide = ref<{
  readonly targetCastId: string;
  readonly left: number;
  readonly top: number;
  readonly height: number;
  readonly mode: TimelineCastAlignmentMode;
  readonly label: string;
  readonly color: string;
} | null>(null);
const contextMenuTarget = ref<{
  x: number;
  y: number;
  trackIndex: TrackIndex;
  skillCastId: string;
} | null>(null);
const groupInsertPrompt = ref<{
  x: number;
  y: number;
  skillCastId: string;
  insertBeforeCastId: string;
} | null>(null);
const selectedMarker = computed<{ kind: TimelineMarkerKind; id: string } | null>({
  get: () => {
    const ref = primaryItem.value?.ref;
    return ref && ref.kind !== 'skill' && ref.kind !== 'consumableUse'
      ? { kind: ref.kind, id: ref.id }
      : null;
  },
  set: marker => {
    timelineSelection.value =
      marker === null
        ? clearTimelineEditorSelection(timelineSelection.value)
        : selectTimelineMarkerIdentity(timelineSelection.value, marker.kind, marker.id);
  },
});
const markerContextTarget = ref<{
  x: number;
  y: number;
  frame: number;
  trackIndex: TrackIndex;
  existing?:
    | { kind: TimelineMarkerKind; id: string; label: string }
    | { kind: 'consumableUse'; id: string; label: string };
} | null>(null);
/** 初始方案只在挂载时读取；编辑会话不回写调用方传入的对象。 */
const props = defineProps<{
  initialScenario?: ScenarioDocument;
  initialProject?: unknown;
  gameDataRepository: ProjectGameDataRepository;
  browserPersistenceEnabled?: boolean;
  browserRestoreError?: string;
  browserRestoreRaw?: string;
}>();
const emit = defineEmits<{
  projectChange: [project: EndaxisProjectDocument];
  initialReady: [];
}>();
const gameDataRepository = props.gameDataRepository;
const consumables = gameDataRepository.getConsumables();
const suppliedProject =
  props.initialProject === undefined
    ? undefined
    : parseProjectDocument(props.initialProject, { gameDataRepository });
if (suppliedProject !== undefined && !suppliedProject.ok)
  throw new Error('临时预览轴未通过项目校验');
function expandShortPrepInProject(project: EndaxisProjectDocument): EndaxisProjectDocument {
  const scenarios = project.scenarios.map(scenario =>
    canCollapseTimelinePrep(scenario) ? scenario : setTimelinePrepExpanded(scenario, true),
  );
  return scenarios.every((scenario, index) => scenario === project.scenarios[index])
    ? project
    : { ...project, scenarios };
}
let initialProject = suppliedProject?.ok
  ? structuredClone(suppliedProject.value)
  : createEmptyProject({
      projectId: 'sample',
      scenarioName: t('timeline.scenario.defaultName', { index: 1 }),
      createdWith: 'endaxis',
    });
if (props.initialScenario !== undefined) {
  const initialScenario = structuredClone(toRaw(props.initialScenario));
  initialProject.activeScenarioId = initialScenario.id;
  initialProject.scenarios = [initialScenario];
}
initialProject = expandShortPrepInProject(initialProject);
const projectSession = new ProjectEditorSession(initialProject);
projectDefinitionLibrary.value = getProjectDefinitionLibrary(initialProject);
const scenarioSession = new ActiveScenarioEditorSession(projectSession);
const projectRevision = ref(0);
const projectScenarios = computed(() => {
  projectRevision.value;
  return projectSession.snapshot.project.scenarios;
});
const activeProjectScenarioId = computed(() => {
  projectRevision.value;
  return projectSession.snapshot.project.activeScenarioId;
});
const configurationReadOnly = computed(() => scenario.value.inheritance !== undefined);
const damageAnalysis = computed(() =>
  projectPublishedTimelineDamageAnalysis(
    publishedSimulation.value,
    publishedOperatorName,
    damageElementLabel,
    slug => {
      const element = slug === null ? undefined : publishedOperators.value.get(slug)?.element;
      return element === 'physical' ? '#c9c9c9' : (ELEMENT_COLORS[element ?? ''] ?? '#888888');
    },
    damageType =>
      damageType === 'physical' ? '#c9c9c9' : (ELEMENT_COLORS[damageType] ?? '#888888'),
  ),
);
const publishedRandomMode = computed(
  () => publishedSimulation.value?.scenario.battle.random?.mode ?? 'expected',
);
const publishedGlobalRandomSeed = computed(
  () => publishedSimulation.value?.scenario.battle.random?.globalSeed ?? 0,
);
const ids = createProjectDocumentIdAllocator(() => projectSession.snapshot.project);
const { browserSaveError, projectFileReader, exportProjectFile } = useProjectFileSession(
  projectSession,
  {
    persistToBrowser: props.browserPersistenceEnabled === true,
  },
);
watch(browserSaveError, error => {
  if (error !== null) ElMessage.error(`浏览器自动保存失败：${error}`);
});
onMounted(() => {
  if (props.browserRestoreError !== undefined) {
    const raw = props.browserRestoreRaw;
    if (raw === undefined) {
      void ElMessageBox.alert(
        `浏览器项目恢复失败：${props.browserRestoreError}。未能读取原始存档，请检查浏览器存储；当前页面可以继续编辑。`,
        '项目恢复失败',
      );
      return;
    }
    void ElMessageBox.confirm(
      `浏览器项目恢复失败：${props.browserRestoreError}。当前已打开空项目，继续编辑会自动保存并覆盖浏览器中的旧存档。建议先下载原始存档。`,
      '项目恢复失败',
      {
        confirmButtonText: '下载原始存档',
        cancelButtonText: '继续编辑',
        showClose: false,
        closeOnClickModal: false,
        closeOnPressEscape: false,
        beforeClose: (action, _instance, done) => {
          if (action === 'confirm') {
            downloadBlob(
              new Blob([raw], { type: 'application/json' }),
              `Endaxis_Browser_Recovery_${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
            );
          }
          done();
        },
      },
    ).catch(() => {});
  }
});
const scenario = shallowRef(scenarioSession.snapshot.scenario);
const hasPrepHistory = computed(
  () => scenario.value.battle.prepFrames + (scenario.value.inheritance?.frame ?? 0) > 0,
);
const canCollapsePrep = computed(() => canCollapseTimelinePrep(scenario.value));
/** 折叠准备区只保留展开入口；此时不能把新的时间轴输入写进不可见历史。 */
const minimumEditableInputFrame = computed(() => minimumEditableTimelineInputFrame(scenario.value));
const timelinePrepPreviewFrames = ref<number | null>(null);
const displayedTimelinePrepFrames = computed(
  () => timelinePrepPreviewFrames.value ?? scenario.value.battle.prepFrames,
);
let stopTimelinePrepResize: (() => void) | null = null;
const canUndo = ref(scenarioSession.canUndo);
const canRedo = ref(scenarioSession.canRedo);
const unsubscribeScenarioSession = scenarioSession.subscribe(snapshot => {
  // 复制方案可以保留内部ID；切换、撤销和重做都按方案身份清理，不能靠技能ID变化碰巧清空。
  if (snapshot.scenario.id !== scenario.value.id) resetTransientScenarioUi();
  scenario.value = snapshot.scenario;
  canUndo.value = scenarioSession.canUndo;
  canRedo.value = scenarioSession.canRedo;
  timelineSelection.value = reconcileTimelineItems(
    timelineSelection.value,
    collectTimelineItems(snapshot.scenario),
  );
});
const unsubscribeProjectSession = projectSession.subscribe(snapshot => {
  emit('projectChange', snapshot.project);
  projectRevision.value = snapshot.revision;
  const library = getProjectDefinitionLibrary(snapshot.project);
  if (library === projectDefinitionLibrary.value) return;
  projectDefinitionLibrary.value = library;
  operatorDefinitionRevision.value += 1;
});
onScopeDispose(() => {
  unsubscribeScenarioSession();
  unsubscribeProjectSession();
  scenarioSession.dispose();
  finishCompactTrackResize();
  cancelConnectionDrag();
  cancelItemMove();
});

function commitScenario(
  commandName: string,
  command: (current: ScenarioDocument) => ScenarioDocument,
): boolean {
  try {
    return scenarioSession.commit(commandName, command);
  } catch (error) {
    if (!(error instanceof ScenarioEditConstraintError)) throw error;
    ElMessage.warning(t('timelineGrid.action.locked'));
    return false;
  }
}

function requestOpenProject(): void {
  projectFileInput.value?.click();
}

function requestReceiveProject(): void {
  showReceiveDialog.value = true;
}

async function receiveProjectCode(code: string): Promise<void> {
  if (receivingProjectCode.value) return;
  receivingProjectCode.value = true;
  try {
    const content = await decompressProjectCode(code);
    if (await openProjectContent(content)) showReceiveDialog.value = false;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : t('timeline.share.importFailed'));
  } finally {
    receivingProjectCode.value = false;
  }
}

async function openProjectFile(file: File, recordingOnly = false): Promise<void> {
  try {
    const imported = await projectFileReader.read(signal => readTimelineFile(file, signal));
    if (imported === null) return;
    if (imported.kind === 'recording') {
      await importBattleInputRecording(imported.recording, imported.buttonPresses);
    } else if (recordingOnly) {
      ElMessage.error(t('battleInput.expectedRecording'));
    } else if (imported.kind === 'presets') {
      let presets: OperatorBuildPreset[];
      try {
        presets = readOperatorPresetFile(imported.content);
      } catch {
        ElMessage.error(t('operatorPresets.importError'));
        return;
      }
      await openAfterGameDataLoad(['operators', 'weapons', 'gears'], () => {
        incomingPresets.value = presets;
      });
    } else await openProjectContent(imported.content);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '打开项目失败');
  }
}

async function handleProjectFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file !== undefined) await openProjectFile(file);
}

function isExternalFileDrag(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') ?? false;
}

function handleExternalProjectDragOver(event: DragEvent): void {
  if (!isExternalFileDrag(event)) return;
  event.preventDefault();
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy';
}

function handleExternalProjectDrop(event: DragEvent): void {
  if (!isExternalFileDrag(event)) return;
  event.preventDefault();
  event.stopPropagation();
  const file = event.dataTransfer?.files[0];
  if (file === undefined) return;
  if (!/\.(json|png)$/i.test(file.name) && !['application/json', 'image/png'].includes(file.type)) {
    ElMessage.warning(t('fileTransfer.unsupported'));
    return;
  }
  void openProjectFile(file);
}

onMounted(() => {
  window.addEventListener('dragover', handleExternalProjectDragOver, true);
  window.addEventListener('drop', handleExternalProjectDrop, true);
});
onScopeDispose(() => {
  window.removeEventListener('dragover', handleExternalProjectDragOver, true);
  window.removeEventListener('drop', handleExternalProjectDrop, true);
});

const legacyConversionConfirmation = shallowRef<{
  content: string;
  resolve: (confirmed: boolean) => void;
} | null>(null);

function finishLegacyConversionConfirmation(confirmed: boolean): void {
  const pending = legacyConversionConfirmation.value;
  legacyConversionConfirmation.value = null;
  pending?.resolve(confirmed);
}

function downloadLegacyJson(): void {
  const pending = legacyConversionConfirmation.value;
  if (pending === null) return;
  downloadBlob(
    new Blob([pending.content], { type: 'application/json;charset=utf-8' }),
    'Endaxis_Timeline_V2.json',
  );
}

onScopeDispose(() => finishLegacyConversionConfirmation(false));

type ProjectImportSelection = { mode: 'replace' | 'append'; scenarioIds: string[] };
const pendingProjectImport = shallowRef<{
  project: EndaxisProjectDocument;
  resolve: (selection: ProjectImportSelection | null) => void;
} | null>(null);
// 文件面板期间保留预设筛选与草稿；确认面板和项目导入一样使用公共对话框边界。
const presetManagerSuspended = computed(
  () =>
    showExportDialog.value || incomingPresets.value !== null || pendingProjectImport.value !== null,
);
function finishProjectImport(selection: ProjectImportSelection | null) {
  const pending = pendingProjectImport.value;
  pendingProjectImport.value = null;
  pending?.resolve(selection);
}
onScopeDispose(() => finishProjectImport(null));

async function openProjectContent(content: string): Promise<boolean> {
  let legacy = false;
  try {
    let parsedInput: unknown = content;
    try {
      parsedInput = JSON.parse(content) as unknown;
    } catch {
      // 当前格式的统一打开入口会给出具体的 JSON 错误。
    }
    legacy = inspectProjectInput(parsedInput).kind === 'legacy';
    if (legacy) {
      const confirmed = await serviceModalBoundary.run(
        () =>
          new Promise<boolean>(resolve => {
            finishLegacyConversionConfirmation(false);
            legacyConversionConfirmation.value = { content, resolve };
          }),
      );
      if (!confirmed) return false;
    }
    await ensureAllGameData();
    let convertedProject: EndaxisProjectDocument | undefined;
    let legacyConversionReport: Parameters<typeof formatLegacyConversionReport>[0] | null = null;
    if (legacy) {
      const loading = ElLoading.service({
        lock: true,
        text: '正在转换旧版本轴…',
        background: 'rgba(0, 0, 0, 0.9)',
      });
      try {
        const [{ convertLegacyTimeline }, { default: legacyMappings }] = await Promise.all([
          import('../../application/legacyTimeline/convert'),
          import('../../application/legacyTimeline/mappings.json'),
        ]);
        const conversion = convertLegacyTimeline(
          parsedInput,
          gameDataRepository,
          legacyMappings as Parameters<typeof convertLegacyTimeline>[2],
        );
        legacyConversionReport = conversion.report;
        if (conversion.project === null) {
          await showLegacyConversionReport(conversion.report, true);
          return false;
        }
        convertedProject = conversion.project;
      } finally {
        loading.close();
      }
    }
    const result = openProject(convertedProject ?? parsedInput, { gameDataRepository });
    if (!result.ok) {
      ElMessage.error(projectOpenFailureMessage(result));
      return false;
    }
    const revision = projectSession.snapshot.revision;
    const selection = await serviceModalBoundary.run(
      () =>
        new Promise<ProjectImportSelection | null>(resolve => {
          finishProjectImport(null);
          pendingProjectImport.value = { project: result.project, resolve };
        }),
    );
    if (selection === null) return false;
    if (projectSession.snapshot.revision !== revision)
      throw new Error(t('projectTransfer.changed'));
    await acceptOpenedProject(result.project, convertedProject !== undefined, selection);
    if (
      legacyConversionReport !== null &&
      (legacyConversionReport.issues.length > 0 || legacyConversionReport.fatalIssues.length > 0)
    ) {
      await showLegacyConversionReport(legacyConversionReport, false);
    }
    return true;
  } catch (error) {
    if (legacy) {
      await showLegacyConversionReport(
        {
          issues: [],
          fatalIssues: [
            { path: '', message: error instanceof Error ? error.message : '旧版本轴转换失败' },
          ],
          unresolvedSkills: [],
          identityChanges: [],
          sequenceExpansions: [],
          resourceAdjustments: [],
          skillFormAdjustments: [],
        },
        true,
      );
    } else {
      ElMessage.error(error instanceof Error ? error.message : '打开项目失败');
    }
    return false;
  }
}

async function showLegacyConversionReport(
  report: Parameters<typeof formatLegacyConversionReport>[0],
  blocked: boolean,
): Promise<void> {
  const message = formatLegacyConversionReport(report);
  try {
    await serviceModalBoundary.run(() =>
      ElMessageBox.alert(
        h(
          'div',
          {
            style: {
              maxHeight: '55vh',
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            },
          },
          message,
        ),
        blocked ? '旧版本轴转换失败' : '旧版本轴转换报告',
        {
          confirmButtonText: '知道了',
          type: blocked ? 'error' : 'warning',
        },
      ),
    );
  } catch {
    // 关闭报告只结束查看，不改变已经完成的转换结果。
  }
}

async function acceptOpenedProject(
  project: EndaxisProjectDocument,
  convertedLegacyProject = false,
  selection: ProjectImportSelection = { mode: 'replace', scenarioIds: [] },
): Promise<void> {
  const preparedProject = expandShortPrepInProject(project);
  if (selection.mode === 'append') {
    const merged = appendProjectScenarios(
      projectSession.snapshot.project,
      preparedProject,
      selection.scenarioIds,
      () => `scenario:${crypto.randomUUID()}`,
    );
    const checked = openProject(merged, { gameDataRepository });
    if (!checked.ok) throw new Error(projectOpenFailureMessage(checked));
    resetSimulationPublication();
    projectSession.commit('importScenarios', () => merged);
  } else {
    resetSimulationPublication();
    projectSession.replaceProject(preparedProject);
  }
  selectedTrack.value = 0;
  clearTimelineSelection();
  timelineClipboard.value = null;
  simulationService.clearCache();
  await nextTick();
  void simulateNow();
  ElMessage.success(
    selection.mode === 'append'
      ? t('projectTransfer.imported', { count: selection.scenarioIds.length })
      : convertedLegacyProject
        ? '旧版本轴已自动转换并打开，请导出为新版项目。原文件未修改。'
        : `已打开项目：${scenarioSession.snapshot.scenario.name}`,
  );
}

function exportProject(options: { filename: string; scope: ExportScenarioScope }): void {
  try {
    exportProjectFile(options.filename, options.scope);
    ElMessage.success(t('timeline.export.exportJson'));
  } catch (error) {
    ElMessage.error(
      t('timeline.export.failed', {
        msg: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

const exportingHud = ref(false);
async function exportHud({ filename }: { filename: string }): Promise<void> {
  if (exportingHud.value) return;
  exportingHud.value = true;
  const source = scenario.value;
  const revision = projectRevision.value;
  const unchanged = () => scenario.value === source && projectRevision.value === revision;
  try {
    const complete = await ensureCurrentSimulation();
    const published = publishedSimulation.value;
    if (!unchanged()) {
      ElMessage.warning(t('timeline.export.hudChanged'));
      return;
    }
    if (!complete || published?.scenario !== source) {
      throw new Error(simulationError.value ?? t('timeline.export.hudSimulationFailed'));
    }
    const documents = new Map(
      source.tracks.flatMap(track => track?.skillCasts.map(cast => [cast.id, cast] as const) ?? []),
    );
    const panels = new Map(published.run.operatorPanels.map(panel => [panel.operatorId, panel]));
    const plan = buildHudPlan(source, viewModel.value.tracks, published.run, {
      track: track => ({
        name: operatorName(track.operatorSlug),
        avatar: track.operatorAssetSlug
          ? getOperatorAvatarPath(track.operatorAssetSlug)
          : undefined,
      }),
      action: (cast, track) => {
        const operator =
          track.operatorSlug === null
            ? undefined
            : editorGameDataRepository.getOperator(track.operatorSlug);
        const element = operator?.element ?? 'physical';
        if (cast.source.kind === 'custom') {
          const name = cast.source.name;
          return { name, actionLabel: name, element: cast.source.element ?? element };
        }

        const document = documents.get(cast.id);
        const resolved =
          operator && document && !cast.resolutionIssue
            ? resolveEffectiveSkillDefinition(document, operator)
            : null;
        const attributes =
          track.operatorInstanceId === null
            ? undefined
            : panels.get(track.operatorInstanceId)?.attributes;
        const form =
          operator && attributes ? resolveOperatorPresentationFormKey(operator, attributes) : null;
        const skillKey = resolved?.definition.key ?? cast.source.skillKey;
        const groupKey = resolved?.group.key ?? cast.source.skillGroupKey;
        const entry = track.skillLibrary.find(
          candidate =>
            candidate.skillGroupKey === groupKey &&
            candidate.variantKey === resolved?.variantKey &&
            candidate.groupPlacementSkillKeys.includes(skillKey),
        );
        const fallback =
          cast.operationType === null ? skillKey : skillTypeLabel(cast.operationType);
        const actionLabel = entry
          ? timelineSkillBlockLabel(entry, skillKey, skillSegmentLabels(), fallback)
          : fallback;
        const slug = track.operatorAssetSlug ?? track.operatorSlug;
        return {
          name:
            slug === null
              ? actionLabel
              : getOperatorCombatSkillName(
                  slug,
                  groupKey,
                  locale.value,
                  actionLabel,
                  resolved?.variantKey ?? form,
                ),
          actionLabel,
          element,
          icon:
            operator && resolved
              ? resolveOperatorSkillIcon(
                  {
                    skill: resolved.definition,
                    group: resolved.group,
                    origin: resolved.variantKey === undefined ? 'base' : 'variant',
                  },
                  form,
                  operator,
                )
              : undefined,
        };
      },
      text: t,
      buffName: buff => buffDisplayName(buff) ?? resolveBuffDisplayName(buff.buffId, { t, te }),
      switchName: t('timeline.markerLabels.controlSwitch'),
    });
    const { blob, missingImages } = await createHudPackage(plan, document.baseURI);
    if (!unchanged()) {
      ElMessage.warning(t('timeline.export.hudChanged'));
      return;
    }
    downloadBlob(blob, hudPackageFilename(filename));
    if (missingImages) ElMessage.warning(t('timeline.export.hudExportedWithMissingImages'));
    else ElMessage.success(t('timeline.export.hudExported'));
  } catch (error) {
    ElMessage.error(
      t('timeline.export.failed', {
        msg:
          error instanceof HudPackageSizeError
            ? t('timeline.export.hudSizeLimit')
            : error instanceof HudPackageIdentityError
              ? t('timeline.export.hudInvalidIdentity')
              : error instanceof Error
                ? error.message
                : String(error),
      }),
    );
  } finally {
    exportingHud.value = false;
  }
}

async function copyProjectCode(options: { scope: ExportScenarioScope }): Promise<void> {
  try {
    await navigator.clipboard.writeText(await createProjectShareCode(options.scope));
    ElMessage.success(t('timeline.share.copied'));
  } catch (error) {
    ElMessage.error(
      t('timeline.share.copyFailed', {
        msg: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

async function createProjectShareCode(scope: ExportScenarioScope): Promise<string> {
  const json = serializeProjectDocument(
    selectProjectExportScope(projectSession.snapshot.project, scope),
  );
  return compressProjectCode(json);
}

function createCurrentScenarioShareCode(): Promise<string> {
  return createProjectShareCode('current');
}

function openSmallImageExport(options: { filename: string; duration: number }): void {
  smallImageExportInitial.value = options;
  showExportDialog.value = false;
  showSmallImageExport.value = true;
}

async function exportTimelineLongImage(options: {
  filename: string;
  duration: number;
}): Promise<void> {
  showExportDialog.value = false;
  const loading = ElLoading.service({
    lock: true,
    text: t('timeline.export.rendering', { seconds: options.duration }),
    background: 'rgba(0, 0, 0, 0.9)',
  });
  try {
    renderAllTimelineEffects.value = true;
    await nextTick();
    const timelineMain = document.querySelector<HTMLElement>('.timeline-main');
    if (timelineMain === null) throw new Error('timeline workspace missing');
    const prepWidth = timelineFramePx(scenario.value.inheritance?.frame ?? 0);
    const filename = imageFilename(options.filename);
    const blob = await captureTimelineLongImage(timelineMain, {
      durationSeconds: options.duration,
      pxPerFrame: pxPerFrame.value,
      prepWidth,
      trackHeaderWidth: TIMELINE_TRACK_HEADER_WIDTH,
    });
    const exportImage = await embedProjectCodeInPng(blob, await createCurrentScenarioShareCode());
    downloadBlob(exportImage, filename);
    ElMessage.success(t('timeline.export.imageExported', { filename }));
  } catch (error) {
    ElMessage.error(
      t('timeline.export.failed', {
        msg: error instanceof Error ? error.message : String(error),
      }),
    );
  } finally {
    renderAllTimelineEffects.value = false;
    loading.close();
  }
}

/** 项目模板库与版本化数据的联合查询端口；实例只保存模板 ID 和养成/配装状态。 */
const editorGameDataRepository = {
  ...gameDataRepository,
  getOperator: (slug: string) =>
    projectDefinitionLibrary.value.operators[slug]?.definition ??
    gameDataRepository.getOperator(slug),
  getOperators: () => [
    ...gameDataRepository.getOperators(),
    ...Object.values(projectDefinitionLibrary.value.operators).map(value => value.definition),
  ],
  getWeapon: (slug: string) =>
    projectDefinitionLibrary.value.weapons[slug]?.definition ?? gameDataRepository.getWeapon(slug),
  getWeapons: () => [
    ...gameDataRepository.getWeapons(),
    ...Object.values(projectDefinitionLibrary.value.weapons).map(value => value.definition),
  ],
  getGear: (slug: string) =>
    projectDefinitionLibrary.value.gears[slug]?.definition ?? gameDataRepository.getGear(slug),
  getGears: () => [
    ...gameDataRepository.getGears(),
    ...Object.values(projectDefinitionLibrary.value.gears).map(value => value.definition),
  ],
  getGearSet: (slug: string) =>
    projectDefinitionLibrary.value.gearSets[slug]?.definition ??
    gameDataRepository.getGearSet(slug),
  getGearSets: () => [
    ...gameDataRepository.getGearSets(),
    ...Object.values(projectDefinitionLibrary.value.gearSets).map(value => value.definition),
  ],
};

/** 全局效果的展示名称：项目资产用条目名，内置效果用语言键；未解析时返回 null。 */
function globalEffectDisplayName(id: string): string | null {
  const template = projectDefinitionLibrary.value.globalEffects?.[id];
  if (template !== undefined) return template.name;
  const definition = gameDataRepository.getGlobalEffect(id);
  if (definition === null) return null;
  return definition.nameKey !== undefined && te(definition.nameKey) ? t(definition.nameKey) : id;
}

const operatorBuffDisplayNameKeys = computed(() => {
  operatorDefinitionRevision.value;
  const names = new Map<string, BuffDisplayName>(
    collectBuffDisplayNameKeys([
      editorGameDataRepository.getCommonBuffDefinitions?.() ?? {},
      ...[
        ...editorGameDataRepository.getOperators(),
        ...editorGameDataRepository.getWeapons(),
        ...editorGameDataRepository.getGearSets(),
      ].map(owner => owner.buffDefinitions ?? {}),
    ]),
  );
  // 全局效果的 Buff 以效果 ID 编译；显示名沿用效果名。
  for (const reference of scenario.value.globalConfig.effects ?? []) {
    const name = globalEffectDisplayName(reference.effectId);
    if (name !== null) names.set(`scenario:effect:${reference.effectId}`, { text: name });
  }
  return names;
});

const buildSourceOperators = computed(() => {
  operatorDefinitionRevision.value;
  return capturePublishedOperatorMetadata(scenario.value, editorGameDataRepository);
});

const {
  operatorDialogTrack,
  weaponDialogTrack,
  gearDialogTarget,
  showOperatorBuildDialog,
  showWeaponBuildDialog,
  showGearBuildDialog,
  panelDialogTrack,
  loadoutModels,
  selectedLoadoutModel,
  selectedWeaponSlug,
  selectableWeapons,
  selectedGearSlug,
  selectableGears,
  selectedGearBuild,
  panelResolution,
  buildAttributes,
  selectedPanel,
  openOperatorDialog: openOperatorDialogNow,
  selectTrack,
  selectOperator,
  clearOperator,
  openWeaponDialog: openWeaponDialogNow,
  openPanelDialog,
  selectWeapon,
  clearWeapon,
  openGearDialog: openGearDialogNow,
  switchGearDialogSlot,
  selectGear,
  clearGear,
  changeGearRefineTier,
  updateWeaponBuild,
  updateOperatorBuild,
  updateGearBuild,
  applyBuildPreset,
} = useTimelineLoadoutEditor({
  scenario,
  session: scenarioSession,
  selectedTrack,
  clearTimelineSelection,
  gameData: editorGameDataRepository,
  definitionRevision: operatorDefinitionRevision,
  ids,
});

let fullGameDataRevisionApplied = false;
async function ensureAllGameData(): Promise<void> {
  await gameDataRepository.ensureAllDefinitions();
  if (fullGameDataRevisionApplied) return;
  fullGameDataRevisionApplied = true;
  operatorDefinitionRevision.value += 1;
}

let gameDataDialogOpening = false;
async function openAfterGameDataLoad(
  kind: 'operators' | 'weapons' | 'gears' | readonly ('operators' | 'weapons' | 'gears')[],
  open: () => void,
): Promise<void> {
  if (gameDataDialogOpening) return;
  const kinds = typeof kind === 'string' ? [kind] : kind;
  if (kinds.every(entry => gameDataRepository.hasDefinitions(entry))) {
    open();
    return;
  }
  gameDataDialogOpening = true;
  const loading = ElLoading.service({ lock: true, text: t('timeline.loading') });
  try {
    await Promise.all(kinds.map(entry => gameDataRepository.ensureDefinitions(entry)));
    operatorDefinitionRevision.value += 1;
    open();
    await nextTick();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
  } finally {
    loading.close();
    gameDataDialogOpening = false;
  }
}

async function openOperatorPresets(trackIndex?: TrackIndex): Promise<void> {
  await openAfterGameDataLoad(['operators', 'weapons', 'gears'], () => {
    if (trackIndex !== undefined) selectTrack(trackIndex);
    showOperatorPresets.value = true;
  });
}

function openTrackOperator(trackIndex: TrackIndex, event?: MouseEvent): void {
  if (event?.[primaryModifier().key]) {
    void openOperatorPresets(trackIndex);
  } else {
    void openOperatorDialog(trackIndex);
  }
}

async function openOperatorDialog(trackIndex?: TrackIndex): Promise<void> {
  await openAfterGameDataLoad('operators', () => openOperatorDialogNow(trackIndex));
}

function openLoadoutBuildDialog(trackIndex: TrackIndex): void {
  if (configurationReadOnly.value || scenario.value.tracks[trackIndex]?.operator == null) return;
  selectTrack(trackIndex);
  activeLoadoutBuildTab.value = 'operator';
  showLoadoutBuildDialog.value = true;
}

async function openWeaponDialog(trackIndex?: TrackIndex): Promise<void> {
  await openAfterGameDataLoad('weapons', () => openWeaponDialogNow(trackIndex));
}

async function openGearDialog(trackIndex?: TrackIndex, slot?: TrackGearSlot): Promise<void> {
  await openAfterGameDataLoad('gears', () => openGearDialogNow(trackIndex, slot));
}
const monitoredEnemyId = ref(firstScenarioEnemy(scenario.value).id);
const enemyDetailOpen = ref(false);
const multiEnemyEnabled = computed(() => isMultiEnemyModeEnabled(scenario.value));
const multiEnemyRequired = computed(() => requiresMultiEnemyMode(scenario.value));
const showingEnemyOverview = computed(() => multiEnemyEnabled.value && !enemyDetailOpen.value);
watch(multiEnemyEnabled, () => {
  enemyDetailOpen.value = false;
  monitoredEnemyId.value = firstScenarioEnemy(scenario.value).id;
});
function openEnemyDetail(id: string): void {
  monitoredEnemyId.value = id;
  enemyDetailOpen.value = true;
}
function toggleMultiEnemy(): void {
  if (multiEnemyRequired.value) return;
  commitScenario('toggleMultiEnemy', current => ({
    ...current,
    level:
      current.level.kind === 'singleEnemy'
        ? { kind: 'multiEnemies', enemies: [current.level.enemy] }
        : { kind: 'singleEnemy', enemy: firstScenarioEnemy(current) },
    ...(isMultiEnemyModeEnabled(current)
      ? { battle: { ...current.battle, enemyAutomaticDeath: false } }
      : {}),
  }));
}
watch(activeProjectScenarioId, () => {
  enemyDetailOpen.value = false;
  monitoredEnemyId.value = firstScenarioEnemy(scenario.value).id;
});
watch(
  () => levelEnemies(scenario.value.level),
  enemies => {
    if (!enemies?.some(enemy => enemy.id === monitoredEnemyId.value)) {
      monitoredEnemyId.value = firstScenarioEnemy(scenario.value).id;
    }
  },
);
const monitoredEnemyInstanceId = computed(() => monitoredEnemyId.value);
const {
  enemies,
  selectedDefinition: selectedEnemyDefinition,
  selectDefinitionEnemy,
  selectStageEnemies,
  selectCustomEnemy,
  saveEnemyValues,
} = useTimelineEnemyEditor({
  enemyInstanceId: monitoredEnemyInstanceId,
  scenario,
  session: scenarioSession,
  gameData: editorGameDataRepository,
  fps: PROJECT_FPS,
});
const viewModel = computed(() => {
  void operatorDefinitionRevision.value;
  return projectTimelineEditor(scenario.value, editorGameDataRepository);
});
const projectedControlSwitches = computed(() =>
  projectControlSwitchMarkers(
    publishedReceiptEntries.value,
    scenario.value.tracks,
    scenario.value.battle.automaticControlSwitches !== false,
  ),
);
const controlSwitchWarnings = computed(() =>
  projectControlSwitchWarnings(publishedReceiptEntries.value, scenario.value.tracks),
);
function controlSwitchWarning(
  trackIndex: number,
  frame: number,
  kind: 'manual' | 'automatic' | 'skill',
) {
  return (
    controlSwitchWarnings.value.get(controlSwitchDiagnosticKey(trackIndex, frame, kind)) ?? []
  )
    .map(reason => t(`timeline.skillWarnings.${reason}`))
    .join('\n');
}
const skillCastDefinitionDurations = computed(
  () =>
    new Map(
      viewModel.value.tracks.flatMap(track =>
        track.skillCasts.map(
          cast => [cast.id, skillPlacementDisplayFrames(cast.durationFrames)] as const,
        ),
      ),
    ),
);
const exportShareTracks = computed<readonly TimelineShareTrack[]>(() =>
  viewModel.value.tracks
    .filter(track => track.operatorInstanceId !== null)
    .map(track => ({
      id: track.operatorInstanceId!,
      name: operatorName(track.operatorSlug),
      avatar:
        track.operatorAssetSlug === null ? null : getOperatorAvatarPath(track.operatorAssetSlug),
      actions: track.skillCasts.map(cast => ({
        id: cast.id,
        label: timelineCastLabel(cast, track),
        operationType: cast.operationType,
        startFrame: cast.startFrame,
        durationFrames: cast.durationFrames,
        disabled: cast.disabled,
        color: cast.color,
        icon:
          track.operatorAssetSlug === null || cast.operationType === null
            ? null
            : skillDisplayIcon(
                cast.operationType,
                track.operatorSlug,
                track.trackIndex,
                cast.source.kind === 'operatorSkill' ? cast.source.skillKey : undefined,
              ),
      })),
    })),
);
const initialUltimateEnergyPresetMode = computed(() =>
  resolveInitialUltimateEnergyPresetMode(scenario.value),
);
const initialUltimateEnergyDisplayValue = computed(() => {
  const mode = initialUltimateEnergyPresetMode.value;
  if (mode === 'empty') return t('timelineGrid.toolbar.initialGaugeEmptyShort');
  if (mode === 'full') return t('timelineGrid.toolbar.initialGaugeFullShort');
  const values = scenario.value.tracks.flatMap(track =>
    track === null ? [] : [track.initialState.ultimateEnergy],
  );
  return values.length > 0 && values.every(value => value === values[0])
    ? String(values[0])
    : t('timelineGrid.toolbar.initialGaugeCustomShort');
});
const maximumUltimateEnergyByTrack = computed(() =>
  viewModel.value.tracks.map(track => track.maxUltimateEnergy),
);
const selectedTrackModel = computed(() => viewModel.value.tracks[selectedTrack.value]!);
const MOBILE_STATUS_BAR_COLORS: Readonly<Record<string, string>> = {
  Fire: '#f5222d',
  Pulse: '#ffec3d',
  Cryst: '#1890ff',
  Natural: '#52c41a',
  Physical: '#d9d9d9',
};
function mobileStatusBarColor(segment: BuffTimelineSegment): string {
  return MOBILE_STATUS_BAR_COLORS[segment.abnormalColorType ?? ''] ?? '#8c8c8c';
}
const mobileEnemyBuffsByCastId = computed(() => {
  const casts = viewModel.value.tracks.flatMap(track =>
    track.skillCasts.map(cast => ({
      id: cast.id,
      operatorId: track.operatorInstanceId,
      startFrame: castActualStartFrame(cast.id, cast.startFrame),
      endFrame: visibleSkillEndFrames.value.get(cast.id) ?? cast.startFrame + cast.durationFrames,
    })),
  );
  const castsById = new Map(casts.map(cast => [cast.id, cast]));
  const receiptsBySequence = new Map(
    publishedReceiptEntries.value.map(entry => [entry.sequence, entry]),
  );
  const grouped = new Map<string, Map<string, BuffTimelineSegment>>();
  for (const segment of [
    ...buffTimelineSegments.value.filter(buff => !isPhysicalStatusRowBuff(buff)),
    ...mobilePhysicalStatusSegments.value,
  ]) {
    if (
      segment.targetId !== monitoredEnemyId.value ||
      (!isPhysicalStatusRowBuff(segment) && !isEnemyTimelineBuffVisible(segment)) ||
      (!attachmentBuffIds.has(segment.buffId) &&
        segment.iconStyleInSquad !== 'SpellAbnormal' &&
        !isPhysicalStatusRowBuff(segment)) ||
      (buffIcon(segment) ?? resolveImage(segment.icon)) == null
    )
      continue;
    const receipt = receiptsBySequence.get(segment.startSequence ?? -1);
    const receiptCastId = receipt?.data?.castId;
    const directCast =
      (typeof receiptCastId === 'string' ? castsById.get(receiptCastId) : undefined) ??
      castsById.get(segment.sourceActionId ?? '');
    const cast =
      directCast ??
      casts
        .filter(
          candidate =>
            segment.sourceId !== undefined &&
            candidate.operatorId === segment.sourceId &&
            segment.startFrame >= candidate.startFrame - 2 &&
            segment.startFrame <= candidate.endFrame + 2,
        )
        .sort((left, right) => right.startFrame - left.startFrame)[0];
    if (cast === undefined) continue;
    const castId = cast.id;
    const badges = grouped.get(castId) ?? new Map<string, BuffTimelineSegment>();
    const previous = badges.get(segment.buffId);
    if (
      previous === undefined ||
      (segment.durationEndFrame ?? segment.endFrame) - segment.startFrame >
        (previous.durationEndFrame ?? previous.endFrame) - previous.startFrame
    )
      badges.set(segment.buffId, segment);
    grouped.set(castId, badges);
  }
  return new Map(
    [...grouped].map(([castId, badges]) => [
      castId,
      [...badges.values()].sort((left, right) => left.startFrame - right.startFrame),
    ]),
  );
});
const mobileTracks = computed<MobileTrack[]>(() =>
  viewModel.value.tracks.map(track => {
    const loadout = loadoutModels.value[track.trackIndex];
    return {
      index: track.trackIndex,
      name: operatorName(track.operatorSlug),
      avatar:
        track.operatorAssetSlug === null ? null : getOperatorAvatarPath(track.operatorAssetSlug),
      operatorLevel: loadout?.operator?.level ?? null,
      operatorPotential: loadout?.operator?.potential ?? null,
      setBonus: activeGearSetLabelsByTrack.value[track.trackIndex] ?? '',
      weapon:
        loadout?.weapon === null || loadout?.weapon === undefined
          ? null
          : {
              name:
                loadout.weapon.definition.displayName ??
                getWeaponGameName(
                  loadout.weapon.definition.assetSlug ?? loadout.weapon.weaponSlug,
                  locale.value,
                ),
              icon: resolveImage(loadout.weapon.definition.icon) ?? null,
              level: loadout.weapon.level,
            },
      gears: (['armor', 'gloves', 'accessory1', 'accessory2'] as const).map(slot => {
        const gear = loadout?.gears[slot];
        return {
          slot,
          name:
            gear === null || gear === undefined
              ? ''
              : (gear.definition.displayName ??
                getGearPieceGameName(gear.definition.assetSlug ?? gear.gearSlug, locale.value)),
          icon: resolveImage(gear?.definition.icon) ?? null,
        };
      }),
      casts: track.skillCasts.map(cast => {
        const visualStartFrame = castActualStartFrame(cast.id, cast.startFrame);
        const combatBuffs = mobileEnemyBuffsByCastId.value.get(cast.id) ?? [];
        const combatBadges = combatBuffs.flatMap(segment => {
          const icon = buffIcon(segment) ?? resolveImage(segment.icon);
          if (icon == null) return [];
          const sourceName = buffSourceName(segment);
          return [
            {
              id: segment.buffId,
              icon,
              title:
                buffDisplayName(segment) ??
                resolveBuffDisplayName(
                  segment.buffId,
                  { t, te },
                  {
                    attribute: segment.simpleModifierAttribute,
                    slot: segment.simpleModifierSlot,
                    value: segment.simpleModifierValue,
                  },
                  sourceName,
                  operatorBuffDisplayNameKeys.value,
                ),
              layers: segment.layers,
            },
          ];
        });
        const effectDurationBars = combatBuffs.flatMap((segment, lane) => {
          const endFrame = segment.durationEndFrame ?? segment.endFrame;
          return attachmentBuffIds.has(segment.buffId) || endFrame <= segment.startFrame
            ? []
            : [
                {
                  id: `effect-${segment.buffId}`,
                  startFrame: segment.startFrame,
                  endFrame,
                  lane,
                  color: mobileStatusBarColor(segment),
                },
              ];
        });
        const markers = castHitMarkers(track.trackIndex, cast.id);
        const markerIdentities = new Set(
          markers.map(marker => `${marker.hitId}:${marker.executionFrame ?? -1}`),
        );
        const damageByOccurrence = new Map(
          (hitOccurrences.value.get(cast.id) ?? []).map(hit => [
            `${hit.hitId}:${hit.frame}`,
            hit.label.damage.reduce((sum, damage) => sum + damage.value, 0),
          ]),
        );
        return {
          id: cast.id,
          label: timelineCastLabel(cast, track),
          startFrame: cast.startFrame,
          visualStartFrame,
          durationFrames: Math.max(
            0,
            (visibleSkillEndFrames.value.get(cast.id) ?? cast.startFrame + cast.durationFrames) -
              visualStartFrame,
          ),
          color: cast.color ?? skillAccentColor(cast.operationType, track.operatorSlug),
          isAttack: cast.operationType === 'basicAttack',
          disabled: cast.disabled,
          locked: cast.locked,
          combatBadges,
          hitMarkers: markers.map(marker => ({
            hitId: marker.hitId,
            frame:
              marker.executionFrame ??
              visualStartFrame + Math.round(marker.leftPx / pxPerFrame.value),
            ...(marker.executionFrame === undefined
              ? {}
              : { executionFrame: marker.executionFrame }),
            damage: damageByOccurrence.get(`${marker.hitId}:${marker.executionFrame ?? -1}`) ?? 0,
          })),
          effectHits: (mobileDamageReceiptsByCast.value.get(cast.id) ?? [])
            .filter(receipt => !markerIdentities.has(`${receipt.hitId}:${receipt.frame}`))
            .map(receipt => ({
              sequence: receipt.sequence,
              frame: receipt.frame,
              damage: receipt.value,
              ...(receipt.hitId === undefined ? {} : { hitId: receipt.hitId }),
            })),
          durationBars: [
            ...effectDurationBars,
            ...cooldownBarsForCast(cast.id, visualStartFrame).map((bar, index) => ({
              id: `cooldown-${index}`,
              startFrame: visualStartFrame + bar.offsetFrames,
              endFrame: visualStartFrame + bar.offsetFrames + bar.durationFrames,
              lane: effectDurationBars.length,
              color: '#ff6fae',
            })),
          ],
        };
      }),
    };
  }),
);
const mobileLibrary = computed<MobileLibraryEntry[]>(() =>
  selectedTrackModel.value.skillLibrary.map(entry => ({
    entryKey: entry.entryKey,
    label: skillLibraryEntryName(entry),
    operationType: skillLibraryTypeLabel(entry),
    color: skillAccentColor(entry.operationType, selectedTrackModel.value.operatorSlug),
    icon:
      entry.operationType === 'battleSkill' ||
      entry.operationType === 'comboSkill' ||
      entry.operationType === 'ultimate'
        ? skillDisplayIcon(
            entry.operationType,
            selectedTrackModel.value.operatorSlug,
            selectedTrack.value,
            entry.skills[0]?.skillKey,
          )
        : '',
    durationFrames: entry.skills.reduce((total, skill) => total + skill.timelineBlockFrames, 0),
    skills: entry.skills.map(skill => ({
      skillKey: skill.skillKey,
      label:
        timelineSkillSegmentLabel(entry, skill.skillKey, skillSegmentLabels()) ?? skill.skillKey,
    })),
  })),
);
const selectedConsumableUse = computed(() => {
  const id = selectedConsumableUseId.value;
  if (id === null) return null;
  const use = scenario.value.markers.find(
    marker => marker.kind === 'consumableUse' && marker.id === id,
  );
  return use?.kind === 'consumableUse'
    ? { trackIndex: resolveScenarioMarkerTrack(scenario.value.tracks, use.owner), use }
    : null;
});
const selectedLibraryEntry = computed(() => {
  const selection = selectedLibrarySkill.value;
  if (selection === null) return null;
  return (
    selectedTrackModel.value.skillLibrary.find(entry => entry.entryKey === selection.entryKey) ??
    null
  );
});
const placementLibraryEntry = computed(() => {
  const placement = libraryPlacement.value;
  if (placement === null) return null;
  return (
    selectedTrackModel.value.skillLibrary.find(entry => entry.entryKey === placement.entryKey) ??
    null
  );
});
function librarySkillPreview(entry: TimelineSkillLibraryEntryViewModel, skillKey?: string) {
  const placedSkillKey = skillKey;
  const segment = entry.skills.find(skill => skill.skillKey === placedSkillKey);
  return {
    name:
      placedSkillKey === undefined
        ? skillLibraryTypeLabel(entry)
        : (timelineSkillSegmentLabel(entry, placedSkillKey, skillSegmentLabels()) ??
          skillLibraryTypeLabel(entry)),
    duration:
      segment === undefined
        ? skillDurationSeconds(entry)
        : skillPlacementDisplayFrames(segment.timelineBlockFrames) / PROJECT_FPS,
    color: skillAccentColor(entry.operationType, selectedTrackModel.value.operatorSlug),
    scale: pxPerFrame.value * PROJECT_FPS,
  };
}

watch(
  () => {
    const entry = placementLibraryEntry.value;
    const placement = libraryPlacement.value;
    if (entry === null || placement === null) return null;
    return librarySkillPreview(entry, placement.skillKey);
  },
  (preview, _previous, onCleanup) => {
    if (preview === null) return;
    createLibraryDragGhost(preview, preview.scale, () => preview.color);
    if (lastPlacementPointer !== null)
      positionLibraryDragGhost(lastPlacementPointer.x, lastPlacementPointer.y);
    const timer = window.setTimeout(
      () => attachLibraryDragGhostHint(t('timeline.shortcut.placeCancelHint')),
      LIBRARY_PLACE_CANCEL_HINT_DELAY_MS,
    );
    onCleanup(() => {
      window.clearTimeout(timer);
      removeLibraryDragGhost();
    });
  },
  // 同步清理上一次放置预览，再创建当前技能的预览。
  { flush: 'sync' },
);

function updateLibraryPlacementPointer(event: PointerEvent): void {
  lastPlacementPointer = { x: event.clientX, y: event.clientY };
  if (libraryPlacement.value !== null) positionLibraryDragGhost(event.clientX, event.clientY);
}

onMounted(() => {
  window.addEventListener('pointermove', updateLibraryPlacementPointer);
  window.addEventListener('contextmenu', cancelPlacementFromContextMenu, true);
});
onScopeDispose(() => {
  window.removeEventListener('pointermove', updateLibraryPlacementPointer);
  window.removeEventListener('contextmenu', cancelPlacementFromContextMenu, true);
});
watch(selectedTrack, () => {
  selectedLibrarySkill.value = null;
  const placement = libraryPlacement.value;
  if (placement === null) return;
  const replacement = selectedTrackModel.value.skillLibrary.find(
    entry => entry.operationType === placement.operationType && entry.variantKey === undefined,
  );
  if (replacement === undefined) {
    cancelLibraryPlacement();
    return;
  }
  libraryPlacement.value = {
    entryKey: replacement.entryKey,
    skillGroupKey: replacement.skillGroupKey,
    operationType: replacement.operationType,
    ...(replacement.variantKey === undefined ? {} : { variantKey: replacement.variantKey }),
  };
});
const simulationService = new AdaptiveTimelineSimulationService(
  new WorkerScenarioSimulationService(
    new Worker(
      new URL('../../application/simulation/scenarioSimulation.worker.ts', import.meta.url),
      {
        type: 'module',
      },
    ),
    currentScenario => captureScenarioSimulationGameData(currentScenario, editorGameDataRepository),
  ),
  () => createEditorSimulationService(editorGameDataRepository),
  INTERACTIVE_SIMULATION_BUDGET_MS,
);
onScopeDispose(() => simulationService.dispose());
const skillPlacementTransaction = new SkillPlacementTransaction(
  simulationService,
  () => projectRevision.value,
);
onScopeDispose(() => skillPlacementTransaction.cancel());
const {
  published: publishedSimulation,
  run: simulationRun,
  error: simulationError,
  performanceSamples: simulationPerformanceSamples,
  diagnosticsByCastId,
  simulateNow,
  ensureCurrentSimulation,
  resetPublication: resetSimulationPublication,
} = useScenarioSimulation({
  scenario,
  service: simulationService,
});
let initialReadyEmitted = false;
watch(
  [simulationRun, simulationError],
  ([run, error]) => {
    if (initialReadyEmitted || (run === null && error === null)) return;
    initialReadyEmitted = true;
    emit('initialReady');
  },
  { immediate: true },
);
const {
  battleLogSnapshot,
  publishedOperators,
  publishedWeaponSources,
  publishedGearIcons,
  publishedGearSources,
  publishedGearSetIcons,
  publishedReceiptEntries,
} = usePublishedSimulationDisplay(
  publishedSimulation,
  editorGameDataRepository,
  () => editorGameDataRepository.getWeapons(),
  {
    skill: timelineCastLabel,
    buffNameKeys: () =>
      new Map(
        [...operatorBuffDisplayNameKeys.value].flatMap(([id, name]) =>
          typeof name === 'string' ? [[id, name] as const] : [],
        ),
      ),
    operator: name =>
      name.displayName ??
      (name.assetSlug === null
        ? t('timeline.emptyTrack')
        : getOperatorGameName(name.assetSlug, locale.value)),
    color: (cast, track) => skillAccentColor(cast.operationType, track.operatorSlug),
  },
  () => editorGameDataRepository.getGears(),
  () => editorGameDataRepository.getGearSets(),
);
const dodgeMarkerResults = computed(() =>
  projectDodgeMarkerDiagnostics(publishedReceiptEntries.value),
);
const dodgeMarkerWarningIds = computed(
  () =>
    new Set(
      [...dodgeMarkerResults.value]
        .filter(([, result]) => result.status !== 'normal')
        .map(([id]) => id),
    ),
);
const dodgeMarkerDiagnosticsById = computed(
  () =>
    new Map(
      [...dodgeMarkerResults.value].map(([id, result]) => [
        id,
        result.messages.flatMap(message => {
          if (message.code === 'interruptedSkill') {
            const label =
              message.castId === undefined ? undefined : axisSkillBlockLabel(message.castId);
            return label === undefined
              ? []
              : [
                  t('timeline.documentMarkerInspector.results.interruptedSkill', {
                    skillName: label,
                  }),
                ];
          }
          return [t(`timeline.documentMarkerInspector.results.${message.code}`)];
        }),
      ]),
    ),
);
const selectedOperatorCustomDefinition = computed(() => {
  const slug = selectedLoadoutModel.value.operator?.operatorSlug;
  return slug === undefined
    ? undefined
    : projectDefinitionLibrary.value.operators[slug]?.definition;
});

const selectedLibraryInspectorModel = computed(() => {
  const entry = selectedLibraryEntry.value;
  if (entry === null) {
    return {
      name: '',
      operatorName: '',
      typeLabel: '',
      skillGroupKey: '',
      durationFrames: 0,
      segments: [] as readonly string[],
    };
  }
  return {
    name: selectedLibrarySkillName(),
    operatorName: operatorName(selectedTrackModel.value.operatorSlug),
    typeLabel: skillLibraryTypeLabel(entry),
    skillGroupKey: entry.skillGroupKey,
    durationFrames: selectedLibrarySkillDurationFrames(),
    segments: skillSegments(entry).map(segment => segment.label),
  };
});
const gearSetNames = computed<Readonly<Record<string, string>>>(() => {
  // 装备目录按需加载后，仓库查询结果会变化，需要同步刷新套装名称。
  void operatorDefinitionRevision.value;
  return Object.fromEntries(
    editorGameDataRepository
      .getGearSets()
      .map(definition => [
        definition.slug,
        definition.displayName ?? getGearSetGameName(definition.slug, locale.value),
      ]),
  );
});
const gearSetTextSlugs = computed<Readonly<Record<string, string>>>(() =>
  Object.fromEntries(
    Object.values(projectDefinitionLibrary.value.gearSets).map(template => [
      template.id,
      template.origin?.templateId ?? template.id,
    ]),
  ),
);
const activeGearSetLabelsByTrack = computed(() =>
  loadoutModels.value.map(loadout =>
    projectActiveGearSetLabels(loadout, gearSetNames.value).join(' / '),
  ),
);
const operatorBuildPanel = computed(() => {
  return panelResolution.value.panels.get(selectedTrack.value) ?? null;
});
const operatorFormNamesByTrack = computed<readonly (string | null)[]>(() =>
  viewModel.value.tracks.map(track => {
    const operator = loadoutModels.value[track.trackIndex]?.operator ?? null;
    const panel = panelResolution.value.panels.get(track.trackIndex) ?? null;
    if (operator === null || panel === null) return null;
    const formKey = resolveOperatorPresentationFormKey(operator.definition, panel.attributes);
    if (formKey === null) return null;
    return getOperatorFormName(
      operator.definition.assetSlug ?? operator.operatorSlug,
      formKey,
      locale.value,
    );
  }),
);
const selectedOperatorFormName = computed(
  () => operatorFormNamesByTrack.value[selectedTrack.value] ?? null,
);

/**
 * 项目定义提交可能同时替换活动场景，也可能只替换定义库。
 * 统一等 Vue 场景 watcher 先标脏/排队，再立即模拟；simulateNow 会清掉该待执行定时器，保证只跑一份。
 */
function refreshSimulationAfterDefinitionChange(): void {
  simulationService.clearCache();
  void nextTick(simulateNow);
}

const panelDialogOperator = computed(() => {
  const trackIndex = panelDialogTrack.value;
  return trackIndex === null
    ? null
    : (loadoutModels.value[trackIndex]?.operator?.definition ?? null);
});
const panelDialogOperatorName = computed(() =>
  operatorName(panelDialogOperator.value?.slug ?? null),
);
const selectedCastModel = computed(() => {
  if (selectedCastId.value === null) return null;
  for (const trackModel of viewModel.value.tracks) {
    const castModel = trackModel.skillCasts.find(cast => cast.id === selectedCastId.value);
    const cast = scenario.value.tracks[trackModel.trackIndex]?.skillCasts.find(
      candidate => candidate.id === selectedCastId.value,
    );
    if (castModel !== undefined && cast !== undefined) {
      const operator = editorGameDataRepository.getOperator(trackModel.operatorSlug ?? '');
      let template: SkillDefinition | null = null;
      if (operator !== null) {
        try {
          template = resolveSkillTemplateDefinition(cast, operator).definition;
        } catch {
          // 模板内部 key 可自由编辑；失配由技能块原地诊断，不删除时间轴内容。
        }
      }
      const currentDefinition = cast.customDefinition ?? template;
      const levelSource = currentDefinition?.levelSource;
      const skillLevel =
        levelSource === undefined
          ? 1
          : (scenario.value.tracks[trackModel.trackIndex]?.operator?.skillLevels[levelSource] ?? 1);
      return {
        trackIndex: trackModel.trackIndex,
        cast,
        operationType: castModel.operationType,
        label: timelineCastLabel(castModel, trackModel),
        currentDefinition,
        operator,
        skillLevel,
      };
    }
  }
  return null;
});
const skillGraphEditorTarget = shallowRef<{
  readonly operatorSlug?: string;
  readonly custom: boolean;
  readonly presentation?: SkillGraphPresentation;
  readonly scenarioId: string;
  readonly castId: string;
  readonly label: string;
  readonly definition: SkillDefinition;
} | null>(null);

const skillGraphReferenceChoices = computed<ReferenceChoices | undefined>(() => {
  void operatorDefinitionRevision.value;
  const slug = skillGraphEditorTarget.value?.operatorSlug;
  const operator = slug ? editorGameDataRepository.getOperator(slug) : null;
  if (!operator) return undefined;
  const custom = !!projectDefinitionLibrary.value.operators[operator.slug];
  return operatorReferenceChoices(operator, editorGameDataRepository.getCommonDefinitionSources(), {
    assetId: `operator:${operator.slug}`,
    assetName: operator.displayName ?? operatorName(operator.slug),
    writable: custom,
    sourceKind: custom ? 'project' : 'builtin',
    sharedTarget: (source, family, id) =>
      family === 'buff'
        ? { assetId: sharedBuffAssetId(source.id, id), resourcePath: [] }
        : undefined,
  });
});
const assetWorkspaceOpen = ref(false);
const assetWorkspaceReference = shallowRef<ReferenceNavigationTarget>();
provide(referenceNavigationKey, async target => {
  await ensureAllGameData();
  // Open above the graph dialog; closing the workspace returns to its untouched draft.
  assetWorkspaceOpen.value = true;
  if (!workspaceAssets.value.some(asset => asset.id === target.assetId)) {
    assetWorkspaceOpen.value = false;
    return;
  }
  assetWorkspaceReference.value = target;
});
const workspaceAssets = computed<readonly WorkspaceAssetSource[]>(() => {
  if (!assetWorkspaceOpen.value) return [];
  void operatorDefinitionRevision.value;
  const library = projectDefinitionLibrary.value;
  return [
    ...editorGameDataRepository.getOperators().map(definition => ({
      id: `operator:${definition.slug}`,
      kind: 'operator',
      kindName: t('definitionEditor.kinds.operator'),
      name:
        library.operators[definition.slug]?.name ??
        definition.displayName ??
        operatorName(definition.slug),
      custom: !!library.operators[definition.slug],
      iconPath: getOperatorAvatarPath(definition.assetSlug ?? definition.slug),
      edit: { kind: 'operator' as const, definition },
      graphPresentations: library.operators[definition.slug]?.graphPresentations,
    })),
    ...editorGameDataRepository.getWeapons().map(definition => ({
      id: `weapon:${definition.slug}`,
      kind: 'weapon',
      kindName: t('definitionEditor.kinds.weapon'),
      name:
        library.weapons[definition.slug]?.name ??
        definition.displayName ??
        getWeaponGameName(definition.assetSlug ?? definition.slug, locale.value),
      custom: !!library.weapons[definition.slug],
      iconPath: resolveImage(definition.icon),
      edit: { kind: 'weapon' as const, definition },
      graphPresentations: library.weapons[definition.slug]?.graphPresentations,
    })),
    ...editorGameDataRepository.getGears().map(definition => ({
      id: `gear:${definition.slug}`,
      kind: 'gear',
      kindName: t('definitionEditor.kinds.gear'),
      name:
        library.gears[definition.slug]?.name ??
        definition.displayName ??
        getGearPieceGameName(definition.slug, locale.value),
      custom: !!library.gears[definition.slug],
      iconPath: resolveImage(definition.icon),
      edit: { kind: 'gear' as const, definition },
      graphPresentations: library.gears[definition.slug]?.graphPresentations,
    })),
    ...editorGameDataRepository.getGearSets().map(definition => ({
      id: `gearSet:${definition.slug}`,
      kind: 'gearSet',
      kindName: t('definitionEditor.kinds.gearSet'),
      name:
        library.gearSets[definition.slug]?.name ??
        definition.displayName ??
        getGearSetGameName(definition.slug, locale.value),
      custom: !!library.gearSets[definition.slug],
      iconPath: resolveImage(definition.icon),
      edit: { kind: 'gearSet' as const, definition },
      graphPresentations: library.gearSets[definition.slug]?.graphPresentations,
    })),
    ...editorGameDataRepository.getConsumables().map(definition => ({
      id: `consumable:${definition.id}`,
      kind: 'consumable',
      kindName: t('assetWorkspace.types.consumable'),
      name: getConsumableGameName(definition.id, locale.value),
      custom: false,
      iconPath: resolveImage(definition.icon),
      edit: { kind: 'consumable' as const, definition },
    })),
    ...editorGameDataRepository.getCommonDefinitionSources().flatMap(source =>
      Object.entries(source.buffDefinitions ?? {}).map(([id, definition]) => ({
        id: sharedBuffAssetId(source.id, id),
        kind: 'buff',
        kindName: t('assetWorkspace.types.commonBuff'),
        name: resolveBuffDisplayName(id, { t, te }),
        custom: false,
        iconPath: resolveImage(definition.presentation?.icon),
        edit: { kind: 'buff' as const, id, definition },
      })),
    ),
    ...editorGameDataRepository.getEnemies().map(definition => ({
      id: `enemy:${definition.id}`,
      kind: 'enemy',
      kindName: t('assetWorkspace.types.enemy'),
      name: getEnemyGameName(definition.id, locale.value),
      custom: false,
      iconPath: resolveImage(definition.icon),
      edit: { kind: 'enemy' as const, definition },
    })),
    ...gameDataRepository.getGlobalEffects().map(definition => ({
      id: `globalEffect:${definition.id}`,
      kind: 'globalEffect',
      kindName: t('assetWorkspace.types.globalEffect'),
      name: globalEffectDisplayName(definition.id) ?? definition.id,
      custom: false,
      edit: { kind: 'globalEffect' as const, definition },
    })),
    ...Object.values(library.globalEffects ?? {}).map(template => ({
      id: `globalEffect:${template.id}`,
      kind: 'globalEffect',
      kindName: t('assetWorkspace.types.globalEffect'),
      name: template.name,
      custom: true,
      edit: { kind: 'globalEffect' as const, definition: template.definition },
      graphPresentations: template.graphPresentations,
    })),
    ...contingencyContractTags.map(definition => ({
      id: `contract:${definition.tagId}`,
      kind: 'contract',
      kindName: t('assetWorkspace.types.contract'),
      name: localizedContingencyContractTagName(definition, locale.value),
      custom: false,
      iconPath: resolveImage(definition.icon),
      edit: { kind: 'contract' as const, definition },
    })),
  ];
});

async function openAssetWorkspace(): Promise<void> {
  await ensureAllGameData();
  assetWorkspaceReference.value = undefined;
  assetWorkspaceOpen.value = true;
}

/** 供全局配置面板展示的可选效果目录；名称与描述在此解析，面板不读取资产库。 */
const globalEffectChoices = computed(() => [
  ...gameDataRepository.getGlobalEffects().map(definition => ({
    id: definition.id,
    icon: resolveImage(definition.buff.presentation?.icon),
    name: globalEffectDisplayName(definition.id) ?? definition.id,
    description:
      definition.descriptionKey !== undefined && te(definition.descriptionKey)
        ? t(definition.descriptionKey)
        : undefined,
    custom: false,
  })),
  ...Object.values(projectDefinitionLibrary.value.globalEffects ?? {}).map(template => ({
    id: template.id,
    icon: resolveImage(template.definition.buff.presentation?.icon),
    name: template.name,
    description: undefined,
    custom: true,
  })),
]);

function saveWorkspaceAsset(request: WorkspaceAssetSave): void {
  const { draft, sourceId, targetId, replace } = request;
  const changed = projectSession.commit('saveDefinitionTemplate', project =>
    saveProjectTemplateDefinition(
      project,
      draft.edit,
      sourceId,
      targetId,
      draft.name,
      replace,
      draft.graphPresentations,
    ),
  );
  // 保存资产只更新项目资产库；队伍成员只能由干员选择界面切换。
  if (changed) refreshSimulationAfterDefinitionChange();
}

function openSkillGraphEditor(): void {
  const selected = selectedCastModel.value;
  if (selected?.currentDefinition == null || isHistoricalSkillInput(selected.cast.id)) return;
  skillGraphEditorTarget.value = {
    custom: selected.cast.customDefinition !== undefined,
    operatorSlug: selected.operator?.slug,
    scenarioId: scenario.value.id,
    castId: selected.cast.id,
    label: selected.label,
    definition: toRaw(selected.currentDefinition),
    presentation: selected.cast.presentation?.graph,
  };
}

function saveSkillGraphDefinition(
  definition: SkillDefinition,
  presentation: SkillGraphPresentation,
  createCustom: boolean,
): void {
  const target = skillGraphEditorTarget.value;
  if (target === null || target.scenarioId !== scenario.value.id)
    throw new Error(t('actionGraphEditor.scenarioChanged'));
  // 保留命令的异常，让编辑器展示原因并保留草稿；不能把拒绝保存当作成功关闭。
  const changed = scenarioSession.commit(
    'editSkillGraph',
    replaceSkillCastDefinition(
      editorGameDataRepository,
      target.castId,
      definition,
      target.definition,
      presentation,
      createCustom,
    ),
  );
  if (changed && definition !== target.definition) refreshSimulationAfterDefinitionChange();
}
type MarkerOfKind<K extends ScenarioMarkerDocument['kind']> = Extract<
  ScenarioMarkerDocument,
  { kind: K }
>;
const markersByTrack = computed(() => {
  const groups = scenario.value.tracks.map(() => ({
    controlSwitch: [] as MarkerOfKind<'controlSwitch'>[],
    dodge: [] as MarkerOfKind<'dodge'>[],
    consumableUse: [] as MarkerOfKind<'consumableUse'>[],
    interactions: [] as MarkerOfKind<'pickup' | 'operatorHit'>[],
  }));
  for (const marker of scenario.value.markers) {
    if (!hasOperatorOwner(marker)) continue;
    const group = groups[resolveScenarioMarkerTrack(scenario.value.tracks, marker.owner)]!;
    switch (marker.kind) {
      case 'controlSwitch':
        group.controlSwitch.push(marker);
        break;
      case 'dodge':
        group.dodge.push(marker);
        break;
      case 'consumableUse':
        group.consumableUse.push(marker);
        break;
      default:
        if (marker.owner.scope === 'operator') group.interactions.push(marker);
    }
  }
  return groups;
});
const selectedStoredMarker = computed(() => {
  const selected = selectedMarker.value;
  return (
    selected &&
    scenario.value.markers.find(
      marker => marker.kind === selected.kind && marker.id === selected.id,
    )
  );
});
const selectedInteractionMarker = computed(() => {
  const marker = selectedStoredMarker.value;
  return marker?.kind === 'pickup' ||
    marker?.kind === 'operatorHit' ||
    marker?.kind === 'comboCooldownControl'
    ? marker
    : null;
});
function interactionMarkerTitle(marker: NonNullable<typeof selectedInteractionMarker.value>) {
  if (marker.kind === 'pickup' && marker.owner.scope === 'operator') {
    const slug =
      scenario.value.tracks[resolveScenarioMarkerTrack(scenario.value.tracks, marker.owner)]
        ?.operator?.operatorSlug;
    const rule =
      slug && editorGameDataRepository.getOperator(slug)?.timelineInteractions?.[marker.group];
    if (rule) return pickupLabel(rule.nameKey);
  }
  if (marker.kind === 'operatorHit') return t('timeline.markerLabels.operatorHitShort');
  return t(`timeline.markerLabels.${interactionMarkerLabel(marker)}`);
}
function pickupLabel(nameKey: string) {
  return t('timeline.markerContext.pickupChoice', { skill: t(nameKey) });
}
const selectedInteractionTargetLabel = computed(() => {
  const marker = selectedInteractionMarker.value;
  if (marker === null) return '';
  if (marker.owner.scope === 'team') return t('timeline.markerInspector.teamTarget');
  const track =
    scenario.value.tracks[resolveScenarioMarkerTrack(scenario.value.tracks, marker.owner)];
  return track === null || track.operator === null
    ? t('timeline.emptyTrack')
    : operatorName(track.operator.operatorSlug);
});
const selectedDocumentMarker = computed(() => {
  const selection = selectedMarker.value;
  const marker = selectedStoredMarker.value;
  if (marker?.kind === 'cycleBoundary') return marker;
  if (marker?.kind === 'controlSwitch' || marker?.kind === 'dodge')
    return {
      ...marker,
      trackIndex: resolveScenarioMarkerTrack(scenario.value.tracks, marker.owner),
    };
  if (selection?.kind !== 'simulationStart' && selection?.kind !== 'simulationEnd') return null;
  const frame =
    selection.kind === 'simulationStart'
      ? scenario.value.battle.simulationRange?.startFrame
      : scenario.value.battle.simulationRange?.endFrame;
  return frame === undefined ? null : { id: selection.id, kind: selection.kind, frame };
});
const selectedDodgeEffects = computed(() => {
  const marker = selectedDocumentMarker.value;
  if (marker?.kind !== 'dodge') return [];
  const operatorId = scenario.value.tracks[marker.trackIndex]?.id;
  return operatorId === undefined
    ? []
    : projectDodgeMarkerEffects(publishedReceiptEntries.value, operatorId, marker.id);
});
const occupiedTrackOptions = computed(() =>
  scenario.value.tracks.flatMap((track, index) =>
    track === null || track.operator === null
      ? []
      : [
          {
            trackIndex: index as TrackIndex,
            label: t('timeline.documentMarkerInspector.trackOption', {
              index: index + 1,
              name: operatorName(track.operator.operatorSlug),
            }),
          },
        ],
  ),
);
function connectionPort(value: string | undefined, fallback: TimelineConnectionPort) {
  return value === 'top' ||
    value === 'right' ||
    value === 'bottom' ||
    value === 'left' ||
    value === 'top-left' ||
    value === 'top-right' ||
    value === 'bottom-left' ||
    value === 'bottom-right'
    ? value
    : fallback;
}

function axisSkillBlockLabel(skillCastId: string): string | undefined {
  for (const track of viewModel.value.tracks) {
    const cast = track.skillCasts.find(candidate => candidate.id === skillCastId);
    if (cast !== undefined) return timelineCastLabel(cast, track);
  }
  return undefined;
}

function timelineCastLabelById(skillCastId: string): string {
  return axisSkillBlockLabel(skillCastId) ?? skillCastId;
}

const selectedCastConnections = computed(() => {
  const selected = selectedCastModel.value;
  if (selected === null) return [];
  return scenario.value.connections
    .filter(
      connection =>
        connection.from.skillCastId === selected.cast.id ||
        connection.to.skillCastId === selected.cast.id,
    )
    .map(connection => {
      const outgoing = connection.from.skillCastId === selected.cast.id;
      const other = outgoing ? connection.to : connection.from;
      return {
        id: connection.id,
        outgoing,
        otherLabel: timelineCastLabelById(other.skillCastId),
        fromPort: connectionPort(connection.from.port, 'right'),
        toPort: connectionPort(connection.to.port, 'left'),
      } as const;
    });
});
const compatibleSkillCastReceiptIds = computed(() =>
  matchingPublishedSkillCastIds(scenario.value, publishedSimulation.value?.scenario),
);
const publishedSkillCastActualStartFrames = computed(() =>
  simulationRun.value === null
    ? new Map<string, number>()
    : projectSkillCastActualStartFrames(publishedReceiptEntries.value),
);
const publishedSkillCastActualDurationFrames = computed(() =>
  simulationRun.value === null
    ? new Map<string, number>()
    : projectSkillCastActualDurationFrames(publishedReceiptEntries.value),
);
const publishedSkillCastInputFacts = computed(() =>
  projectSkillCastInputFacts(publishedReceiptEntries.value),
);
const skillCastInputFrames = computed(
  () =>
    new Map(
      [...publishedSkillCastInputFacts.value.frames].filter(([id]) =>
        compatibleSkillCastReceiptIds.value.has(id),
      ),
    ),
);
const skillCastActualStartFrames = computed(
  () =>
    new Map(
      [...publishedSkillCastActualStartFrames.value].filter(([id]) =>
        compatibleSkillCastReceiptIds.value.has(id),
      ),
    ),
);
const skillCastActualDurationFrames = computed(
  () =>
    new Map(
      [
        ...publishedSkillCastActualDurationFrames.value,
        ...[...publishedSkillCastInputFacts.value.switchedToBuff].map(id => [id, 1] as const),
      ].filter(([id]) => compatibleSkillCastReceiptIds.value.has(id)),
    ),
);
const skillCastPlacementActualFrames = computed(
  () => new Map([...skillCastInputFrames.value, ...skillCastActualStartFrames.value]),
);
function resolveDisplayedSkillStarts(document: ScenarioDocument): ReadonlyMap<string, number> {
  return new Map(
    document.tracks.flatMap(track => [
      ...resolveSkillCastStartFrames(
        track?.skillCasts ?? [],
        cast =>
          skillCastActualDurationFrames.value.get(cast.id) ??
          skillCastDefinitionDurations.value.get(cast.id) ??
          0,
        skillCastPlacementActualFrames.value,
      ),
    ]),
  );
}

const resolvedSkillCastStartFrames = computed(() => resolveDisplayedSkillStarts(scenario.value));
const {
  gesture: itemMoveGesture,
  begin: beginItemMove,
  cancel: cancelItemMove,
  discard: discardItemMove,
  consumeClick: consumeItemClick,
} = useTimelineItemMove({
  scenario,
  items: timelineItems,
  selection: itemSelection,
  applySelection: applyItemSelection,
  interactionSession,
  simulationService,
  viewport: timelineScroll,
  snapFrames,
  headerWidth: TIMELINE_TRACK_HEADER_WIDTH,
  rulerHeight: TIMELINE_RULER_HEIGHT,
  verticalAutoScroll: () => buffLayoutMode.value !== 'compact',
  pointerFrame: x => {
    const left = timelineSurface.value?.getBoundingClientRect().left ?? 0;
    return timelinePxToExactFrame(
      x - left - TIMELINE_TRACK_HEADER_WIDTH,
      scenario.value.battle.prepFrames,
      pxPerFrame.value,
      scenario.value.editor.prepExpanded,
      scenario.value.inheritance?.frame ?? 0,
    );
  },
  commit: commitScenario,
  simulate: ensureCurrentSimulation,
  blocked: () => ElMessage.warning(t('timelineGrid.action.locked')),
  resolveDelta: resolveHideUiMoveDelta,
  dropped: (event, items) => {
    itemClickSequence = null;
    if (items.length === 1 && items[0]!.ref.kind === 'skill')
      offerJoinContinuousGroup(event, items[0]!.trackIndex!, [items[0]!.ref.id]);
  },
});
const displayedSkillCastStartFrames = computed(() => {
  const gesture = itemMoveGesture.value;
  let starts: ReadonlyMap<string, number> =
    gesture === null
      ? resolvedSkillCastStartFrames.value
      : resolveDisplayedSkillStarts(gesture.baseScenario);
  if (gesture === null) return starts;
  // 各连续组使用自己的锚点校正，已发布的新结果不再重复叠加拖动位移。
  for (const anchor of gesture.plan.anchors) {
    if (anchor.ref.kind !== 'skill') continue;
    starts = projectMovingSkillCastStartFrames(starts, {
      anchorId: anchor.ref.id,
      castIds: gesture.plan.items
        .filter(item => item.ref.kind === 'skill' && item.moveAnchor === anchor.key)
        .map(item => item.ref.id),
      baseStartFrames: starts,
      previewActualFrame: anchor.frame! + gesture.delta,
    });
  }
  return starts;
});
const skillCastGroupsByTrack = computed(() =>
  scenario.value.tracks.map(track =>
    getSkillCastPlacementChains(track?.skillCasts ?? []).filter(chain => chain.casts.length > 1),
  ),
);
const groupedSkillCastIds = computed(
  () =>
    new Set(
      skillCastGroupsByTrack.value.flatMap(groups =>
        groups.flatMap(group => group.casts.map(cast => cast.id)),
      ),
    ),
);
const publishedPerfectComboCastIds = computed(() =>
  simulationRun.value === null
    ? new Set<string>()
    : projectRossiComboSuccessCastIds(publishedReceiptEntries.value),
);
const perfectComboCastIds = computed(
  () =>
    new Set(
      [...publishedPerfectComboCastIds.value].filter(id =>
        compatibleSkillCastReceiptIds.value.has(id),
      ),
    ),
);
const rulerOperations = computed<TimelineOperationMarkerInput[]>(() => {
  const operations: TimelineOperationMarkerInput[] = [];
  for (const track of viewModel.value.tracks) {
    for (const cast of track.skillCasts) {
      const kind =
        cast.operationType === 'battleSkill'
          ? 'skill'
          : cast.operationType === 'comboSkill'
            ? 'combo'
            : cast.operationType === 'ultimate'
              ? 'ultimate'
              : null;
      if (kind === null) continue;
      operations.push({
        id: `cast:${cast.id}`,
        kind,
        trackIndex: track.trackIndex,
        frame: castActualStartFrame(cast.id, cast.startFrame),
        ...(kind === 'combo' && perfectComboCastIds.value.has(cast.id) ? { perfect: true } : {}),
        ...(kind === 'ultimate'
          ? { durationFrames: castActualDurationFrame(cast.id, cast.durationFrames) }
          : {}),
      });
    }
  }
  for (const marker of controlSwitchInputs(scenario.value)) {
    operations.push({
      id: `switch:${marker.id}`,
      kind: 'switch',
      trackIndex: marker.trackIndex,
      frame: marker.frame,
    });
  }
  return operations;
});
const mobileOperationHints = computed(
  () =>
    recordedHints.value ??
    rulerOperations.value.map(operation => ({
      id: operation.id,
      frame: operation.frame,
      label: timelineOperationKeycapLabel(
        operation.kind,
        operation.trackIndex,
        keycapMode.value,
        true,
      ),
      kind: operation.kind,
      perfect: operation.perfect === true,
    })),
);
const ultimateTimeDilationCastIds = computed(
  () =>
    new Set(
      viewModel.value.tracks.flatMap(track =>
        track.skillCasts.filter(cast => cast.operationType === 'ultimate').map(cast => cast.id),
      ),
    ),
);
const publishedTimeDilationBands = computed(() => {
  if (simulationRun.value === null) return [];
  return projectTimelineTimeDilationBands(
    publishedReceiptEntries.value,
    simulationRun.value.frame,
    ultimateTimeDilationCastIds.value,
  );
});
const hideUiPlacementReceipts = computed(() =>
  filterHideUiPlacementReceipts(
    publishedReceiptEntries.value,
    compatibleSkillCastReceiptIds.value,
    scenario.value.inheritance?.frame ?? -Infinity,
  ),
);
function hideUiPlacementIntervals(excluded: ReadonlySet<string> = new Set()) {
  return projectHideUiPlacementIntervals(hideUiPlacementReceipts.value, excluded);
}
function resolveHideUiMoveDelta(plan: TimelineMovePlan, delta: number): number | null {
  const skills = plan.items.filter(item => item.ref.kind === 'skill');
  return snapSkillPlacementDelta(
    skills.flatMap(item => (item.frame === undefined ? [] : [item.frame])),
    Math.max(plan.minimumDelta, Math.min(plan.maximumDelta, delta)),
    hideUiPlacementIntervals(new Set(skills.map(item => item.ref.id))),
    plan.maximumDelta,
  );
}
function moveEditableTimelineItems(
  document: ScenarioDocument,
  plan: TimelineMovePlan,
  delta: number,
): ScenarioDocument {
  const snapped = resolveHideUiMoveDelta(plan, delta);
  return snapped === null ? document : moveTimelineItems(document, plan, snapped).scenario;
}
const publishedTimeDilationPreviewFacts = computed(() =>
  prepareTimeDilationDragPreview(
    publishedReceiptEntries.value,
    publishedTimeDilationBands.value,
    simulationRun.value?.frame ?? 0,
    ultimateTimeDilationCastIds.value,
  ),
);
const timeDilationBands = computed(() => {
  const gesture = itemMoveGesture.value;
  const deltas = new Map<string, number>();
  if (gesture !== null) {
    for (const castId of gesture.plan.items
      .filter(item => item.ref.kind === 'skill')
      .map(item => item.ref.id)) {
      const publishedFrame = skillCastActualStartFrames.value.get(castId);
      const displayedFrame = displayedSkillCastStartFrames.value.get(castId);
      if (publishedFrame === undefined || displayedFrame === undefined) continue;
      const delta = displayedFrame - publishedFrame;
      if (delta !== 0) deltas.set(castId, delta);
    }
  }
  const previewBands =
    deltas.size === 0
      ? publishedTimeDilationBands.value
      : projectTimeDilationDragPreview(
          publishedTimeDilationBands.value,
          publishedTimeDilationPreviewFacts.value,
          deltas,
        );
  return previewBands.filter(
    band =>
      band.sourceCastId === undefined || compatibleSkillCastReceiptIds.value.has(band.sourceCastId),
  );
});
const highlightedTimeDilationSourceIds = computed<ReadonlySet<string>>(() => {
  const visibleCastIds = new Set(
    viewModel.value.tracks.flatMap(track =>
      isOperatorEffectsVisible(track.trackIndex) ? track.skillCasts.map(cast => cast.id) : [],
    ),
  );
  const ids = new Set(
    [...actionSelection.value.selectedIds].filter(castId => visibleCastIds.has(castId)),
  );
  if (hoveredCastId.value !== null && visibleCastIds.has(hoveredCastId.value)) {
    ids.add(hoveredCastId.value);
  }
  return ids;
});
const timelineWidth = computed(() =>
  timelineTotalWidth(
    displayedTimelinePrepFrames.value,
    scenario.value.battle.durationFrames,
    pxPerFrame.value,
    scenario.value.editor.prepExpanded,
    scenario.value.inheritance?.frame ?? 0,
  ),
);
function timelineFramePx(frame: number, prepFrames = scenario.value.battle.prepFrames): number {
  return frameToTimelinePx(
    frame,
    prepFrames,
    pxPerFrame.value,
    scenario.value.editor.prepExpanded,
    scenario.value.inheritance?.frame ?? 0,
  );
}
const displayedPrepWidthPx = computed(() =>
  timelineFramePx(scenario.value.inheritance?.frame ?? 0, displayedTimelinePrepFrames.value),
);
const prepToggleLeftPx = computed(
  () =>
    TIMELINE_TRACK_HEADER_WIDTH +
    (displayedPrepWidthPx.value < 18 ? -18 : displayedPrepWidthPx.value - 18),
);
function timelineFrameSpanPx(startFrame: number, durationFrames: number): number {
  return Math.max(0, timelineFramePx(startFrame + durationFrames) - timelineFramePx(startFrame));
}
const timelineSurfaceStyle = computed<Record<string, string>>(() => ({
  width: `${TIMELINE_TRACK_HEADER_WIDTH + timelineWidth.value}px`,
  '--timeline-ruler-height': `${TIMELINE_RULER_HEIGHT}px`,
  '--timeline-grid-step': `${PROJECT_FPS * pxPerFrame.value}px`,
  '--timeline-grid-origin': `${
    TIMELINE_TRACK_HEADER_WIDTH + timelineFramePx(0, displayedTimelinePrepFrames.value)
  }px`,
  '--timeline-grid-origin-lane': `${timelineFramePx(0, displayedTimelinePrepFrames.value)}px`,
}));

const syncTimelineScroll = createTimelineScrollSync();
const syncTimelineVerticalScroll = createTimelineVerticalScrollSync();

function updateTimelineViewportMetrics(): void {
  const viewport = timelineScroll.value;
  if (viewport === null) return;
  if (buffLayoutMode.value === 'compact' && viewport.scrollTop !== 0) viewport.scrollTop = 0;
  timelineScrollLeft.value = viewport.scrollLeft;
  timelineScrollTop.value = viewport.scrollTop;
  timelineViewportWidth.value = viewport.clientWidth;
  timelineViewportHeight.value = viewport.clientHeight;
  timelineVerticalScrollRange.value = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  timelineVerticalScrollbarWidth.value =
    buffLayoutMode.value === 'compact' || timelineVerticalScrollRange.value === 0
      ? 0
      : TIMELINE_SCROLLBAR_SIZE;
  const scrollbar = timelineHorizontalScrollbar.value;
  if (scrollbar !== null) syncTimelineScroll(viewport, scrollbar);
  const verticalScrollbar = timelineVerticalScrollbar.value;
  if (verticalScrollbar !== null) syncTimelineVerticalScroll(viewport, verticalScrollbar);
}

function updateTimelineHorizontalScroll(event: Event): void {
  const viewport = timelineScroll.value;
  const scrollbar = event.currentTarget as HTMLElement | null;
  if (viewport === null || scrollbar === null) return;
  syncTimelineScroll(scrollbar, viewport);
}

function updateTimelineVerticalScroll(event: Event): void {
  const viewport = timelineScroll.value;
  const scrollbar = event.currentTarget as HTMLElement | null;
  if (viewport !== null && scrollbar !== null) syncTimelineVerticalScroll(scrollbar, viewport);
}

// 移动/桌面布局会替换这些 DOM；观察当前引用，不能只在编辑器第一次挂载时绑定。
watch(
  [timelineScroll, timelineSurface],
  ([viewport, surface], _previous, onCleanup) => {
    updateTimelineViewportMetrics();
    if (typeof ResizeObserver === 'undefined' || viewport === null) return;
    const observer = new ResizeObserver(updateTimelineViewportMetrics);
    observer.observe(viewport);
    if (surface !== null) observer.observe(surface);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);

function castTimeDilationSegments(
  castId: string,
  placementFrame: number,
  durationFrames: number,
): readonly { readonly left: number; readonly width: number }[] {
  if (!compatibleSkillCastReceiptIds.value.has(castId)) return [];
  const castStartFrame = castActualStartFrame(castId, placementFrame);
  return projectCastTimeDilationSegments(
    timeDilationBands.value,
    castId,
    castStartFrame,
    durationFrames,
  ).map(segment => ({
    left: timelineFramePx(castStartFrame + segment.offsetFrames) - timelineFramePx(castStartFrame),
    width: timelineFrameSpanPx(castStartFrame + segment.offsetFrames, segment.durationFrames),
  }));
}

function setCastHovered(castId: string, hovered: boolean): void {
  if (hovered) hoveredCastId.value = castId;
  else {
    if (hoveredCastId.value === castId) hoveredCastId.value = null;
    if (alignmentGuide.value?.targetCastId === castId) alignmentGuide.value = null;
  }
}

function alignmentMode(event: PointerEvent, block: HTMLElement): TimelineCastAlignmentMode {
  const leftHalf = event.clientX < block.getBoundingClientRect().left + block.offsetWidth / 2;
  if (event.shiftKey) return leftHalf ? 'alignStart' : 'alignEnd';
  return leftHalf ? 'snapBefore' : 'snapAfter';
}

function alignmentPresentation(mode: TimelineCastAlignmentMode): {
  label: string;
  result: string;
  color: string;
} {
  if (mode === 'snapBefore') {
    return {
      label: t('timelineGrid.alignGuide.snapFront'),
      result: t('timelineGrid.alignResult.snappedFront'),
      color: '#00e5ff',
    };
  }
  if (mode === 'snapAfter') {
    return {
      label: t('timelineGrid.alignGuide.snapBack'),
      result: t('timelineGrid.alignResult.snappedBack'),
      color: '#00e5ff',
    };
  }
  if (mode === 'alignStart') {
    return {
      label: t('timelineGrid.alignGuide.alignLeft'),
      result: t('timelineGrid.alignResult.alignedLeft'),
      color: '#ff4fd8',
    };
  }
  return {
    label: t('timelineGrid.alignGuide.alignRight'),
    result: t('timelineGrid.alignResult.alignedRight'),
    color: '#ff4fd8',
  };
}

function updateAlignmentGuide(event: PointerEvent, targetCastId: string): void {
  const sourceCastId = actionSelection.value.primaryId;
  const surface = timelineSurface.value;
  const block = event.currentTarget as HTMLElement;
  if (!event.altKey || sourceCastId === null || sourceCastId === targetCastId || surface === null) {
    alignmentGuide.value = null;
    return;
  }
  const mode = alignmentMode(event, block);
  const presentation = alignmentPresentation(mode);
  const blockRect = block.getBoundingClientRect();
  const surfaceRect = surface.getBoundingClientRect();
  const useLeftEdge = mode === 'snapBefore' || mode === 'alignStart';
  const source = castAlignmentSpan(sourceCastId);
  const target = castAlignmentSpan(targetCastId);
  if (source === undefined || target === undefined || source.anchorId === target.anchorId) {
    alignmentGuide.value = null;
    return;
  }
  alignmentGuide.value = {
    targetCastId,
    left:
      TIMELINE_TRACK_HEADER_WIDTH +
      timelineFramePx(useLeftEdge ? target.startFrame : target.startFrame + target.durationFrames),
    top: blockRect.top - surfaceRect.top,
    height: blockRect.height,
    mode,
    label: presentation.label,
    color: presentation.color,
  };
}

function castAlignmentSpan(castId: string) {
  for (const track of viewModel.value.tracks) {
    const span = resolveTimelineCastAlignmentSpan(
      castId,
      track.skillCasts.map(cast => ({
        id: cast.id,
        startFrame: castActualStartFrame(cast.id, cast.startFrame),
        endFrame:
          visibleSkillEndFrames.value.get(cast.id) ??
          castActualStartFrame(cast.id, cast.startFrame) +
            castActualDurationFrame(cast.id, cast.durationFrames),
        locked: cast.locked || isHistoricalSkillInput(cast.id),
      })),
      skillCastGroupsByTrack.value[track.trackIndex]!.map(group =>
        group.casts.map(cast => cast.id),
      ),
    );
    if (span !== undefined) return { ...span, trackIndex: track.trackIndex };
  }
  return undefined;
}

function alignSelectedCastToTarget(event: PointerEvent, targetCastId: string): boolean {
  if (!onlySkillsSelected.value) return false;
  const sourceCastId = actionSelection.value.primaryId;
  if (!event.altKey || sourceCastId === null || sourceCastId === targetCastId) return false;
  event.preventDefault();
  event.stopPropagation();
  const block = event.currentTarget as HTMLElement;
  const mode = alignmentMode(event, block);
  if (isHistoricalSkillInput(sourceCastId)) return true;
  const source = castAlignmentSpan(sourceCastId);
  const target = castAlignmentSpan(targetCastId);
  if (source === undefined || target === undefined || source.locked) return true;
  if (source.anchorId === target.anchorId) return true;
  const frame = resolveTimelineCastAlignmentFrame({
    mode,
    targetStartFrame: target.startFrame,
    targetDurationFrames: target.durationFrames,
    sourceDurationFrames: source.durationFrames,
    snapFrames: snapFrames.value,
    minimumFrame: minimumEditableInputFrame.value,
    maximumFrame: scenario.value.battle.durationFrames,
  });
  const plan = planTimelineItemMove(timelineItems.value, itemSelection.value.selectedIds);
  if (!plan) return true;
  const changed = commitScenario('alignTimelineItems', current =>
    moveEditableTimelineItems(current, plan, frame - source.startFrame),
  );
  alignmentGuide.value = null;
  if (changed) ElMessage.success(alignmentPresentation(mode).result);
  else ElMessage.warning(t('timelineGrid.alignResult.unchanged'));
  return true;
}

function castActualStartFrame(castId: string, placementFrame: number): number {
  return displayedSkillCastStartFrames.value.get(castId) ?? placementFrame;
}

function castActualDurationFrame(castId: string, definitionDurationFrames: number): number {
  return (
    skillCastActualDurationFrames.value.get(castId) ??
    skillPlacementDisplayFrames(definitionDurationFrames)
  );
}

const publishedSkillCastInterruptionFrames = computed(() =>
  projectSkillCastInterruptionFrames(publishedReceiptEntries.value),
);
const visibleSkillEndFrames = computed(() => {
  const ends = new Map<string, number>();
  const interruptions = new Map(
    [...publishedSkillCastInterruptionFrames.value].filter(([id]) =>
      compatibleSkillCastReceiptIds.value.has(id),
    ),
  );
  for (const track of viewModel.value.tracks) {
    for (const [id, end] of timelineVisibleSkillEnds(
      track.skillCasts.map(cast => ({
        id: cast.id,
        startFrame: castActualStartFrame(cast.id, cast.startFrame),
        durationFrames: Math.min(
          skillCastActualDurationFrames.value.get(cast.id) ??
            (interruptions.has(cast.id)
              ? Infinity
              : skillPlacementDisplayFrames(cast.durationFrames)),
          Math.max(
            0,
            (interruptions.get(cast.id) ?? Infinity) -
              (skillCastActualStartFrames.value.get(cast.id) ?? cast.startFrame),
          ),
        ),
      })),
    ))
      ends.set(id, end);
  }
  return ends;
});

const skillCastBlockLayout = computed(() => {
  const layout = new Map<string, { left: number; width: number; stackOrder: number }>();
  for (const track of viewModel.value.tracks) {
    const blocks = track.skillCasts.map(cast => {
      const start = castActualStartFrame(cast.id, cast.startFrame);
      return {
        id: cast.id,
        left: timelineFramePx(start),
        width: Math.max(
          2,
          timelineFrameSpanPx(
            start,
            Math.max(0, (visibleSkillEndFrames.value.get(cast.id) ?? cast.startFrame) - start),
          ),
        ),
      };
    });
    // 按实际显示宽度从宽到窄叠放，同宽保留原顺序。
    blocks.sort((a, b) => b.width - a.width);
    blocks.forEach((block, stackOrder) => {
      layout.set(block.id, { left: block.left, width: block.width, stackOrder });
    });
  }
  return layout;
});

function castActualDurationPending(castId: string, definitionDurationFrames: number): boolean {
  return (
    definitionDurationFrames > 0 &&
    skillCastActualStartFrames.value.has(castId) &&
    !publishedSkillCastInterruptionFrames.value.has(castId) &&
    !skillCastActualDurationFrames.value.has(castId)
  );
}

function timelinePixelFrame(pointerPx: number): number {
  return timelinePxToFrame(
    pointerPx,
    scenario.value.battle.prepFrames,
    pxPerFrame.value,
    scenario.value.editor.prepExpanded,
    scenario.value.inheritance?.frame ?? 0,
  );
}
function timelinePointerActualFrame(pointerPx: number): number {
  return Math.max(minimumEditableInputFrame.value, timelinePixelFrame(pointerPx));
}
function formatGuideNumber(value: number | null): string {
  if (value === null) return '--';
  return String(Math.round(value * 1000) / 1000);
}

const skillLibraryReverseIndices = computed(() =>
  viewModel.value.tracks.map(track => indexSkillLibrarySegments(track.skillLibrary)),
);

const skillResourceWarnings = computed(() =>
  indexSkillResourceWarnings(publishedReceiptEntries.value),
);

function castWarningTitle(castId: string, definitionUnavailable = false): string {
  if (!definitionUnavailable && !compatibleSkillCastReceiptIds.value.has(castId)) return '';
  return formatSkillBlockWarnings({
    reasons: diagnosticsByCastId.value.get(castId) ?? [],
    resourceWarnings: skillResourceWarnings.value.get(castId),
    skillLabel: axisSkillBlockLabel(castId),
    definitionUnavailable,
    castLabel: axisSkillBlockLabel,
    actualSkillLabel: skillId => {
      const trackIndex = viewModel.value.tracks.findIndex(track =>
        track.skillCasts.some(cast => cast.id === castId),
      );
      const entries = skillLibraryReverseIndices.value[trackIndex]?.get(skillId);
      if (entries === undefined) return undefined;
      return [
        ...new Set(
          entries.map(entry =>
            timelineSkillBlockLabel(
              entry,
              skillId,
              skillSegmentLabels(),
              skillTypeLabel(entry.operationType),
            ),
          ),
        ),
      ].join(' / ');
    },
    t,
  });
}

// 同一发布回执只解析一次；不能每个技能、每次指针移动都重扫整份日志。
const hitReceipts = computed(() => projectTimelineHitReceipts(publishedReceiptEntries.value));
const hitActualFrames = computed(() =>
  projectCompatibleHitFrames(hitReceipts.value.damages, compatibleSkillCastReceiptIds.value),
);

/** 敌人瞬时效果标记；附着和法术异常的持续展示统一由可见 Buff 生命周期负责。 */
const attachmentBuffIds = new Set(
  elementalAttachments.buffs
    .filter(buff => buff.role?.kind === 'elementalAttachment')
    .map(buff => buff.id),
);

const monitoredEnemy = computed(
  () =>
    (
      levelEnemies(scenario.value.level).find(enemy => enemy.id === monitoredEnemyId.value) ??
      firstScenarioEnemy(scenario.value)
    ).enemy,
);
const monitoredEnemyName = computed(() => {
  const instance =
    levelEnemies(scenario.value.level).find(enemy => enemy.id === monitoredEnemyId.value) ??
    firstScenarioEnemy(scenario.value);
  const source = instance.enemy.source;
  return (
    instance.name ||
    (source.kind === 'custom'
      ? t('resourceMonitor.enemy.custom')
      : enemyName(source.enemyId.replaceAll('_', '-')))
  );
});
const monitoredEnemyIndex = computed(
  () =>
    levelEnemies(scenario.value.level).findIndex(enemy => enemy.id === monitoredEnemyId.value) + 1,
);
const monitoredCurves = computed(() =>
  projectPublishedEnemyCurves(publishedSimulation.value, monitoredEnemyId.value),
);
const publishedEnemyTargetSelection = computed(() => {
  const published = publishedSimulation.value;
  return {
    order: published ? levelEnemies(published.scenario.level).map(enemy => enemy.id) : [],
    switches: published ? enemyTargetInputs(published.scenario) : [],
  };
});
const publishedMonitoredEnemy = computed(() => {
  const published = publishedSimulation.value;
  return published === null
    ? undefined
    : levelEnemies(published.scenario.level).find(enemy => enemy.id === monitoredEnemyId.value)
        ?.enemy;
});
const monitoredHealthCurve = computed(() => monitoredCurves.value?.health ?? null);
const monitoredPoiseCurve = computed(() => monitoredCurves.value?.poise ?? null);
const enemyEffectViz = computed(() => {
  const current = simulationRun.value;
  if (current === null) {
    return { markers: [] };
  }
  // 拖动草稿会立即把模拟标脏，但上一份成功回执仍是比空白更稳定的视觉占位；
  // 新模拟完成后 simulationRun 会整体替换，效果条随之原子更新，避免来回闪烁。
  return projectEnemyEffectViz(
    publishedReceiptEntries.value,
    current.frame,
    new Map(
      [...publishedOperators.value.values()].flatMap(operator =>
        Object.entries(operator.abilityEntityDamageBuffs ?? {}),
      ),
    ),
    monitoredEnemyId.value,
  );
});

const poiseBrokenSegments = computed(() => {
  const current = simulationRun.value;
  return current === null
    ? []
    : projectPoiseBrokenSegments(
        publishedReceiptEntries.value,
        current.frame,
        monitoredEnemyId.value,
      );
});
const poiseKnotSegments = computed(() => {
  const current = simulationRun.value;
  if (current === null) return [];
  const stagger = publishedMonitoredEnemy.value?.editable.stagger;
  if (!stagger) return [];
  return projectPoiseKnotSegments(
    publishedReceiptEntries.value,
    stagger.maximum,
    stagger.knotThresholds,
    stagger.knotBreakDurationFrames,
    current.frame,
    monitoredEnemyId.value,
  );
});

/** 所有持续状态统一由原生可见 Buff 生命周期投影，Buff 实例就是稳定展示身份。 */
const buffTimelineSegments = computed(() => {
  const current = simulationRun.value;
  return current === null
    ? []
    : projectBuffTimelineViz(publishedReceiptEntries.value, current.frame);
});
const physicalStatusSegments = computed(() =>
  (publishedSimulation.value ? levelEnemies(publishedSimulation.value.scenario.level) : []).flatMap(
    ({ id, enemy }) =>
      projectPhysicalStatusDisplay(publishedReceiptEntries.value, simulationRun.value?.frame ?? 0, {
        enemySuperArmor: enemy.editable.superArmor,
      }).filter(segment => segment.targetId === id),
  ),
);
const mobilePhysicalStatusSegments = computed(() => {
  const physical = physicalStatusSegments.value.filter(
    segment => segment.targetId === monitoredEnemyId.value,
  );
  const hiddenIcons = layoutEnemyStatusRows(physical, [], attachmentBuffIds).hiddenIcons;
  return physical.filter(segment => !hiddenIcons.has(segment));
});

/** 光标快照只消费已经生成的生命周期段，不回查或重算 Buff 运行时。 */
// HUD 和专属状态只解释已发布的模拟。拖动草稿尚未产生新回执时，
// 不让当前轴的 viewModel 变化反复重扫整份旧回执。
const publishedOperatorTracks = computed(() => {
  void operatorDefinitionRevision.value;
  return (publishedSimulation.value?.scenario.tracks ?? []).flatMap(track =>
    track?.operator ? [{ id: track.id, slug: track.operator.operatorSlug }] : [],
  );
});

const combatHudInitialSkillSlots = computed(() =>
  publishedOperatorTracks.value.flatMap(track => {
    const definition = editorGameDataRepository.getOperator(track.slug);
    return [
      {
        operatorId: track.id,
        slots: (definition?.skillSlots ?? []).map(slot => ({
          skillSlotKey: slot.key,
          currentSkillKey: slot.baseSkillKey,
        })),
      },
    ];
  }),
);

const operatorStatusTimelineSources = computed(() =>
  publishedOperatorTracks.value.flatMap(track => {
    const operator = editorGameDataRepository.getOperator(track.slug);
    const definition = operator?.passiveUi;
    const entities = Object.entries(operator?.abilityEntityDefinitions ?? {});
    return [
      ...(definition === undefined ? [] : [{ operatorId: track.id, definition }]),
      ...Object.values(operator?.timelineInteractions ?? {}).map(rule => ({
        operatorId: track.id,
        groupedEntityIds: [...rule.entityIds],
        definition: {
          kind: 'abilityEntityCount' as const,
          placement: 'operator' as const,
          abilityEntityId: rule.entityIds[0]!,
          icon: rule.icon,
          nameKey: rule.nameKey,
        },
      })),
      ...entities.flatMap(([abilityEntityId, entity]) =>
        entity.presentation && !entity.presentation.damageDisplayBuffId
          ? [
              {
                operatorId: track.id,
                definition: {
                  kind: 'abilityEntityCount' as const,
                  abilityEntityId,
                  ...entity.presentation,
                },
              },
            ]
          : [],
      ),
    ];
  }),
);

/** 专属 UI 不只采样光标快照；非零状态还要保留完整生命周期供轨道展示。 */
const combatHudOperatorPassiveUis = computed(() =>
  publishedOperatorTracks.value.flatMap(track => {
    const definition = editorGameDataRepository.getOperator(track.slug)?.passiveUi;
    return definition ? [{ operatorId: track.id, definition }] : [];
  }),
);
const operatorPassiveUiTimelineSegments = computed(() => {
  const current = simulationRun.value;
  return current === null
    ? []
    : projectOperatorPassiveUiTimelineViz(
        publishedReceiptEntries.value,
        current.frame,
        operatorStatusTimelineSources.value,
      );
});
const enemyAbilityEntitySegments = computed(() =>
  operatorPassiveUiTimelineSegments.value.filter(
    segment => segment.kind === 'abilityEntityCount' && segment.placement === 'enemy',
  ),
);
const enemyEffectLabels = computed(() => ({ burst: t('timeline.effect.burst') }));
const enemyEffectHudLabels = computed(() => ({
  status: t('resourceMonitor.modules.enemyStatus'),
  compactStatus: t('resourceMonitor.modules.enemyStatusCompact'),
  hp: t('timeline.simGuide.enemyHp'),
  poise: t('timeline.simGuide.poise'),
  recovering: t('timeline.simGuide.poiseRecovering'),
  brokenEndWindow: t('timeline.simGuide.poiseBrokenEndWindow'),
}));
const enemyMonitorSectionLabels = computed(() => ({
  affliction: showingEnemyOverview.value
    ? t('timeline.enemies.title')
    : t('resourceMonitor.modules.enemyStatus'),
  poise: t('resourceMonitor.modules.stagger'),
  sp: t('resourceMonitor.modules.sp'),
}));

/** 旧版底部摘要固定取最后一次敌人受伤时刻，而不是跟随隐藏的编辑光标。 */
const collapsedMonitorSectionCount = ref(0);
const enemyLastDamageFrame = computed(() => {
  const current = simulationRun.value;
  if (current === null) return null;
  return (
    monitoredHealthCurve.value?.points.filter(point => point.sequence !== null).at(-1)?.frame ??
    null
  );
});

const combatHudSnapshot = computed(() => {
  const current = simulationRun.value;
  if (current === null || !monitoredHealthCurve.value || !monitoredPoiseCurve.value) return null;
  return projectCombatHudSnapshot({
    frame: enemyLastDamageFrame.value ?? 0,
    endFrame: current.frame,
    enemyTargetId: monitoredEnemyId.value,
    enemyHealthCurve: monitoredHealthCurve.value,
    poiseCurve: monitoredPoiseCurve.value,
    resourceCurves: current.resourceCurves,
    receiptEntries: publishedReceiptEntries.value,
    operatorSkillSlots: combatHudInitialSkillSlots.value,
    operatorPassiveUis: combatHudOperatorPassiveUis.value,
  });
});

const comboWindowSegments = computed(() => {
  const current = simulationRun.value;
  return current === null
    ? []
    : projectComboWindowTimelineViz(publishedReceiptEntries.value, current.frame);
});

const skillCooldownSegments = computed(() => {
  const current = simulationRun.value;
  return current === null
    ? []
    : projectSkillCooldownTimelineViz(publishedReceiptEntries.value, current.frame);
});
const controlledComboCooldownBands = computed(() => {
  const run = simulationRun.value;
  return run === null
    ? []
    : projectTimelineComboCooldowns(publishedReceiptEntries.value, run.frame);
});

const skillEnhancementSegments = computed(() => {
  const current = simulationRun.value;
  if (current === null) return [];
  return projectSkillEnhancementTimelineViz(
    publishedReceiptEntries.value,
    current.frame,
    viewModel.value.tracks.flatMap(track =>
      track.operatorInstanceId === null
        ? []
        : track.skillCasts.flatMap(cast =>
            cast.enhancementStateBuffId === undefined
              ? []
              : [
                  {
                    castId: cast.id,
                    targetId: track.operatorInstanceId!,
                    buffId: cast.enhancementStateBuffId,
                  },
                ],
          ),
    ),
  );
});

function cooldownBarsForCast(castId: string, castStartFrame: number) {
  if (!compatibleSkillCastReceiptIds.value.has(castId)) return [];
  const publishedStart = skillCastPlacementActualFrames.value.get(castId) ?? castStartFrame;
  return skillCooldownSegments.value
    .filter(segment => segment.castId === castId)
    .map(segment => ({
      offsetFrames: segment.startFrame - publishedStart,
      durationFrames: Math.max(0, segment.endFrame - segment.startFrame),
      completed: segment.completed,
    }))
    .filter(segment => segment.durationFrames > 0);
}

function enhancementBarsForCast(castId: string, castStartFrame: number) {
  if (!compatibleSkillCastReceiptIds.value.has(castId)) return [];
  const publishedStart = skillCastPlacementActualFrames.value.get(castId) ?? castStartFrame;
  return skillEnhancementSegments.value
    .filter(segment => segment.castId === castId)
    .map(segment => ({
      offsetFrames: segment.startFrame - publishedStart,
      durationFrames: Math.max(0, segment.endFrame - segment.startFrame),
      completed: segment.completed,
    }))
    .filter(segment => segment.durationFrames > 0);
}

function comboWindowSegmentsFor(operatorId: string | null) {
  return operatorId === null
    ? []
    : comboWindowSegments.value.filter(segment => segment.operatorId === operatorId);
}

const positionedBuffsByTarget = computed(() => {
  const grouped = new Map<string, BuffTimelineSegment[]>();
  for (const segment of buffTimelineSegments.value) {
    if (
      runtimeTargetFromEntityId(segment.targetId).kind === 'enemy' &&
      (isPhysicalStatusRowBuff(segment) || !isEnemyTimelineBuffVisible(segment))
    )
      continue;
    const list = grouped.get(segment.targetId) ?? [];
    list.push(segment);
    grouped.set(segment.targetId, list);
  }
  const physical = physicalStatusSegments.value;
  for (const segment of physical)
    if (!grouped.has(segment.targetId)) grouped.set(segment.targetId, []);
  const positioned = new Map<string, PositionedDisplayBuffTimelineSegment[]>();
  for (const [targetId, segments] of grouped) {
    const displaySegments = [
      ...mergeOverlappingBuffTimelineSegments(segments),
      ...physical.filter(segment => segment.targetId === targetId),
    ];
    positioned.set(
      targetId,
      runtimeTargetFromEntityId(targetId).kind === 'enemy'
        ? [...layoutBuffTimelineSegments(displaySegments)]
        : [
            ...layoutBuffTimelineSegments(
              displaySegments.filter(segment => segment.placement === 'upper'),
            ),
            ...layoutBuffTimelineSegments(
              displaySegments.filter(segment => segment.placement === 'lower'),
            ),
          ],
    );
  }
  return positioned;
});

const emptyPositionedBuffSegments: readonly PositionedDisplayBuffTimelineSegment[] = Object.freeze(
  [],
);
const positionedBuffsByTargetAndPlacement = computed(() => {
  const partitions = new Map<
    string,
    Record<BuffTimelineSegment['placement'], readonly PositionedDisplayBuffTimelineSegment[]>
  >();
  for (const [targetId, segments] of positionedBuffsByTarget.value) {
    const upper: PositionedDisplayBuffTimelineSegment[] = [];
    const lower: PositionedDisplayBuffTimelineSegment[] = [];
    for (const segment of segments) (segment.placement === 'upper' ? upper : lower).push(segment);
    partitions.set(targetId, { upper, lower });
  }
  return partitions;
});

const enemyOverviewEffects = computed(() =>
  projectEnemyEffectVizesForTargets(
    publishedReceiptEntries.value,
    simulationRun.value?.frame ?? 0,
    new Map(
      [...publishedOperators.value.values()].flatMap(operator =>
        Object.entries(operator.abilityEntityDamageBuffs ?? {}),
      ),
    ),
    enemyOverviewRows.value.map(enemy => enemy.id),
  ),
);

const enemyOverviewStatuses = computed(
  () =>
    new Map(
      enemyOverviewRows.value.map(enemy => [
        enemy.id,
        layoutEnemyOverviewStatuses(
          buffSegmentsForTarget(enemy.id),
          attachmentBuffIds,
          enemyOverviewEffects.value.get(enemy.id)?.markers ?? [],
        ),
      ]),
    ),
);

const enemyOverviewDamageHits = computed(
  () =>
    new Map(
      enemyOverviewRows.value.map(enemy => {
        const viz = enemyOverviewEffects.value.get(enemy.id)!;
        const entityIds = new Set(
          operatorPassiveUiTimelineSegments.value.flatMap(segment =>
            segment.kind === 'abilityEntityCount' && segment.placement === 'enemy'
              ? segment.entities.map(entity => entity.instanceId)
              : [],
          ),
        );
        const entries = new Map((viz.damageHits ?? []).map(entry => [entry.sequence, entry]));
        for (const entry of publishedReceiptEntries.value) {
          if (
            entry.event === 'DamageApplied' &&
            entry.targetId === enemy.id &&
            entry.producedBy?.kind === 'abilityEntity' &&
            entityIds.has(entry.producedBy.instanceId)
          )
            entries.set(entry.sequence, entry);
        }
        const hits = layoutEnemyOverviewDamageHits(
          [...entries.values()],
          enemyOverviewStatuses.value.get(enemy.id)?.segments ?? [],
          attachmentBuffIds,
          viz.damageBuffs ?? [],
          viz.damageDisplayOwners ?? {},
          enemyOverviewStatuses.value.get(enemy.id)?.markerPositions[0]?.row,
        );
        return [enemy.id, hits] as const;
      }),
    ),
);

const positionedOperatorPassiveUisByTarget = computed(() => {
  const grouped = new Map<string, OperatorPassiveUiTimelineSegment[]>();
  for (const segment of operatorPassiveUiTimelineSegments.value) {
    if (segment.kind === 'abilityEntityCount' && segment.placement === 'enemy') continue;
    const list = grouped.get(segment.operatorId) ?? [];
    list.push(segment);
    grouped.set(segment.operatorId, list);
  }
  const positioned = new Map<string, readonly PositionedOperatorPassiveUiTimelineSegment[]>();
  for (const [operatorId, segments] of grouped) {
    const upperBuffLaneCount = Math.max(
      0,
      ...(positionedBuffsByTarget.value.get(operatorId) ?? [])
        .filter(segment => segment.placement === 'upper')
        .map(segment => segment.lane + 1),
    );
    positioned.set(
      operatorId,
      layoutOperatorPassiveUiTimelineSegments(segments, upperBuffLaneCount),
    );
  }
  return positioned;
});

function buffSegmentsForTarget(
  targetId: string | null,
  placement?: BuffTimelineSegment['placement'],
): readonly PositionedDisplayBuffTimelineSegment[] {
  if (targetId === null) return emptyPositionedBuffSegments;
  return placement === undefined
    ? (positionedBuffsByTarget.value.get(targetId) ?? emptyPositionedBuffSegments)
    : (positionedBuffsByTargetAndPlacement.value.get(targetId)?.[placement] ??
        emptyPositionedBuffSegments);
}

function operatorPassiveUiSegmentsForTarget(
  targetId: string | null,
): readonly PositionedOperatorPassiveUiTimelineSegment[] {
  return targetId === null ? [] : (positionedOperatorPassiveUisByTarget.value.get(targetId) ?? []);
}

const operatorSkillOutcomes = computed(() =>
  projectOperatorSkillOutcomes(publishedReceiptEntries.value),
);
function skillOutcomesForTarget(targetId: string | null) {
  return operatorSkillOutcomes.value.filter(outcome => outcome.operatorId === targetId);
}
function skillOutcomeLane(targetId: string | null): number {
  return Math.max(
    0,
    ...buffSegmentsForTarget(targetId, 'upper').map(segment => segment.lane + 1),
    ...operatorPassiveUiSegmentsForTarget(targetId).map(segment => segment.lane + 1),
  );
}

function trackEffectLayout(trackIndex: TrackIndex, targetId: string | null) {
  const laneCount = (placement: BuffTimelineSegment['placement']): number => {
    if (targetId === null || !isOperatorEffectsVisible(trackIndex)) return 0;
    const buffLaneCount = Math.max(
      0,
      ...buffSegmentsForTarget(targetId, placement).map(segment => segment.lane + 1),
    );
    return placement === 'upper'
      ? Math.max(
          buffLaneCount,
          ...(skillOutcomesForTarget(targetId).length ? [skillOutcomeLane(targetId) + 1] : []),
          ...operatorPassiveUiSegmentsForTarget(targetId).map(segment => segment.lane + 1),
        )
      : buffLaneCount;
  };
  return projectTimelineTrackEffectLayout({
    mode: buffLayoutMode.value,
    upperLaneCount: laneCount('upper'),
    lowerLaneCount: laneCount('lower'),
    compactHeight: displayedCompactTrackHeights.value[trackIndex],
  });
}

interface CompactTrackResizeGesture {
  readonly pointerId: number;
  readonly lease: InteractionLease;
  readonly dividerIndex: TrackIndex;
  readonly startY: number;
  readonly initialHeights: readonly number[];
  readonly initialWeights: readonly number[];
}

const compactTrackResizeGesture = ref<CompactTrackResizeGesture | null>(null);

function finishCompactTrackResize(event?: PointerEvent): void {
  if (compactTrackResizeGesture.value === null) return;
  if (event !== undefined && event.pointerId !== compactTrackResizeGesture.value.pointerId) return;
  compactTrackResizeGesture.value.lease.release();
  compactTrackResizeGesture.value = null;
  document.documentElement.classList.remove('is-track-resizing');
  window.removeEventListener('pointermove', updateCompactTrackResize);
  window.removeEventListener('pointerup', finishCompactTrackResize);
  window.removeEventListener('pointercancel', cancelCompactTrackResize);
}

function cancelCompactTrackResize(event?: PointerEvent): void {
  const gesture = compactTrackResizeGesture.value;
  if (event !== undefined && event.pointerId !== gesture?.pointerId) return;
  if (gesture !== null) compactTrackHeights.value = gesture.initialWeights;
  finishCompactTrackResize();
}

function updateCompactTrackResize(event: PointerEvent): void {
  const gesture = compactTrackResizeGesture.value;
  if (gesture === null || event.pointerId !== gesture.pointerId || !gesture.lease.isCurrent())
    return;
  compactTrackHeights.value = resizeTimelineTrackPair(
    gesture.initialHeights,
    gesture.dividerIndex,
    event.clientY - gesture.startY,
  );
}

function beginCompactTrackResize(event: PointerEvent, dividerIndex: TrackIndex): void {
  if (
    buffLayoutMode.value !== 'compact' ||
    event.button !== 0 ||
    dividerIndex >= compactTrackHeights.value.length - 1
  ) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const lease = interactionSession.tryStart('track-resize', cancelCompactTrackResize);
  if (lease === null) return;
  compactTrackResizeGesture.value = {
    pointerId: event.pointerId,
    lease,
    dividerIndex,
    startY: event.clientY,
    initialHeights: displayedCompactTrackHeights.value,
    initialWeights: compactTrackHeights.value,
  };
  document.documentElement.classList.add('is-track-resizing');
  window.addEventListener('pointermove', updateCompactTrackResize);
  window.addEventListener('pointerup', finishCompactTrackResize);
  window.addEventListener('pointercancel', cancelCompactTrackResize);
}

function resetCompactTrackLayout(): void {
  cancelCompactTrackResize();
  compactTrackHeights.value = compactTrackHeights.value.map(() => TIMELINE_TRACK_BASE_HEIGHT);
}

function damageElementLabel(element: string): string {
  const key = `hitEditor.elements.${element}`;
  const translated = t(key);
  return translated === key ? element : translated;
}

/** 各干员元素的轨道充能曲线颜色（与旧版 gauge 的干员元素色一致）。 */
const GAUGE_ELEMENT_COLORS: Readonly<Record<string, string>> = {
  electric: '#ffec3d',
  heat: '#ff5a5f',
  cryo: '#69c0ff',
  nature: '#52c41a',
  physical: '#a5a5a8',
};

function gaugeColorFor(trackIndex: TrackIndex): string {
  const operatorSlug = viewModel.value.tracks[trackIndex]?.operatorSlug ?? null;
  const element =
    operatorSlug === null ? null : editorGameDataRepository.getOperator(operatorSlug)?.element;
  return element === undefined || element === null
    ? '#00e5ff'
    : (GAUGE_ELEMENT_COLORS[element] ?? '#00e5ff');
}

const operatorEffectsOptions = computed(() =>
  viewModel.value.tracks.flatMap(track =>
    track.operatorInstanceId === null
      ? []
      : [
          {
            trackIndex: track.trackIndex,
            name: operatorName(track.operatorSlug),
            color: gaugeColorFor(track.trackIndex),
            visible: isOperatorEffectsVisible(track.trackIndex),
          },
        ],
  ),
);
const visibleEffectTrackIndices = computed(() =>
  viewModel.value.tracks
    .filter(track => isOperatorEffectsVisible(track.trackIndex))
    .map(track => track.trackIndex),
);

function gaugeCurveFor(trackIndex: TrackIndex): OperatorUltimateEnergyCurve | null {
  const current = simulationRun.value;
  const track = viewModel.value.tracks[trackIndex];
  if (current === null || track === undefined || track.operatorInstanceId === null) return null;
  return (
    current.resourceCurves.ultimateEnergy.find(
      curve => curve.operatorId === track.operatorInstanceId,
    ) ?? null
  );
}
function hitMarkerTitle(label: TimelineHitEffectLabel | undefined): string {
  if (label === undefined) return '';
  const parts: string[] = [];
  for (const damage of label.damage) {
    parts.push(
      `${publishedEntityDisplayName(damage.targetId)}: ${roundHitDamage(damage.value)}${publishedRandomMode.value === 'sampled' && damage.isCritical ? '!' : ''} ${damageElementLabel(damage.damageType)}`,
    );
  }
  for (const infliction of label.infliction) {
    parts.push(
      `${publishedEntityDisplayName(infliction.targetId)}: ${damageElementLabel(infliction.element)}${t('timeline.hitInflictionSuffix')}`,
    );
  }
  return parts.join('\n');
}

const hitTargetFilter = computed(() =>
  showingEnemyOverview.value ? undefined : monitoredEnemyId.value,
);
const publishedHitOccurrences = computed(() =>
  projectTimelineHitOccurrences(publishedReceiptEntries.value, undefined, hitTargetFilter.value),
);
const hitOccurrences = computed(
  () =>
    new Map(
      [...publishedHitOccurrences.value].filter(([id]) =>
        compatibleSkillCastReceiptIds.value.has(id),
      ),
    ),
);
const mobileDamageReceiptsByCast = computed(() => {
  const byCast = new Map<string, HitDamageReceipt[]>();
  for (const receipt of projectHitDamageReceipts(publishedReceiptEntries.value)) {
    if (
      (hitTargetFilter.value !== undefined && receipt.targetId !== hitTargetFilter.value) ||
      receipt.castId === undefined ||
      !compatibleSkillCastReceiptIds.value.has(receipt.castId)
    )
      continue;
    const entries = byCast.get(receipt.castId) ?? [];
    entries.push(receipt);
    byCast.set(receipt.castId, entries);
  }
  return byCast;
});
function castHitMarkers(trackIndex: TrackIndex, castId: string): TimelineHitMarkerView[] {
  if (simulationRun.value !== null && !compatibleSkillCastReceiptIds.value.has(castId)) return [];
  const castModel = viewModel.value.tracks[trackIndex]?.skillCasts.find(
    candidate => candidate.id === castId,
  );
  const cast = scenario.value.tracks[trackIndex]?.skillCasts.find(
    candidate => candidate.id === castId,
  );
  if (castModel === undefined || cast === undefined) return [];
  const publishedStartFrame = skillCastActualStartFrames.value.get(castId) ?? castModel.startFrame;
  if (simulationRun.value !== null) {
    return (hitOccurrences.value.get(castId) ?? [])
      .filter(hit => !entityStatusHitKeys.value.has(JSON.stringify([castId, hit.hitId, hit.frame])))
      .map(hit => ({
        stepKey: hit.stepKey,
        hitId: hit.hitId,
        executionFrame: hit.frame,
        leftPx: timelineFramePx(hit.frame) - timelineFramePx(publishedStartFrame),
        triggered: hit.triggered,
        stackIndex: hit.stackIndex,
        linkBuffed: hit.linkBuffed,
        hasOverride: hit.hasOverride,
        title: hitMarkerTitle(hit.label),
      }));
  }
  return castModel.hitMarkers
    .filter(marker =>
      shouldDisplayTimelineHitMarker(marker, simulationRun.value !== null, hitActualFrames.value),
    )
    .map(marker => ({
      stepKey: marker.stepKey,
      hitId: marker.hitId,
      leftPx:
        timelineFramePx(
          hitActualFrames.value.get(marker.hitId) ?? publishedStartFrame + marker.frameOffset,
        ) - timelineFramePx(publishedStartFrame),
    }));
}

/** 仅把直接由带状态展示的能力实体产生的命中移到对应状态；不向上追溯衍生 Buff。 */
const entityStatusHits = computed(() =>
  [...hitOccurrences.value].flatMap(([castId, hits]) =>
    hits.flatMap(hit => {
      if (hit.entityInstanceId === undefined) return [];
      const segment = operatorPassiveUiTimelineSegments.value.find(
        segment =>
          segment.kind === 'abilityEntityCount' &&
          segment.startFrame <= hit.frame &&
          segment.endFrame >= hit.frame &&
          segment.entities.some(entity => entity.instanceId === hit.entityInstanceId),
      );
      return segment
        ? [
            {
              ...hit,
              castId,
              entityInstanceId: hit.entityInstanceId,
              title: hitMarkerTitle(hit.label),
            },
          ]
        : [];
    }),
  ),
);
const entityStatusHitKeys = computed(
  () =>
    new Set([
      ...entityStatusHits.value.map(hit => JSON.stringify([hit.castId, hit.hitId, hit.frame])),
      ...(enemyEffectViz.value.damageHits ?? [])
        .filter(
          entry =>
            entry.producedBy?.kind === 'abilityEntity' &&
            enemyEffectViz.value.damageDisplayOwners?.[entry.sequence],
        )
        .map(entry => JSON.stringify([entry.data?.castId, entry.data?.hitId, entry.frame])),
    ]),
);

const hitDetailTarget = ref<{
  trackIndex: TrackIndex;
  castId: string;
  hitId: string;
  executionFrame?: number;
} | null>(null);
const enemyDamageDetailSequence = useSimulationReceiptSelection(simulationRun);
const publishedHitDetail = computed(() =>
  projectPublishedHitDetail(
    publishedSimulation.value,
    hitDetailTarget.value,
    hitTargetFilter.value,
  ),
);
const enemyDamageDetailEntries = computed(() => {
  if (enemyDamageDetailSequence.value === null) return [];
  const overviewGroup = [...enemyOverviewDamageHits.value.values()]
    .flat()
    .find(hit => hit.group.some(entry => entry.sequence === enemyDamageDetailSequence.value));
  if (showingEnemyOverview.value && overviewGroup) return overviewGroup.group;
  const entries = publishedReceiptEntries.value;
  return (
    layoutEnemyDamageHits(
      entries,
      buffSegmentsForTarget(monitoredEnemyId.value),
      enemyEffectViz.value.markers,
      attachmentBuffIds,
      enemyEffectViz.value.damageBuffs,
      enemyEffectViz.value.damageDisplayOwners,
      operatorPassiveUiTimelineSegments.value.filter(
        segment => segment.kind === 'abilityEntityCount' && segment.placement === 'enemy',
      ),
    ).find(position =>
      position.group.some(entry => entry.sequence === enemyDamageDetailSequence.value),
    )?.group ?? []
  );
});
function damageSourceDescription(entry: CombatReceiptEntry) {
  const name = publishedObjectNames.value.sourceName({ kind: 'receipt', sequence: entry.sequence });
  if (typeof entry.data?.spellBurstType === 'string')
    return t(`timeline.skillEditing.spellBurstTypes.${entry.data.spellBurstType}`);
  if (entry.data?.reactionDamageKind !== undefined) return name;
  const track = publishedSimulation.value?.scenario.tracks.find(
    track => track?.id === entry.sourceId,
  );
  const slug = track?.operator?.operatorSlug;
  return [slug ? publishedOperatorName(slug) : entry.sourceId, name].filter(Boolean).join(' · ');
}
const hitDetailEntries = computed(() =>
  hitDetailTarget.value !== null
    ? (publishedHitDetail.value?.entries ?? [])
    : enemyDamageDetailEntries.value,
);
function hitWeaknessBreakOptions(targetId: string) {
  const level = publishedSimulation.value?.scenario.level;
  const enemy = level && levelEnemies(level).find(instance => instance.id === targetId)?.enemy;
  const definitionId = enemy && getEnemyRuntimeDefinitionId(enemy);
  return definitionId
    ? (editorGameDataRepository.getEnemy(definitionId)?.weaknessBreakOptions ?? [])
    : [];
}
async function updateHitMark(
  field: 'hitCriticalOverrides' | 'hitWeaknessBreaks',
  key: string,
  value: boolean | number | undefined,
) {
  const entry = hitDetailEntries.value.find(hit => hit.data?.hitIdentity === key);
  const permission = field === 'hitCriticalOverrides' ? 'canCritical' : 'canBreakWeakness';
  if (
    publishedSimulation.value?.scenario.id !== scenario.value.id ||
    entry?.data?.[permission] !== true
  )
    return;
  if (
    commitScenario(field, current =>
      typeof value === 'number'
        ? setHitWeaknessBreakStagger(current, key, value)
        : setHitOverride(current, field, key, value),
    )
  ) {
    await nextTick(simulateNow);
  }
}
function hitDetailContributionSourceLabel(
  entry: Pick<OperatorPanelContributionReceipt, 'source'>,
  sequence?: number,
): string {
  const target = hitDetailTarget.value;
  const track =
    target !== null
      ? publishedHitDetail.value?.track
      : publishedSimulation.value?.scenario.tracks.find(
          track =>
            track?.id ===
            enemyDamageDetailEntries.value.find(hit => hit.sequence === sequence)?.sourceId,
        );
  const operatorSlug = track?.operator?.operatorSlug ?? null;
  return resolveOperatorPanelContributionSourceLabel(entry, {
    operator:
      operatorSlug === null || operatorSlug === undefined
        ? null
        : (publishedOperators.value.get(operatorSlug) ?? null),
    weapons: publishedWeaponSources.value,
    locale: locale.value,
    translate: t,
  });
}

const cursorGuideMetrics = computed(() => {
  const frame = cursorGuide.value?.sampleFrame ?? 0;
  let sp: string | null = null;
  let poise: string | null = null;
  let enemyHealth: string | null = null;
  const gauges: TimelineCursorGaugeRow[] = [];
  const current = simulationRun.value;
  const snapshot =
    current === null ||
    frame > current.frame ||
    !monitoredHealthCurve.value ||
    !monitoredPoiseCurve.value
      ? null
      : projectCombatHudSnapshot({
          frame,
          endFrame: current.frame,
          enemyTargetId: monitoredEnemyId.value,
          enemyHealthCurve: monitoredHealthCurve.value,
          poiseCurve: monitoredPoiseCurve.value,
          resourceCurves: current.resourceCurves,
          receiptEntries: publishedReceiptEntries.value,
          operatorSkillSlots: combatHudInitialSkillSlots.value,
          operatorPassiveUis: combatHudOperatorPassiveUis.value,
        });
  if (current !== null && snapshot !== null) {
    sp = String(Math.floor(Number(snapshot.sp.current) || 0));
    enemyHealth = `${Math.floor(Number(snapshot.enemy.health.current) || 0).toLocaleString()} / ${Math.floor(snapshot.enemy.health.maximum).toLocaleString()}`;
    if (snapshot.enemy.poise !== null) {
      poise = `${Math.floor(Number(snapshot.enemy.poise.current) || 0)}/${Math.floor(snapshot.enemy.poise.maximum)}`;
    }
    for (const operator of snapshot.operators) {
      const trackIndex = viewModel.value.tracks.findIndex(
        track => track.operatorInstanceId === operator.operatorId,
      );
      const track = trackIndex < 0 ? undefined : viewModel.value.tracks[trackIndex];
      if (track === undefined) continue;
      gauges.push({
        id: operator.operatorId,
        name: operatorName(track.operatorSlug),
        current: formatGuideNumber(operator.ultimateEnergy.current),
        max: formatGuideNumber(operator.ultimateEnergy.maximum),
        color: gaugeColorFor(trackIndex as TrackIndex),
        isFull:
          operator.ultimateEnergy.current !== null &&
          operator.ultimateEnergy.current >= operator.ultimateEnergy.maximum,
      });
    }
  }
  return { time: formatTimelineFrame(frame), sp, poise, enemyHealth, gauges };
});

const CURSOR_EFFECT_ICON_LIMIT = 10;
const cursorEnemyEffects = computed(() => {
  const frame = cursorGuide.value?.sampleFrame ?? 0;
  const byBuffId = new Map<
    string,
    { buffId: string; title: string; icon: string | null; layers: number }
  >();
  for (const segment of buffSegmentsForTarget(monitoredEnemyId.value)) {
    if (segment.startFrame > frame || segment.endFrame <= frame) continue;
    const previous = byBuffId.get(segment.buffId);
    if (previous !== undefined && previous.layers >= segment.layers) continue;
    byBuffId.set(segment.buffId, {
      buffId: segment.buffId,
      title:
        buffDisplayName(segment) ??
        resolveBuffDisplayName(
          segment.buffId,
          { t, te },
          undefined,
          undefined,
          operatorBuffDisplayNameKeys.value,
        ),
      icon: buffIcon(segment) ?? resolveImage(segment.icon) ?? null,
      layers: segment.layers,
    });
  }
  const all = [...byBuffId.values()].sort((left, right) => left.buffId.localeCompare(right.buffId));
  return {
    effects: all.slice(0, CURSOR_EFFECT_ICON_LIMIT),
    overflow: Math.max(0, all.length - CURSOR_EFFECT_ICON_LIMIT),
  };
});

function publishedOperatorName(slug: string | null): string {
  if (slug === null) return t('timeline.emptyTrack');
  const metadata = publishedOperators.value.get(slug);
  return metadata?.displayName ?? getOperatorGameName(metadata?.assetSlug ?? slug, locale.value);
}

function publishedOperatorInstanceName(operatorId: string): string {
  const track = publishedSimulation.value?.scenario.tracks.find(track => track?.id === operatorId);
  const slug = track?.operator?.operatorSlug;
  return slug === undefined ? operatorId : publishedOperatorName(slug);
}

const publishedObjectIcon = computed(() =>
  createCombatObjectIconResolver(
    publishedReceiptEntries.value,
    publishedSimulation.value?.scenario,
    publishedOperators.value,
    publishedWeaponSources.value,
    publishedGearIcons.value,
    publishedGearSetIcons.value,
  ),
);

function operatorName(slug: string | null): string {
  if (slug === null) return t('timeline.emptyTrack');
  const definition = editorGameDataRepository.getOperator(slug);
  return (
    definition?.displayName ?? getOperatorGameName(definition?.assetSlug ?? slug, locale.value)
  );
}

function enemyName(enemyId: string): string {
  return getEnemyGameName(enemyId, locale.value);
}

function skillName(groupKey: string, slug: string | null): string {
  if (slug === null) return groupKey;
  const definition = editorGameDataRepository.getOperator(slug);
  return getOperatorCombatSkillName(definition?.assetSlug ?? slug, groupKey, locale.value);
}

type BuffPresentationSource = {
  readonly sourceId?: string;
  readonly sourceActionId?: string;
  readonly targetId?: string;
  readonly instanceId?: number;
  readonly buffId?: string;
};

const buffNameOrigins = computed(() => new CombatObjectOrigins(publishedReceiptEntries.value));
const publishedEntityNameKeys = computed(
  () =>
    new Map(
      [...publishedOperators.value.values()].flatMap(operator =>
        Object.entries(operator.abilityEntityNameKeys ?? {}),
      ),
    ),
);

function contingencyContractBuffName(segment: BuffPresentationSource): string | undefined {
  const presentation = resolveContingencyContractBuffPresentation(
    segment.sourceActionId,
    publishedSimulation.value?.scenario.mechanics.selections ?? [],
  );
  return presentation === undefined
    ? undefined
    : localizedContingencyContractTagName(presentation.tag, locale.value);
}

function explicitBuffName(id: string): string | undefined {
  const name = resolveBuffDisplayName(
    id,
    { t, te },
    undefined,
    undefined,
    operatorBuffDisplayNameKeys.value,
  );
  return name === id ? undefined : name;
}

const objectOwnName: CombatObjectOwnName = node => {
  if (node.ref.kind === 'enemy') {
    const published = publishedSimulation.value?.scenario;
    if (!published) return undefined;
    const id = node.ref.enemyId;
    const instance = levelEnemies(published.level).find(enemy => enemy.id === id);
    const enemy = instance?.enemy;
    const name = instance?.name;
    if (name?.trim()) return name;
    return enemy === undefined
      ? undefined
      : enemy.source.kind === 'custom'
        ? t('resourceMonitor.enemy.custom')
        : enemyName(enemy.source.enemyId.replaceAll('_', '-'));
  }
  if (node.ref.kind === 'buff' && typeof node.fact?.data?.buffId === 'string')
    return explicitBuffName(node.fact.data.buffId);
  if (node.ref.kind === 'abilityEntity' && typeof node.fact?.data?.abilityEntityId === 'string') {
    const key = publishedEntityNameKeys.value.get(node.fact.data.abilityEntityId);
    return key === undefined ? undefined : t(key);
  }
  if (node.ref.kind === 'action')
    return buffSourceName({ sourceId: node.ref.ownerId, sourceActionId: node.ref.actionId });
  if (node.ref.kind === 'operator') {
    const operatorId = node.ref.operatorId;
    const track = publishedSimulation.value?.scenario.tracks.find(
      track => track?.id === operatorId,
    );
    return track?.operator ? publishedOperatorName(track.operator.operatorSlug) : undefined;
  }
  return undefined;
};
const publishedObjectNames = computed(() =>
  createCombatObjectNameResolver(buffNameOrigins.value, objectOwnName),
);

function publishedEntityDisplayName(id: string): string {
  return publishedObjectNames.value.display(runtimeTargetFromEntityId(id)) ?? id;
}

function buffDisplayName(segment: BuffPresentationSource): string | undefined {
  const own = segment.buffId === undefined ? undefined : explicitBuffName(segment.buffId);
  if (own !== undefined) return own;
  if (segment.targetId !== undefined && segment.instanceId !== undefined) {
    const name = publishedObjectNames.value.display({
      kind: 'buff',
      ownerId: segment.targetId,
      instanceId: segment.instanceId,
    });
    if (name !== undefined) return name;
  }
  return contingencyContractBuffName(segment);
}

function buffIcon(segment: BuffPresentationSource): string | undefined {
  const source = resolvePublishedBuffSource(
    segment,
    publishedSimulation.value?.scenario,
    publishedOperators.value,
    publishedWeaponSources.value,
  );
  if (source?.kind === 'weapon') return source.iconPath;
  if (source?.kind === 'gearSet') return publishedGearSetIcons.value.get(source.slug);
  return undefined;
}

function buffSourceName(segment: BuffPresentationSource): string | undefined {
  if (segment.targetId !== undefined && segment.instanceId !== undefined) {
    const name = publishedObjectNames.value.sourceName({
      kind: 'buff',
      ownerId: segment.targetId,
      instanceId: segment.instanceId,
    });
    if (name !== undefined) return name;
  }
  const contractTagName = contingencyContractBuffName(segment);
  if (contractTagName !== undefined) {
    const contract = resolveContingencyContractBuffPresentation(
      segment.sourceActionId,
      publishedSimulation.value?.scenario.mechanics.selections ?? [],
    );
    const season = contingencyContractSeasons.find(
      candidate => candidate.id === contract?.tag.season,
    );
    return formatContingencyContractBuffSourceName(
      t('contingencyContract.title'),
      t(season?.nameKey ?? 'contingencyContract.operations.indie_contract001'),
      contractTagName,
    );
  }
  const source = resolvePublishedBuffSource(
    segment,
    publishedSimulation.value?.scenario,
    publishedOperators.value,
    publishedWeaponSources.value,
  );
  return source === undefined ? undefined : publishedBuffSourceName(source);
}

function buildModifierSourceName(source: {
  sourceId: string;
  sourceActionId: string;
}): string | undefined {
  const origin = resolvePublishedBuffSource(
    source,
    scenario.value,
    buildSourceOperators.value,
    capturePublishedEquipmentSources(editorGameDataRepository.getWeapons()),
    capturePublishedEquipmentSources(editorGameDataRepository.getGears(), 'gear'),
  );
  return origin === undefined ? undefined : publishedBuffSourceName(origin);
}

function publishedBuffSourceName(source: PublishedBuffSource): string {
  switch (source.kind) {
    case 'custom':
      return source.name;
    case 'skill':
      return source.slug === null
        ? source.key
        : getOperatorCombatSkillName(
            source.slug,
            source.key,
            locale.value,
            source.fallbackKey === undefined
              ? undefined
              : getOperatorCombatSkillName(source.slug, source.fallbackKey, locale.value),
          );
    case 'weapon':
      return source.name ?? getWeaponGameName(source.slug, locale.value);
    case 'gear':
      return getGearPieceGameName(source.slug, locale.value);
    case 'gearSet':
      return getGearSetGameName(source.slug, locale.value);
    case 'talent':
      return getOperatorTalentName(source.slug, source.index, 0, locale.value);
    case 'potential':
      return getOperatorPotentialName(source.slug, source.index, locale.value);
  }
}

function publishedActionPresentation(
  ownerId: string,
  actionId: string,
): { name: string; kind: string } | undefined {
  const source = resolvePublishedBuffSource(
    { sourceId: ownerId, sourceActionId: actionId },
    publishedSimulation.value?.scenario,
    publishedOperators.value,
    publishedWeaponSources.value,
    publishedGearSources.value,
  );
  if (!source) return undefined;
  const sourceName = buffSourceName({ sourceId: ownerId, sourceActionId: actionId });
  if (!sourceName) return undefined;
  let name: string = sourceName;
  if (source.kind === 'weapon') {
    const trait = resolvePublishedEquipmentTrait(source, actionId);
    if (trait)
      name += ` · ${
        trait === 'skill1' || trait === 'skill2' || trait === 'skill3'
          ? getWeaponSkillName(source.slug, trait, locale.value)
          : trait
      }`;
  }
  if (source.kind === 'gear') {
    const trait = resolvePublishedEquipmentTrait(source, actionId);
    name = source.name ?? getGearPieceGameName(source.slug, locale.value) ?? source.slug;
    if (trait)
      name += ` · ${t('objectOrigins.traitNumber', { number: source.traits!.findIndex(item => item.key === trait) + 1 })}`;
  }
  if (source.kind === 'skill' || source.kind === 'talent' || source.kind === 'potential')
    name = `${publishedOperatorInstanceName(ownerId)} · ${name}`;
  return { name, kind: t(`objectOrigins.actionKinds.${source.kind}`) };
}

function openBuffDetail(target: BuffDetailTarget): void {
  buffDetailTarget.value = target;
}

function openOperatorPassiveUiDetail(
  segment: PositionedOperatorPassiveUiTimelineSegment,
  title: string,
): void {
  passiveUiDetailSegment.value = segment;
  passiveUiDetailTitle.value = title;
}

function skillLibraryEntryName(entry: TimelineSkillLibraryEntryViewModel): string {
  const assetSlug = selectedTrackModel.value.operatorAssetSlug;
  if (assetSlug === null) return entry.variantKey ?? entry.skillGroupKey;
  const nameEntry =
    entry.operationType === 'finisher' || entry.operationType === 'plungingAttack'
      ? (selectedTrackModel.value.skillLibrary.find(
          candidate =>
            candidate.operationType === 'basicAttack' && candidate.variantKey === undefined,
        ) ?? entry)
      : entry;
  return getOperatorCombatSkillName(
    assetSlug,
    nameEntry.skillGroupKey,
    locale.value,
    undefined,
    nameEntry.variantKey,
  );
}

function skillTypeLabel(skillType: string): string {
  const displayType =
    skillType === 'basicAttack'
      ? 'attack'
      : skillType === 'battleSkill'
        ? 'skill'
        : skillType === 'comboSkill'
          ? 'link'
          : skillType === 'finisher'
            ? 'execution'
            : skillType === 'plungingAttack'
              ? 'dive'
              : skillType;
  return t(`skillType.${displayType}`);
}

function skillSegmentLabels(): TimelineSkillSegmentLabels {
  return {
    heavyAttack: t('skillType.heavyAttack'),
    battleSkill: t('skillType.skill'),
    comboSkill: t('skillType.link'),
    ultimate: t('skillType.ultimate'),
    formatName: (nameKey, baseName, short) => operationName(nameKey, baseName, short, { t, te }),
  };
}

function skillLibraryTypeLabel(entry: TimelineSkillLibraryEntryViewModel): string {
  const type = skillTypeLabel(entry.operationType);
  return operationName(entry.nameKey, type, false, { t, te });
}

function battleReceiptEventLabel(event: string): string {
  const receiptKey = `battleLog.receiptTypes.${event}`;
  const receiptTranslated = t(receiptKey);
  if (receiptTranslated !== receiptKey) return receiptTranslated;
  const key = `battleLog.types.${event}`;
  const translated = t(key);
  return translated === key ? event : translated;
}

function timelineCastLabel(
  cast: (typeof viewModel.value.tracks)[number]['skillCasts'][number],
  track: (typeof viewModel.value.tracks)[number],
): string {
  const source = cast.source;
  if (source.kind === 'custom') return source.name;
  const entry = track.skillLibrary.find(
    candidate =>
      candidate.skillGroupKey === source.skillGroupKey && candidate.variantKey === undefined,
  );
  const fallbackLabel =
    cast.operationType === null ? source.skillKey : skillTypeLabel(cast.operationType);
  return entry === undefined
    ? fallbackLabel
    : timelineSkillBlockLabel(entry, source.skillKey, skillSegmentLabels(), fallbackLabel);
}

const OPERATOR_ELEMENT_SKILL_COLORS: Readonly<Record<string, string>> = {
  heat: '#ff4d4f',
  cryo: '#00e5ff',
  electric: '#ffbf00',
  nature: '#52c41a',
  physical: '#e0e0e0',
};

/**
 * 照录旧版技能块配色边界：普攻、连携、处决和下落攻击由技能类型定色，
 * 战技与终结技继承干员属性色。轮廓差异仍由 TimelineActionBlock 的技能类型样式负责。
 */
function skillAccentColor(operationType: string | null, operatorSlug: string | null): string {
  const typeColor =
    operationType === 'basicAttack'
      ? '#aaaaaa'
      : operationType === 'comboSkill'
        ? '#fdd900'
        : operationType === 'finisher'
          ? '#a61d24'
          : operationType === 'plungingAttack'
            ? '#69c0ff'
            : null;
  if (typeColor !== null) return typeColor;

  const element =
    operatorSlug === null ? null : editorGameDataRepository.getOperator(operatorSlug)?.element;
  if (element !== null && element !== undefined) {
    return OPERATOR_ELEMENT_SKILL_COLORS[element] ?? '#8c8c8c';
  }
  return operationType === 'ultimate'
    ? '#00e5ff'
    : operationType === 'battleSkill'
      ? '#ffffff'
      : '#8c8c8c';
}

function skillDisplayIcon(
  skillType: string,
  operatorSlug: string | null,
  trackIndex = selectedTrack.value,
  skillKey?: string,
): string {
  if (operatorSlug === null) return '';
  const operator = editorGameDataRepository.getOperator(operatorSlug);
  const attributes = panelResolution.value.panels.get(trackIndex)?.attributes;
  if (operator) {
    const formKey = attributes ? resolveOperatorPresentationFormKey(operator, attributes) : null;
    const binding = listOperatorSkillDefinitionBindings(operator).find(({ skill, group }) =>
      skillKey ? skill.key === skillKey : group.operationType === skillType,
    );
    const icon = binding && resolveOperatorSkillIcon(binding, formKey, operator);
    if (icon) return icon;
  }
  const weaponType = operator?.weaponType ?? 'sword';
  return getWeaponActionIconPath(weaponType);
}

function skillDurationSeconds(entry: TimelineSkillLibraryEntryViewModel): number {
  const frames = layoutSkillGroupPlacement(
    entry.skills.filter(skill => entry.groupPlacementSkillKeys.includes(skill.skillKey)),
  ).durationFrames;
  return Math.round((frames / 30) * 1000) / 1000;
}

function applyActionSelection(selection: TimelineActionSelection): void {
  if (selection.primaryId !== null) selectedLibrarySkill.value = null;
  let activeTrackIndex = timelineSelection.value.activeTrackIndex;
  const primaryId = selection.primaryId;
  if (primaryId !== null) {
    const ownerIndex = scenario.value.tracks.findIndex(track =>
      track?.skillCasts.some(cast => cast.id === primaryId),
    );
    if (ownerIndex >= 0) activeTrackIndex = ownerIndex as TrackIndex;
  }
  timelineSelection.value = selectTimelineActionsIdentity(
    timelineSelection.value,
    selection,
    activeTrackIndex,
  );
}

function clearTimelineSelection(): void {
  selectedLibrarySkill.value = null;
  timelineSelection.value = clearTimelineEditorSelection(timelineSelection.value);
}

function selectLibrarySkill(entry: TimelineSkillLibraryEntryViewModel, skillKey?: string): void {
  cancelLibraryPlacement();
  clearTimelineSelection();
  selectedLibrarySkill.value = {
    entryKey: entry.entryKey,
    ...(skillKey === undefined ? {} : { skillKey }),
  };
}

function selectedLibrarySkillName(): string {
  const entry = selectedLibraryEntry.value;
  const skillKey = selectedLibrarySkill.value?.skillKey;
  if (entry === null || skillKey === undefined) {
    return entry === null ? '' : skillLibraryEntryName(entry);
  }
  return skillName(skillKey, selectedTrackModel.value.operatorSlug);
}

function selectedLibrarySkillDurationFrames(): number {
  const entry = selectedLibraryEntry.value;
  if (entry === null) return 0;
  const skillKey = selectedLibrarySkill.value?.skillKey;
  if (skillKey !== undefined) {
    return skillPlacementDisplayFrames(
      entry.skills.find(skill => skill.skillKey === skillKey)?.timelineBlockFrames ?? 0,
    );
  }
  return layoutSkillGroupPlacement(
    entry.skills.filter(skill => entry.groupPlacementSkillKeys.includes(skill.skillKey)),
  ).durationFrames;
}

function isTrackIdentitySelected(trackIndex: TrackIndex): boolean {
  return (
    timelineSelection.value.trackSelected && timelineSelection.value.activeTrackIndex === trackIndex
  );
}

function locateBattleLogEntry(frame: number, castId: string | null): void {
  const targetFrame = Math.max(
    -scenario.value.battle.prepFrames,
    Math.min(scenario.value.battle.durationFrames, frame),
  );
  cursorFrame.value = targetFrame;
  if (castId !== null) {
    for (const track of viewModel.value.tracks) {
      if (!track.skillCasts.some(cast => cast.id === castId)) continue;
      selectedTrack.value = track.trackIndex;
      applyActionSelection(
        selectTimelineAction(createEmptyTimelineActionSelection(), castId, false),
      );
      break;
    }
  }
  void nextTick(() => {
    const viewport = timelineScroll.value;
    if (viewport === null) return;
    const targetLeft =
      TIMELINE_TRACK_HEADER_WIDTH + timelineFramePx(targetFrame) - viewport.clientWidth / 2;
    viewport.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  });
}

function pointerInTimelineSurface(event: PointerEvent): { x: number; y: number } | null {
  const surface = timelineSurface.value;
  if (surface === null) return null;
  const rect = surface.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function updateConnectionDrag(event: PointerEvent): void {
  if (
    connectionDrag.value === null ||
    (connectionDrag.value.pointerId !== null && connectionDrag.value.pointerId !== event.pointerId)
  )
    return;
  const pointer = pointerInTimelineSurface(event);
  if (pointer === null || connectionDrag.value === null) return;
  connectionDrag.value = { ...connectionDrag.value, pointer };
}

function cancelConnectionDrag(event?: PointerEvent): void {
  if (
    event !== undefined &&
    connectionDrag.value?.pointerId !== null &&
    connectionDrag.value?.pointerId !== event.pointerId
  )
    return;
  connectionDrag.value?.lease.release();
  connectionDrag.value = null;
  window.removeEventListener('pointermove', updateConnectionDrag);
  window.removeEventListener('pointerup', finishConnectionDrag);
  window.removeEventListener('pointercancel', cancelConnectionDrag);
}

function finishConnectionDrag(event: PointerEvent): void {
  const drag = connectionDrag.value;
  if (drag === null || (drag.pointerId !== null && drag.pointerId !== event.pointerId)) return;
  const elements = document.elementsFromPoint(event.clientX, event.clientY);
  const target = elements
    .map(element =>
      element.closest<HTMLElement>('[data-connection-action-id][data-connection-port]'),
    )
    .find((element): element is HTMLElement => element !== null);
  const block = elements
    .map(element => element.closest<HTMLElement>('[data-timeline-action-id]'))
    .find((element): element is HTMLElement => element !== null);
  cancelConnectionDrag();
  const targetSkillCastId = target?.dataset.connectionActionId ?? block?.dataset.timelineActionId;
  let targetPortValue = target?.dataset.connectionPort;
  if (targetPortValue === undefined && block !== undefined) {
    const rect = block.getBoundingClientRect();
    const distances = [
      ['left', event.clientX - rect.left],
      ['right', rect.right - event.clientX],
      ['top', event.clientY - rect.top],
      ['bottom', rect.bottom - event.clientY],
    ] as const;
    targetPortValue = distances.reduce((nearest, current) =>
      current[1] < nearest[1] ? current : nearest,
    )[0];
  }
  if (targetSkillCastId === undefined || targetPortValue === undefined) return;
  if (targetSkillCastId === drag.skillCastId) return;

  if (drag.existingConnectionId !== undefined) {
    commitScenario('retargetTimelineConnection', current =>
      retargetSkillCastConnection(
        current,
        drag.existingConnectionId!,
        targetSkillCastId,
        targetPortValue as TimelineConnectionPort,
      ),
    );
    return;
  }

  commitScenario('createTimelineConnection', current =>
    createSkillCastConnection(current, {
      id: ids.allocate('connection'),
      fromSkillCastId: drag.skillCastId,
      fromPort: drag.port,
      toSkillCastId: targetSkillCastId,
      toPort: targetPortValue as TimelineConnectionPort,
    }),
  );
}

function beginConnectionDrag(
  event: PointerEvent,
  skillCastId: string,
  port: TimelineConnectionPort,
): void {
  if (!connectionToolEnabled.value || event.button !== 0) return;
  const pointer = pointerInTimelineSurface(event);
  if (pointer === null) return;
  const lease = interactionSession.tryStart('connection-drag', cancelConnectionDrag);
  if (lease === null) return;
  connectionDrag.value = { skillCastId, port, pointer, pointerId: event.pointerId, lease };
  window.addEventListener('pointermove', updateConnectionDrag);
  window.addEventListener('pointerup', finishConnectionDrag);
  window.addEventListener('pointercancel', cancelConnectionDrag);
}

function isConnectionTargetValid(targetSkillCastId: string): boolean {
  const drag = connectionDrag.value;
  return (
    drag === null ||
    canCreateSkillCastConnection(
      scenario.value,
      drag.skillCastId,
      targetSkillCastId,
      drag.existingConnectionId,
    )
  );
}

function toggleConnectionTool(): boolean {
  connectionToolEnabled.value = !connectionToolEnabled.value;
  if (!connectionToolEnabled.value) cancelConnectionDrag();
  return true;
}

function deleteTimelineConnection(connectionId: string): void {
  if (selectedConnectionId.value === connectionId) selectedConnectionId.value = null;
  if (connectionContextTarget.value?.id === connectionId) connectionContextTarget.value = null;
  commitScenario('removeTimelineConnection', current =>
    removeTimelineConnection(current, connectionId),
  );
}

function selectTimelineConnection(connectionId: string): void {
  selectedConnectionId.value = selectedConnectionId.value === connectionId ? null : connectionId;
  clearTimelineSelection();
}

function openConnectionContextMenu(event: MouseEvent, connectionId: string): void {
  selectedConnectionId.value = connectionId;
  clearTimelineSelection();
  connectionContextTarget.value = { id: connectionId, x: event.clientX, y: event.clientY };
}

function updateConnectionContextPort(side: 'from' | 'to', port: TimelineConnectionPort): void {
  const target = connectionContextTarget.value;
  if (target === null) return;
  updateSelectedCastConnection(target.id, side === 'from' ? { fromPort: port } : { toPort: port });
  connectionContextTarget.value = null;
}

function beginConnectionRetarget(event: PointerEvent, connectionId: string): void {
  if (event.button !== 0) return;
  const connection = scenario.value.connections.find(candidate => candidate.id === connectionId);
  if (connection === undefined) return;
  const pointer = pointerInTimelineSurface(event);
  if (pointer === null) return;
  const lease = interactionSession.tryStart('connection-drag', cancelConnectionDrag);
  if (lease === null) return;
  selectedConnectionId.value = connectionId;
  connectionDrag.value = {
    skillCastId: connection.from.skillCastId,
    port: connectionPort(connection.from.port, 'right'),
    existingConnectionId: connectionId,
    pointer,
    pointerId: event.pointerId,
    lease,
  };
  window.addEventListener('pointermove', updateConnectionDrag);
  window.addEventListener('pointerup', finishConnectionDrag);
  window.addEventListener('pointercancel', cancelConnectionDrag);
}

function beginSelectedCastConnection(): void {
  const selected = selectedCastModel.value;
  if (selected === null) return;
  if (connectionDrag.value !== null) {
    cancelConnectionDrag();
    return;
  }
  const block = document.querySelector<HTMLElement>(
    `[data-timeline-action-id="${CSS.escape(selected.cast.id)}"]`,
  );
  const surface = timelineSurface.value;
  if (block === null || surface === null) return;
  const blockRect = block.getBoundingClientRect();
  const surfaceRect = surface.getBoundingClientRect();
  const lease = interactionSession.tryStart('connection-drag', cancelConnectionDrag);
  if (lease === null) return;
  connectionToolEnabled.value = true;
  connectionDrag.value = {
    skillCastId: selected.cast.id,
    port: 'right',
    pointer: {
      x: blockRect.right - surfaceRect.left,
      y: blockRect.top + blockRect.height / 2 - surfaceRect.top,
    },
    pointerId: null,
    lease,
  };
  window.addEventListener('pointermove', updateConnectionDrag);
  window.addEventListener('pointerup', finishConnectionDrag);
  window.addEventListener('pointercancel', cancelConnectionDrag);
}

function updateSelectedCastConnection(
  connectionId: string,
  patch: UpdateTimelineConnectionInput,
): void {
  commitScenario('updateTimelineConnection', current =>
    updateTimelineConnection(current, connectionId, patch),
  );
}

function applyItemSelection(selection: TimelineActionSelection): void {
  const item =
    selection.primaryId === null ? undefined : timelineItems.value.get(selection.primaryId);
  timelineSelection.value = {
    activeTrackIndex: item?.trackIndex ?? selectedTrack.value,
    items: selection,
    trackSelected: false,
  };
  selectedLibrarySkill.value = null;
  selectedConnectionId.value = null;
  connectionContextTarget.value = null;
}
function selectItem(kind: TimelineItemKind, id: string, additive = false, preserve = false): void {
  const item = timelineItems.value.get(timelineItemKey({ kind, id }));
  if (!item) return;
  const current =
    selectedItems.value.some(selected => !selected.multiple) && additive
      ? clearTimelineEditorSelection(timelineSelection.value)
      : timelineSelection.value;
  const next = selectTimelineItem(current, item, additive, preserve);
  applyItemSelection(next.items);
}
function isItemSelected(kind: TimelineItemKind, id: string): boolean {
  return itemSelection.value.selectedIds.has(timelineItemKey({ kind, id }));
}
function itemDragging(kind: TimelineItemKind, id: string): boolean {
  const gesture = itemMoveGesture.value;
  return (
    !!gesture?.dragStarted &&
    !gesture.committed &&
    gesture.plan.items.some(item => item.key === timelineItemKey({ kind, id }))
  );
}
let itemClickSequence: { key: string; count: number; scenarioId: string } | null = null;
function selectItemRange(
  scope: 'group' | 'track' | 'all',
  anchor = primaryItem.value ?? undefined,
): boolean {
  applyItemSelection(
    selectTimelineItemRange(
      timelineItems.value,
      scope,
      anchor,
      anchor?.trackIndex ?? selectedTrack.value,
    ),
  );
  return true;
}
function handleItemSelection(event: MouseEvent, kind: TimelineItemKind, id: string): void {
  const key = timelineItemKey({ kind, id });
  if (consumeItemClick(key)) {
    itemClickSequence = null;
    return;
  }
  if (event.ctrlKey || event.metaKey) {
    itemClickSequence = null;
    selectItem(kind, id, true);
    return;
  }
  const count =
    event.detail > 1 &&
    itemClickSequence?.key === key &&
    itemClickSequence.scenarioId === scenario.value.id
      ? itemClickSequence.count + 1
      : 1;
  itemClickSequence = { key, count, scenarioId: scenario.value.id };
  const item = timelineItems.value.get(key);
  if (item?.trackIndex !== undefined && count >= 4) selectItemRange('all', item);
  else if (item?.trackIndex !== undefined && count === 3) selectItemRange('track', item);
  else if (item && kind === 'skill' && count === 2) selectItemRange('group', item);
  else selectItem(kind, id);
}
function handleActionSelection(event: MouseEvent, id: string): void {
  handleItemSelection(event, 'skill', id);
}
function beginCastMove(event: PointerEvent, _trackIndex: TrackIndex, id: string): void {
  if (alignSelectedCastToTarget(event, id)) return;
  beginItemMove(event, timelineItemKey({ kind: 'skill', id }));
}
function skillSegments(entry: TimelineSkillLibraryEntryViewModel) {
  return entry.skills.map(skill => ({
    id: skill.skillKey,
    label:
      skillLibrarySegmentLabel(entry, skill.skillKey, skillSegmentLabels()) ??
      skillName(skill.skillKey, selectedTrackModel.value.operatorSlug),
    selected:
      (libraryPlacement.value?.entryKey === entry.entryKey &&
        libraryPlacement.value?.skillKey === skill.skillKey) ||
      (selectedLibrarySkill.value?.entryKey === entry.entryKey &&
        selectedLibrarySkill.value?.skillKey === skill.skillKey),
    disabled: false,
  }));
}

function selectTimelinePosition(event: MouseEvent): void {
  const lane = event.currentTarget as HTMLElement;
  cursorFrame.value = Math.max(
    -scenario.value.battle.prepFrames,
    Math.min(
      scenario.value.battle.durationFrames,
      timelinePointerActualFrame(event.clientX - lane.getBoundingClientRect().left),
    ),
  );
  clearTimelineSelection();
  selectedConsumableUseId.value = null;
}

function seekTimeline(frame: number): void {
  cursorFrame.value = frame;
  clearTimelineSelection();
  selectedConnectionId.value = null;
  selectedConsumableUseId.value = null;
}

const { marqueeStyle, beginMarqueeGesture, consumeLaneClickSuppression } =
  useTimelineMarqueeGesture({
    interactionSession,
    surface: timelineSurface,
    getSelection: () => itemSelection.value,
    applySelection: applyItemSelection,
  });
const { isPanning, beginViewportPan } = useTimelineViewportPan({
  viewport: timelineScroll,
  interactionSession,
  verticalPanEnabled: () => buffLayoutMode.value !== 'compact',
});

function captureLibraryPlacementPointerDown(event: PointerEvent): void {
  if (libraryPlacement.value !== null) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
}

function handleTimelineLanePointerDown(event: PointerEvent): void {
  if (beginViewportPan(event)) return;
  if (boxSelectEnabled.value) {
    beginMarqueeGesture(event, false);
    return;
  }
  if (event.ctrlKey || event.metaKey) beginMarqueeGesture(event, true);
}

function addConsumableFromDialog(consumableId: string): void {
  const target = consumableDialogTarget.value;
  if (target === null) return;
  const id = ids.allocate('consumableUse');
  commitScenario('placeConsumableUse', current =>
    appendScenarioMarker(current, {
      kind: 'consumableUse',
      id,
      frame: target.frame,
      consumableId,
      owner: operatorOwner(current, target.trackIndex),
    }),
  );
  consumableDialogTarget.value = null;
  selectedTrack.value = target.trackIndex;
  selectedConsumableUseId.value = id;
}

function updateSelectedConsumableUse(patch: { frame?: number; consumableId?: string }): void {
  const selected = selectedConsumableUse.value;
  if (selected === null) return;
  commitScenario('updateConsumableUse', current => ({
    ...current,
    markers: current.markers.map(marker =>
      marker.kind === 'consumableUse' && marker.id === selected.use.id
        ? { ...marker, ...patch }
        : marker,
    ),
  }));
}

function setSelectedConsumableId(value: EaSelectValue | EaSelectValue[]): void {
  if (typeof value === 'string') updateSelectedConsumableUse({ consumableId: value });
}

function setItemFrame(kind: TimelineItemKind, id: string, frame: number): void {
  if (!Number.isInteger(frame)) return;
  const key = timelineItemKey({ kind, id });
  const item = timelineItems.value.get(key);
  const plan = planTimelineItemMove(timelineItems.value, new Set([key]));
  if (!item || !plan) {
    ElMessage.warning(t('timelineGrid.action.locked'));
    return;
  }
  const origin =
    item.frame ?? (kind === 'skill' ? displayedSkillCastStartFrames.value.get(id) : undefined);
  if (origin === undefined) return;
  commitScenario('moveTimelineItems', current =>
    moveEditableTimelineItems(current, plan, frame - origin),
  );
}
function removeItem(kind: TimelineItemKind, id: string): boolean {
  const item = timelineItems.value.get(timelineItemKey({ kind, id }));
  return (
    item !== undefined &&
    commitScenario('removeTimelineItems', current => removeTimelineItems(current, [item]))
  );
}
function setSelectedConsumableFrame(value: number | undefined): void {
  if (value !== undefined && selectedConsumableUseId.value !== null)
    setItemFrame('consumableUse', selectedConsumableUseId.value, value);
}
function removeSelectedConsumableUse(): void {
  if (selectedConsumableUseId.value !== null)
    removeItem('consumableUse', selectedConsumableUseId.value);
}

function handleTimelineLaneClick(event: MouseEvent): void {
  if (consumeLaneClickSuppression()) return;
  selectTimelinePosition(event);
}

function pointerMarkerFrame(clientX: number, grabOffsetPx = 0, minimumFrame = 0): number {
  const surface = timelineSurface.value;
  if (surface === null) return cursorFrame.value;
  return resolveTimelineMarkerPointerFrame({
    clientX,
    grabOffsetPx,
    surfaceLeftPx: surface.getBoundingClientRect().left,
    trackHeaderWidthPx: TIMELINE_TRACK_HEADER_WIDTH,
    pxPerFrame: pxPerFrame.value,
    prepFrames: scenario.value.battle.prepFrames,
    prepEndFrame: scenario.value.inheritance?.frame ?? 0,
    snapFrames: snapFrames.value,
    maximumFrame: scenario.value.battle.durationFrames,
    minimumFrame: Math.max(minimumFrame, minimumEditableInputFrame.value),
    prepExpanded: scenario.value.editor.prepExpanded,
  });
}

function openMarkerContextMenu(event: MouseEvent, trackIndex: TrackIndex): void {
  if (libraryPlacement.value !== null) {
    event.preventDefault();
    event.stopPropagation();
    cancelLibraryPlacement();
    return;
  }
  if ((event.target as HTMLElement).closest('.timeline-action-block, .timeline-marker')) return;
  event.preventDefault();
  markerContextTarget.value = {
    x: event.clientX,
    y: event.clientY,
    frame: pointerMarkerFrame(event.clientX, 0, -scenario.value.battle.prepFrames),
    trackIndex,
  };
  contextMenuTarget.value = null;
}

function openExistingConsumableContextMenu(
  event: MouseEvent,
  trackIndex: TrackIndex,
  useId: string,
  frame: number,
  label: string,
): void {
  event.preventDefault();
  event.stopPropagation();
  selectItem('consumableUse', useId, false, true);
  markerContextTarget.value = {
    x: event.clientX,
    y: event.clientY,
    frame,
    trackIndex,
    existing: { kind: 'consumableUse', id: useId, label },
  };
  contextMenuTarget.value = null;
}

function cancelPlacementFromContextMenu(event: MouseEvent): void {
  if (libraryPlacement.value === null) return;
  event.preventDefault();
  event.stopPropagation();
  cancelLibraryPlacementWithFeedback();
}

function openExistingMarkerContextMenu(
  event: MouseEvent,
  kind: TimelineMarkerKind,
  id: string,
  frame: number,
  trackIndex: TrackIndex,
  label: string,
): void {
  event.preventDefault();
  event.stopPropagation();
  selectItem(kind, id, false, true);
  contextMenuTarget.value = null;
  markerContextTarget.value = {
    x: event.clientX,
    y: event.clientY,
    frame,
    trackIndex,
    existing: { kind, id, label },
  };
}

const creatingInheritedScenario = ref(false);
async function inheritFromContext(): Promise<void> {
  const target = markerContextTarget.value;
  if (target?.existing?.kind !== 'cycleBoundary' || creatingInheritedScenario.value) return;
  const boundary = markersOfKind(scenario.value, 'cycleBoundary').find(
    item => item.id === target.existing?.id,
  );
  if (boundary === undefined) return;
  const project = projectSession.snapshot.project;
  if (project.scenarios.length >= MAX_PROJECT_SCENARIOS) return;
  const source = scenario.value;
  const revision = projectRevision.value;
  const frame = boundary.frame;
  markerContextTarget.value = null;
  creatingInheritedScenario.value = true;
  const loading = ElLoading.service({ text: t('inheritance.createHere'), lock: true });
  try {
    const result = await simulationService.simulate(source, source.battle.durationFrames);
    if (projectRevision.value !== revision) {
      ElMessage.warning(t('inheritance.changed'));
      return;
    }
    const frames = new Map<string, number>();
    for (const entry of result.receiptEntries) {
      if (entry.event === 'SkillInputProcessed' && typeof entry.data?.castId === 'string')
        frames.set(entry.data.castId, entry.frame);
    }
    const inherited = createInheritedScenario(source, {
      id: allocateScenarioId(project),
      name: t('inheritance.name', { name: source.name }),
      frame,
      resolveSkillFrame: (document, id) => (document === source ? frames.get(id) : undefined),
    });
    projectSession.commit('inheritScenario', current => ({
      ...current,
      activeScenarioId: inherited.id,
      scenarios: [...current.scenarios, inherited],
    }));
    ElMessage.success(t('inheritance.created'));
  } catch (error) {
    ElMessage.error(
      `${t('inheritance.failed')}: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    creatingInheritedScenario.value = false;
    loading.close();
  }
}

function addMarkerFromContext(
  kind: 'cycle' | 'simulationStart' | 'simulationEnd' | 'comboCooldown' | 'comboReady',
): void {
  const target = markerContextTarget.value;
  if (target === null || target.existing !== undefined) return;
  const battleFrame = Math.max(0, target.frame);
  if (kind === 'cycle') {
    commitScenario('addCycleBoundary', current =>
      addCycleBoundary(current, ids.allocate('cycleBoundary'), battleFrame),
    );
  } else if (kind === 'simulationStart' || kind === 'simulationEnd') {
    const boundary = kind === 'simulationStart' ? 'start' : 'end';
    const hasBoundary = scenario.value.battle.simulationRange?.[`${boundary}Frame`] !== undefined;
    commitScenario(
      hasBoundary ? 'clearSimulationRangeBoundary' : 'setSimulationRangeBoundary',
      current =>
        hasBoundary
          ? clearSimulationRangeBoundary(current, boundary)
          : setSimulationRangeBoundary(current, boundary, battleFrame),
    );
  } else {
    commitScenario('placeInteractionMarker', current =>
      placeInteractionMarker(current, {
        id: ids.allocate('comboCooldownControl'),
        frame: battleFrame,
        kind: 'comboCooldownControl',
        mode: kind === 'comboReady' ? 'ready' : 'cooldown',
        owner: { scope: 'team' },
      }),
    );
  }
  markerContextTarget.value = null;
}

function skillLibraryCardName(entry: TimelineSkillLibraryEntryViewModel): string {
  return skillLibraryEntryName(skillLibraryNameEntry(entry, selectedTrackModel.value.skillLibrary));
}

const trackPlacementTarget = computed(() => {
  const target = markerContextTarget.value;
  return target && !target.existing && !isHistoricalInputFrame(target.frame) ? target : null;
});
function closeTrackPlacementMenu() {
  markerContextTarget.value = null;
  contextMenuTarget.value = null;
}
function pickupGroupIcon(slug: string, group: string) {
  return resolveImage(
    editorGameDataRepository.getOperator(slug)?.timelineInteractions?.[group]?.icon,
  );
}
const pickupChoices = computed(() => {
  if (scenario.value.battle.automaticPickup !== false) return [];
  const target = trackPlacementTarget.value;
  if (!target || target.frame < 0) return [];
  const operator = scenario.value.tracks[target.trackIndex]?.operator;
  if (!operator) return [];
  const rules = editorGameDataRepository.getOperator(operator.operatorSlug)?.timelineInteractions;
  return Object.entries(rules ?? {}).flatMap(([group, rule]) => {
    if (rule.kind !== 'pickup') return [];
    const icon = resolveImage(rule.icon);
    return [
      {
        group,
        label: pickupLabel(rule.nameKey),
        ...(icon ? { icon } : {}),
      },
    ];
  });
});

const pickupWarnings = computed(() => {
  const entries = publishedReceiptEntries.value;
  const warnings = new Set<string>();
  if (scenario.value.battle.automaticPickup !== false) return warnings;
  for (const marker of markersOfKind(scenario.value, 'pickup')) {
    if (marker.owner.scope !== 'operator' || marker.frame > (simulationRun.value?.frame ?? -1))
      continue;
    const { group } = marker;
    const owner =
      scenario.value.tracks[resolveScenarioMarkerTrack(scenario.value.tracks, marker.owner)]?.id;
    if (
      !entries.some(
        entry =>
          entry.frame === marker.frame &&
          entry.event === 'PickupEntered' &&
          entry.data?.group === group &&
          entry.data.owner === owner,
      )
    )
      warnings.add(marker.id);
  }
  return warnings;
});
const trackPlacementMenu = computed(() => {
  const target = trackPlacementTarget.value;
  if (!target) return null;
  const { frame, trackIndex } = target;
  const canTargetTrack = !!scenario.value.tracks[trackIndex]?.operator;
  function commit(name: string, command: (current: ScenarioDocument) => ScenarioDocument) {
    commitScenario(name, command);
    closeTrackPlacementMenu();
  }
  return {
    canTargetTrack,
    canReceiveHit: canTargetTrack && frame >= 0,
    pickups: pickupChoices.value,
    switchTargets: viewModel.value.tracks
      .filter(track => track.operatorSlug !== null)
      .map(track => ({
        trackIndex: track.trackIndex,
        name: operatorName(track.operatorSlug),
        avatar:
          track.operatorAssetSlug === null
            ? undefined
            : getOperatorAvatarPath(track.operatorAssetSlug),
      })),
    onReceiveHit: () =>
      commit('placeInteractionMarker', current =>
        placeInteractionMarker(current, {
          kind: 'operatorHit',
          id: ids.allocate('operatorHit'),
          frame,
          owner: operatorOwner(current, trackIndex),
        }),
      ),
    onPickup: (group: string) =>
      commit('placeInteractionMarker', current =>
        placeInteractionMarker(current, {
          kind: 'pickup',
          id: ids.allocate('pickup'),
          frame,
          group,
          owner: operatorOwner(current, trackIndex),
        }),
      ),
    onAddSwitch: (destination: TrackIndex) =>
      commit('addControlSwitch', current =>
        addControlSwitch(current, ids.allocate('controlSwitch'), frame, destination),
      ),
    onAddDodge: (mode: 'dodge' | 'perfectDodge') =>
      commit('addDodgeMarker', current =>
        addDodgeMarker(current, {
          id: ids.allocate('dodge'),
          frame,
          trackIndex,
          direction: 'forward',
          mode: mode === 'perfectDodge' ? { kind: mode, successDelayFrames: 0 } : { kind: mode },
        }),
      ),
    onUseConsumable: () => {
      consumableDialogTarget.value = { trackIndex, frame };
      closeTrackPlacementMenu();
    },
  };
});

function setDodgeMarkerMode(id: string, mode: 'dodge' | 'perfectDodge'): void {
  const marker = dodgeInputs(scenario.value).find(item => item.id === id);
  if (marker === undefined || marker.mode.kind === mode) return;
  const successDelayFrames = Math.max(
    0,
    (scenario.value.inheritance?.frame ?? marker.frame) - marker.frame,
  );
  commitScenario('updateDodgeMarker', current =>
    updateDodgeMarker(current, id, {
      mode: mode === 'perfectDodge' ? { kind: mode, successDelayFrames } : { kind: mode },
    }),
  );
}

function setDodgeMarkerModeFromContext(mode: 'dodge' | 'perfectDodge'): void {
  const existing = markerContextTarget.value?.existing;
  if (existing?.kind !== 'dodge') return;
  setDodgeMarkerMode(existing.id, mode);
  markerContextTarget.value = null;
}

function copyMarkerFromContext(): void {
  copySelectedActions();
  markerContextTarget.value = null;
}

function removeSelectedMarker(kind: TimelineMarkerKind, id: string): boolean {
  return removeItem(kind, id);
}

function removeMarkerFromContext(): void {
  deleteSelectedActions();
  markerContextTarget.value = null;
}

function setSelectedInteractionFrame(frame: number): void {
  const marker = selectedInteractionMarker.value;
  if (marker !== null) setItemFrame(marker.kind, marker.id, frame);
}
function removeSelectedInteraction(): void {
  const marker = selectedInteractionMarker.value;
  if (marker !== null) removeItem(marker.kind, marker.id);
}
function setSelectedDocumentMarkerFrame(frame: number): void {
  const marker = selectedDocumentMarker.value;
  if (marker !== null) setItemFrame(marker.kind, marker.id, frame);
}

function setTimelinePrepFrames(frames: number): void {
  commitScenario('setBattlePrepFrames', current => setBattlePrepFrames(current, frames));
}

function setPrepExpanded(expanded: boolean): void {
  commitScenario('setTimelinePrepExpanded', current => setTimelinePrepExpanded(current, expanded));
  if (scenario.value.inheritance) void nextTick(locateInheritanceBoundary);
}

function beginTimelinePrepResize(event: PointerEvent): void {
  if (scenario.value.inheritance) {
    beginInheritedHistoryResize(event);
    return;
  }
  if (configurationReadOnly.value) return;
  if (!scenario.value.editor.prepExpanded) return;
  if (event.button !== 0) return;
  const surface = timelineSurface.value;
  if (surface === null) return;
  event.preventDefault();
  event.stopPropagation();
  const lease = interactionSession.tryStart('timeline-prep-resize', () =>
    stopTimelinePrepResize?.(),
  );
  if (lease === null) return;
  const update = (moveEvent: PointerEvent) => {
    if (moveEvent.pointerId !== event.pointerId) return;
    const localPx =
      moveEvent.clientX - surface.getBoundingClientRect().left - TIMELINE_TRACK_HEADER_WIDTH;
    const frame = Math.max(
      0,
      Math.round(localPx / pxPerFrame.value / snapFrames.value) * snapFrames.value,
    );
    timelinePrepPreviewFrames.value = frame;
  };
  const teardownPrepResize = () => {
    lease.release();
    window.removeEventListener('pointermove', update);
    window.removeEventListener('pointerup', finishPrepResize);
    window.removeEventListener('pointercancel', cancelPrepResize);
    stopTimelinePrepResize = null;
  };
  const finishPrepResize = (finishEvent: PointerEvent) => {
    if (finishEvent.pointerId !== event.pointerId) return;
    const frames = timelinePrepPreviewFrames.value;
    teardownPrepResize();
    if (frames !== null && frames !== scenario.value.battle.prepFrames) {
      setTimelinePrepFrames(frames);
    }
    timelinePrepPreviewFrames.value = null;
  };
  const cancelPrepResize = (cancelEvent?: PointerEvent) => {
    if (cancelEvent !== undefined && cancelEvent.pointerId !== event.pointerId) return;
    teardownPrepResize();
    timelinePrepPreviewFrames.value = null;
  };
  stopTimelinePrepResize = cancelPrepResize;
  timelinePrepPreviewFrames.value = scenario.value.battle.prepFrames;
  window.addEventListener('pointermove', update);
  window.addEventListener('pointerup', finishPrepResize);
  window.addEventListener('pointercancel', cancelPrepResize);
}

onScopeDispose(() => stopTimelinePrepResize?.());

/** 拖动继承分界只调整可见历史宽度，继承帧与已冻结输入保持不变。 */
function beginInheritedHistoryResize(event: PointerEvent): void {
  const viewport = timelineScroll.value;
  if (viewport === null || event.button !== 0 || !scenario.value.editor.prepExpanded) return;
  event.preventDefault();
  event.stopPropagation();
  const lease = interactionSession.tryStart('timeline-prep-resize', () =>
    stopTimelinePrepResize?.(),
  );
  if (lease === null) return;
  const originX = event.clientX;
  const originScroll = viewport.scrollLeft;
  const move = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    viewport.scrollLeft = Math.max(0, originScroll + originX - next.clientX);
    updateTimelineViewportMetrics();
  };
  const cleanup = () => {
    lease.release();
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', cancel);
    stopTimelinePrepResize = null;
  };
  const finish = (next: PointerEvent) => {
    if (next.pointerId === event.pointerId) cleanup();
  };
  const cancel = () => {
    viewport.scrollLeft = originScroll;
    updateTimelineViewportMetrics();
    cleanup();
  };
  stopTimelinePrepResize = cancel;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', cancel);
}

function setTimelineDurationFrames(frames: number): void {
  const boundedFrames = Math.max(PROJECT_FPS * 30, Math.min(PROJECT_FPS * 600, frames));
  commitScenario('setBattleDurationFrames', current =>
    setBattleDurationFrames(current, boundedFrames),
  );
}

function setSelectedControlSwitchTrack(trackIndex: TrackIndex): void {
  const marker = selectedDocumentMarker.value;
  if (marker?.kind !== 'controlSwitch') return;
  commitScenario('setControlSwitchTrack', current =>
    setControlSwitchTrack(current, marker.id, trackIndex),
  );
}

function updateSelectedDodgeMarker(patch: Parameters<typeof updateDodgeMarker>[2]): void {
  const marker = selectedDocumentMarker.value;
  if (marker?.kind !== 'dodge') return;
  commitScenario('updateDodgeMarker', current => updateDodgeMarker(current, marker.id, patch));
}

function setSelectedDodgeTrack(trackIndex: TrackIndex): void {
  updateSelectedDodgeMarker({ trackIndex });
}

function setSelectedDodgeDirection(direction: 'forward' | 'backward'): void {
  updateSelectedDodgeMarker({ direction });
}

function setSelectedDodgeMode(mode: 'dodge' | 'perfectDodge'): void {
  const marker = selectedDocumentMarker.value;
  if (marker?.kind !== 'dodge') return;
  setDodgeMarkerMode(marker.id, mode);
}

function setSelectedDodgeSuccessDelayFrames(successDelayFrames: number): void {
  updateSelectedDodgeMarker({ mode: { kind: 'perfectDodge', successDelayFrames } });
}

function removeSelectedDocumentMarker(): void {
  const marker = selectedDocumentMarker.value;
  if (marker !== null) removeSelectedMarker(marker.kind, marker.id);
}

function isHistoricalInputFrame(frame: number): boolean {
  const boundary = scenario.value.inheritance?.frame;
  return boundary !== undefined && frame < boundary;
}

function isHistoricalSkillInput(id: string): boolean {
  for (const track of scenario.value.tracks) {
    if (track?.skillCasts.some(cast => cast.id === id))
      return isHistoricalInputFrame(
        getSkillCastPlacementAnchor(track.skillCasts, id).placement.startFrame!,
      );
  }
  return false;
}

function updateCursorGuide(event: MouseEvent): void {
  const surface = timelineSurface.value;
  if (surface === null) {
    timelinePointerClientX.value = null;
    cursorGuide.value = null;
    return;
  }
  const surfaceRect = surface.getBoundingClientRect();
  timelinePointerClientX.value =
    event.clientX >= surfaceRect.left + TIMELINE_TRACK_HEADER_WIDTH &&
    event.clientY >= surfaceRect.top + TIMELINE_RULER_HEIGHT
      ? event.clientX
      : null;
  if (!showCursorGuide.value) {
    cursorGuide.value = null;
    return;
  }
  if (event.clientY < surfaceRect.top + TIMELINE_RULER_HEIGHT) {
    cursorGuide.value = null;
    return;
  }
  const pointerPx = event.clientX - surfaceRect.left - TIMELINE_TRACK_HEADER_WIDTH;
  const guide = resolveTimelineCursorGuidePosition(
    pointerPx,
    scenario.value.battle.prepFrames,
    scenario.value.battle.durationFrames,
    pxPerFrame.value,
    scenario.value.editor.prepExpanded,
    scenario.value.inheritance?.frame ?? 0,
  );
  cursorGuide.value = {
    ...guide,
  };
}

function hideCursorGuide(): void {
  timelinePointerClientX.value = null;
  cursorGuide.value = null;
}

function beginLibraryPlacement(entry: TimelineSkillLibraryEntryViewModel, skillKey?: string): void {
  if (libraryPlacementLease === null) {
    libraryPlacementLease = interactionSession.tryStart(
      'library-placement',
      cancelLibraryPlacement,
      { blocksKeyboard: false },
    );
    if (libraryPlacementLease === null) return;
  }
  skillPlacementTransaction.cancel();
  const placedSkillKey = skillKey;
  libraryPlacement.value = {
    entryKey: entry.entryKey,
    skillGroupKey: entry.skillGroupKey,
    operationType: entry.operationType,
    ...(entry.variantKey === undefined ? {} : { variantKey: entry.variantKey }),
    ...(placedSkillKey === undefined ? {} : { skillKey: placedSkillKey }),
  };
  clearTimelineSelection();
}

function cancelLibraryPlacement(): boolean {
  libraryPlacementLease?.release();
  libraryPlacementLease = null;
  const cancelledPending = skillPlacementTransaction.cancel();
  if (libraryPlacement.value === null) return cancelledPending;
  libraryPlacement.value = null;
  return true;
}

function libraryEntrySelected(entry: TimelineSkillLibraryEntryViewModel): boolean {
  const placement = libraryPlacement.value;
  return (
    (placement !== null && placement.entryKey === entry.entryKey) ||
    selectedLibrarySkill.value?.entryKey === entry.entryKey
  );
}

function placePendingLibrarySkill(event: PointerEvent, trackIndex: TrackIndex): boolean {
  const placement = libraryPlacement.value;
  if (placement === null || event.button !== 0) return false;
  event.preventDefault();
  event.stopPropagation();
  if (trackIndex !== selectedTrack.value) {
    ElMessage.warning(t('timeline.shortcut.placeActiveTrackOnly'));
    return true;
  }
  const lane = resolveLibraryDropRegion(event);
  if (lane === null) return true;
  const frame = resolveTimelineLibraryDropFrame({
    clientX: event.clientX,
    laneLeftPx: lane.getBoundingClientRect().left,
    dragOffsetPx: getDefaultLibraryDragOffsets().dragOffsetX,
    pxPerFrame: pxPerFrame.value,
    prepFrames: scenario.value.battle.prepFrames,
    prepEndFrame: scenario.value.inheritance?.frame ?? 0,
    prepExpanded: scenario.value.editor.prepExpanded,
    snapFrames: snapFrames.value,
    maximumFrame: scenario.value.battle.durationFrames,
    minimumFrame: minimumEditableInputFrame.value,
  });
  cursorFrame.value = frame;
  cancelLibraryPlacement();
  void placeGroup(
    placement.skillGroupKey,
    placement.skillKey,
    frame,
    trackIndex,
    placement.variantKey,
    { x: event.clientX, y: event.clientY },
  );
  return true;
}

async function placeGroup(
  skillGroupKey: string,
  skillKey?: string,
  startFrame = cursorFrame.value,
  trackIndex = selectedTrack.value,
  variantKey?: string,
  dropPoint?: { x: number; y: number },
): Promise<void> {
  startFrame = Math.max(minimumEditableInputFrame.value, startFrame);
  const snappedStart = snapSkillPlacementDelta(
    [startFrame],
    0,
    hideUiPlacementIntervals(),
    scenario.value.battle.durationFrames - startFrame,
  );
  if (snappedStart === null) return;
  startFrame += snappedStart;
  const operatorSlug = viewModel.value.tracks[trackIndex]?.operatorSlug ?? null;
  const operator =
    operatorSlug === null ? null : editorGameDataRepository.getOperator(operatorSlug);
  if (operator === null) return;
  const shouldAutoGroup =
    skillKey === undefined &&
    operator.skillGroups.find(group => group.key === skillGroupKey)?.operationType ===
      'basicAttack';
  const result = placeLibrarySkillGroup({
    scenario: scenario.value,
    trackIndex,
    operator,
    skillGroupKey,
    ...(variantKey === undefined ? {} : { variantKey }),
    ...(skillKey === undefined ? {} : { skillKey }),
    startFrame,
    ids,
  });
  let placedScenario = result.scenario;
  let placedIds = result.skillCastIds;
  if (result.skillCastIds.length > 1 || result.extension !== undefined) {
    const planned = await skillPlacementTransaction.resolve(result);
    if (planned === null) return;
    placedScenario = planned.scenario;
    placedIds = planned.skillCastIds ?? placedIds;
    if (planned.incomplete)
      ElMessage.warning(
        t(
          result.extension
            ? 'timeline.recursiveChainPlacementIncomplete'
            : 'timeline.chainPlacementIncomplete',
        ),
      );
    if ('error' in planned)
      ElMessage.error(
        planned.error instanceof Error ? planned.error.message : t('timeline.chainPlacementFailed'),
      );
  } else {
    skillPlacementTransaction.cancel();
  }
  if (shouldAutoGroup && placedIds.length > 1) {
    placedScenario = groupPlacedSkillSequence(placedScenario, placedIds);
  }
  if (!commitScenario('placeSkillGroup', () => placedScenario)) return;
  const lastPlacedId = placedIds.at(-1);
  if (lastPlacedId === undefined) clearTimelineSelection();
  else applyActionSelection(selectTimelineAction(actionSelection.value, lastPlacedId, false));
  if (dropPoint && placedIds.length === 1) {
    offerJoinContinuousGroup({ clientX: dropPoint.x, clientY: dropPoint.y }, trackIndex, placedIds);
  }
  const placed = placedScenario.tracks[trackIndex]?.skillCasts ?? [];
  const last = placed.find(cast => cast.id === lastPlacedId);
  if (last !== undefined) {
    const lastSkillDuration = resolvePlacedSkillDurationFrames(
      operator,
      skillGroupKey,
      last.source.kind === 'operatorSkill' ? last.source.skillKey : skillKey,
      variantKey,
    );
    cursorFrame.value = resolvedSkillCastStartFrames.value.get(last.id)! + lastSkillDuration;
  }
}

const LEGACY_SKILL_HOTKEY_TYPES: Readonly<Record<1 | 2 | 3 | 4 | 5 | 6, OperationType>> = {
  1: 'basicAttack',
  2: 'battleSkill',
  3: 'comboSkill',
  4: 'ultimate',
  5: 'plungingAttack',
  6: 'finisher',
};

function selectTrackByShortcut(trackIndex: TrackIndex): boolean {
  if (leftPanelCollapsed.value) return false;
  selectTrack(trackIndex);
  if (viewModel.value.tracks[trackIndex]?.operatorSlug === null) {
    void openOperatorDialog(trackIndex);
  }
  return true;
}

function placeSkillByShortcut(slot: 1 | 2 | 3 | 4 | 5 | 6): boolean {
  if (leftPanelCollapsed.value) return false;
  if (selectedTrackModel.value.operatorSlug === null) {
    ElMessage.warning(t('timeline.shortcut.placeNeedsOperator'));
    void openOperatorDialog(selectedTrack.value);
    return true;
  }
  const skillType = LEGACY_SKILL_HOTKEY_TYPES[slot];
  const entry =
    selectedTrackModel.value.skillLibrary.find(
      candidate => candidate.operationType === skillType && candidate.variantKey === undefined,
    ) ??
    selectedTrackModel.value.skillLibrary.find(candidate => candidate.operationType === skillType);
  if (entry === undefined) {
    ElMessage.warning(t('timeline.shortcut.placeSkillMissing'));
    return true;
  }
  beginLibraryPlacement(entry);
  ElMessage.info({ message: t('timeline.shortcut.placeReady'), duration: 1000 });
  return true;
}

function resolvePlacedSkillDurationFrames(
  operator: ReturnType<typeof gameDataRepository.getOperator>,
  skillGroupKey: string,
  skillKey?: string,
  variantKey?: string,
): number {
  if (operator === null) return 0;
  const group = operator.skillGroups.find(g => g.key === skillGroupKey);
  if (group === undefined) return 0;
  const lastSkill = resolveSkillGroupPlacementSkills(group, operator, variantKey, skillKey).at(-1);
  return skillPlacementDisplayFrames(lastSkill?.timelineBlockFrames ?? 0);
}

function resolveLibraryDropRegion(event: PointerEvent): HTMLElement | null {
  const viewport = timelineScroll.value;
  const lane = trackDropRegions.get(selectedTrack.value);
  // Do not drop through an unrelated/teleported panel into the canvas behind it.
  if (
    viewport === null ||
    lane === undefined ||
    !lane.isConnected ||
    !(event.target instanceof Node) ||
    !viewport.contains(event.target)
  )
    return null;
  const rect = viewport.getBoundingClientRect();
  return isInsideTimelineDropRegion({
    x: event.clientX,
    y: event.clientY,
    lane: lane.getBoundingClientRect(),
    viewport: {
      left: rect.left,
      top: rect.top,
      right: rect.left + viewport.clientWidth,
      bottom: rect.top + viewport.clientHeight,
    },
    headerWidth: TIMELINE_TRACK_HEADER_WIDTH,
    rulerHeight: TIMELINE_RULER_HEIGHT,
  })
    ? lane
    : null;
}

/** 与快捷键共用指针放置模式，不进入浏览器原生拖放会话。 */
function beginSkillDrag(
  event: DragEvent,
  entry: TimelineSkillLibraryEntryViewModel,
  skillKey?: string,
): void {
  event.preventDefault();
  lastPlacementPointer = { x: event.clientX, y: event.clientY };
  beginLibraryPlacement(entry, skillKey);
}

function beginTrackOrderDrag(event: DragEvent, trackIndex: TrackIndex): void {
  const lease = interactionSession.tryStart('track-order', finishTrackOrderDrag);
  if (lease === null) {
    event.preventDefault();
    return;
  }
  trackOrderLease = lease;
  dragPayload.value = { kind: 'trackOrder', trackIndex };
  trackOrderDropTarget.value = null;
  if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move';
}

function finishTrackOrderDrag(): void {
  trackOrderLease?.release();
  trackOrderLease = null;
  if (dragPayload.value?.kind === 'trackOrder') dragPayload.value = null;
  trackOrderDropTarget.value = null;
}

function swapTrackOrder(fromIndex: TrackIndex, toIndex: TrackIndex): void {
  if (fromIndex === toIndex) return;
  commitScenario('swapTimelineTracks', current => swapTimelineTracks(current, fromIndex, toIndex));
  if (selectedTrack.value === fromIndex) selectedTrack.value = toIndex;
  else if (selectedTrack.value === toIndex) selectedTrack.value = fromIndex;
}

function dropTrackOrder(event: DragEvent, trackIndex: TrackIndex): void {
  const payload = dragPayload.value;
  if (payload?.kind !== 'trackOrder') return;
  event.preventDefault();
  finishTrackOrderDrag();
  dragPayload.value = null;
  trackOrderDropTarget.value = null;
  swapTrackOrder(payload.trackIndex, trackIndex);
}

const resetDialogVisible = ref(false);

function resetScenario(mode: TimelineResetMode): void {
  const command = (project: EndaxisProjectDocument) =>
    resetProjectScenarios(
      project,
      mode,
      mode === 'all' ? t('timeline.scenario.defaultName', { index: 1 }) : undefined,
    );
  const changed =
    mode === 'currentKeepLoadout' && scenario.value.inheritance !== undefined
      ? projectSession.commit('resetScenarios', command)
      : projectSession.commitScenarioReplacement('resetScenarios', command);
  if (!changed) return;
  resetTransientScenarioUi();
  cursorFrame.value = 0;
  timelineScroll.value?.scrollTo({ left: 0, top: 0 });
}

function resetTransientScenarioUi(): void {
  groupInsertPrompt.value = null;
  skillGraphEditorTarget.value = null;
  // 丢弃旧方案的拖动预览，不能让取消回调把旧草稿写回已切换的方案。
  discardItemMove();
  interactionSession.cancel();
  selectedTrack.value = 0;
  clearTimelineSelection();
  cursorFrame.value = 30;
  cursorGuide.value = null;
  hoveredCastId.value = null;
  alignmentGuide.value = null;
  contextMenuTarget.value = null;
  markerContextTarget.value = null;
  cancelLibraryPlacement();
  hitDetailTarget.value = null;
  enemyDamageDetailSequence.value = null;
  buffDetailTarget.value = null;
  passiveUiDetailSegment.value = null;
  passiveUiDetailTitle.value = '';
  showDamageAnalysis.value = false;
  showExportDialog.value = false;
  showSmallImageExport.value = false;
  operatorDialogTrack.value = null;
  weaponDialogTrack.value = null;
  gearDialogTarget.value = null;
  panelDialogTrack.value = null;
  showOperatorBuildDialog.value = false;
  showWeaponBuildDialog.value = false;
  showGearBuildDialog.value = false;
  showLoadoutBuildDialog.value = false;
  resetDialogVisible.value = false;
}

function renameScenario(name: string): void {
  projectSession.commit('renameScenario', project => renameActiveScenario(project, name));
}

function selectScenario(scenarioId: string): void {
  projectSession.commit('switchScenario', project => switchProjectScenario(project, scenarioId));
}

function locateInheritanceBoundary(): void {
  const boundary = scenario.value.inheritance?.frame;
  const viewport = timelineScroll.value;
  if (boundary === undefined || viewport === null) return;
  // 继承边界替代准备区分界，位于轨道头右侧；历史仍保留，向左滚动即可查看。
  viewport.scrollLeft = scenario.value.editor.prepExpanded
    ? Math.max(0, timelineFramePx(boundary - 10 * PROJECT_FPS))
    : 0;
  updateTimelineViewportMetrics();
}

function openInheritanceInfo(event: MouseEvent): void {
  if (!scenario.value.inheritance) return;
  openExistingMarkerContextMenu(
    event,
    'simulationStart',
    'simulationStart',
    scenario.value.inheritance.frame,
    selectedTrack.value,
    `${t('inheritance.boundary')} · ${formatTimelineFrame(scenario.value.inheritance.frame)}`,
  );
}

function openInheritedSource(): void {
  const source = scenario.value.inheritance?.sourceScenarioId;
  markerContextTarget.value = null;
  if (source !== undefined && projectScenarios.value.some(item => item.id === source))
    selectScenario(source);
}

// 视图属于当前编辑会话，不进入方案文档、撤销历史或浏览器存档。
const scenarioViewports = new Map<
  string,
  { zoom: number; scrollLeft: number; scrollTop: number }
>();
let restoringScenarioViewport = false;
watch(
  [() => scenario.value.id, () => scenario.value.inheritance?.frame, timelineScroll],
  async ([id, boundary, viewport], previous, onCleanup) => {
    const [previousId, previousBoundary, previousViewport] = previous;
    // pre 阶段读取旧 DOM，避免新方案较短而导致浏览器先裁掉旧滚动位置。
    if (previousId && previousViewport && !restoringScenarioViewport) {
      scenarioViewports.set(previousId, {
        zoom: timelineZoomPercent.value,
        scrollLeft: previousViewport.scrollLeft,
        scrollTop: previousViewport.scrollTop,
      });
    }
    const saved = scenarioViewports.get(id);
    const boundaryChanged = id === previousId && boundary !== previousBoundary;
    restoringScenarioViewport = true;
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });
    setTimelineZoomPercent(saved?.zoom ?? 100);
    await nextTick();
    if (cancelled) return;
    if (viewport) {
      viewport.scrollLeft = saved?.scrollLeft ?? 0;
      viewport.scrollTop = saved?.scrollTop ?? 0;
      if (!saved || boundaryChanged) locateInheritanceBoundary();
      updateTimelineViewportMetrics();
    }
    restoringScenarioViewport = false;
  },
  { immediate: true, flush: 'pre' },
);

function addScenario(): void {
  const project = projectSession.snapshot.project;
  if (project.scenarios.length >= MAX_PROJECT_SCENARIOS) {
    ElMessage.warning(t('timeline.scenario.limit', { max: MAX_PROJECT_SCENARIOS }));
    return;
  }
  projectSession.commit('addScenario', current =>
    addProjectScenario(
      current,
      t('timeline.scenario.defaultName', { index: current.scenarios.length + 1 }),
    ),
  );
}

const documentBoundaryLines = computed(() => {
  const lines = [];
  for (const {
    ref: { kind, id },
    key,
    frame,
    multiple,
  } of timelineItems.value.values()) {
    if (kind !== 'simulationStart' && kind !== 'simulationEnd' && kind !== 'cycleBoundary')
      continue;
    if (frame === undefined || (kind === 'simulationStart' && scenario.value.inheritance)) continue;
    lines.push({ kind, id, key, frame, multiple, label: t(`timeline.markerLabels.${kind}`) });
  }
  return lines;
});
const workbench = ref<InstanceType<typeof TimelineWorkbenchShell>>();
const mobileWorkbench = ref<InstanceType<typeof MobileTimelineWorkbench>>();
const {
  source: recordingReplay,
  offset: recordingOffset,
  setStartFrame: setRecordingStartFrame,
  busy: recordingBusy,
  presses: recordingPresses,
  importRecording,
  rerun: rerunRecording,
  removeRecording,
} = useTimelineRecordingReplay({
  project: projectSession,
  scenario,
  service: simulationService,
  castFrames: () => resolvedSkillCastStartFrames.value,
  authoring: {
    repository: editorGameDataRepository,
    allocateCastId: () => ids.allocate('skillCast'),
    allocateMarkerId: kind => ids.allocate(kind),
  },
  changed: () => ElMessage.warning(t('battleInput.scenarioChanged')),
  failed: message => ElMessage.error(message),
  finished: count => ElMessage.success(t('battleInput.completed', { count })),
});

const controlNameForRecording = useRecordedControlName();
const playbackRows = computed<PlaybackRow[]>(() => {
  const recording = recordingReplay.value?.recording;
  if (!recording) {
    const mode = keycapMode.value;
    return rulerOperations.value
      .map(operation => ({
        id: operation.id,
        frame: operation.frame,
        label: timelineOperationKeycapLabel(operation.kind, operation.trackIndex, mode),
        device: t(`battleInput.deviceNames.${mode}`),
        durationSeconds:
          (operation.kind === 'ultimate'
            ? Math.floor(skillInputTiming.skillPressingUltimateTime * PROJECT_FPS) + 1
            : 1) / PROJECT_FPS,
      }))
      .sort((a, b) => a.frame - b.frame);
  }
  return (recordingPresses.value ?? []).map(press => {
    const pad = press.deviceKind === 'gamepad' && /^pad(\d+)$/.exec(press.device);
    const device = pad
      ? t('battleInput.padName', { slot: pad[1] })
      : recording.devices.filter(d => d.kind === press.deviceKind).length > 1
        ? press.device
        : t(`battleInput.deviceNames.${press.deviceKind}`);
    return {
      id: press.id,
      frame: recordedPressFrame(press.startUs, recordingOffset.value),
      label: controlNameForRecording(press),
      code: press.code,
      device,
      durationSeconds: (press.endUs - press.startUs) / 1e6,
      detail: t('battleInput.keycapTiming', {
        device,
        control: press.code,
        start: (press.startUs / 1e6).toFixed(3),
        end: (press.endUs / 1e6).toFixed(3),
      }),
    };
  });
});
const recordedHints = computed(() => {
  if (!recordingReplay.value) return;
  const context = document.createElement('canvas').getContext('2d')!;
  context.font = '700 9px Consolas, Monaco, monospace';
  const widths = new Map<string, number>();
  return playbackRows.value.map(press => {
    const hold = press.durationSeconds > 0.25;
    const name = press.label;
    const label = hold ? `${name} (Hold)` : name;
    let textWidth = widths.get(label);
    if (textWidth === undefined) {
      textWidth = Math.ceil(context.measureText(label).width) + 10;
      widths.set(label, textWidth);
    }
    return {
      id: press.id,
      kind: 'recorded' as const,
      frame: press.frame,
      durationFrames: press.durationSeconds * PROJECT_FPS,
      label,
      hold,
      textWidth,
      perfect: false,
    };
  });
});
const pressFlash = ref<{ id: string; sequence: number }>();
let flashSequence = 0;
let flashTimer: ReturnType<typeof setTimeout>;
function flashRecordedPress(id: string) {
  clearTimeout(flashTimer);
  pressFlash.value = { id, sequence: ++flashSequence };
  flashTimer = setTimeout(() => {
    pressFlash.value = undefined;
  }, 3450);
}
watch(
  () => recordingReplay.value?.recording,
  () => {
    pressFlash.value = undefined;
  },
);
onScopeDispose(() => clearTimeout(flashTimer));
const recordingPanelProps = computed(() => ({
  imported: !!recordingReplay.value,
  rows: playbackRows.value,
  offsetFrames: recordingOffset.value,
  busy: recordingBusy.value,
}));

async function importBattleInputRecording(
  recording: BattleInputRecording,
  buttonPresses: readonly RecordedButtonPress[],
): Promise<void> {
  if (await importRecording(recording, buttonPresses)) {
    await nextTick();
    workbench.value?.showRight('recordingReplay');
    mobileWorkbench.value?.openRecordingReplay();
  }
}

const replayContextFrame = computed(() => {
  if (!recordingReplay.value || recordingBusy.value) return;
  const target = markerContextTarget.value;
  if (target && !target.existing && target.frame >= 0) return target.frame;
});
function replayFromContext(): void {
  const frame = replayContextFrame.value;
  closeTrackPlacementMenu();
  if (frame === undefined) return;
  workbench.value?.showRight('recordingReplay');
  void rerunRecording(frame);
}

function duplicateScenario(): void {
  const project = projectSession.snapshot.project;
  if (project.scenarios.length >= MAX_PROJECT_SCENARIOS) {
    ElMessage.warning(t('timeline.scenario.limit', { max: MAX_PROJECT_SCENARIOS }));
    return;
  }
  const changed = projectSession.commit('duplicateScenario', current =>
    duplicateActiveScenario(current, t('timeline.scenario.copySuffix')),
  );
  if (!changed) return;
  ElMessage.success(t('timeline.scenario.duplicated'));
}

async function removeScenario(): Promise<void> {
  try {
    await serviceModalBoundary.run(() =>
      ElMessageBox.confirm(
        t('timeline.scenario.deleteConfirm'),
        t('timeline.scenario.deleteTitle'),
        {
          confirmButtonText: t('common.delete'),
          cancelButtonText: t('common.cancel'),
          type: 'warning',
        },
      ),
    );
  } catch {
    return;
  }
  const changed = projectSession.commit('deleteScenario', deleteActiveScenario);
  if (!changed) return;
  ElMessage.success(t('timeline.scenario.deleted'));
}

function restoreEditorHistory(direction: 'undo' | 'redo'): boolean {
  const restored = direction === 'undo' ? scenarioSession.undo() : scenarioSession.redo();
  if (!restored) return false;
  clearTimelineSelection();
  contextMenuTarget.value = null;
  // 历史项可能只改变定义库而保持活动场景引用不变，不能只依赖场景 watcher。
  refreshSimulationAfterDefinitionChange();
  return true;
}

function openCastContextMenu(event: MouseEvent, trackIndex: TrackIndex, skillCastId: string): void {
  selectItem('skill', skillCastId, false, true);
  markerContextTarget.value = null;
  contextMenuTarget.value = { x: event.clientX, y: event.clientY, trackIndex, skillCastId };
}

function offerJoinContinuousGroup(
  point: { clientX: number; clientY: number },
  _trackIndex: TrackIndex,
  castIds: readonly string[],
): void {
  groupInsertPrompt.value = null;
  if (castIds.length !== 1) return;
  const skillCastId = castIds[0]!;
  const insertBeforeCastId = findSkillCastGroupInsertion(
    scenario.value,
    skillCastId,
    resolvedSkillCastStartFrames.value,
    isHistoricalSkillInput,
  );
  if (insertBeforeCastId === undefined) return;
  applyActionSelection(selectTimelineAction(actionSelection.value, skillCastId, false));
  contextMenuTarget.value = null;
  groupInsertPrompt.value = {
    x: point.clientX,
    y: point.clientY,
    skillCastId,
    insertBeforeCastId,
  };
}

function joinDroppedSkillToGroup(): void {
  const target = groupInsertPrompt.value;
  if (!target) return;
  commitScenario('insertSkillCastIntoGroup', current =>
    insertSkillCastIntoGroup(current, target.skillCastId, target.insertBeforeCastId),
  );
  groupInsertPrompt.value = null;
}

function toggleContextCastField(field: 'locked' | 'disabled'): void {
  const target = contextMenuTarget.value;
  if (target === null || !onlySkillsSelected.value) return;
  const cast = scenario.value.tracks[target.trackIndex]?.skillCasts.find(
    candidate => candidate.id === target.skillCastId,
  );
  if (cast === undefined) return;
  const value = !(cast.presentation?.[field] ?? false);
  const command = field === 'locked' ? setSkillCastLocked : setSkillCastDisabled;
  const items = selectedItems.value;
  commitScenario('setSkillCastPresentation', current =>
    items.reduce((next, item) => command(next, item.trackIndex!, item.ref.id, value), current),
  );
  contextMenuTarget.value = null;
}

function deleteContextCast(): void {
  deleteSelectedActions();
  contextMenuTarget.value = null;
}

function copyContextSelection(): void {
  copySelectedActions();
  contextMenuTarget.value = null;
}

const compactSelection = computed(() =>
  resolveCompactSkillSelection(scenario.value, actionSelection.value.selectedIds),
);
const continuousGroupSelection = computed(() =>
  resolveSkillCastGroupSelection(
    scenario.value,
    actionSelection.value.selectedIds,
    displayedSkillCastStartFrames.value,
  ),
);
const selectionIncludesContinuousGroup = computed(() =>
  skillCastGroupsByTrack.value.some(groups =>
    groups.some(group => group.casts.some(cast => actionSelection.value.selectedIds.has(cast.id))),
  ),
);

function createSelectedSkillCastGroup(): void {
  if (!onlySkillsSelected.value) return;
  const selection = continuousGroupSelection.value;
  if (!selection.ok || selection.alreadyGrouped) return;
  const starts = displayedSkillCastStartFrames.value;
  commitScenario('createSkillCastGroup', current =>
    createSkillCastGroup(current, selection.castIds, starts),
  );
  contextMenuTarget.value = null;
}

function dissolveSelectedSkillCastGroups(): void {
  if (!onlySkillsSelected.value) return;
  const starts = displayedSkillCastStartFrames.value;
  const selectedIds = actionSelection.value.selectedIds;
  commitScenario('dissolveSkillCastGroups', current =>
    dissolveSkillCastGroups(current, selectedIds, starts),
  );
  contextMenuTarget.value = null;
}

function selectSkillCastGroup(castIds: readonly string[]): void {
  applyActionSelection({ selectedIds: new Set(castIds), primaryId: castIds[0] ?? null });
}

function skillCastGroupEndFrame(castIds: readonly string[]): number {
  return Math.max(
    ...castIds.map(id => {
      const start = displayedSkillCastStartFrames.value.get(id)!;
      return Math.max(start, visibleSkillEndFrames.value.get(id) ?? start);
    }),
  );
}

async function compactSelectedSkills(): Promise<void> {
  if (!onlySkillsSelected.value) return;
  const selection = compactSelection.value;
  contextMenuTarget.value = null;
  if (!selection.ok) return;
  const original = scenario.value;
  const widths = new Map(
    viewModel.value.tracks.flatMap(track =>
      track.skillCasts.map(
        cast => [cast.id, castActualDurationFrame(cast.id, cast.durationFrames)] as const,
      ),
    ),
  );
  const result = await skillPlacementTransaction.resolve(
    { scenario: original, skillCastIds: selection.castIds },
    'compact',
  );
  if (result === null) return;
  const compacted = result.incomplete
    ? compactSkillSelectionByWidths(original, selection.castIds, widths, result.plannedStartFrames)
    : result.scenario;
  if (result.incomplete) {
    ElMessage.warning(t('timeline.compactSelection.incomplete'));
  }
  if ('error' in result)
    ElMessage.error(
      result.error instanceof Error ? result.error.message : t('timeline.chainPlacementFailed'),
    );
  const originalFrames = new Map(
    original.tracks.flatMap(track =>
      (track?.skillCasts ?? []).map(cast => [cast.id, cast.placement.startFrame] as const),
    ),
  );
  if (
    !compacted.tracks.some(track =>
      track?.skillCasts.some(cast => originalFrames.get(cast.id) !== cast.placement.startFrame),
    )
  )
    return;
  commitScenario('compactSelectedSkills', () => compacted);
}

function pasteClipboardAtTimelinePosition(frame?: number): boolean {
  const clipboard = timelineClipboard.value;
  if (clipboard === null) return false;
  const minimumFrame = minimumEditableInputFrame.value;
  const pasteFrame =
    timelinePointerClientX.value === null
      ? snapTimelineFrame(
          cursorFrame.value,
          snapFrames.value,
          scenario.value.battle.durationFrames,
          minimumFrame,
        )
      : pointerMarkerFrame(timelinePointerClientX.value, 0, minimumFrame);
  const result = pasteTimelineActions(scenario.value, clipboard, frame ?? pasteFrame, ids);
  if (result.unmatchedTracks) {
    ElMessage.warning(t('timeline.hitMarks.pasteMismatch'));
    return true;
  }
  if (!result.itemRefs.length) return false;
  const pastedItems = collectTimelineItems(result.scenario);
  const pastePlan = planTimelineItemMove(
    pastedItems,
    new Set(result.itemRefs.map(timelineItemKey)),
  );
  const pasteDelta = pastePlan === null ? 0 : resolveHideUiMoveDelta(pastePlan, 0);
  if (pasteDelta === null) return false;
  const pastedScenario =
    pastePlan === null
      ? result.scenario
      : moveTimelineItems(result.scenario, pastePlan, pasteDelta).scenario;
  if (!commitScenario('pasteTimelineItems', () => pastedScenario)) return false;
  if (result.skippedHitOverrides)
    ElMessage.warning(t('timeline.hitMarks.pasteSkipped', { count: result.skippedHitOverrides }));
  const keys = result.itemRefs.map(timelineItemKey);
  applyItemSelection({ selectedIds: new Set(keys), primaryId: keys.at(-1) ?? null });
  return true;
}

function cutSelectedActions(): boolean {
  const items = selectedItems.value;
  if (!items.length) return false;
  if (items.some(item => item.blocked)) {
    ElMessage.warning(t('timelineGrid.action.locked'));
    return true;
  }
  const clipboard = copyTimelineItems(scenario.value, items, displayedSkillCastStartFrames.value);
  if (!clipboard) return false;
  // 删除提交成功后才替换剪贴板，失败时保留原选区和上一次复制内容。
  if (!commitScenario('removeTimelineItems', current => removeTimelineItems(current, items)))
    return false;
  enemyTrackClipboard.value = null;
  timelineClipboard.value = clipboard;
  clearTimelineSelection();
  return true;
}

function cutContextSelection(): void {
  cutSelectedActions();
  contextMenuTarget.value = null;
  markerContextTarget.value = null;
}

function pasteContextSelection(): void {
  const frame = markerContextTarget.value?.frame;
  pasteClipboardAtTimelinePosition(frame);
  markerContextTarget.value = null;
}

function copySelectedActions(): boolean {
  enemyTrackClipboard.value = null;
  timelineClipboard.value = copyTimelineItems(
    scenario.value,
    selectedItems.value,
    displayedSkillCastStartFrames.value,
  );
  return timelineClipboard.value !== null;
}
function deleteSelectedActions(): boolean {
  if (!selectedItems.value.length) return false;
  if (selectedItems.value.some(item => item.blocked)) {
    ElMessage.warning(t('timelineGrid.action.locked'));
    return true;
  }
  const items = selectedItems.value;
  const deleted = commitScenario('removeTimelineItems', current =>
    removeTimelineItems(current, items),
  );
  if (deleted) clearTimelineSelection();
  return deleted;
}
function nudgeSelectedActions(direction: -1 | 1): boolean {
  if (!selectedItems.value.length) return false;
  const plan = planTimelineItemMove(timelineItems.value, itemSelection.value.selectedIds);
  if (!plan) {
    ElMessage.warning(t('timelineGrid.action.locked'));
    return true;
  }
  commitScenario('moveTimelineItems', current =>
    moveEditableTimelineItems(current, plan, direction * snapFrames.value),
  );
  return true;
}

function toggleSnapPrecision(): boolean {
  snapFrames.value =
    snapFrames.value === PRECISE_TIMELINE_SNAP_FRAMES
      ? COARSE_TIMELINE_SNAP_FRAMES
      : PRECISE_TIMELINE_SNAP_FRAMES;
  return true;
}

function toggleCursorGuide(): boolean {
  showCursorGuide.value = !showCursorGuide.value;
  return true;
}

function toggleBoxSelect(): boolean {
  boxSelectEnabled.value = !boxSelectEnabled.value;
  return true;
}

function cycleOccupiedTrack(direction: -1 | 1): boolean {
  const nextTrackIndex = findAdjacentOccupiedTrack(
    scenario.value.tracks,
    selectedTrack.value,
    direction,
  );
  if (nextTrackIndex === null) {
    ElMessage.warning(t('timeline.shortcut.cycleNeedsOperator'));
    return true;
  }
  // 与 main 一致：只有一个已配置干员时，Tab 回绕到当前轨道也要重新应用选择，
  // 这样会清理技能块选择并给出明确的轨道选中反馈，而不是看起来毫无反应。
  selectTrack(nextTrackIndex);
  return true;
}

const hasTimelineContextMenu = computed(
  () =>
    contextMenuTarget.value !== null ||
    markerContextTarget.value !== null ||
    connectionContextTarget.value !== null,
);

function restoreEditorHistoryByShortcut(direction: 'undo' | 'redo'): boolean {
  const restored = restoreEditorHistory(direction);
  if (restored) {
    ElMessage.info({ message: t(`timeline.shortcut.${direction}`), duration: 800 });
  }
  return restored;
}

function copySelectedActionsByShortcut(): boolean {
  const copied = copySelectedActions();
  if (copied) ElMessage.success({ message: t('timeline.shortcut.copied'), duration: 800 });
  return copied;
}

function pasteSelectedActionsByShortcut(): boolean {
  if (timelineClipboard.value === null) return false;
  if (pasteClipboardAtTimelinePosition())
    ElMessage.success({ message: t('timeline.shortcut.pasted'), duration: 800 });
  return true;
}

function deleteSelectionByShortcut(): boolean {
  const deleted =
    selectedConnectionId.value === null
      ? deleteSelectedActions()
      : (deleteTimelineConnection(selectedConnectionId.value), true);
  if (deleted) {
    ElMessage.success({ message: t('timelineGrid.selection.deleted'), duration: 800 });
  }
  return deleted;
}

function toggleCursorGuideByShortcut(): boolean {
  toggleCursorGuide();
  ElMessage.info({
    message: t(
      showCursorGuide.value
        ? 'timeline.shortcut.cursorGuideOn'
        : 'timeline.shortcut.cursorGuideOff',
    ),
    duration: 1500,
  });
  return true;
}

function toggleBoxSelectByShortcut(): boolean {
  toggleBoxSelect();
  ElMessage.info({
    message: t(
      boxSelectEnabled.value ? 'timeline.shortcut.boxSelectOn' : 'timeline.shortcut.boxSelectOff',
    ),
    duration: 1500,
  });
  return true;
}

function toggleSnapPrecisionByShortcut(): boolean {
  toggleSnapPrecision();
  ElMessage.info({
    message: t('timeline.shortcut.snapPrecision', {
      mode: t(
        snapFrames.value === PRECISE_TIMELINE_SNAP_FRAMES
          ? 'timeline.shortcut.snapModeFrame'
          : 'timeline.shortcut.snapMode01',
      ),
    }),
    duration: 1000,
  });
  return true;
}

function toggleConnectionToolByShortcut(): boolean {
  toggleConnectionTool();
  ElMessage.info({
    message: t('timeline.shortcut.connectionTool', {
      state: t(connectionToolEnabled.value ? 'common.on' : 'common.off'),
    }),
    duration: 1000,
  });
  return true;
}

function cancelLibraryPlacementWithFeedback(): boolean {
  const cancelled = cancelLibraryPlacement();
  if (cancelled) {
    ElMessage.info({ message: t('timeline.shortcut.placeCancelled'), duration: 800 });
  }
  return cancelled;
}

useInteractionBarrier(interactionSession, () => hasTimelineContextMenu.value);

useKeyboardShortcutScope({
  id: 'timeline-library-placement',
  region: workbenchInputRegion,
  priority: 1100,
  active: () => libraryPlacement.value !== null,
  handle: event => {
    if (event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return false;
    return cancelLibraryPlacementWithFeedback();
  },
});

useKeyboardShortcutScope({
  id: 'timeline-overlay',
  region: workbenchInputRegion,
  priority: 100,
  active: () => hasTimelineContextMenu.value,
  handle: () => false,
  blockLowerScopes: true,
});

useKeyboardShortcutScope({
  id: 'timeline-editor',
  region: workbenchInputRegion,
  priority: 10,
  active: () => !hasTimelineContextMenu.value,
  handleClipboard: event => {
    if (isKeyboardShortcutIsolationTarget(event.target)) return false;
    if (event.type === 'copy') return copySelectedActionsByShortcut();
    if (event.type === 'cut') return cutSelectedActions();
    if (event.type !== 'paste') return false;
    return pasteSelectedActionsByShortcut();
  },
  handle: event => {
    if (isKeyboardShortcutIsolationTarget(event.target)) return false;
    return handleTimelineEditorShortcut(event, {
      undo: () => restoreEditorHistoryByShortcut('undo'),
      redo: () => restoreEditorHistoryByShortcut('redo'),
      copy: copySelectedActionsByShortcut,
      cut: cutSelectedActions,
      selectAll: () => selectItemRange('all'),
      selectTrackItems: () => selectItemRange('track'),
      paste: pasteSelectedActionsByShortcut,
      delete: deleteSelectionByShortcut,
      nudgeLeft: () => nudgeSelectedActions(-1),
      nudgeRight: () => nudgeSelectedActions(1),
      toggleSnapPrecision: toggleSnapPrecisionByShortcut,
      toggleCursorGuide: toggleCursorGuideByShortcut,
      toggleBoxSelect: toggleBoxSelectByShortcut,
      toggleConnectionTool: toggleConnectionToolByShortcut,
      cycleTrack: cycleOccupiedTrack,
      selectTrack: selectTrackByShortcut,
      placeSkill: placeSkillByShortcut,
      cancelPlacement: cancelLibraryPlacementWithFeedback,
    });
  },
});

function moveTrack(trackIndex: TrackIndex, direction: -1 | 1): void {
  const targetIndex = (trackIndex + direction) as TrackIndex;
  if (targetIndex < 0 || targetIndex > 3) return;
  swapTrackOrder(trackIndex, targetIndex);
}

function setTrackInitialUltimateEnergy(trackIndex: TrackIndex, value: number): void {
  const maximum = viewModel.value.tracks[trackIndex]?.maxUltimateEnergy ?? null;
  if (maximum === null) return;
  commitScenario('updateTrackInitialUltimateEnergy', current =>
    updateTrackInitialUltimateEnergy(current, trackIndex, value, maximum),
  );
}

function cycleInitialUltimateEnergyPreset(): void {
  if (configurationReadOnly.value) return;
  const modes = ['empty', 'full', 'custom'] as const;
  const currentIndex = modes.indexOf(initialUltimateEnergyPresetMode.value);
  const mode = modes[(currentIndex + 1) % modes.length]!;
  commitScenario('applyInitialUltimateEnergyPreset', current =>
    applyInitialUltimateEnergyPreset(current, mode, maximumUltimateEnergyByTrack.value),
  );
}

function setUnifiedTrackInitialUltimateEnergy(value: number): void {
  if (configurationReadOnly.value) return;
  commitScenario('setUnifiedInitialUltimateEnergy', current =>
    setUnifiedInitialUltimateEnergy(current, value, maximumUltimateEnergyByTrack.value),
  );
}

function setBattleResourceRule(field: EditableBattleResourceRule, value: number): void {
  commitScenario('updateBattleResourceRule', current =>
    updateBattleResourceRule(current, field, value),
  );
}

function updateGlobalConfig(config: Parameters<typeof setGlobalConfig>[1]): void {
  commitScenario('setGlobalConfig', current => setGlobalConfig(current, config));
}

function setGlobalModifiers(modifiers: Parameters<typeof setScenarioBuffAttributes>[1]): void {
  commitScenario('setScenarioBuffAttributes', current =>
    setScenarioBuffAttributes(current, modifiers),
  );
}

const selectedContingencyContractTagIds = computed(() =>
  scenario.value.mechanics.selections.flatMap(selection => {
    if (
      !selection.enabled ||
      !selection.mechanicId.startsWith(CONTINGENCY_CONTRACT_MECHANIC_PREFIX)
    ) {
      return [];
    }
    const tagId = Number(selection.mechanicId.slice(CONTINGENCY_CONTRACT_MECHANIC_PREFIX.length));
    return Number.isInteger(tagId) ? [tagId] : [];
  }),
);

function setSelectedContingencyContractTagIds(
  tagIds: readonly number[],
  resetParameterTagIds: readonly number[] = [],
): void {
  commitScenario('setContingencyContractTags', current => ({
    ...current,
    mechanics: {
      selections: [
        ...current.mechanics.selections.filter(
          selection => !selection.mechanicId.startsWith(CONTINGENCY_CONTRACT_MECHANIC_PREFIX),
        ),
        ...current.mechanics.selections
          .filter(selection =>
            selection.mechanicId.startsWith(CONTINGENCY_CONTRACT_MECHANIC_PREFIX),
          )
          .map(selection => ({
            ...selection,
            ...(resetParameterTagIds.some(
              tagId => selection.mechanicId === contingencyContractMechanicId(tagId),
            )
              ? { parameters: {} }
              : {}),
            enabled: tagIds.some(
              tagId => selection.mechanicId === contingencyContractMechanicId(tagId),
            ),
          })),
        ...tagIds
          .filter(
            tagId =>
              !current.mechanics.selections.some(
                selection => selection.mechanicId === contingencyContractMechanicId(tagId),
              ),
          )
          .map(tagId => ({
            id: `mechanic:contingency-contract:${tagId}`,
            mechanicId: contingencyContractMechanicId(tagId),
            enabled: true,
            parameters: {},
          })),
      ],
    },
  }));
}

function clearContractInitialVariables(tagId: number): void {
  if (configurationReadOnly.value) return;
  const keys = new Set(contractInitialVariables(tagId).map(field => field.key));
  commitScenario('clearContractInitialVariables', current => ({
    ...current,
    mechanics: {
      ...current.mechanics,
      selections: current.mechanics.selections.map(selection =>
        selection.mechanicId !== contingencyContractMechanicId(tagId)
          ? selection
          : {
              ...selection,
              parameters: Object.fromEntries(
                Object.entries(selection.parameters).filter(([key]) => !keys.has(key)),
              ),
            },
      ),
    },
  }));
}

function setContractInitialVariable(tagId: number, key: string, value: number): void {
  if (configurationReadOnly.value) return;
  const field = contractInitialVariables(tagId).find(field => field.key === key);
  if (!field) return;
  commitScenario('setContractInitialVariable', current => ({
    ...current,
    mechanics: {
      ...current.mechanics,
      selections: (current.mechanics.selections.some(
        selection => selection.mechanicId === contingencyContractMechanicId(tagId),
      )
        ? current.mechanics.selections
        : [
            ...current.mechanics.selections,
            {
              id: `mechanic:contingency-contract:${tagId}`,
              mechanicId: contingencyContractMechanicId(tagId),
              enabled: false,
              parameters: {},
            },
          ]
      ).map(selection => {
        if (selection.mechanicId !== contingencyContractMechanicId(tagId)) return selection;
        const parameters = { ...selection.parameters, [key]: value };
        resolveContractInitialVariables(tagId, parameters);
        if (value === field.defaultValue) delete parameters[key];
        return { ...selection, parameters };
      }),
    },
  }));
}

function setContextCastColor(color: string | null): void {
  if (contextMenuTarget.value === null || !onlySkillsSelected.value) return;
  const items = selectedItems.value;
  commitScenario('setSkillCastColor', current =>
    items.reduce(
      (next, item) => setSkillCastColor(next, item.trackIndex!, item.ref.id, color),
      current,
    ),
  );
  contextMenuTarget.value = null;
}

function setSelectedCastInitialBlackboard(value: Readonly<Record<string, number>>): void {
  const selected = selectedCastModel.value;
  if (selected === null) return;
  commitScenario('setSkillCastInitialBlackboard', current =>
    setSkillCastInitialBlackboard(current, selected.trackIndex, selected.cast.id, value),
  );
}

function setSelectedCastRandomSeed(seed: number | null): void {
  const selected = selectedCastModel.value;
  if (selected === null) return;
  commitScenario('setSkillCastRandomSeed', current =>
    setSkillCastRandomSeed(current, selected.trackIndex, selected.cast.id, seed),
  );
}

function rollSelectedCastRandomSeed(): void {
  setSelectedCastRandomSeed(globalThis.crypto.getRandomValues(new Uint32Array(1))[0]!);
}

function setScenarioRandomMode(mode: 'expected' | 'sampled'): void {
  commitScenario('setScenarioRandomMode', current => ({
    ...current,
    battle: {
      ...current.battle,
      random: { mode, globalSeed: current.battle.random?.globalSeed ?? 0 },
    },
  }));
}

const comboSkillPriorityOperators = computed(() => {
  const tracks = viewModel.value.tracks;
  const saved = scenario.value.battle.comboSkillPriority?.operatorOrder ?? [];
  const occupied = tracks.filter(track => track.operatorInstanceId !== null);
  const ordered = [
    ...saved.flatMap(id => occupied.filter(track => track.operatorInstanceId === id)),
    ...occupied.filter(track => !saved.includes(track.operatorInstanceId!)),
    ...tracks.filter(track => track.operatorInstanceId === null),
  ];
  return ordered.map(track => ({
    id: track.operatorInstanceId,
    name: operatorName(track.operatorSlug),
    avatar:
      track.operatorAssetSlug === null ? null : getOperatorAvatarPath(track.operatorAssetSlug),
  }));
});

function enemyOverviewIcon(enemy: EnemyDocument): string | undefined {
  const id = getEnemySourceDefinitionId(enemy.source);
  return id === null ? undefined : resolveImage(editorGameDataRepository.getEnemy(id)?.icon);
}
const enemyOverviewRows = computed(() =>
  levelEnemies(scenario.value.level).map(instance => ({
    id: instance.id,
    customName: instance.name,
    name:
      instance.name ||
      (instance.enemy.source.kind === 'custom'
        ? t('resourceMonitor.enemy.custom')
        : enemyName(instance.enemy.source.enemyId.replaceAll('_', '-'))),
    icon: enemyOverviewIcon(instance.enemy),
    lifecycle: instance.enemy.lifecycle,
  })),
);
function updateEnemyLifecycle(id: string, lifecycle: EnemyLifecycleDocument): void {
  commitScenario('updateEnemyLifecycle', current => ({
    ...current,
    level: mapLevelEnemies(current.level, item =>
      item.id === id ? { ...item, enemy: { ...item.enemy, lifecycle } } : item,
    ),
  }));
}
function renameEnemyInstance(id: string, name: string): void {
  commitScenario('renameEnemy', current => ({
    ...current,
    level: mapLevelEnemies(current.level, item =>
      item.id === id
        ? { id: item.id, enemy: item.enemy, ...(name.trim() && { name: name.trim() }) }
        : item,
    ),
  }));
}
function removeEnemyInstance(id: string): void {
  commitScenario('removeEnemy', current => removeScenarioEnemy(current, id));
  monitoredEnemyId.value = firstScenarioEnemy(scenario.value).id;
}
function reorderEnemyInstance(id: string, beforeId?: string): void {
  commitScenario('reorderEnemies', current => {
    if (current.level.kind !== 'multiEnemies') return current;
    const item = current.level.enemies.find(enemy => enemy.id === id);
    if (!item || id === beforeId) return current;
    const enemies = current.level.enemies.filter(enemy => enemy.id !== id);
    const index =
      beforeId === undefined ? enemies.length : enemies.findIndex(enemy => enemy.id === beforeId);
    if (index < 0) return current;
    enemies.splice(index, 0, item);
    return { ...current, level: { kind: 'multiEnemies', enemies } };
  });
}
function setEnemyTarget(targetId: string, frame: number, id?: string): void {
  commitScenario('setEnemyTarget', current => ({
    ...current,
    markers: [
      ...current.markers.filter(
        m => m.kind !== 'enemyTargetSwitch' || (m.id !== id && m.frame !== frame),
      ),
      {
        kind: 'enemyTargetSwitch',
        id: id ?? ids.allocate('enemyTarget'),
        frame,
        enemyId: targetId,
      },
    ],
  }));
}
function removeEnemyTarget(id: string): void {
  commitScenario('removeEnemyTarget', current => ({
    ...current,
    markers: current.markers.filter(m => m.kind !== 'enemyTargetSwitch' || m.id !== id),
  }));
}
function applyStageEnemies(entries: StageEnemySelection[]): void {
  if (configurationReadOnly.value) return;
  selectStageEnemies(entries, () => ids.allocate('enemy'));
  monitoredEnemyId.value = firstScenarioEnemy(scenario.value).id;
  enemyDetailOpen.value = false;
}
function copyEnemyInstance(id: string): void {
  const enemy = levelEnemies(scenario.value.level).find(enemy => enemy.id === id);
  if (!enemy) return;
  enemyTrackClipboard.value = copyEnemyTrack(
    toRaw(enemy),
    toRaw(enemyTargetInputs(scenario.value)),
  );
  timelineClipboard.value = null;
  ElMessage.success({ message: t('timeline.shortcut.copied'), duration: 800 });
}
function pasteEnemyInstance(beforeId?: string): void {
  if (!enemyTrackClipboard.value) return;
  const copied = instantiateEnemyTrack(enemyTrackClipboard.value, ids);
  commitScenario('pasteEnemy', current => {
    const enemies = [...levelEnemies(current.level)];
    const index =
      beforeId === undefined ? enemies.length : enemies.findIndex(enemy => enemy.id === beforeId);
    if (index < 0) return current;
    enemies.splice(index, 0, copied.enemy);
    return {
      ...current,
      level: { kind: 'multiEnemies', enemies },
      markers: [
        ...current.markers,
        ...copied.switches.map(({ id, frame, targetId }) => ({
          kind: 'enemyTargetSwitch' as const,
          id,
          frame,
          enemyId: targetId,
        })),
      ],
    };
  });
  monitoredEnemyId.value = copied.enemy.id;
  ElMessage.success({ message: t('timeline.shortcut.pasted'), duration: 800 });
}

function addEnemyInstance(): void {
  const id = ids.allocate('enemy');
  const enemy = structuredClone(toRaw(firstScenarioEnemy(scenario.value).enemy));
  delete enemy.lifecycle;
  commitScenario('addEnemy', current => ({
    ...current,
    level: {
      kind: 'multiEnemies',
      enemies: [...levelEnemies(current.level), { id, enemy }],
    },
  }));
  monitoredEnemyId.value = id;
}

function toggleEnemyAutomaticDeath(): void {
  commitScenario('toggleEnemyAutomaticDeath', current => ({
    ...current,
    battle: { ...current.battle, enemyAutomaticDeath: !current.battle.enemyAutomaticDeath },
  }));
}

function toggleComboSkillPriority(): void {
  commitScenario('toggleComboSkillPriority', current => ({
    ...current,
    battle: {
      ...current.battle,
      comboSkillPriority: {
        enabled: !current.battle.comboSkillPriority?.enabled,
        operatorOrder:
          current.battle.comboSkillPriority?.operatorOrder ??
          current.tracks.flatMap(track => (track ? [track.id] : [])),
      },
    },
  }));
}

function setComboSkillPriorityOrder(operatorOrder: string[]): void {
  commitScenario('setComboSkillPriorityOrder', current => ({
    ...current,
    battle: { ...current.battle, comboSkillPriority: { enabled: true, operatorOrder } },
  }));
}

function toggleAutomaticPickup(): void {
  commitScenario('toggleAutomaticPickup', current => ({
    ...current,
    battle: { ...current.battle, automaticPickup: current.battle.automaticPickup === false },
  }));
}

function toggleAutomaticControlSwitches(): void {
  commitScenario('toggleAutomaticControlSwitches', current => ({
    ...current,
    battle: {
      ...current.battle,
      automaticControlSwitches: current.battle.automaticControlSwitches === false,
    },
  }));
}

function setGlobalRandomSeed(globalSeed: number): void {
  commitScenario('setGlobalRandomSeed', current => ({
    ...current,
    battle: {
      ...current.battle,
      random: { mode: current.battle.random?.mode ?? 'expected', globalSeed },
    },
  }));
}

function rollGlobalRandomSeed(): void {
  setGlobalRandomSeed(globalThis.crypto.getRandomValues(new Uint32Array(1))[0]!);
}

function setSelectedCastStartFrame(frame: number): void {
  const selected = selectedCastModel.value;
  if (selected !== null && selected.cast.placement.afterCastId === undefined)
    setItemFrame('skill', selected.cast.id, frame);
}

function setSelectedCastLocked(locked: boolean): void {
  const selected = selectedCastModel.value;
  if (selected === null) return;
  commitScenario('setSkillCastLocked', current =>
    setSkillCastLocked(current, selected.trackIndex, selected.cast.id, locked),
  );
}

function setSelectedCastDisabled(disabled: boolean): void {
  const selected = selectedCastModel.value;
  if (selected === null) return;
  commitScenario('setSkillCastDisabled', current =>
    setSkillCastDisabled(current, selected.trackIndex, selected.cast.id, disabled),
  );
}

function setSelectedCastColor(color: string | null): void {
  const selected = selectedCastModel.value;
  if (selected === null) return;
  commitScenario('setSkillCastColor', current =>
    setSkillCastColor(current, selected.trackIndex, selected.cast.id, color),
  );
}

function setPanelDialogVisible(visible: boolean): void {
  if (!visible) panelDialogTrack.value = null;
}

function selectMobileCast(skillCastId: string): void {
  applyActionSelection(selectTimelineAction(actionSelection.value, skillCastId, false));
}

function moveMobileCast(skillCastId: string, _trackIndex: TrackIndex, frame: number): void {
  setItemFrame('skill', skillCastId, frame);
}

function placeMobileSkill(
  entryKey: string,
  skillKey: string | undefined,
  trackIndex: TrackIndex,
  frame: number,
): void {
  if (configurationReadOnly.value) return;
  const entry = viewModel.value.tracks[trackIndex]?.skillLibrary.find(
    candidate => candidate.entryKey === entryKey,
  );
  if (entry === undefined) return;
  void placeGroup(entry.skillGroupKey, skillKey, frame, trackIndex, entry.variantKey);
}

function setMobilePrepFrames(frames: number): void {
  if (configurationReadOnly.value) return;
  commitScenario('setBattlePrepFrames', current => setBattlePrepFrames(current, frames));
}

function setMobileDurationFrames(frames: number): void {
  if (configurationReadOnly.value) return;
  commitScenario('setBattleDurationFrames', current => setBattleDurationFrames(current, frames));
}

function toggleMobilePrep(): void {
  commitScenario('setTimelinePrepExpanded', current =>
    setTimelinePrepExpanded(current, !current.editor.prepExpanded),
  );
}

function openSkillHitDetail(
  trackIndex: TrackIndex,
  castId: string,
  hitId: string,
  executionFrame?: number,
): void {
  hitDetailTarget.value = {
    trackIndex,
    castId,
    hitId,
    ...(executionFrame === undefined ? {} : { executionFrame }),
  };
}

function setMobileGuideFrame(frame: number | null): void {
  cursorGuide.value = frame === null ? null : { leftPx: 0, sampleFrame: frame };
}
</script>

<template>
  <EaDialog
    :model-value="legacyConversionConfirmation !== null"
    :title="t('timeline.legacyConversion.title')"
    align-center
    :close-on-click-modal="false"
    @update:model-value="
      value => {
        if (!value) finishLegacyConversionConfirmation(false);
      }
    "
  >
    <p>{{ t('timeline.legacyConversion.question') }}</p>
    <p>{{ t('timeline.legacyConversion.notice') }}</p>
    <template #footer>
      <div class="ea-dialog-actions ea-dialog-actions--end legacy-conversion-actions">
        <EaButton @click="downloadLegacyJson">{{
          t('timeline.legacyConversion.download')
        }}</EaButton>
        <EaButton @click="finishLegacyConversionConfirmation(false)">{{
          t('common.cancel')
        }}</EaButton>
        <EaButton
          class="legacy-conversion-confirm"
          @click="finishLegacyConversionConfirmation(true)"
        >
          {{ t('timeline.legacyConversion.confirm') }}
        </EaButton>
      </div>
    </template>
  </EaDialog>
  <TimelineResetDialog
    v-if="resetDialogVisible"
    v-model="resetDialogVisible"
    :inherited="scenario.inheritance !== undefined"
    @confirm="resetScenario"
  />
  <input
    ref="projectFileInput"
    class="project-file-input"
    type="file"
    accept="application/json,.json,image/png,.png"
    @change="handleProjectFileChange"
  />
  <MobileTimelineWorkbench
    v-if="mobileLayout"
    ref="mobileWorkbench"
    :has-recording="!!recordingReplay"
    :scenario-name="scenario.name"
    :scenarios="projectScenarios"
    :active-scenario-id="activeProjectScenarioId"
    :tracks="mobileTracks"
    :library="mobileLibrary"
    :selected-track="selectedTrack"
    :selected-cast-id="selectedCastId"
    :prep-frames="scenario.battle.prepFrames"
    :can-collapse-prep="canCollapsePrep"
    :duration-frames="scenario.battle.durationFrames"
    :prep-expanded="scenario.editor.prepExpanded"
    :minimum-editable-frame="minimumEditableInputFrame"
    :read-only="configurationReadOnly"
    :can-undo="canUndo"
    :can-redo="canRedo"
    :enemy-name="monitoredEnemyName"
    :analysis="damageAnalysis"
    :freeze-bands="timeDilationBands"
    :stagger-bands="poiseBrokenSegments"
    :operation-hints="mobileOperationHints"
    :flash="pressFlash"
    :keycap-mode="keycapMode"
    :locale="locale === 'en' ? 'en' : 'zh-CN'"
    :appearance="appearance"
    :guide-metrics="cursorGuideMetrics"
    :guide-enemy-effects="cursorEnemyEffects.effects"
    :guide-enemy-effect-overflow="cursorEnemyEffects.overflow"
    @select-scenario="selectScenario"
    @rename-scenario="renameScenario"
    @add-scenario="addScenario"
    @duplicate-scenario="duplicateScenario"
    @delete-scenario="removeScenario"
    @undo="restoreEditorHistory('undo')"
    @redo="restoreEditorHistory('redo')"
    @open-project="requestOpenProject"
    @receive-project="requestReceiveProject"
    @export-project="openFileExport()"
    @reset-project="resetDialogVisible = true"
    @select-track="selectTrack"
    @swap-tracks="swapTrackOrder"
    @open-operator="openOperatorDialog"
    @open-weapon="openWeaponDialog"
    @open-gear="openGearDialog"
    @open-operator-build="showOperatorBuildDialog = true"
    @open-weapon-build="showWeaponBuildDialog = true"
    @open-gear-build="showGearBuildDialog = true"
    @open-stats="openPanelDialog"
    @select-cast="selectMobileCast"
    @move-cast="moveMobileCast"
    @place-skill="placeMobileSkill"
    @delete-cast="deleteSelectedActions"
    @toggle-cast-disabled="setSelectedCastDisabled(!selectedCastModel?.cast.presentation?.disabled)"
    @set-prep-frames="setMobilePrepFrames"
    @set-duration-frames="setMobileDurationFrames"
    @toggle-prep="toggleMobilePrep"
    @hit-detail="openSkillHitDetail"
    @guide-frame="setMobileGuideFrame"
    @replay-from="rerunRecording"
    @set-locale="selectTimelineLocale"
    @set-appearance="setAppearance"
    @set-keycap-mode="keycapMode = $event"
  >
    <template #recording-replay="{ locate }">
      <TimelineRecordingReplayPanel
        v-bind="recordingPanelProps"
        @offset="setRecordingStartFrame"
        @infer="rerunRecording"
        @remove="removeRecording"
        @import-file="file => openProjectFile(file, true)"
        @locate="
          (frame, id) => {
            locate(frame);
            flashRecordedPress(id);
          }
        "
      />
    </template>
    <template #enemy>
      <EnemySettingsPanel
        :multi-enemy-enabled="multiEnemyEnabled"
        :selected-enemy-index="monitoredEnemyIndex"
        :selected-enemy-name="monitoredEnemyName"
        @select-stage="applyStageEnemies"
        :read-only="configurationReadOnly"
        :enemy="monitoredEnemy"
        :build-attributes="buildAttributes.enemies.get(monitoredEnemyId)"
        :definition="selectedEnemyDefinition"
        :enemies="enemies"
        :fps="PROJECT_FPS"
        :name-of="enemyName"
        :labels="{
          all: t('common.all'),
          close: t('common.close'),
          confirm: t('common.confirm'),
          custom: t('resourceMonitor.enemy.custom'),
          customDescription: t('resourceMonitor.enemy.customDesc'),
          unknown: t('resourceMonitor.enemy.unknown'),
          clickToChange: t('resourceMonitor.enemy.clickToChange'),
          selectTitle: t('resourceMonitor.enemy.dialogTitle'),
          searchPlaceholder: t('resourceMonitor.enemy.searchPlaceholder'),
          level: t('resourceMonitor.enemy.level'),
          empty: t('resourceMonitor.enemy.empty'),
          editStats: t('resourceMonitor.enemy.editStats'),
          editStatsTitle: t('resourceMonitor.enemy.editStatsTitle'),
          enemyHp: t('resourceMonitor.labels.enemyHp'),
          defense: t('statDetail.defense'),
          finisherMultiplier: `${t('skillType.execution')}${t('hitDetail.multipliers')}`,
          maximumStagger: t('resourceMonitor.labels.maxStagger'),
          staggerNodes: t('resourceMonitor.labels.staggerNodes'),
          nodeDuration: t('resourceMonitor.labels.nodeDuration'),
          brokenDuration: t('resourceMonitor.labels.breakDuration'),
          finisherRecovery: t('resourceMonitor.labels.executionRecovery'),
          superArmor: t('resourceMonitor.labels.superArmor'),
          resistances: t('resourceMonitor.labels.resistanceTitle'),
          resistance: {
            physical: t('resourceMonitor.resistance.physical'),
            heat: t('resourceMonitor.resistance.heat'),
            cryo: t('resourceMonitor.resistance.cryo'),
            electric: t('resourceMonitor.resistance.electric'),
            nature: t('resourceMonitor.resistance.nature'),
          },
          tier: {
            normal: t('enemyTier.normal'),
            advanced: t('enemyTier.advanced'),
            elite: t('enemyTier.elite'),
            boss: t('enemyTier.boss'),
            leader: t('enemyTier.leader'),
          },
        }"
        @select-definition="selectDefinitionEnemy"
        @select-custom="selectCustomEnemy"
        @save="saveEnemyValues"
      />
    </template>
  </MobileTimelineWorkbench>
  <TimelineWorkbenchShell
    v-else
    ref="workbench"
    :collapsed-monitor-section-count="collapsedMonitorSectionCount"
    @left-collapsed-change="leftPanelCollapsed = $event"
    :labels="{
      library: t('timeline.activityBar.library'),
      globalConfig: t('timeline.activityBar.globalConfig'),
      contract: t('timeline.activityBar.contract'),
      contractUnavailable: t('timeline.activityBar.contractUnavailable'),
      resourceMonitor: t('timeline.activityBar.resourceMonitor'),
      inspector: t('timeline.activityBar.inspector'),
      recordingReplay: t('battleInput.replay'),
      performance: t('timeline.performance.title'),
      battleLog: t('timeline.activityBar.battleLog'),
      collapsePanel: t('common.close'),
    }"
  >
    <template #left>
      <section class="skill-sidebar">
        <div class="library-header">
          <div class="library-header__main">
            <h3 class="operator-heading">
              <span class="operator-heading__mark"></span>
              <span class="operator-heading__main">{{
                operatorName(selectedTrackModel.operatorSlug)
              }}</span>
              <span
                v-if="selectedOperatorFormName"
                class="operator-form-badge"
                :title="selectedOperatorFormName"
                >{{ selectedOperatorFormName }}</span
              >
            </h3>
          </div>
          <div class="library-header__divider"></div>
        </div>
        <div class="skill-section">
          <div class="library-section-title">
            <strong>{{ t('actionLibrary.section.operatorSkillLibrary') }}</strong>
            <span>{{ t('actionLibrary.hints.clickOrDrag') }}</span>
          </div>
          <div class="skill-list">
            <SkillLibraryCard
              v-for="entry in selectedTrackModel.skillLibrary"
              :key="entry.entryKey"
              :name="skillLibraryCardName(entry)"
              :tooltip="skillLibraryTypeLabel(entry)"
              :type-label="skillLibraryTypeLabel(entry)"
              :duration="skillDurationSeconds(entry)"
              :icon="
                skillDisplayIcon(
                  entry.operationType,
                  selectedTrackModel.operatorSlug,
                  selectedTrack,
                  entry.skills[0]?.skillKey,
                )
              "
              :accent-color="skillAccentColor(entry.operationType, selectedTrackModel.operatorSlug)"
              :selected="libraryEntrySelected(entry)"
              :segments="skillSegments(entry)"
              @dragstart="beginSkillDrag($event, entry)"
              @dragstart-segment="beginSkillDrag($event.event, entry, $event.skillKey)"
              @select="selectLibrarySkill(entry)"
              @select-segment="selectLibrarySkill(entry, $event)"
            />
          </div>
        </div>
      </section>
    </template>

    <template #left-bottom="{ tool }">
      <EnemySettingsPanel
        :multi-enemy-enabled="multiEnemyEnabled"
        :selected-enemy-index="monitoredEnemyIndex"
        :selected-enemy-name="monitoredEnemyName"
        @select-stage="applyStageEnemies"
        :read-only="configurationReadOnly"
        v-if="tool === 'enemy'"
        :enemy="monitoredEnemy"
        :build-attributes="buildAttributes.enemies.get(monitoredEnemyId)"
        :definition="selectedEnemyDefinition"
        :enemies="enemies"
        :fps="PROJECT_FPS"
        :name-of="enemyName"
        :labels="{
          all: t('common.all'),
          close: t('common.close'),
          confirm: t('common.confirm'),
          custom: t('resourceMonitor.enemy.custom'),
          customDescription: t('resourceMonitor.enemy.customDesc'),
          unknown: t('resourceMonitor.enemy.unknown'),
          clickToChange: t('resourceMonitor.enemy.clickToChange'),
          selectTitle: t('resourceMonitor.enemy.dialogTitle'),
          searchPlaceholder: t('resourceMonitor.enemy.searchPlaceholder'),
          level: t('resourceMonitor.enemy.level'),
          empty: t('resourceMonitor.enemy.empty'),
          editStats: t('resourceMonitor.enemy.editStats'),
          editStatsTitle: t('resourceMonitor.enemy.editStatsTitle'),
          enemyHp: t('resourceMonitor.labels.enemyHp'),
          defense: t('statDetail.defense'),
          finisherMultiplier: `${t('skillType.execution')}${t('hitDetail.multipliers')}`,
          maximumStagger: t('resourceMonitor.labels.maxStagger'),
          staggerNodes: t('resourceMonitor.labels.staggerNodes'),
          nodeDuration: t('resourceMonitor.labels.nodeDuration'),
          brokenDuration: t('resourceMonitor.labels.breakDuration'),
          finisherRecovery: t('resourceMonitor.labels.executionRecovery'),
          superArmor: t('resourceMonitor.labels.superArmor'),
          resistances: t('resourceMonitor.labels.resistanceTitle'),
          resistance: {
            physical: t('resourceMonitor.resistance.physical'),
            heat: t('resourceMonitor.resistance.heat'),
            cryo: t('resourceMonitor.resistance.cryo'),
            electric: t('resourceMonitor.resistance.electric'),
            nature: t('resourceMonitor.resistance.nature'),
          },
          tier: {
            normal: t('enemyTier.normal'),
            advanced: t('enemyTier.advanced'),
            elite: t('enemyTier.elite'),
            boss: t('enemyTier.boss'),
            leader: t('enemyTier.leader'),
          },
        }"
        @select-definition="selectDefinitionEnemy"
        @select-custom="selectCustomEnemy"
        @save="saveEnemyValues"
      />
      <GlobalResourcePanel
        :read-only="configurationReadOnly"
        v-else-if="tool === 'global'"
        mode="modifiers"
        :config="scenario.globalConfig"
        @set-modifiers="setGlobalModifiers"
        @set-config="updateGlobalConfig"
      />
      <div v-else-if="tool === 'contract'" class="contract-side-panel">
        <img
          :key="contractSeason"
          :src="contractDecoUrl"
          alt=""
          aria-hidden="true"
          @error="useContractDecoFallback"
        />
        <div class="contract-side-title">{{ t('contingencyContract.title') }}</div>
        <EaSelect
          class="contract-season-select"
          size="sm"
          :model-value="contractSeason"
          :options="contractSeasonOptions"
          :aria-label="t('contingencyContract.selectSeason')"
          @update:model-value="selectContractSeason"
        />
      </div>
      <div v-else class="empty-panel">{{ t('timeline.activityBar.contractUnavailable') }}</div>
    </template>

    <template #header>
      <TimelineHeaderToolbar
        :configuration-read-only="configurationReadOnly"
        :scenario-name="scenario.name"
        :scenarios="projectScenarios"
        :active-scenario-id="activeProjectScenarioId"
        :max-scenarios="MAX_PROJECT_SCENARIOS"
        :cursor-guide-enabled="showCursorGuide"
        :box-select-enabled="boxSelectEnabled"
        :connection-tool-enabled="connectionToolEnabled"
        @toggle-box-select="toggleBoxSelect"
        @toggle-connection-tool="toggleConnectionTool"
        :buff-layout-mode="buffLayoutMode"
        :keycap-mode="keycapMode"
        @toggle-cursor-guide="toggleCursorGuide"
        @set-buff-layout="buffLayoutMode = $event"
        :view-layers="timelineViewLayers"
        :view-layer-ids="TIMELINE_VIEW_LAYER_IDS"
        :operator-effects="operatorEffectsOptions"
        :locale="locale"
        :appearance="appearance"
        :random-mode="scenario.battle.random?.mode ?? 'expected'"
        :automatic-pickup="scenario.battle.automaticPickup !== false"
        :automatic-control-switches="scenario.battle.automaticControlSwitches !== false"
        :multi-enemy-enabled="multiEnemyEnabled"
        :multi-enemy-required="multiEnemyRequired"
        :enemy-automatic-death="scenario.battle.enemyAutomaticDeath ?? false"
        :combo-skill-priority-enabled="scenario.battle.comboSkillPriority?.enabled ?? false"
        :combo-skill-priority-operators="comboSkillPriorityOperators"
        :global-random-seed="scenario.battle.random?.globalSeed ?? 0"
        :labels="{
          rename: t('timeline.scenario.renameTooltip'),
          duplicate: t('timeline.scenario.duplicateTooltip'),
          delete: t('timeline.scenario.deleteTooltip'),
          add: t('timeline.scenario.addTooltip'),
          analysis: t('timeline.analysis.button'),
          open: t('common.load'),
          export: t('common.export'),
          more: t('timeline.header.more'),
          reset: t('common.reset'),
          view: t('timeline.header.sectionViewLayers'),
          viewLayers: {
            upperEffects: t('timeline.header.viewLayers.upperEffects'),
            lowerBuffs: t('timeline.header.viewLayers.lowerBuffs'),
            gauge: t('timeline.header.viewLayers.gauge'),
            skillDecorations: t('timeline.header.viewLayers.skillDecorations'),
            skillErrors: t('timeline.header.viewLayers.skillErrors'),
            hitMarkers: t('timeline.header.viewLayers.hitMarkers'),
            comboWindows: t('timeline.header.viewLayers.comboWindows'),
            switchMarkers: t('timeline.header.viewLayers.switchMarkers'),
            effectLinks: t('timeline.header.viewLayers.effectLinks'),
            dodgeMarkers: t('timeline.header.viewLayers.dodgeMarkers'),
          },
          viewOperators: t('timeline.header.sectionViewOperators'),
          viewOperatorsEmpty: t('timeline.header.hideEffectsEmpty'),
          shortcuts: t('timeline.header.shortcutsLabel'),
          preferences: t('timeline.header.sectionPrefs'),
          scenarioSettings: t('timeline.header.sectionScenarioSettings'),
          automaticControlSwitches: t('timeline.header.automaticControlSwitches'),
          keycapMode: t('display.keycapMode'),
          keyboardKeycaps: t('display.keyboardKeycaps'),
          gamepadKeycaps: t('display.gamepadKeycaps'),
          appearance: t('common.appearance'),
          appearanceLight: t('common.appearanceLight'),
          appearanceDark: t('common.appearanceDark'),
          locales: {
            zhCN: t('locale.zhCNShort'),
            en: t('locale.enShort'),
          },
        }"
        @analysis="showDamageAnalysis = true"
        @shortcuts="showShortcutHelp = true"
        @rename="renameScenario"
        @duplicate="duplicateScenario"
        @delete="removeScenario"
        @add="addScenario"
        @select="selectScenario"
        @open="requestOpenProject"
        @receive="requestReceiveProject"
        @asset-workspace="openAssetWorkspace"
        @export="openFileExport()"
        @reset="resetDialogVisible = true"
        @toggle-view-layer="toggleTimelineViewLayer"
        @toggle-operator-effects="toggleOperatorEffectsVisibility"
        @set-locale="selectTimelineLocale"
        @set-appearance="setAppearance"
        @set-keycap-mode="keycapMode = $event"
        @set-random-mode="setScenarioRandomMode"
        @toggle-automatic-pickup="toggleAutomaticPickup"
        @toggle-automatic-control-switches="toggleAutomaticControlSwitches"
        @toggle-multi-enemy="toggleMultiEnemy"
        @toggle-enemy-automatic-death="toggleEnemyAutomaticDeath"
        @toggle-combo-skill-priority="toggleComboSkillPriority"
        @set-combo-skill-priority-order="setComboSkillPriorityOrder"
        @set-global-random-seed="setGlobalRandomSeed"
        @roll-global-random-seed="rollGlobalRandomSeed"
        @clear-selection="clearTimelineSelection"
      />
    </template>

    <div class="timeline-workspace">
      <div
        ref="timelineScroll"
        class="timeline-scroll"
        :class="{
          'is-panning': isPanning,
          'is-compact-buff-layout': buffLayoutMode === 'compact',
        }"
        @wheel="handleTimelineWheel"
        @scroll="updateTimelineViewportMetrics"
      >
        <div
          ref="timelineSurface"
          class="timeline-surface"
          :class="{
            'is-library-placing': libraryPlacement !== null,
            'is-history-collapsed': !scenario.editor.prepExpanded && hasPrepHistory,
            'is-compact-prep':
              scenario.editor.prepExpanded && hasPrepHistory && displayedPrepWidthPx < 28,
          }"
          :style="timelineSurfaceStyle"
          @mousemove="updateCursorGuide"
          @mouseleave="hideCursorGuide"
          @contextmenu.capture="cancelPlacementFromContextMenu"
        >
          <div class="corner-placeholder">
            <TimelineCornerToolbar
              :configuration-read-only="configurationReadOnly"
              :prep-frames="scenario.battle.prepFrames + (scenario.inheritance?.frame ?? 0)"
              :snap-label="snapFrames === PRECISE_TIMELINE_SNAP_FRAMES ? '1f' : '0.1s'"
              :zoom-percent="timelineZoomPercent"
              :initial-gauge-mode="initialUltimateEnergyPresetMode"
              :initial-gauge-display-value="initialUltimateEnergyDisplayValue"
              :labels="{
                initialGauge: t('timelineGrid.toolbar.initialGauge'),
                snapPrecision: t('timelineGrid.toolbar.snapPrecision'),
                zoom: 'SCALE',
                prep: t(configurationReadOnly ? 'inheritance.boundary' : 'timelineGrid.prep.title'),
                prepDuration: t('timelineGrid.prep.setDurationTitle'),
              }"
              @toggle-snap-precision="toggleSnapPrecision"
              @cycle-initial-gauge="cycleInitialUltimateEnergyPreset"
              @set-unified-initial-gauge="setUnifiedTrackInitialUltimateEnergy"
              @update-zoom-percent="updateTimelineZoomPercent"
              @set-zoom-percent="setTimelineZoomPercent"
              @set-prep-frames="setTimelinePrepFrames"
              @prep-info="openInheritanceInfo"
            />
          </div>
          <TimelineRuler
            :prep-read-only="configurationReadOnly"
            class="timeline-ruler"
            :style="{ width: `${timelineWidth}px` }"
            :prep-frames="displayedTimelinePrepFrames"
            :prep-expanded="scenario.editor.prepExpanded"
            :prep-end-frame="scenario.inheritance?.frame ?? 0"
            :duration-frames="scenario.battle.durationFrames"
            :cursor-frame="cursorFrame"
            :px-per-frame="pxPerFrame"
            :snap-frames="snapFrames"
            :operations="recordedHints ?? rulerOperations"
            :flash="pressFlash"
            :keycap-mode="keycapMode"
            :visible-left-px="effectViewportBucketPx"
            :visible-width-px="timelineViewportWidth"
            @seek="seekTimeline"
            @resize-history="beginInheritedHistoryResize"
            @set-prep-frames="setTimelinePrepFrames"
            @set-duration-frames="setTimelineDurationFrames"
          />
          <div
            v-if="hasPrepHistory && (!scenario.editor.prepExpanded || displayedPrepWidthPx >= 28)"
            class="timeline-battle-start-boundary"
            :class="{ 'is-prep-collapsed': !scenario.editor.prepExpanded }"
            :style="{
              left: `${TIMELINE_TRACK_HEADER_WIDTH + timelineFramePx(scenario.inheritance?.frame ?? 0, displayedTimelinePrepFrames)}px`,
            }"
            :title="
              t(
                configurationReadOnly
                  ? 'inheritance.boundary'
                  : 'timelineGrid.prep.setDurationTitle',
              )
            "
            @pointerdown="beginTimelinePrepResize"
            @contextmenu="openInheritanceInfo"
          ></div>
          <div
            v-if="canCollapsePrep && !scenario.editor.prepExpanded"
            class="prep-collapsed-entry"
            :style="{ left: `${TIMELINE_TRACK_HEADER_WIDTH}px` }"
          >
            <span>{{
              t(configurationReadOnly ? 'inheritance.boundary' : 'timelineGrid.prep.title')
            }}</span>
            <EaButton
              variant="ghost"
              size="sm"
              icon-only
              type="button"
              :title="t('timelineGrid.prep.expand')"
              @click.stop="setPrepExpanded(true)"
            >
              <EaChevronIcon :size="16" :stroke-width="3" />
            </EaButton>
            <span>{{ t('timelineGrid.prep.expand') }}</span>
          </div>
          <div
            v-else-if="canCollapsePrep"
            class="prep-expanded-collapse"
            :class="{ 'is-outside-prep': displayedPrepWidthPx < 18 }"
            :style="{ left: `${prepToggleLeftPx}px` }"
          >
            <EaButton
              variant="ghost"
              size="sm"
              icon-only
              type="button"
              :title="
                t(
                  configurationReadOnly
                    ? 'inheritance.collapseHistory'
                    : 'timelineGrid.prep.collapseTitle',
                )
              "
              @click.stop="setPrepExpanded(false)"
            >
              <EaChevronIcon direction="left" :size="16" :stroke-width="3" />
            </EaButton>
          </div>
          <TimelineConnectionLayer
            v-if="timelineViewLayers.effectLinks || connectionDrag !== null"
            :scenario="scenario"
            :tracks="viewModel.tracks"
            :prep-expanded="scenario.editor.prepExpanded"
            :track-header-width="TIMELINE_TRACK_HEADER_WIDTH"
            :cast-layouts="skillCastBlockLayout"
            :skill-accent-color="skillAccentColor"
            :selected-connection-id="selectedConnectionId"
            :hovered-skill-cast-id="hoveredCastId"
            :dragging-connection="connectionDrag !== null"
            :visible-track-indices="visibleEffectTrackIndices"
            :ruler-height="TIMELINE_RULER_HEIGHT"
            :track-layouts="
              viewModel.tracks.map(track =>
                trackEffectLayout(track.trackIndex, track.operatorInstanceId),
              )
            "
            :preview="connectionDrag"
            @select="selectTimelineConnection"
            @contextmenu="openConnectionContextMenu"
            @retarget="beginConnectionRetarget"
          />
          <div
            v-if="showCursorGuide && cursorGuide !== null && marqueeStyle === null"
            class="cursor-guide"
            :style="{ left: `${TIMELINE_TRACK_HEADER_WIDTH + cursorGuide.leftPx}px` }"
          >
            <div
              class="cursor-guide__info"
              :style="{ transform: `translate3d(0, ${timelineScrollTop + 4}px, 0)` }"
            >
              <TimelineCursorGuide
                :time="cursorGuideMetrics.time"
                :sp="cursorGuideMetrics.sp"
                :poise="cursorGuideMetrics.poise"
                :enemy-health="cursorGuideMetrics.enemyHealth"
                :gauges="cursorGuideMetrics.gauges"
                :enemy-effects="cursorEnemyEffects.effects"
                :enemy-effect-overflow="cursorEnemyEffects.overflow"
              />
            </div>
          </div>
          <div
            v-if="alignmentGuide !== null"
            class="alignment-guide"
            :style="{
              left: `${alignmentGuide.left}px`,
              top: `${alignmentGuide.top}px`,
              height: `${alignmentGuide.height}px`,
              color: alignmentGuide.color,
            }"
          >
            <span>{{ alignmentGuide.label }}</span>
          </div>
          <TimelineTimeDilationBands
            :bands="timeDilationBands"
            :source-cast-ids="highlightedTimeDilationSourceIds"
            :prep-frames="scenario.battle.prepFrames"
            :prep-expanded="scenario.editor.prepExpanded"
            :prep-end-frame="scenario.inheritance?.frame ?? 0"
            :px-per-frame="pxPerFrame"
            :horizontal-offset="TIMELINE_TRACK_HEADER_WIDTH"
          />
          <div
            v-if="
              !scenario.inheritance && scenario.battle.simulationRange?.startFrame !== undefined
            "
            class="simulation-range-dim simulation-range-dim--start"
            :style="{
              left: `${TIMELINE_TRACK_HEADER_WIDTH}px`,
              width: `${timelineFramePx(scenario.battle.simulationRange.startFrame)}px`,
            }"
          ></div>
          <div
            v-if="scenario.battle.simulationRange?.endFrame !== undefined"
            class="simulation-range-dim simulation-range-dim--end"
            :style="{
              left: `${TIMELINE_TRACK_HEADER_WIDTH + timelineFramePx(scenario.battle.simulationRange.endFrame)}px`,
            }"
          ></div>
          <TimelineBoundaryLine
            v-for="line in documentBoundaryLines"
            :key="line.key"
            :kind="line.kind"
            :label="line.label"
            :frame="line.frame"
            :left-px="TIMELINE_TRACK_HEADER_WIDTH + timelineFramePx(line.frame)"
            :viewport-end-px="timelineScrollLeft + timelineViewportWidth"
            :selected="isItemSelected(line.kind, line.id)"
            :data-timeline-single-item="line.multiple ? undefined : ''"
            :data-timeline-item-key="line.multiple ? line.key : undefined"
            @click.stop="handleItemSelection($event, line.kind, line.id)"
            @pointerdown="beginItemMove($event, line.key)"
            @contextmenu="
              openExistingMarkerContextMenu(
                $event,
                line.kind,
                line.id,
                line.frame,
                selectedTrack,
                line.label,
              )
            "
          />
          <div
            v-for="marker in markersOfKind(scenario, 'comboCooldownControl')"
            :key="timelineItemKey(marker)"
            class="timeline-marker team-event-marker"
            :class="{
              'is-ready': interactionMarkerLabel(marker) === 'ready',
              selected: isItemSelected(marker.kind, marker.id),
            }"
            :title="interactionMarkerTitle(marker)"
            :style="{
              left: `${TIMELINE_TRACK_HEADER_WIDTH + timelineFramePx(marker.frame)}px`,
            }"
            :data-timeline-item-key="timelineItemKey({ kind: marker.kind, id: marker.id })"
            @click.stop="handleItemSelection($event, marker.kind, marker.id)"
            @pointerdown="
              beginItemMove($event, timelineItemKey({ kind: marker.kind, id: marker.id }))
            "
            @contextmenu="
              openExistingMarkerContextMenu(
                $event,
                marker.kind,
                marker.id,
                marker.frame,
                selectedTrack,
                interactionMarkerTitle(marker),
              )
            "
          >
            <span>{{ formatTimelineFrame(marker.frame) }}</span>
            <b>{{ t(`timeline.markerLabels.${interactionMarkerLabel(marker)}Short`) }}</b>
          </div>

          <div class="track-stack">
            <div
              v-for="track in viewModel.tracks"
              :key="track.trackIndex"
              class="track-row"
              :class="{ selected: isTrackIdentitySelected(track.trackIndex) }"
              :style="{
                height: `${trackEffectLayout(track.trackIndex, track.operatorInstanceId).height}px`,
              }"
            >
              <TimelineTrackHeader
                :read-only="configurationReadOnly"
                class="track-identity"
                :track="track"
                :name="operatorName(track.operatorSlug)"
                :form-name="operatorFormNamesByTrack[track.trackIndex] ?? null"
                :selected="isTrackIdentitySelected(track.trackIndex)"
                :reorder-source="
                  dragPayload?.kind === 'trackOrder' && dragPayload.trackIndex === track.trackIndex
                "
                :reorder-target="
                  trackOrderDropTarget === track.trackIndex &&
                  !(
                    dragPayload?.kind === 'trackOrder' &&
                    dragPayload.trackIndex === track.trackIndex
                  )
                "
                :can-move-up="track.trackIndex > 0"
                :can-move-down="track.trackIndex < 3"
                :stat-details-available="panelResolution.panels.has(track.trackIndex)"
                :stat-details-error="panelResolution.error"
                :weapon-icon="
                  resolveImage(loadoutModels[track.trackIndex]?.weapon?.definition.icon) ?? null
                "
                :gear-icons="{
                  armor:
                    resolveImage(loadoutModels[track.trackIndex]?.gears.armor?.definition.icon) ??
                    null,
                  gloves:
                    resolveImage(loadoutModels[track.trackIndex]?.gears.gloves?.definition.icon) ??
                    null,
                  accessory1:
                    resolveImage(
                      loadoutModels[track.trackIndex]?.gears.accessory1?.definition.icon,
                    ) ?? null,
                  accessory2:
                    resolveImage(
                      loadoutModels[track.trackIndex]?.gears.accessory2?.definition.icon,
                    ) ?? null,
                }"
                :active-gear-set-label="activeGearSetLabelsByTrack[track.trackIndex] ?? ''"
                :labels="{
                  operator: t('timelineGrid.track.changeOperatorTooltip', {
                    key: primaryModifier().label,
                  }),
                  weapon: t('timelineGrid.track.selectWeaponTooltip'),
                  armor: t('timelineGrid.equipmentSlot.armor'),
                  gloves: t('timelineGrid.equipmentSlot.gloves'),
                  accessory1: t('timelineGrid.equipmentSlot.accessory1'),
                  accessory2: t('timelineGrid.equipmentSlot.accessory2'),
                }"
                @select="selectTrack(track.trackIndex)"
                @operator="openTrackOperator(track.trackIndex, $event)"
                @move-up="moveTrack(track.trackIndex, -1)"
                @move-down="moveTrack(track.trackIndex, 1)"
                @reorder-drag-start="beginTrackOrderDrag($event, track.trackIndex)"
                @reorder-drag-end="finishTrackOrderDrag"
                @reorder-drag-enter="
                  trackOrderDropTarget =
                    dragPayload?.kind === 'trackOrder' ? track.trackIndex : null
                "
                @reorder-drag-leave="
                  trackOrderDropTarget =
                    trackOrderDropTarget === track.trackIndex ? null : trackOrderDropTarget
                "
                @reorder-drop="dropTrackOrder($event, track.trackIndex)"
                @stats="openPanelDialog(track.trackIndex)"
                @presets="openOperatorPresets(track.trackIndex)"
                @adjust="openLoadoutBuildDialog(track.trackIndex)"
                @weapon="openWeaponDialog(track.trackIndex)"
                @gear="openGearDialog(track.trackIndex, $event)"
                @update-initial-ultimate-energy="
                  setTrackInitialUltimateEnergy(track.trackIndex, $event)
                "
              />
              <div
                :ref="element => registerTrackDropRegion(track.trackIndex, element)"
                class="track-lane"
                :data-track-index="track.trackIndex"
                :style="{
                  width: `${timelineWidth}px`,
                  height: `${trackEffectLayout(track.trackIndex, track.operatorInstanceId).height}px`,
                  '--timeline-action-top': `${trackEffectLayout(track.trackIndex, track.operatorInstanceId).actionTop}px`,
                  '--timeline-action-guide-top': `${trackEffectLayout(track.trackIndex, track.operatorInstanceId).actionTop - 2}px`,
                }"
                @pointerdown.capture="captureLibraryPlacementPointerDown"
                @pointerdown="handleTimelineLanePointerDown"
                @pointerup.capture="placePendingLibrarySkill($event, track.trackIndex)"
                @click="handleTimelineLaneClick"
                @contextmenu="openMarkerContextMenu($event, track.trackIndex)"
                @dragover.prevent
                @drop.prevent="dropTrackOrder($event, track.trackIndex)"
              >
                <template
                  v-if="
                    timelineViewLayers.skillDecorations &&
                    isOperatorEffectsVisible(track.trackIndex)
                  "
                >
                  <div
                    v-for="band in controlledComboCooldownBands.filter(
                      item => item.operatorId === track.operatorInstanceId,
                    )"
                    :key="`${band.skillId}:${band.startFrame}`"
                    class="controlled-combo-cooldown-bar"
                    :style="{
                      left: `${timelineFramePx(band.startFrame)}px`,
                      width: `${timelineFrameSpanPx(band.startFrame, band.endFrame - band.startFrame)}px`,
                    }"
                  >
                    <span>{{ formatTimelineFrame(band.endFrame - band.startFrame) }}</span
                    ><i></i>
                  </div>
                </template>
                <TimelineTrackGauge
                  v-if="timelineViewLayers.gauge && isOperatorEffectsVisible(track.trackIndex)"
                  :curve="gaugeCurveFor(track.trackIndex)"
                  :color="gaugeColorFor(track.trackIndex)"
                  :prep-frames="scenario.battle.prepFrames"
                  :prep-expanded="scenario.editor.prepExpanded"
                  :prep-end-frame="scenario.inheritance?.frame ?? 0"
                  :duration-frames="scenario.battle.durationFrames"
                  :px-per-frame="pxPerFrame"
                />
                <TimelineBuffBands
                  v-if="
                    timelineViewLayers.upperEffects && isOperatorEffectsVisible(track.trackIndex)
                  "
                  :segments="buffSegmentsForTarget(track.operatorInstanceId, 'upper')"
                  :visible-left-px="renderAllTimelineEffects ? undefined : visibleEffectLeftPx"
                  :visible-right-px="renderAllTimelineEffects ? undefined : visibleEffectRightPx"
                  :source-name="buffSourceName"
                  :display-name="buffDisplayName"
                  :operator-buff-name-keys="operatorBuffDisplayNameKeys"
                  :icon="buffIcon"
                  :prep-frames="scenario.battle.prepFrames"
                  :prep-expanded="scenario.editor.prepExpanded"
                  :prep-end-frame="scenario.inheritance?.frame ?? 0"
                  :px-per-frame="pxPerFrame"
                  placement="upper"
                  :action-top="
                    trackEffectLayout(track.trackIndex, track.operatorInstanceId).actionTop
                  "
                  @open-detail="openBuffDetail"
                />
                <TimelineOperatorSkillOutcomes
                  v-if="
                    timelineViewLayers.upperEffects && isOperatorEffectsVisible(track.trackIndex)
                  "
                  :outcomes="skillOutcomesForTarget(track.operatorInstanceId)"
                  :frame-px="timelineFramePx"
                  :action-top="
                    trackEffectLayout(track.trackIndex, track.operatorInstanceId).actionTop
                  "
                  :lane="skillOutcomeLane(track.operatorInstanceId)"
                />
                <TimelineOperatorPassiveUiBands
                  v-if="
                    timelineViewLayers.upperEffects && isOperatorEffectsVisible(track.trackIndex)
                  "
                  :segments="operatorPassiveUiSegmentsForTarget(track.operatorInstanceId)"
                  :visible-left-px="renderAllTimelineEffects ? undefined : visibleEffectLeftPx"
                  :visible-right-px="renderAllTimelineEffects ? undefined : visibleEffectRightPx"
                  :prep-frames="scenario.battle.prepFrames"
                  :prep-expanded="scenario.editor.prepExpanded"
                  :prep-end-frame="scenario.inheritance?.frame ?? 0"
                  :px-per-frame="pxPerFrame"
                  :action-top="
                    trackEffectLayout(track.trackIndex, track.operatorInstanceId).actionTop
                  "
                  :operator-name="operatorName(track.operatorSlug)"
                  @open-detail="openOperatorPassiveUiDetail"
                  :hits="entityStatusHits"
                  @hit-click="
                    hit =>
                      (hitDetailTarget = {
                        trackIndex: track.trackIndex,
                        castId: hit.castId,
                        hitId: hit.hitId,
                        executionFrame: hit.frame,
                      })
                  "
                />
                <TimelineBuffBands
                  v-if="timelineViewLayers.lowerBuffs && isOperatorEffectsVisible(track.trackIndex)"
                  :segments="buffSegmentsForTarget(track.operatorInstanceId, 'lower')"
                  :visible-left-px="renderAllTimelineEffects ? undefined : visibleEffectLeftPx"
                  :visible-right-px="renderAllTimelineEffects ? undefined : visibleEffectRightPx"
                  :source-name="buffSourceName"
                  :display-name="buffDisplayName"
                  :operator-buff-name-keys="operatorBuffDisplayNameKeys"
                  :icon="buffIcon"
                  :prep-frames="scenario.battle.prepFrames"
                  :prep-expanded="scenario.editor.prepExpanded"
                  :prep-end-frame="scenario.inheritance?.frame ?? 0"
                  :px-per-frame="pxPerFrame"
                  placement="lower"
                  :action-top="
                    trackEffectLayout(track.trackIndex, track.operatorInstanceId).actionTop
                  "
                  @open-detail="openBuffDetail"
                />
                <TimelineComboWindowBands
                  v-if="
                    timelineViewLayers.comboWindows && isOperatorEffectsVisible(track.trackIndex)
                  "
                  :segments="comboWindowSegmentsFor(track.operatorInstanceId)"
                  :prep-frames="scenario.battle.prepFrames"
                  :prep-expanded="scenario.editor.prepExpanded"
                  :prep-end-frame="scenario.inheritance?.frame ?? 0"
                  :px-per-frame="pxPerFrame"
                  :action-top="
                    trackEffectLayout(track.trackIndex, track.operatorInstanceId).actionTop
                  "
                  :label="t('timeline.header.viewLayers.comboWindows')"
                  :locked-label="t('timeline.header.viewLayers.comboWindowsLocked')"
                  :perfect-label="t('effects.name.perfectTiming')"
                />
                <div
                  v-if="hasPrepHistory"
                  class="prep-zone"
                  :style="{
                    width: `${timelineFramePx(scenario.inheritance?.frame ?? 0, displayedTimelinePrepFrames)}px`,
                  }"
                ></div>
                <div
                  v-if="hasPrepHistory"
                  class="battle-start-line"
                  :style="{
                    left: `${timelineFramePx(scenario.inheritance?.frame ?? 0, displayedTimelinePrepFrames)}px`,
                  }"
                ></div>
                <EaButton
                  v-for="use in markersByTrack[track.trackIndex]!.consumableUse"
                  :key="use.id"
                  type="button"
                  variant="ghost"
                  icon-only
                  class="timeline-marker framed-action-marker consumable-use-marker"
                  :class="{
                    dragging: itemDragging('consumableUse', use.id),
                    selected: isItemSelected('consumableUse', use.id),
                  }"
                  :pressed="isItemSelected('consumableUse', use.id)"
                  :data-timeline-item-key="timelineItemKey({ kind: 'consumableUse', id: use.id })"
                  :style="{
                    left: `${timelineFramePx(use.frame)}px`,
                  }"
                  :title="getConsumableGameName(use.consumableId)"
                  @pointerdown="
                    beginItemMove($event, timelineItemKey({ kind: 'consumableUse', id: use.id }))
                  "
                  @click.stop="handleItemSelection($event, 'consumableUse', use.id)"
                  @contextmenu="
                    openExistingConsumableContextMenu(
                      $event,
                      track.trackIndex,
                      use.id,
                      use.frame,
                      getConsumableGameName(use.consumableId),
                    )
                  "
                >
                  <img
                    :src="resolveImage(gameDataRepository.getConsumable(use.consumableId)?.icon)"
                    alt=""
                    aria-hidden="true"
                  />
                  <i class="framed-action-marker__pointer" aria-hidden="true"></i>
                </EaButton>
                <TimelineControlSwitchMarker
                  v-if="
                    timelineViewLayers.switchMarkers && isOperatorEffectsVisible(track.trackIndex)
                  "
                  v-for="marker in markersByTrack[track.trackIndex]!.controlSwitch"
                  :key="marker.id"
                  :data-timeline-item-key="
                    timelineItemKey({ kind: 'controlSwitch', id: marker.id })
                  "
                  :selected="isItemSelected('controlSwitch', marker.id)"
                  :dragging="itemDragging('controlSwitch', marker.id)"
                  :warning="!!controlSwitchWarning(track.trackIndex, marker.frame, 'manual')"
                  :title="controlSwitchWarning(track.trackIndex, marker.frame, 'manual')"
                  :left="timelineFramePx(marker.frame)"
                  :avatar="
                    track.operatorSlug
                      ? getOperatorAvatarPath(track.operatorAssetSlug ?? track.operatorSlug)
                      : undefined
                  "
                  :time-label="formatTimelineFrame(marker.frame)"
                  @pointerdown="
                    beginItemMove($event, timelineItemKey({ kind: 'controlSwitch', id: marker.id }))
                  "
                  @click.stop="handleItemSelection($event, 'controlSwitch', marker.id)"
                  @contextmenu="
                    openExistingMarkerContextMenu(
                      $event,
                      'controlSwitch',
                      marker.id,
                      marker.frame,
                      track.trackIndex,
                      t('timeline.markerLabels.controlSwitch'),
                    )
                  "
                />
                <TimelineControlSwitchMarker
                  v-if="
                    timelineViewLayers.switchMarkers && isOperatorEffectsVisible(track.trackIndex)
                  "
                  v-for="marker in projectedControlSwitches.filter(
                    item => item.trackIndex === track.trackIndex,
                  )"
                  :key="marker.id"
                  projected
                  :warning="!!controlSwitchWarning(track.trackIndex, marker.frame, marker.kind)"
                  :left="timelineFramePx(marker.frame)"
                  :avatar="
                    track.operatorSlug
                      ? getOperatorAvatarPath(track.operatorAssetSlug ?? track.operatorSlug)
                      : undefined
                  "
                  :time-label="formatTimelineFrame(marker.frame)"
                  :title="
                    [
                      t(
                        marker.kind === 'skill'
                          ? 'timeline.markerLabels.skillControlSwitch'
                          : 'timeline.header.automaticControlSwitchesHelp',
                      ),
                      controlSwitchWarning(track.trackIndex, marker.frame, marker.kind),
                    ]
                      .filter(Boolean)
                      .join('\n')
                  "
                  :label="
                    t(
                      marker.kind === 'skill'
                        ? 'timeline.markerLabels.skillControlSwitch'
                        : 'timeline.markerLabels.automaticControlSwitch',
                    )
                  "
                />
                <div
                  v-for="marker in markersByTrack[track.trackIndex]!.interactions"
                  :key="timelineItemKey(marker)"
                  class="timeline-marker framed-action-marker"
                  :class="{
                    'pickup-marker': marker.kind === 'pickup',
                    'receive-hit-marker': marker.kind === 'operatorHit',
                    selected: isItemSelected(marker.kind, marker.id),
                  }"
                  :style="{ left: `${timelineFramePx(marker.frame)}px` }"
                  :title="
                    pickupWarnings.has(marker.id)
                      ? t('timeline.markerInspector.pickupMissed')
                      : interactionMarkerTitle(marker)
                  "
                  :data-timeline-item-key="timelineItemKey({ kind: marker.kind, id: marker.id })"
                  @pointerdown="
                    beginItemMove($event, timelineItemKey({ kind: marker.kind, id: marker.id }))
                  "
                  @click.stop="handleItemSelection($event, marker.kind, marker.id)"
                  @contextmenu="
                    openExistingMarkerContextMenu(
                      $event,
                      marker.kind,
                      marker.id,
                      marker.frame,
                      track.trackIndex,
                      interactionMarkerTitle(marker),
                    )
                  "
                >
                  <TimelinePickupIcon
                    v-if="marker.kind === 'pickup'"
                    :icon="
                      track.operatorSlug
                        ? pickupGroupIcon(track.operatorSlug, marker.group)
                        : undefined
                    "
                  />
                  <TimelineReceiveHitIcon v-else-if="marker.kind === 'operatorHit'" />
                  <span v-else>{{
                    t(`timeline.markerLabels.${interactionMarkerLabel(marker)}Short`)
                  }}</span>
                  <i
                    v-if="marker.kind === 'pickup' || marker.kind === 'operatorHit'"
                    class="framed-action-marker__pointer"
                    aria-hidden="true"
                  ></i>
                  <span v-if="pickupWarnings.has(marker.id)" class="dodge-marker__warning">!</span>
                </div>
                <div
                  v-if="timelineViewLayers.dodgeMarkers"
                  v-for="marker in markersByTrack[track.trackIndex]!.dodge"
                  :key="marker.id"
                  class="timeline-marker framed-action-marker"
                  :data-timeline-item-key="timelineItemKey({ kind: 'dodge', id: marker.id })"
                  :class="{
                    'dodge-marker--perfect': marker.mode.kind === 'perfectDodge',
                    'dodge-marker--warning': dodgeMarkerWarningIds.has(marker.id),
                    selected: isItemSelected('dodge', marker.id),
                    dragging: itemDragging('dodge', marker.id),
                  }"
                  :style="{
                    left: `${timelineFramePx(marker.frame)}px`,
                  }"
                  :title="
                    dodgeMarkerDiagnosticsById.get(marker.id)?.join('\n') ||
                    t(`timeline.markerLabels.${marker.mode.kind}`)
                  "
                  @pointerdown="
                    beginItemMove($event, timelineItemKey({ kind: 'dodge', id: marker.id }))
                  "
                  @click.stop="handleItemSelection($event, 'dodge', marker.id)"
                  @contextmenu="
                    openExistingMarkerContextMenu(
                      $event,
                      'dodge',
                      marker.id,
                      marker.frame,
                      track.trackIndex,
                      t(`timeline.markerLabels.${marker.mode.kind}`),
                    )
                  "
                >
                  <TimelineDodgeIcon class="dodge-marker__icon" :kind="marker.mode.kind" />
                  <span v-if="dodgeMarkerWarningIds.has(marker.id)" class="dodge-marker__warning">{{
                    dodgeMarkerResults.get(marker.id)?.status === 'warning' ? '!' : '?'
                  }}</span>
                  <span
                    v-if="
                      selectedMarker?.kind === 'dodge' &&
                      selectedMarker.id === marker.id &&
                      marker.mode.kind === 'perfectDodge' &&
                      marker.mode.successDelayFrames > 0
                    "
                    class="dodge-marker__success-point"
                    :style="{
                      left: `calc(50% + ${timelineFramePx(marker.frame + marker.mode.successDelayFrames) - timelineFramePx(marker.frame)}px)`,
                    }"
                    aria-hidden="true"
                  ></span>
                  <i class="framed-action-marker__pointer"></i>
                </div>
                <TimelineSkillCastGroupMarker
                  v-for="group in skillCastGroupsByTrack[track.trackIndex]"
                  :key="group.anchor.id"
                  :left="timelineFramePx(displayedSkillCastStartFrames.get(group.anchor.id)!)"
                  :width="
                    timelineFrameSpanPx(
                      displayedSkillCastStartFrames.get(group.anchor.id)!,
                      skillCastGroupEndFrame(group.casts.map(cast => cast.id)) -
                        displayedSkillCastStartFrames.get(group.anchor.id)!,
                    )
                  "
                  :label="t('timeline.continuousGroup.label', { count: group.casts.length })"
                  :selected="group.casts.every(cast => actionSelection.selectedIds.has(cast.id))"
                  @select="selectSkillCastGroup(group.casts.map(cast => cast.id))"
                />
                <TimelineActionBlock
                  v-for="cast in track.skillCasts"
                  :key="cast.id"
                  :action-id="cast.id"
                  :visible-left-px="renderAllTimelineEffects ? undefined : visibleEffectLeftPx"
                  :visible-right-px="renderAllTimelineEffects ? undefined : visibleEffectRightPx"
                  :label="timelineCastLabel(cast, track)"
                  :operation-type="cast.operationType"
                  :left="skillCastBlockLayout.get(cast.id)!.left"
                  :width="skillCastBlockLayout.get(cast.id)!.width"
                  :stack-order="skillCastBlockLayout.get(cast.id)!.stackOrder"
                  :duration-pending="castActualDurationPending(cast.id, cast.durationFrames)"
                  :selected="actionSelection.selectedIds.has(cast.id)"
                  :perfect="perfectComboCastIds.has(cast.id)"
                  :moving="itemDragging('skill', cast.id)"
                  :data-timeline-item-key="timelineItemKey({ kind: 'skill', id: cast.id })"
                  :disabled="cast.disabled"
                  :locked="cast.locked"
                  :edited="cast.edited"
                  :show-decorations="
                    timelineViewLayers.skillDecorations &&
                    isOperatorEffectsVisible(track.trackIndex)
                  "
                  :locked-text="t('actionItem.lockedTitle')"
                  :disabled-text="t('actionItem.disabledTitle')"
                  :edited-text="t('actionItem.editedTitle')"
                  :color="cast.color ?? skillAccentColor(cast.operationType, track.operatorSlug)"
                  :connection-tool-enabled="connectionToolEnabled"
                  :connection-dragging="connectionDrag !== null"
                  :connection-source-action-id="connectionDrag?.skillCastId ?? null"
                  :connection-target-valid="isConnectionTargetValid(cast.id)"
                  :warning="
                    timelineViewLayers.skillErrors &&
                    ((compatibleSkillCastReceiptIds.has(cast.id) &&
                      diagnosticsByCastId.has(cast.id)) ||
                      cast.resolutionIssue !== undefined)
                  "
                  :warning-text="castWarningTitle(cast.id, cast.resolutionIssue !== undefined)"
                  :warning-fallback-text="t('common.warning')"
                  :hits="
                    timelineViewLayers.hitMarkers && isOperatorEffectsVisible(track.trackIndex)
                      ? castHitMarkers(track.trackIndex, cast.id)
                      : []
                  "
                  :time-dilation-segments="
                    timelineViewLayers.skillDecorations &&
                    isOperatorEffectsVisible(track.trackIndex)
                      ? castTimeDilationSegments(
                          cast.id,
                          cast.startFrame,
                          castActualDurationFrame(cast.id, cast.durationFrames),
                        )
                      : []
                  "
                  :cooldown-bars="
                    timelineViewLayers.skillDecorations &&
                    isOperatorEffectsVisible(track.trackIndex)
                      ? cooldownBarsForCast(cast.id, cast.startFrame)
                      : []
                  "
                  :enhancement-bars="
                    timelineViewLayers.skillDecorations &&
                    isOperatorEffectsVisible(track.trackIndex)
                      ? enhancementBarsForCast(
                          cast.id,
                          castActualStartFrame(cast.id, cast.startFrame),
                        )
                      : []
                  "
                  :px-per-frame="pxPerFrame"
                  @select="handleActionSelection($event, cast.id)"
                  @hit-click="
                    (hitId, executionFrame) =>
                      openSkillHitDetail(track.trackIndex, cast.id, hitId, executionFrame)
                  "
                  @connection-pointer-down="
                    (event, port) => beginConnectionDrag(event, cast.id, port)
                  "
                  @move-pointer-down="beginCastMove($event, track.trackIndex, cast.id)"
                  @pointermove="updateAlignmentGuide($event, cast.id)"
                  @hover-change="setCastHovered(cast.id, $event)"
                  @contextmenu="openCastContextMenu($event, track.trackIndex, cast.id)"
                />
              </div>
              <div
                v-if="
                  buffLayoutMode === 'compact' && track.trackIndex < viewModel.tracks.length - 1
                "
                class="track-row-resizer"
                :class="{
                  'is-active': compactTrackResizeGesture?.dividerIndex === track.trackIndex,
                }"
                :aria-label="t('timelineGrid.toolbar.resizeTrack')"
                role="separator"
                aria-orientation="horizontal"
                @pointerdown="beginCompactTrackResize($event, track.trackIndex)"
                @dblclick.stop="resetCompactTrackLayout()"
              ></div>
            </div>
          </div>
        </div>
      </div>
      <div
        ref="timelineHorizontalScrollbar"
        class="timeline-horizontal-scrollbar"
        :aria-label="t('timelineGrid.toolbar.horizontalScroll')"
        :style="{ marginRight: `${timelineVerticalScrollbarWidth}px` }"
        tabindex="0"
        @scroll="updateTimelineHorizontalScroll"
      >
        <div
          class="timeline-horizontal-scrollbar__spacer"
          :style="{ width: `${timelineWidth}px` }"
        ></div>
      </div>
      <div
        ref="timelineVerticalScrollbar"
        class="timeline-vertical-scrollbar"
        :class="{
          'is-hidden': buffLayoutMode === 'compact' || timelineVerticalScrollRange === 0,
        }"
        :aria-label="t('timelineGrid.toolbar.verticalScroll')"
        tabindex="0"
        @scroll="updateTimelineVerticalScroll"
      >
        <div
          class="timeline-vertical-scrollbar__spacer"
          :style="{ height: `${timelineVerticalScrollbarHeight + timelineVerticalScrollRange}px` }"
        ></div>
      </div>
    </div>
    <div v-if="marqueeStyle" class="timeline-marquee" :style="marqueeStyle"></div>

    <template #bottom="{ tool, collapsePanel, expandAllToken }">
      <GlobalResourcePanel
        :read-only="configurationReadOnly"
        v-if="tool === 'global'"
        mode="presets"
        :config="scenario.globalConfig"
        :effects="globalEffectChoices"
        @set-modifiers="setGlobalModifiers"
        @set-config="updateGlobalConfig"
      />
      <section v-else-if="tool === 'enemy'" class="simulation-panel">
        <div v-if="simulationRun !== null" class="simulation-curves">
          <TimelineEnemyStatusSections
            :key="showingEnemyOverview ? 'overview' : 'detail'"
            :overview="showingEnemyOverview"
            @collapsed-count-change="collapsedMonitorSectionCount = $event"
            :expand-all-token="expandAllToken"
            :labels="enemyMonitorSectionLabels"
            :collapse-label="t('common.close')"
            :expand-label="t('timelineGrid.prep.expand')"
            @collapse-panel="collapsePanel"
          >
            <template #affliction="{ compact }">
              <template v-if="showingEnemyOverview">
                <TimelineEnemyOverview
                  :timeline-width="timelineWidth"
                  :duration-frames="scenario.battle.durationFrames"
                  :prep-frames="scenario.battle.prepFrames"
                  :prep-expanded="scenario.editor.prepExpanded"
                  :prep-end-frame="scenario.inheritance?.frame ?? 0"
                  :px-per-frame="pxPerFrame"
                  :px-frame="timelinePixelFrame"
                  :snap-frames="snapFrames"
                  :key="activeProjectScenarioId"
                  :selected-id="monitoredEnemyId"
                  :health-curve="monitoredHealthCurve"
                  :target-switches="enemyTargetInputs(scenario)"
                  :published-target-selection="publishedEnemyTargetSelection"
                  :published-initial-frame="-(publishedSimulation?.scenario.battle.prepFrames ?? 0)"
                  :published-end-frame="publishedSimulation?.run.frame ?? 0"
                  @reorder="reorderEnemyInstance"
                  @set-target="setEnemyTarget"
                  @remove-target="removeEnemyTarget"
                  :enemies="enemyOverviewRows"
                  :status-lanes="
                    id =>
                      Math.max(
                        enemyOverviewStatuses.get(id)?.laneCount ?? 0,
                        ...(enemyOverviewDamageHits.get(id) ?? []).map(hit => hit.row + 1),
                      )
                  "
                  :entries="publishedReceiptEntries"
                  :end-frame="
                    scenario.battle.simulationRange?.endFrame ?? scenario.battle.durationFrames
                  "
                  :frame-px="timelineFramePx"
                  :scroll-state="timelineScrollState"
                  :header-width="TIMELINE_TRACK_HEADER_WIDTH"
                  :read-only="configurationReadOnly"
                  :initial-frame="-scenario.battle.prepFrames"
                  :minimum-editable-frame="minimumEditableInputFrame"
                  :automatic-death="scenario.battle.enemyAutomaticDeath ?? false"
                  @update-lifecycle="updateEnemyLifecycle"
                  @select="monitoredEnemyId = $event"
                  @open-detail="openEnemyDetail"
                  @rename="renameEnemyInstance"
                  @remove="removeEnemyInstance"
                  @add="addEnemyInstance"
                  :can-paste="enemyTrackClipboard !== null"
                  @copy="copyEnemyInstance"
                  @paste="pasteEnemyInstance"
                >
                  <template #hits="{ id, iconSize, statusTop }">
                    <TimelineEnemyEffectMarkers
                      :markers="enemyOverviewEffects.get(id)?.markers ?? []"
                      :positions="enemyOverviewStatuses.get(id)?.markerPositions ?? []"
                      :icon-size="iconSize"
                      :top="statusTop + 2"
                      :frame-px="timelineFramePx"
                      :burst-label="t('timeline.effect.burst')"
                      @open-damage-detail="
                        hitDetailTarget = null;
                        enemyDamageDetailSequence = $event;
                      "
                    />
                    <TimelineDamageHit
                      v-for="hit in enemyOverviewDamageHits.get(id) ?? []"
                      :key="hit.group[0]!.sequence"
                      :x="timelineFramePx(hit.group[0]!.frame)"
                      :has-override="hit.group.some(hasHitOverride)"
                      :y="
                        hit.row < 0
                          ? iconSize - 2
                          : statusTop + 2 + hit.row * (iconSize + 4) + iconSize - 3
                      "
                      :title="
                        hit.group
                          .map(
                            entry =>
                              publishedEntityDisplayName(entry.targetId!) +
                              ' · ' +
                              damageSourceDescription(entry) +
                              ': ' +
                              roundHitDamage(
                                Number(entry.data?.expectedDamage ?? entry.data?.value ?? 0),
                              ),
                          )
                          .join('\n')
                      "
                      @activate="
                        hitDetailTarget = null;
                        enemyDamageDetailSequence = hit.group[0]!.sequence;
                      "
                    />
                  </template>
                  <template #states="{ id, iconSize }">
                    <TimelineBuffBands
                      :row-size="iconSize"
                      :segments="enemyOverviewStatuses.get(id)?.segments ?? []"
                      :visible-left-px="renderAllTimelineEffects ? undefined : visibleEffectLeftPx"
                      :visible-right-px="
                        renderAllTimelineEffects ? undefined : visibleEffectRightPx
                      "
                      color-surface="enemy"
                      :attachment-conversions="enemyOverviewEffects.get(id)?.attachmentConversions"
                      :hidden-icons="enemyOverviewStatuses.get(id)?.hiddenIcons"
                      :source-name="buffSourceName"
                      :display-name="buffDisplayName"
                      :operator-buff-name-keys="operatorBuffDisplayNameKeys"
                      :icon="buffIcon"
                      :prep-frames="scenario.battle.prepFrames"
                      :prep-expanded="scenario.editor.prepExpanded"
                      :prep-end-frame="scenario.inheritance?.frame ?? 0"
                      :px-per-frame="pxPerFrame"
                      placement="upper"
                      @open-detail="openBuffDetail"
                    />
                  </template>
                </TimelineEnemyOverview>
              </template>
              <template v-else>
                <TimelineEnemyEffects
                  :compact="compact"
                  :show-overview-return="multiEnemyEnabled"
                  @return-overview="enemyDetailOpen = false"
                  @open-damage-detail="
                    hitDetailTarget = null;
                    enemyDamageDetailSequence = $event;
                  "
                  :duration-frames="scenario.battle.durationFrames"
                  v-if="combatHudSnapshot !== null"
                  :viz="enemyEffectViz"
                  :entity-segments="enemyAbilityEntitySegments"
                  :entity-hits="entityStatusHits"
                  @open-entity-detail="openOperatorPassiveUiDetail"
                  @open-entity-hit="
                    hit => {
                      const trackIndex = scenario.tracks.findIndex(track =>
                        track?.skillCasts.some(cast => cast.id === hit.castId),
                      );
                      if (trackIndex >= 0)
                        hitDetailTarget = {
                          trackIndex: trackIndex as TrackIndex,
                          castId: hit.castId,
                          hitId: hit.hitId,
                          executionFrame: hit.frame,
                        };
                    }
                  "
                  :attachment-buff-ids="attachmentBuffIds"
                  :buffs="buffSegmentsForTarget(monitoredEnemyId)"
                  :source-name="buffSourceName"
                  :display-name="buffDisplayName"
                  :operator-buff-name-keys="operatorBuffDisplayNameKeys"
                  :icon="buffIcon"
                  :timeline-width="timelineWidth"
                  :visible-left-px="renderAllTimelineEffects ? undefined : effectViewportBucketPx"
                  :visible-right-px="
                    renderAllTimelineEffects ? undefined : visibleEnemyEffectRightPx
                  "
                  :prep-frames="scenario.battle.prepFrames"
                  :prep-expanded="scenario.editor.prepExpanded"
                  :prep-end-frame="scenario.inheritance?.frame ?? 0"
                  :px-per-frame="pxPerFrame"
                  :track-header-width="TIMELINE_TRACK_HEADER_WIDTH"
                  :scroll-state="timelineScrollState"
                  :snapshot-frame="enemyLastDamageFrame"
                  :hud-snapshot="combatHudSnapshot.enemy"
                  :enemy-name="monitoredEnemyName"
                  :target-name="publishedEntityDisplayName"
                  :enemy-level="monitoredEnemy.source.level"
                  :poise-knot-thresholds="
                    publishedMonitoredEnemy?.editable.stagger.knotThresholds ?? []
                  "
                  :hud-labels="enemyEffectHudLabels"
                  :labels="enemyEffectLabels"
                  @open-buff-detail="openBuffDetail"
                />
              </template>
            </template>
            <template #poise="{ compact }">
              <TimelineResourceCurves
                :compact="compact"
                :poise-broken-segments="poiseBrokenSegments"
                :poise-knot-segments="poiseKnotSegments"
                :poise-knot-thresholds="
                  publishedMonitoredEnemy?.editable.stagger.knotThresholds ?? []
                "
                :poise-broken-label="t('resourceMonitor.stagger.weak')"
                :sp-curve="simulationRun.resourceCurves.sp"
                :poise-curve="monitoredPoiseCurve"
                :visible-kinds="['poise']"
                :poise-label="
                  t(
                    compact
                      ? 'resourceMonitor.modules.staggerCompact'
                      : 'resourceMonitor.modules.stagger',
                  )
                "
                :timeline-width="timelineWidth"
                :duration-frames="scenario.battle.durationFrames"
                :cursor-frame="simulationRun.frame"
                :prep-frames="scenario.battle.prepFrames"
                :prep-expanded="scenario.editor.prepExpanded"
                :prep-end-frame="scenario.inheritance?.frame ?? 0"
                :px-per-frame="pxPerFrame"
                :track-header-width="TIMELINE_TRACK_HEADER_WIDTH"
                :scroll-state="timelineScrollState"
              />
            </template>
            <template #sp="{ compact }">
              <TimelineResourceCurves
                :compact="compact"
                :sp-curve="simulationRun.resourceCurves.sp"
                :visible-kinds="['sp']"
                :timeline-width="timelineWidth"
                :duration-frames="scenario.battle.durationFrames"
                :cursor-frame="cursorFrame"
                :sp-insufficient-label="t('resourceMonitor.sp.insufficient')"
                :prep-frames="scenario.battle.prepFrames"
                :prep-expanded="scenario.editor.prepExpanded"
                :prep-end-frame="scenario.inheritance?.frame ?? 0"
                :px-per-frame="pxPerFrame"
                :track-header-width="TIMELINE_TRACK_HEADER_WIDTH"
                :scroll-state="timelineScrollState"
                :sp-label="t('resourceMonitor.modules.sp')"
                :initial-sp="scenario.battle.resourceRules.initialSp"
                :max-sp="scenario.battle.resourceRules.maxSp"
                :max-sp-label="t('resourceMonitor.labels.maxSp')"
                :configuration-read-only="configurationReadOnly"
                :sp-recovery-per-second="scenario.battle.resourceRules.spRecoveryPerSecond"
                :initial-sp-label="t('resourceMonitor.labels.initialSp')"
                :sp-recovery-label="t('resourceMonitor.labels.spPerSecond')"
                @update-resource-rule="setBattleResourceRule"
              />
            </template>
          </TimelineEnemyStatusSections>
        </div>
        <div v-else class="simulation-panel__empty">—</div>
      </section>
      <ContingencyContractPanel
        :key="contractSeason"
        :season="contractSeason"
        :read-only="configurationReadOnly"
        v-else-if="tool === 'contract'"
        :selected-tag-ids="selectedContingencyContractTagIds"
        :selections="scenario.mechanics.selections"
        :locale="locale"
        @set-selected-tag-ids="setSelectedContingencyContractTagIds"
        @set-initial-variable="setContractInitialVariable"
        @clear-initial-variables="clearContractInitialVariables"
      />
      <div v-else class="empty-panel">{{ t('timeline.activityBar.contractUnavailable') }}</div>
    </template>
    <template #right="{ tool }">
      <TimelineRecordingReplayPanel
        v-if="tool === 'recordingReplay'"
        v-bind="recordingPanelProps"
        @offset="setRecordingStartFrame"
        @infer="rerunRecording"
        @remove="removeRecording"
        @import-file="file => openProjectFile(file, true)"
        @locate="
          (frame, id) => {
            locateBattleLogEntry(frame, null);
            flashRecordedPress(id);
          }
        "
      />
      <TimelineInteractionInspector
        v-else-if="tool === 'inspector' && selectedInteractionMarker !== null"
        :marker="selectedInteractionMarker"
        :read-only="isHistoricalInputFrame(selectedInteractionMarker.frame)"
        :maximum-frame="scenario.battle.durationFrames"
        :target-label="selectedInteractionTargetLabel"
        :title="interactionMarkerTitle(selectedInteractionMarker)"
        @set-frame="setSelectedInteractionFrame"
        @remove="removeSelectedInteraction"
      />
      <TimelineDocumentMarkerInspector
        v-else-if="tool === 'inspector' && selectedDocumentMarker !== null"
        :kind="selectedDocumentMarker.kind"
        :read-only="
          (selectedDocumentMarker.kind === 'simulationStart' && configurationReadOnly) ||
          ((selectedDocumentMarker.kind === 'controlSwitch' ||
            selectedDocumentMarker.kind === 'dodge') &&
            isHistoricalInputFrame(selectedDocumentMarker.frame))
        "
        :id="selectedDocumentMarker.id"
        :success-read-only="
          selectedDocumentMarker.kind === 'dodge' &&
          selectedDocumentMarker.mode.kind === 'perfectDodge'
            ? isHistoricalInputFrame(
                selectedDocumentMarker.frame + selectedDocumentMarker.mode.successDelayFrames,
              )
            : false
        "
        :minimum-success-delay-frames="
          Math.max(
            0,
            (scenario.inheritance?.frame ?? selectedDocumentMarker.frame) -
              selectedDocumentMarker.frame,
          )
        "
        :frame="selectedDocumentMarker.frame"
        :minimum-frame="
          selectedDocumentMarker.kind === 'controlSwitch' || selectedDocumentMarker.kind === 'dodge'
            ? -scenario.battle.prepFrames
            : 0
        "
        :maximum-frame="scenario.battle.durationFrames"
        :track-index="
          selectedDocumentMarker.kind === 'controlSwitch' || selectedDocumentMarker.kind === 'dodge'
            ? selectedDocumentMarker.trackIndex
            : undefined
        "
        :direction="
          selectedDocumentMarker.kind === 'dodge' ? selectedDocumentMarker.direction : undefined
        "
        :dodge-mode="
          selectedDocumentMarker.kind === 'dodge' ? selectedDocumentMarker.mode.kind : undefined
        "
        :success-delay-frames="
          selectedDocumentMarker.kind === 'dodge' &&
          selectedDocumentMarker.mode.kind === 'perfectDodge'
            ? selectedDocumentMarker.mode.successDelayFrames
            : undefined
        "
        :dodge-diagnostics="
          selectedDocumentMarker.kind === 'dodge'
            ? (dodgeMarkerDiagnosticsById.get(selectedDocumentMarker.id) ?? [])
            : []
        "
        :dodge-effects="selectedDodgeEffects"
        :receipt-entries="publishedReceiptEntries"
        :operator-label="publishedEntityDisplayName"
        :object-icon="publishedObjectIcon"
        :object-name="objectOwnName"
        :action-presentation="publishedActionPresentation"
        :buff-label="
          buffId =>
            resolveBuffDisplayName(
              buffId,
              { t, te },
              undefined,
              undefined,
              operatorBuffDisplayNameKeys,
            )
        "
        :skill-cast-label="axisSkillBlockLabel"
        :track-options="occupiedTrackOptions"
        @set-frame="setSelectedDocumentMarkerFrame"
        @set-track-index="
          selectedDocumentMarker.kind === 'dodge'
            ? setSelectedDodgeTrack($event)
            : setSelectedControlSwitchTrack($event)
        "
        @set-direction="setSelectedDodgeDirection"
        @set-dodge-mode="setSelectedDodgeMode"
        @set-success-delay-frames="setSelectedDodgeSuccessDelayFrames"
        @remove="removeSelectedDocumentMarker"
      />
      <TimelineActionInspector
        v-else-if="
          tool === 'inspector' && selectedLibraryEntry === null && selectedConsumableUse === null
        "
        :cast="selectedCastModel?.cast ?? null"
        :input-read-only="selectedCastId !== null && isHistoricalSkillInput(selectedCastId)"
        :label="selectedCastModel?.label ?? ''"
        :current-definition="selectedCastModel?.currentDefinition ?? null"
        :operator-definition="selectedCastModel?.operator ?? undefined"
        :actual-duration-frames="
          selectedCastId === null ? undefined : skillCastActualDurationFrames.get(selectedCastId)
        "
        :skill-level="selectedCastModel?.skillLevel ?? 1"
        :minimum-frame="-scenario.battle.prepFrames"
        :maximum-frame="scenario.battle.durationFrames"
        :connections="selectedCastConnections"
        :connection-dragging="
          connectionDrag !== null && connectionDrag.skillCastId === selectedCastId
        "
        :actual-start-frame="
          selectedCastId === null ? undefined : skillCastPlacementActualFrames.get(selectedCastId)
        "
        :grouped="selectedCastId !== null && groupedSkillCastIds.has(selectedCastId)"
        @dissolve-group="dissolveSelectedSkillCastGroups"
        @edit-graph="openSkillGraphEditor"
        @execution-trace="openExecutionTrace"
        @set-random-seed="setSelectedCastRandomSeed"
        @set-initial-blackboard="setSelectedCastInitialBlackboard"
        @roll-random-seed="rollSelectedCastRandomSeed"
        @set-start-frame="setSelectedCastStartFrame"
        @set-locked="setSelectedCastLocked"
        @set-disabled="setSelectedCastDisabled"
        @set-color="setSelectedCastColor"
        @begin-connection="beginSelectedCastConnection"
        @remove-connection="deleteTimelineConnection"
        @update-connection="updateSelectedCastConnection"
      />
      <section
        v-else-if="tool === 'inspector' && selectedConsumableUse !== null"
        class="consumable-inspector"
      >
        <TimelineInspectorHeader>{{
          getConsumableGameName(selectedConsumableUse.use.consumableId)
        }}</TimelineInspectorHeader>
        <label>
          <span>{{ t('consumable.item') }}</span>
          <EaSelect
            size="sm"
            :model-value="selectedConsumableUse.use.consumableId"
            :disabled="isHistoricalInputFrame(selectedConsumableUse.use.frame)"
            :options="
              consumables.map(item => ({ label: getConsumableGameName(item.id), value: item.id }))
            "
            @change="setSelectedConsumableId"
          />
        </label>
        <label>
          <span>{{ t('consumable.frame') }}</span>
          <EaNumberInput
            size="sm"
            controls-position="right"
            :min="-scenario.battle.prepFrames"
            :max="scenario.battle.durationFrames"
            :model-value="selectedConsumableUse.use.frame"
            :disabled="isHistoricalInputFrame(selectedConsumableUse.use.frame)"
            @change="setSelectedConsumableFrame"
          />
        </label>
        <p>
          {{ getConsumableGameDescription(selectedConsumableUse.use.consumableId) }}
        </p>
        <EaButton
          variant="ghost"
          type="button"
          :disabled="isHistoricalInputFrame(selectedConsumableUse.use.frame)"
          @click="removeSelectedConsumableUse"
        >
          {{ t('common.delete') }}
        </EaButton>
      </section>
      <TimelineLibrarySkillInspector
        v-else-if="tool === 'inspector'"
        :name="selectedLibraryInspectorModel.name"
        :operator-name="selectedLibraryInspectorModel.operatorName"
        :type-label="selectedLibraryInspectorModel.typeLabel"
        :skill-group-key="selectedLibraryInspectorModel.skillGroupKey"
        :duration-frames="selectedLibraryInspectorModel.durationFrames"
        :segments="selectedLibraryInspectorModel.segments"
      />
      <SimulationPerformanceAudit
        v-else-if="tool === 'performance'"
        :samples="simulationPerformanceSamples"
        :budget-ms="INTERACTIVE_SIMULATION_BUDGET_MS"
        :labels="{
          title: t('timeline.performance.title'),
          latest: t('timeline.performance.latest'),
          p95: t('timeline.performance.p95'),
          resumePoint: t('timeline.performance.resumePoint'),
          fullRun: t('timeline.performance.fullRun'),
          simulation: t('timeline.performance.simulation'),
          projection: t('timeline.performance.projection'),
          budget: t('timeline.performance.budget'),
          noSamples: t('timeline.performance.noSamples'),
        }"
      />
      <BattleLogPanel
        v-else-if="tool === 'battleLog'"
        :log="battleLogSnapshot"
        :event-label="battleReceiptEventLabel"
        :damage-type-label="damageElementLabel"
        :selected-cast-id="selectedCastId"
        @locate="locateBattleLogEntry"
      />
    </template>
  </TimelineWorkbenchShell>
  <TimelineConnectionContextMenu
    :visible="connectionContextTarget !== null && contextConnection !== undefined"
    :x="connectionContextTarget?.x ?? 0"
    :y="connectionContextTarget?.y ?? 0"
    :from-port="connectionPort(contextConnection?.from.port, 'right')"
    :to-port="connectionPort(contextConnection?.to.port, 'left')"
    @close="connectionContextTarget = null"
    @delete="contextConnection && deleteTimelineConnection(contextConnection.id)"
    @change-port="updateConnectionContextPort"
  />
  <TimelineGroupInsertPrompt
    v-if="groupInsertPrompt"
    :x="groupInsertPrompt.x"
    :y="groupInsertPrompt.y"
    @join="joinDroppedSkillToGroup"
    @close="groupInsertPrompt = null"
  />
  <TimelineActionContextMenu
    @cut="cutContextSelection"
    :input-read-only="[...actionSelection.selectedIds].some(isHistoricalSkillInput)"
    :delete-disabled="selectedItems.some(item => item.blocked)"
    :skill-options="onlySkillsSelected"
    :visible="contextMenuTarget !== null"
    :x="contextMenuTarget?.x ?? 0"
    :y="contextMenuTarget?.y ?? 0"
    :label="
      selectedItems.length > 1
        ? t('timelineGrid.selection.selectedCount', { count: selectedItems.length })
        : (selectedCastModel?.label ?? '')
    "
    :locked="selectedCastModel?.cast.presentation?.locked ?? false"
    :disabled="selectedCastModel?.cast.presentation?.disabled ?? false"
    :color="selectedCastModel?.cast.presentation?.color ?? null"
    :compact-visible="onlySkillsSelected && actionSelection.selectedIds.size > 1"
    :create-group-visible="
      onlySkillsSelected &&
      actionSelection.selectedIds.size > 1 &&
      !(continuousGroupSelection.ok && continuousGroupSelection.alreadyGrouped)
    "
    :create-group-disabled-reason="
      continuousGroupSelection.ok
        ? undefined
        : t(`timeline.continuousGroup.${continuousGroupSelection.reason}`)
    "
    :dissolve-group-visible="onlySkillsSelected && selectionIncludesContinuousGroup"
    :compact-disabled-reason="
      compactSelection.ok ? undefined : t(`timeline.compactSelection.${compactSelection.reason}`)
    "
    @compact="compactSelectedSkills"
    @create-group="createSelectedSkillCastGroup"
    @dissolve-group="dissolveSelectedSkillCastGroups"
    @close="contextMenuTarget = null"
    @copy="copyContextSelection"
    @delete="deleteContextCast"
    @toggle-lock="toggleContextCastField('locked')"
    @toggle-disabled="toggleContextCastField('disabled')"
    @set-color="setContextCastColor"
  />
  <TimelineMarkerContextMenu
    :can-paste="timelineClipboard !== null"
    @cut="cutContextSelection"
    @paste="pasteContextSelection"
    :cycle-boundary="
      selectedItems.length === 1 && markerContextTarget?.existing?.kind === 'cycleBoundary'
    "
    :can-copy="
      selectedItems.length > 0 &&
      selectedItems.every(item => item.ref.kind === 'skill' || item.copy)
    "
    :inheritance-boundary="
      configurationReadOnly && markerContextTarget?.existing?.kind === 'simulationStart'
    "
    :source-available="
      projectScenarios.some(item => item.id === scenario.inheritance?.sourceScenarioId)
    "
    @open-source="openInheritedSource"
    :read-only="
      markerContextTarget?.existing
        ? selectedItems.some(item => item.blocked)
        : isHistoricalInputFrame(markerContextTarget?.frame ?? 0)
    "
    :can-inherit="
      !creatingInheritedScenario &&
      projectScenarios.length < MAX_PROJECT_SCENARIOS &&
      (scenario.inheritance === undefined ||
        (markerContextTarget?.frame ?? 0) >= scenario.inheritance.frame)
    "
    :visible="markerContextTarget !== null"
    :x="markerContextTarget?.x ?? 0"
    :y="markerContextTarget?.y ?? 0"
    :has-simulation-start="scenario.battle.simulationRange?.startFrame !== undefined"
    :has-simulation-end="scenario.battle.simulationRange?.endFrame !== undefined"
    :existing-label="
      markerContextTarget?.existing
        ? selectedItems.length > 1
          ? t('timelineGrid.selection.selectedCount', { count: selectedItems.length })
          : markerContextTarget.existing.label
        : undefined
    "
    :existing-dodge-mode="
      selectedItems.length === 1 && markerContextTarget?.existing?.kind === 'dodge'
        ? dodgeInputs(scenario)?.find(marker => marker.id === markerContextTarget?.existing?.id)
            ?.mode.kind
        : undefined
    "
    :labels="{
      title: t('timeline.markerContext.title'),
      deleteMarker: t('common.delete'),
      copyMarker: t('common.copy'),
      addCycle: t('timeline.markerContext.addCycle'),
      addSimulationStart: t('timeline.markerContext.addSimulationStart'),
      removeSimulationStart: t('timeline.markerContext.removeSimulationStart'),
      addSimulationEnd: t('timeline.markerContext.addSimulationEnd'),
      removeSimulationEnd: t('timeline.markerContext.removeSimulationEnd'),
      switchToDodge: t('timeline.markerContext.switchToDodge'),
      switchToPerfectDodge: t('timeline.markerContext.switchToPerfectDodge'),
    }"
    @close="markerContextTarget = null"
    @inherit="inheritFromContext"
    @add-cycle="addMarkerFromContext('cycle')"
    @toggle-simulation-start="addMarkerFromContext('simulationStart')"
    @toggle-simulation-end="addMarkerFromContext('simulationEnd')"
    @set-dodge-mode="setDodgeMarkerModeFromContext"
    @copy-marker="copyMarkerFromContext"
    @control-combo-cooldown="
      addMarkerFromContext($event === 'ready' ? 'comboReady' : 'comboCooldown')
    "
    @delete="removeMarkerFromContext"
  >
    <template #recording-replay>
      <TimelineRecordingReplayMenuGroup
        v-if="replayContextFrame !== undefined"
        @infer="replayFromContext"
      />
    </template>
    <template #track-placement>
      <TimelineTrackMarkerPlacement v-if="trackPlacementMenu" v-bind="trackPlacementMenu" />
    </template>
  </TimelineMarkerContextMenu>
  <ConsumableSelectionDialog
    :visible="consumableDialogTarget !== null"
    :consumables="consumables"
    @close="consumableDialogTarget = null"
    @select="addConsumableFromDialog"
  />
  <OperatorSelectionDialog
    v-if="operatorDialogTrack !== null"
    :visible="operatorDialogTrack !== null"
    :operators="editorGameDataRepository.getOperators()"
    :selected-slug="viewModel.tracks[operatorDialogTrack]?.operatorSlug ?? null"
    :selected-slugs="
      viewModel.tracks.flatMap(track => (track.operatorSlug === null ? [] : [track.operatorSlug]))
    "
    @close="operatorDialogTrack = null"
    @select="selectOperator"
    @clear="clearOperator"
  />
  <WeaponSelectionDialog
    v-if="weaponDialogTrack !== null"
    :visible="weaponDialogTrack !== null"
    :weapons="selectableWeapons"
    :selected-slug="selectedWeaponSlug"
    :labels="{
      title: t('timeline.weaponDialog.title'),
      searchPlaceholder: t('timelineGrid.weaponDialog.searchPlaceholder'),
      unequip: t('common.unequip'),
      close: t('common.close'),
      empty: t('timeline.weaponDialog.empty'),
    }"
    @close="weaponDialogTrack = null"
    @select="selectWeapon"
    @clear="clearWeapon"
  />
  <GearSelectionDialog
    v-if="gearDialogTarget !== null"
    :visible="gearDialogTarget !== null"
    :gears="selectableGears"
    :selected-slug="selectedGearSlug"
    :selected-artificing-levels="selectedGearBuild?.artificingLevels ?? []"
    :active-slot-key="gearDialogTarget?.slot ?? 'armor'"
    :operator-definition="selectedLoadoutModel.operator?.definition ?? null"
    :gear-set-names="gearSetNames"
    :labels="{
      title: t('timelineGrid.equipmentDialog.title', {
        slot: t(`timelineGrid.equipmentSlot.${gearDialogTarget?.slot ?? 'armor'}`),
      }),
      searchPlaceholder: t('timelineGrid.equipmentDialog.searchPlaceholder'),
      unequip: t('common.unequip'),
      empty: t('timelineGrid.equipmentDialog.empty'),
      noSet: t('timeline.gearDialog.noSet'),
    }"
    @close="gearDialogTarget = null"
    @select="selectGear"
    @clear="clearGear"
    @change-slot="switchGearDialogSlot"
    @change-refine-tier="changeGearRefineTier"
  />
  <ExecutionTraceDialog
    :definition="executionTraceRequest!.definition"
    :presentation="executionTraceRequest!.presentation"
    :reference-choices="skillGraphReferenceChoices"
    v-if="executionTraceRequest"
    :label="executionTraceRequest.label"
    :run="executionTraceRequest.run"
    @close="executionTraceRequest = null"
  />
  <SkillGraphEditorDialog
    v-if="skillGraphEditorTarget !== null"
    :definition="skillGraphEditorTarget.definition"
    :reference-choices="skillGraphReferenceChoices"
    :custom="skillGraphEditorTarget.custom"
    :label="skillGraphEditorTarget.label"
    :presentation="skillGraphEditorTarget.presentation"
    :save-definition="saveSkillGraphDefinition"
    @close="skillGraphEditorTarget = null"
  />
  <WeaponBuildDialog
    v-if="showWeaponBuildDialog"
    :visible="showWeaponBuildDialog"
    :weapon="selectedLoadoutModel.weapon"
    @update:visible="showWeaponBuildDialog = $event"
    @change="updateWeaponBuild"
  />
  <LoadoutBuildDialog
    v-if="showLoadoutBuildDialog && !mobileLayout"
    :visible="showLoadoutBuildDialog"
    :active-tab="activeLoadoutBuildTab"
    :operator-name="operatorName(selectedTrackModel.operatorSlug)"
    :has-weapon="selectedLoadoutModel.weapon !== null"
    :has-gear="Object.values(selectedLoadoutModel.gears).some(Boolean)"
    @update:visible="showLoadoutBuildDialog = $event"
    @update:active-tab="activeLoadoutBuildTab = $event"
  >
    <template #operator>
      <OperatorBuildDialog
        embedded
        :visible="showLoadoutBuildDialog"
        :operator="selectedLoadoutModel.operator"
        :custom-definition="selectedOperatorCustomDefinition"
        :build-attributes="operatorBuildPanel?.attributes ?? null"
        @change="updateOperatorBuild"
      />
    </template>
    <template #weapon>
      <WeaponBuildDialog
        v-if="selectedLoadoutModel.weapon !== null"
        embedded
        :visible="showLoadoutBuildDialog"
        :weapon="selectedLoadoutModel.weapon"
        @change="updateWeaponBuild"
      />
    </template>
    <template #gear>
      <GearLoadoutBuildDialog
        v-if="Object.values(selectedLoadoutModel.gears).some(Boolean)"
        embedded
        :visible="showLoadoutBuildDialog"
        :gears="selectedLoadoutModel.gears"
        :gear-set-names="gearSetNames"
        :gear-set-text-slugs="gearSetTextSlugs"
        @update="updateGearBuild"
      />
    </template>
  </LoadoutBuildDialog>
  <OperatorPresetsDialog
    v-if="showOperatorPresets"
    :track="scenario.tracks[selectedTrack]"
    :game-data="editorGameDataRepository"
    :read-only="configurationReadOnly"
    :apply="applyBuildPreset"
    :suspended="presetManagerSuspended"
    @import-file="requestOpenProject"
    @export-presets="openFileExport('presets', $event)"
    @close="!presetManagerSuspended && (showOperatorPresets = false)"
  />
  <OperatorBuildDialog
    v-if="showOperatorBuildDialog"
    :visible="showOperatorBuildDialog"
    :operator="selectedLoadoutModel.operator"
    :custom-definition="selectedOperatorCustomDefinition"
    :build-attributes="operatorBuildPanel?.attributes ?? null"
    @update:visible="showOperatorBuildDialog = $event"
    @change="updateOperatorBuild"
  />
  <AssetWorkspace
    v-if="assetWorkspaceOpen && workspaceAssets.length"
    :initial-asset="assetWorkspaceReference?.assetId ?? workspaceAssets[0]!.id"
    :initial-reference="assetWorkspaceReference"
    :shared-sources="editorGameDataRepository.getCommonDefinitionSources()"
    :assets="workspaceAssets"
    :save-asset="saveWorkspaceAsset"
    @close="assetWorkspaceOpen = false"
  />
  <GearLoadoutBuildDialog
    v-if="showGearBuildDialog"
    :visible="showGearBuildDialog"
    :gears="selectedLoadoutModel.gears"
    :gear-set-names="gearSetNames"
    :gear-set-text-slugs="gearSetTextSlugs"
    @update:visible="showGearBuildDialog = $event"
    @update="updateGearBuild"
  />
  <OperatorPanelDialog
    v-if="panelDialogTrack !== null"
    :visible="panelDialogTrack !== null"
    :panel="selectedPanel"
    :build-modifiers="
      selectedPanel ? buildAttributes.operatorModifiers.get(selectedPanel.operatorId) : undefined
    "
    :build-modifier-source-name="buildModifierSourceName"
    :mechanic-selections="scenario.mechanics.selections"
    :build-attributes="
      selectedPanel ? buildAttributes.operators.get(selectedPanel.operatorId) : undefined
    "
    :operator="panelDialogOperator"
    :operator-name="panelDialogOperatorName"
    :weapons="capturePublishedEquipmentSources(editorGameDataRepository.getWeapons())"
    @update:visible="setPanelDialogVisible"
  />
  <TimelineHitDetailDialog
    :object-icon="publishedObjectIcon"
    :object-name="objectOwnName"
    :action-presentation="publishedActionPresentation"
    :operator-label="publishedEntityDisplayName"
    :receipt-entries="publishedReceiptEntries"
    :damage-zone-label="zone => t(`hitDetail.damageZones.${zone}`)"
    v-if="hitDetailTarget !== null || enemyDamageDetailSequence !== null"
    :random-mode="publishedRandomMode"
    :source-label="t('timeline.buffDetail.source')"
    :buff-label="
      item =>
        item.buffId === undefined
          ? item.sourceId
          : (buffDisplayName({
              ...item,
              targetId: item.buff?.ownerId,
              instanceId: item.buff?.instanceId,
            }) ??
            buffSourceName(item) ??
            resolveBuffDisplayName(
              item.buffId,
              { t, te },
              undefined,
              undefined,
              operatorBuffDisplayNameKeys,
            ) ??
            item.buffId)
    "
    :source-description="damageSourceDescription"
    :target-label="t('timeline.hitDetail.target')"
    :visible="hitDetailTarget !== null || enemyDamageDetailSequence !== null"
    :critical-overrides="scenario.battle.hitCriticalOverrides"
    :weakness-breaks="scenario.battle.hitWeaknessBreaks"
    :weakness-break-options="hitWeaknessBreakOptions"
    @set-critical-override="(key, value) => updateHitMark('hitCriticalOverrides', key, value)"
    @set-weakness-break="
      (key, value) => updateHitMark('hitWeaknessBreaks', key, value || undefined)
    "
    @set-weakness-break-stagger="(key, value) => updateHitMark('hitWeaknessBreaks', key, value)"
    :entries="hitDetailEntries"
    :initial-sequence="enemyDamageDetailSequence ?? undefined"
    :contribution-source-label="hitDetailContributionSourceLabel"
    :damage-type-label="damageElementLabel"
    :skill-type-label="skillTypeLabel"
    :labels="{
      dialogTitle: t('hitDetail.title'),
      breakWeakness: t('timeline.hitMarks.breakWeakness'),
      interruptStagger: t('timeline.hitMarks.interruptStagger'),
      defaultCritical: t('timeline.hitMarks.default'),
      forceCritical: t('timeline.hitMarks.critical'),
      forceNonCritical: t('timeline.hitMarks.nonCritical'),
      previousHit: t('timeline.hitDetail.previousHit'),
      nextHit: t('timeline.hitDetail.nextHit'),
      context: t('hitDetail.context'),
      result: t('hitDetail.result'),
      base: t('hitDetail.base'),
      multipliers: t('hitDetail.multipliers'),
      skillType: t('hitDetail.skillType'),
      element: t('hitDetail.element'),
      expectedDamage: t('hitDetail.expectedDamage'),
      actualDamage: t('hitDetail.actualDamage'),
      forcedDamage: t('hitDetail.forcedDamage'),
      forcedNonCriticalDamage: t('hitDetail.forcedNonCriticalDamage'),
      criticalDamage: t('hitDetail.critDamage'),
      nonCriticalDamage: t('hitDetail.nonCritDamage'),
      attack: t('hitDetail.attack'),
      basicTotal: t('statDetail.basicTotal'),
      baseAttack: t('statDetail.baseAtk'),
      operatorAttack: t('statDetail.operatorAtk'),
      weaponAttack: t('statDetail.weaponAtk'),
      attackBonus: t('statDetail.atkBonus'),
      flatAttack: t('statDetail.flatAtk'),
      percentageAttack: t('statDetail.percentageAtk'),
      attackSlot: (slot: string) => t(`statDetail.attackSlots.${slot}`),
      attributeBonus: t('statDetail.attributeBonus'),
      scalingCoefficient: t('timeline.skillEditing.scalingCoefficient'),
      attributeLabel: (attribute: string) => t(`stats.${attribute}`),
      fromSource: (name: string) => t('statDetail.fromSource', { name }),
      skillMultiplier: t('hitDetail.multiplier'),
      skillMultiplierKeyLabel: (key: string) => {
        const labelKey = `hitDetail.multiplierKeys.${key}`;
        return te(labelKey) ? t(labelKey) : undefined;
      },
      multiplierAddition: t('hitDetail.multiplierAddition'),
      buffStackSourceLabel: (kind: 'id' | 'tag', key: string) => {
        const id =
          kind === 'id'
            ? key
            : elementalAttachments.buffs.find(
                buff => buff.role?.kind === 'elementalAttachment' && buff.applyTags?.includes(key),
              )?.id;
        if (id === undefined) return undefined;
        const name = resolveBuffDisplayName(
          id,
          { t, te },
          undefined,
          undefined,
          operatorBuffDisplayNameKeys,
        );
        return name === id ? undefined : name;
      },
      baseDamage: t('hitDetail.baseDamage'),
      damageBonus: t('hitDetail.dmgBonus'),
      criticalExpectation: t('hitDetail.critMult'),
      criticalResult: t('hitDetail.criticalResult'),
      criticalRate: t('hitDetail.rawCritRate'),
      criticalRateStat: t('stats.crit_rate'),
      criticalDamageStat: t('stats.crit_dmg'),
      rawCriticalRate: t('hitDetail.rawCritRate'),
      criticalRateCap: t('hitDetail.critRateCap'),
      criticalHit: t('hitDetail.criticalHit'),
      nonCriticalHit: t('hitDetail.nonCriticalHit'),
      cannotCritical: t('hitDetail.cannotCritical'),
      directMultiplier: t('hitDetail.directMult'),
      levelCoefficient: t('hitDetail.levelCoeff'),
      artsIntensity: t('hitDetail.artsIntensity'),
      staggerMultiplier: t('hitDetail.staggerMult'),
      finisherMultiplier: t('hitDetail.finisherMult'),
      additionalScale: t('hitDetail.additionalScale'),
      stacksDetail: (stacks: string) => t('hitDetail.linkDetail', { stacks }),
      baseMultiplier: t('hitDetail.baseMultiplier'),
      fixedMultiplier: t('hitDetail.fixedMultiplier'),
      hitFraction: t('hitDetail.hitFraction'),
      levelDetail: (level: string) => t('hitDetail.levelCoeffDetail', { level }),
      artsIntensityDetail: (value: string) => t('hitDetail.artsIntensityDetail', { value }),
      damageTaken: t('hitDetail.dmgTaken'),
      defenseMultiplier: t('hitDetail.defMult'),
      resistanceMultiplier: t('hitDetail.resMult'),
      defenseDetail: (value: string) => t('hitDetail.defDetail', { def: value }),
    }"
    @close="
      hitDetailTarget = null;
      enemyDamageDetailSequence = null;
    "
  />
  <TimelineBuffDetailDialog
    :receipt-entries="publishedReceiptEntries"
    :operator-label="publishedEntityDisplayName"
    :object-icon="publishedObjectIcon"
    :object-name="objectOwnName"
    :action-presentation="publishedActionPresentation"
    v-if="buffDetailTarget !== null"
    :visible="buffDetailTarget !== null"
    :target="buffDetailTarget"
    :fps="PROJECT_FPS"
    :labels="{
      title: t('timeline.buffDetail.title'),
      source: t('timeline.buffDetail.source'),
      effect: t('timeline.buffDetail.effect'),
      start: t('timeline.buffDetail.start'),
      startReason: t('timeline.buffDetail.startReason'),
      end: t('timeline.buffDetail.end'),
      endReason: t('timeline.buffDetail.endReason'),
      duration: t('timeline.buffDetail.duration'),
      frames: value => t('timeline.buffDetail.frames', { value }),
      buffId: t('timeline.buffDetail.buffId'),
    }"
    @update:visible="buffDetailTarget = $event ? buffDetailTarget : null"
  />
  <TimelineOperatorPassiveUiDetailDialog
    :receipt-entries="publishedReceiptEntries"
    :operator-label="publishedEntityDisplayName"
    :object-icon="publishedObjectIcon"
    :object-name="objectOwnName"
    :action-presentation="publishedActionPresentation"
    v-if="passiveUiDetailSegment !== null"
    :visible="passiveUiDetailSegment !== null"
    :segment="passiveUiDetailSegment"
    :title="passiveUiDetailTitle"
    :fps="PROJECT_FPS"
    @update:visible="passiveUiDetailSegment = $event ? passiveUiDetailSegment : null"
  />
  <TimelineReceiveDialog
    v-if="showReceiveDialog"
    :visible="showReceiveDialog"
    :busy="receivingProjectCode"
    @update:visible="showReceiveDialog = $event"
    @receive="receiveProjectCode"
  />
  <OperatorPresetTransferDialog
    v-if="incomingPresets"
    :presets="incomingPresets"
    :game-data="editorGameDataRepository"
    @close="incomingPresets = null"
    @confirm="importPresetSelection"
  />
  <TimelineProjectImportDialog
    v-if="pendingProjectImport"
    :project="pendingProjectImport.project"
    @close="finishProjectImport(null)"
    @confirm="finishProjectImport"
  />
  <TimelineExportDialog
    v-if="showExportDialog"
    :visible="showExportDialog"
    :initial-target="exportTarget"
    :preset-operator-slug="exportOperatorSlug"
    :presets="exportPresetItems"
    :game-data="editorGameDataRepository"
    :presets-ready="exportPresetsReady"
    :presets-error="exportPresetsError"
    @request-presets="preparePresetExport"
    @export-presets="exportPresetFile"
    :current-scenario-name="scenario.name"
    :scenarios="projectScenarios"
    :max-duration="Math.max(10, Math.round(scenario.battle.durationFrames / PROJECT_FPS))"
    :allow-image-export="!mobileLayout"
    :exporting-hud="exportingHud"
    @update:visible="showExportDialog = $event"
    @export-json="exportProject"
    @export-hud="exportHud"
    @copy-code="copyProjectCode"
    @export-small-image="openSmallImageExport"
    @export-image="exportTimelineLongImage"
  />
  <TimelineSmallImageExportDialog
    v-if="showSmallImageExport"
    :visible="showSmallImageExport"
    :initial-filename="smallImageExportInitial.filename"
    :initial-duration="smallImageExportInitial.duration"
    :max-duration="Math.max(10, Math.round(scenario.battle.durationFrames / PROJECT_FPS))"
    :scenario-name="scenario.name"
    :tracks="exportShareTracks"
    :prep-frames="scenario.battle.prepFrames"
    :editor-appearance="appearance"
    :keycap-mode="keycapMode"
    :create-share-code="createCurrentScenarioShareCode"
    :labels="{
      title: t('timeline.export.smallPreviewTitle'),
      filename: t('timeline.export.filenameLabel'),
      filenamePlaceholder: t('timeline.export.filenamePlaceholder'),
      duration: t('timeline.export.durationLabel'),
      durationHint: `${t('timeline.export.durationHintMax', {
        max: Math.max(10, Math.round(scenario.battle.durationFrames / PROJECT_FPS)),
      })} · ${t('timeline.export.smallDurationHint')}`,
      cardAppearance: t('timeline.export.cardAppearanceLabel'),
      light: t('common.appearanceLight'),
      dark: t('common.appearanceDark'),
      cardWidth: t('timeline.export.cardWidthLabel'),
      blockHeight: t('timeline.export.blockHeightLabel'),
      timeScale: t('timeline.export.timeScaleLabel'),
      showCombatIcons: t('timeline.export.showCombatIcons'),
      showDurationBars: t('timeline.export.showDurationBars'),
      showKeycaps: t('timeline.export.showKeycaps'),
      showPrep: t('timeline.export.showPrep'),
      showTimeTicks: t('timeline.export.showTimeTicks'),
      cancel: t('common.cancel'),
      save: t('timeline.export.saveSmallImage'),
      rendering: t('timeline.export.smallRendering'),
      exported: filename => t('timeline.export.smallImageExported', { filename }),
      failed: msg => t('timeline.export.failed', { msg }),
    }"
    @update:visible="showSmallImageExport = $event"
  />
  <DamageAnalysisDialog
    v-if="showDamageAnalysis"
    :visible="showDamageAnalysis"
    :analysis="damageAnalysis"
    :locale="locale"
    :random-mode="publishedRandomMode"
    :global-random-seed="publishedGlobalRandomSeed"
    :labels="{
      title: t('timeline.analysis.dialogTitle'),
      warning: t('timeline.analysis.warning'),
      noData: t('timeline.analysis.noData'),
      damageByOperator: t('timeline.analysis.damageByOperator'),
      contributionByOperator: t('timeline.analysis.contributionByOperator'),
      damageByElement: t('timeline.analysis.damageByElement'),
      totalDamage: t('timeline.analysis.totalDamage'),
      expectedTotalDamage: t('timeline.analysis.expectedTotalDamage'),
      sampledTotalDamage: t('timeline.analysis.sampledTotalDamage'),
      sampledModeDescription: (seed: string) =>
        t('timeline.analysis.sampledModeDescription', { seed }),
      rotationTime: t('timeline.analysis.rotationTime'),
      dps: t('timeline.analysis.dps'),
      unattributedDamage: (value: string) => t('timeline.analysis.unattributedDamage', { value }),
      damage: t('timeline.analysis.damage'),
      faqTitle: t('timeline.analysis.faqTitle'),
      faq: [
        [t('timeline.analysis.faq1Q'), t('timeline.analysis.faq1A')],
        [t('timeline.analysis.faq2Q'), t('timeline.analysis.faq2A')],
        [t('timeline.analysis.faq3Q'), t('timeline.analysis.faq3A')],
        [t('timeline.analysis.faq4Q'), t('timeline.analysis.faq4A')],
        [t('timeline.analysis.faq6Q'), t('timeline.analysis.faq6A')],
      ],
    }"
    @update:visible="showDamageAnalysis = $event"
  />
  <TimelineSimulationErrorNotice :error="simulationError" />
  <TimelineShortcutHelpDialog
    v-if="showShortcutHelp"
    :visible="showShortcutHelp"
    @update:visible="showShortcutHelp = $event"
  />
</template>

<style>
.recorded-keycap-pulse {
  --keycap-peak-brightness: 1.75;
  z-index: 5 !important;
  animation: timeline-keycap-pulse 1.15s ease-in-out 3;
}
@keyframes timeline-keycap-pulse {
  50% {
    filter: brightness(var(--keycap-peak-brightness, 1.35));
  }
}
@media (prefers-reduced-motion: reduce) {
  .recorded-keycap-pulse {
    animation: none;
    outline: 2px solid var(--ea-gold);
  }
}
.timeline-hit--marked {
  outline: 1px solid var(--ea-gold);
  outline-offset: -1px;
}
</style>

<style scoped>
.legacy-conversion-actions .ea-button {
  height: 32px;
  padding: 8px 15px;
  font-size: 14px;
  font-weight: 500;
}

.legacy-conversion-actions .legacy-conversion-confirm {
  background: var(--el-color-primary);
  border-color: var(--el-color-primary);
  color: var(--el-color-white);
}

.legacy-conversion-actions .legacy-conversion-confirm:hover {
  background: color-mix(in srgb, var(--el-color-primary) 85%, white);
  border-color: color-mix(in srgb, var(--el-color-primary) 85%, white);
  color: var(--el-color-white);
}

.project-file-input {
  display: none;
}

button {
  height: 28px;
  border: 1px solid var(--ea-border);
  border-radius: 2px;
  background: var(--ea-fill-soft);
  color: inherit;
  padding: 0 9px;
  font: inherit;
  cursor: pointer;
}

button:hover:not(:disabled) {
  border-color: var(--ea-gold);
  color: var(--ea-gold);
}

button:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.skill-sidebar {
  height: 100%;
  min-height: 0;
  padding: 15px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 15px;
  overflow-y: auto;
  scrollbar-width: none;
}

.library-header {
  display: flex;
  flex-direction: column;
}

.library-header__main {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.operator-heading {
  margin: 0;
  width: 100%;
  height: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ea-fg);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 1px;
  text-align: left;
}

.library-header__divider {
  height: 2px;
  margin-top: 3px;
  background: linear-gradient(90deg, var(--ea-gold) 0%, transparent 100%);
  opacity: 0.3;
}

.operator-heading__mark {
  flex: 0 0 auto;
  width: 4px;
  height: 18px;
  background: var(--ea-gold);
}

.operator-heading__main {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.operator-form-badge {
  flex: 0 0 auto;
  color: #00e5ff;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1;
  text-shadow: 0 0 8px rgba(0, 229, 255, 0.35);
  white-space: nowrap;
}

.library-section-title {
  display: flex;
  flex-direction: column;
  padding-left: 10px;
  border-left: 2px solid #444;
}

.library-section-title strong {
  color: var(--ea-fg);
  font-size: 14px;
}

.library-section-title span {
  color: var(--ea-fg-secondary);
  font-size: 10px;
}

.skill-section {
  display: flex;
  flex-direction: column;
  gap: 15px;
}

.skill-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: 12px;
}

.consumable-use-marker img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.timeline-workspace,
.timeline-scroll {
  min-width: 0;
  min-height: 0;
}

.timeline-workspace {
  position: relative;
  width: 100%;
  height: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  overflow: hidden;
}

.timeline-marquee {
  position: fixed;
  z-index: 100;
  box-sizing: border-box;
  box-shadow: 0 0 0 1px rgb(0 0 0 / 50%);
  --marquee-horizontal: linear-gradient(to right, rgb(255 255 255 / 90%) 60%, transparent 60%);
  --marquee-vertical: linear-gradient(to bottom, rgb(255 255 255 / 90%) 60%, transparent 60%);
  background-image:
    var(--marquee-horizontal), var(--marquee-horizontal), var(--marquee-vertical),
    var(--marquee-vertical);
  background-position: top, bottom, left, right;
  background-repeat: repeat-x, repeat-x, repeat-y, repeat-y;
  background-size:
    10px 1px,
    10px 1px,
    1px 10px,
    1px 10px;
  pointer-events: none;
}

.timeline-scroll {
  grid-column: 1;
  grid-row: 1;
  width: 100%;
  min-height: 0;
  /* 隐藏原生滚动条但保留触摸平移；独立滚动槽继续使用同一 scroll 事件同步。 */
  overflow-x: auto;
  overflow-y: auto;
  scrollbar-width: none;
}

.timeline-scroll.is-compact-buff-layout {
  overflow-y: hidden;
}

.timeline-horizontal-scrollbar {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 180px;
  z-index: 100;
  min-width: 0;
  height: 12px;
  overflow-x: auto;
  overflow-y: hidden;
}

.timeline-horizontal-scrollbar__spacer {
  height: 1px;
}

.timeline-vertical-scrollbar {
  position: absolute;
  z-index: 100;
  top: 60px;
  right: 0;
  bottom: 12px;
  width: 12px;
  overflow-x: hidden;
  overflow-y: auto;
}

.timeline-vertical-scrollbar.is-hidden {
  visibility: hidden;
  pointer-events: none;
}

.timeline-vertical-scrollbar__spacer {
  width: 1px;
}

.timeline-scroll.is-panning {
  cursor: grabbing;
  user-select: none;
}

.timeline-surface {
  position: relative;
  min-width: 100%;
  min-height: 100%;
  -webkit-user-select: none;
  user-select: none;
}

/* 空白处由浏览器平移；可编辑对象独占自己的拖动，不能被原生平移取消。 */
.timeline-surface :is([data-timeline-item-key], [data-timeline-single-item]) {
  touch-action: none;
}

/* 标尺和左上工具区仍有可编辑数字框；只为真实文本编辑控件恢复选择。 */
.timeline-surface :is(input, textarea, [contenteditable='true']) {
  -webkit-user-select: text;
  user-select: text;
}

.timeline-surface.is-library-placing .track-lane {
  cursor: copy;
}

.corner-placeholder {
  position: sticky;
  top: 0;
  left: 0;
  /* The ruler row participates in normal vertical scrolling. Its opaque layer
     only prevents later track content from painting over it while it is visible. */
  z-index: 120;
  width: 180px;
  height: 60px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  box-sizing: border-box;
  padding: 0 2px 0 8px;
  border-right: 1px solid var(--ea-border);
  border-bottom: 1px solid var(--ea-border);
  background: var(--ea-workbench-header);
}

.timeline-ruler {
  position: sticky;
  top: 0;
  z-index: 110;
  margin-top: -60px;
  margin-left: 180px;
}

.timeline-battle-start-boundary {
  position: absolute;
  z-index: 11;
  top: 60px;
  bottom: 0;
  width: 14px;
  margin-left: -7px;
  cursor: ew-resize;
  touch-action: none;
}

.timeline-battle-start-boundary::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 6px;
  width: 2px;
  background: color-mix(in srgb, var(--ea-mark-strong) 70%, transparent);
  pointer-events: none;
}

.timeline-battle-start-boundary.is-prep-collapsed {
  cursor: default;
}

.prep-collapsed-entry,
.prep-expanded-collapse {
  position: absolute;
  z-index: 41;
  top: calc(60px + (100% - 60px) / 2);
  transform: translateY(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  pointer-events: none;
}

.prep-collapsed-entry {
  width: 18px;
  gap: 8px;
}

.prep-expanded-collapse.is-outside-prep {
  z-index: 90;
}

.prep-collapsed-entry > span {
  writing-mode: vertical-rl;
  text-orientation: mixed;
  color: var(--ea-fg-secondary);
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 2px;
  text-shadow: 0 2px 8px var(--ea-shadow);
}

.prep-collapsed-entry button,
.prep-expanded-collapse button {
  --ea-control-bg-hover: transparent;
  --ea-control-border-hover: transparent;
  --ea-control-fg-hover: var(--ea-gold);
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ea-fg-secondary);
  cursor: pointer;
  pointer-events: auto;
}

.prep-collapsed-entry button {
  color: var(--ea-fg);
}

.prep-collapsed-entry button:focus-visible,
.prep-expanded-collapse button:focus-visible {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ea-gold) 35%, transparent);
}

.prep-collapsed-entry svg,
.prep-expanded-collapse svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.cursor-guide {
  position: absolute;
  top: 60px;
  bottom: 0;
  width: 1px;
  background: color-mix(in srgb, var(--ea-gold) 80%, transparent);
  box-shadow: 0 0 6px var(--ea-gold);
  z-index: 3000;
  pointer-events: none;
}

.cursor-guide__info {
  width: max-content;
  will-change: transform;
}

.alignment-guide {
  position: absolute;
  z-index: 20;
  width: 1px;
  border-left: 2px solid currentColor;
  box-shadow: 0 0 7px currentColor;
  pointer-events: none;
}

.alignment-guide::after {
  content: '';
  position: absolute;
  inset: 0 -6px;
  border-top: 1px solid currentColor;
  border-bottom: 1px solid currentColor;
  background: color-mix(in srgb, currentColor 9%, transparent);
}

.alignment-guide span {
  position: absolute;
  left: 6px;
  top: -21px;
  padding: 2px 5px;
  border: 1px solid currentColor;
  background: var(--ea-tooltip-bg);
  color: currentColor;
  font-size: 10px;
  white-space: nowrap;
}

.timeline-marker:where(:not(.boundary-line)) {
  position: absolute;
  z-index: 8;
  box-sizing: border-box;
  user-select: none;
  cursor: ew-resize;
}

.consumable-inspector {
  display: grid;
  gap: 12px;
  padding: 14px;
}

.consumable-inspector label {
  display: grid;
  gap: 5px;
}

.simulation-range-dim {
  position: absolute;
  z-index: 7;
  top: var(--timeline-ruler-height);
  bottom: 0;
  background: rgb(0 0 0 / 35%);
  pointer-events: none;
}

.simulation-range-dim--end {
  right: 0;
}

.team-event-marker {
  --combo-control-color: #f15b8a;
  top: 60px;
  bottom: 0;
  width: 1px;
  background: color-mix(in srgb, var(--combo-control-color) 55%, transparent);
  cursor: grab;
  /* 竖线不抢准备区拖动，标签仍显示在轨道内容上方。 */
  z-index: auto;
}

.team-event-marker.is-ready {
  --combo-control-color: #20d9d2;
}

.team-event-marker::after {
  content: '';
  position: absolute;
  inset: 0 -5px;
}

.team-event-marker > span,
.team-event-marker > b {
  position: absolute;
  z-index: 12;
  left: 0;
  padding: 2px 4px;
  font-size: 10px;
  font-family: monospace;
  font-weight: 700;
  line-height: 1;
  pointer-events: auto;
  white-space: nowrap;
}

.team-event-marker > span {
  top: 0;
  border-radius: 0 4px 4px 0;
  background: var(--combo-control-color);
  color: #222;
  box-shadow: 0 1px 3px rgb(0 0 0 / 30%);
}

.team-event-marker > b {
  top: 28px;
  color: var(--combo-control-color);
  text-shadow: 0 0 2px color-mix(in srgb, var(--combo-control-color) 50%, transparent);
}

.framed-action-marker {
  top: calc(var(--timeline-action-top, 55px) - 34px);
  width: 24px;
  height: 24px;
  z-index: 31;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: 0;
  border: 1px solid #67e8f9;
  border-radius: 3px;
  background: rgb(9 35 43 / 94%);
  color: #a5f3fc;
  transform: translateX(-50%);
  cursor: grab;
}

.framed-action-marker.receive-hit-marker {
  border-color: #df8585;
  background: rgb(50 28 31 / 95%);
  color: #efaaaa;
}

.framed-action-marker.pickup-marker {
  border-color: #b99be8;
  background: rgb(41 29 55 / 95%);
  color: #d7bdf7;
}

.framed-action-marker.consumable-use-marker {
  border-color: #83c6a2;
  background: rgb(24 43 34 / 95%);
  color: #abe4c2;
}

.framed-action-marker.dragging {
  cursor: grabbing;
}

.dodge-marker--perfect {
  border-color: #f6d365;
  background: rgb(58 44 8 / 95%);
  color: #ffe69a;
}

.dodge-marker__icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
  pointer-events: none;
}

.framed-action-marker__pointer {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  width: 0;
  height: 0;
  border-top: 6px solid currentColor;
  border-right: 4px solid transparent;
  border-left: 4px solid transparent;
}

.dodge-marker__success-point {
  position: absolute;
  top: 26px;
  width: 7px;
  height: 7px;
  border: 1px solid #ffe69a;
  background: #3a2c08;
  box-shadow: 0 0 5px #f6d365;
  transform: translateX(-50%) rotate(45deg);
  pointer-events: none;
}

.dodge-marker__warning {
  position: absolute;
  top: -6px;
  right: -6px;
  display: grid;
  width: 12px;
  height: 12px;
  place-items: center;
  border: 1px solid #151515;
  border-radius: 50%;
  background: #f1c40f;
  color: #171717;
  font-size: 9px;
  font-weight: 800;
  line-height: 1;
}

.framed-action-marker.selected {
  border-color: #fff;
  box-shadow: 0 0 7px currentColor;
}

.timeline-marker.selected:not(.boundary-line):not(.track-switch-marker):not(.team-event-marker) {
  outline: 2px solid var(--ea-gold);
  outline-offset: 2px;
}

.controlled-combo-cooldown-bar {
  position: absolute;
  top: calc(var(--timeline-action-top) + 57px);
  height: 2px;
  background: var(--ea-gold);
  color: var(--ea-gold);
  opacity: 0.9;
  pointer-events: none;
  z-index: 14;
}
.controlled-combo-cooldown-bar span {
  position: absolute;
  top: 4px;
  left: 0;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
}
.controlled-combo-cooldown-bar i {
  position: absolute;
  top: 50%;
  right: 0;
  width: 1px;
  height: 8px;
  background: currentColor;
  transform: translateY(-50%);
}
.team-event-marker.selected {
  width: 2px;
  background: #fff;
  box-shadow: 0 0 8px rgb(255 255 255 / 75%);
  outline: 0;
  z-index: 31;
}
.team-event-marker.selected > span {
  background: #fff;
  color: #111;
}
.team-event-marker.selected > b {
  color: #fff;
  text-shadow: 0 0 2px rgb(255 255 255 / 80%);
}

.simulation-panel {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.simulation-curves {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.simulation-curves > :deep(.enemy-status-sections) {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
}

.simulation-panel__empty {
  flex: 1;
  display: grid;
  place-items: center;
  color: var(--ea-fg-muted);
}

.track-stack {
  width: fit-content;
  min-width: 100%;
  box-sizing: border-box;
}

.track-row {
  position: relative;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  height: 160px;
  border-bottom: 1px solid var(--ea-border-soft);
}

.track-row:last-child,
.track-row:last-child .track-identity {
  border-bottom: 0;
}

.track-identity {
  position: sticky;
  left: 0;
  /* 必须盖过技能、标记、连线和时间膨胀层，横向滚动时形成稳定的轨道头遮罩。 */
  z-index: 80;
  isolation: isolate;
}

.track-lane {
  position: relative;
  z-index: 1;
  height: var(--timeline-track-height, 160px);
  overflow: hidden;
  background-image: linear-gradient(to right, var(--ea-grid-line) 1px, transparent 1px);
  background-position: var(--timeline-grid-origin-lane) var(--timeline-action-top);
  background-size: var(--timeline-grid-step) 54px;
  background-repeat: repeat-x;
}

/* 折叠栏只保留展开入口，不展示历史层；跨起点的条带仅露出起点之后的部分。 */
.timeline-surface.is-history-collapsed .track-lane {
  clip-path: inset(0 0 0 18px);
}

.track-lane::before {
  content: '';
  position: absolute;
  z-index: 1;
  top: var(--timeline-action-guide-top, 53px);
  right: 0;
  left: 0;
  height: 54px;
  box-sizing: border-box;
  border-top: 2px solid transparent;
  border-bottom: 2px solid transparent;
  background: var(--ea-grid-wash, rgba(255, 255, 255, 0.025));
  pointer-events: none;
}

.track-row.selected .track-lane::before {
  border-color: var(--ea-border-strong);
  border-style: dashed;
}

.track-row-resizer {
  position: absolute;
  z-index: 40;
  right: 0;
  bottom: -5px;
  left: 0;
  height: 10px;
  cursor: ns-resize;
  touch-action: none;
}

.track-row-resizer::after {
  content: '';
  position: absolute;
  top: 50%;
  right: 0;
  left: 180px;
  height: 1px;
  background: var(--ea-border);
  transform: translateY(-50%);
  transition:
    background-color 120ms ease,
    box-shadow 120ms ease,
    height 120ms ease;
}

.track-row-resizer:hover::after,
.track-row-resizer:focus-visible::after,
.track-row-resizer.is-active::after {
  height: 2px;
  background: color-mix(in srgb, var(--ea-gold) 55%, transparent);
  box-shadow: 0 0 10px color-mix(in srgb, var(--ea-gold) 22%, transparent);
}

:global(html.is-track-resizing),
:global(html.is-track-resizing *) {
  cursor: ns-resize !important;
  user-select: none !important;
}

.prep-zone {
  position: absolute;
  inset: 0 auto 0 0;
  box-sizing: border-box;
  border-right: 1px solid var(--ea-border);
  background: var(--ea-prep-fill);
  z-index: 0;
  pointer-events: none;
}

/* 短准备区按真实帧宽显示，但加深底色，避免窄色带在轨道背景中消失。 */
.timeline-surface.is-compact-prep .track-lane .prep-zone {
  background: color-mix(in srgb, var(--ea-prep-fill) 75%, var(--ea-mark-strong) 25%);
}

.battle-start-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--ea-mark-strong);
  transform: translateX(-1px);
  pointer-events: none;
}

.empty-panel {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--ea-fg-muted);
  font-size: 12px;
}

.contract-side-panel {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 14px;
  box-sizing: border-box;
  background: var(--ea-workbench-panel);
  overflow: hidden;
}

.contract-side-panel img {
  width: min(82px, 48%);
  max-height: 82px;
  object-fit: contain;
  opacity: 0.78;
  filter: saturate(1.02) brightness(0.92);
}
.contract-season-select {
  width: 100%;
  max-width: 240px;
}
.contract-season-select :deep(.el-select__selected-item) {
  text-align: center;
}

.contract-side-title {
  color: #ff4d4f;
  font-size: 13px;
  font-weight: 900;
  text-align: center;
  white-space: nowrap;
}
</style>
