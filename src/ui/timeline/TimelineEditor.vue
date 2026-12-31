<script setup lang="ts">
import { swapTimelineTracks } from '../../application/editor/trackCommands';
import { orderComboOperators, resolveBattleSettings } from '../../core/project/battleSettings';
import { TRACK_GEAR_SLOTS, mapGearSlots } from '../../core/project/trackEquipment';
import { createUuid } from '../../platform/uuid';
import { resolveInitialUltimateEnergyPresetMode } from '../../application/editor/initialUltimateEnergy';
import { createBattleSettingsEditor } from './interaction/battleSettingsEditor';
import {
  operatorOwner,
  controlSwitchInputs,
  hasOperatorOwner,
  type InteractionMarker,
  type ScenarioMarkerDocument,
  resolveScenarioMarkerTrack,
  enemyTargetInputs,
  markersOfKind,
  appendScenarioMarkers,
} from '../../core/project/scenarioMarkers';

import TimelineTrackMarkerPlacement from './interaction/TimelineTrackMarkerPlacement.vue';
import { interactionMarkerLabel } from './interaction/interactionMarkerLabel';
import { publicAssetUrl } from '../../utils/publicAssetUrl';
import {
  copyEnemyTrack,
  pasteEnemyTrack,
  type EnemyTrackClipboard,
} from './interaction/enemyTrackClipboard';
import TimelineEnemyEffectMarkers from './results/TimelineEnemyEffectMarkers.vue';
import { enemyDamageHitInView } from './results/enemyEffectViewport';
import { summarizeActiveEnemyBuffs, type EnemyBuffSample } from './results/enemyBuffSummary';
import TimelineDamageHit from './results/TimelineDamageHit.vue';
import TimelineFramedMarker from './results/TimelineFramedMarker.vue';
import TimelineControlSwitchMarker from './results/TimelineControlSwitchMarker.vue';
import { levelEnemies } from '../../core/project/level';
import { roundHitDamage } from './results/hitDamageDisplay';
import { EaButton, EaChevronIcon, EaDialog, EaSelect, type EaSelectValue } from '@/design-system';
import { ElLoading, ElMessage, ElMessageBox } from 'element-plus';
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onMounted,
  onScopeDispose,
  ref,
  shallowReactive,
  shallowRef,
  toRaw,
  watch,
} from 'vue';
import { useI18n } from 'vue-i18n';
import { useTimelineReadOnly } from './useTimelineReadOnly';
import { provideTimelineEditorAccess } from './timelineEditorAccess';
import { primaryModifier } from '../keyboard/primaryModifier';
import {
  activeScenario,
  ActiveScenarioEditorSession,
  ProjectEditorSession,
  isScenarioReadOnly,
} from '../../application/editor/projectEditorSession';
import { ScenarioEditConstraintError } from '../../application/editor/scenarioEditConstraints';
import { replaceSkillCastDefinition } from '../../application/editor/skillGraphCommands';
import { TimelinePreview } from '../../application/simulation/timelinePreview';
import { useTimelineQuery } from './results/useTimelineQuery';
import { WorkerScenarioSimulationService } from '../../application/simulation/workerScenarioSimulationService';
import { InteractiveTimelinePreview } from '../../application/simulation/interactiveTimelinePreview';
import type { OperatorPanelContributionReceipt } from '../../core/compiler/resolveOperatorPanel';
import type { SkillGraphPresentation } from '../../core/project/graphPresentation';
import {
  projectOperatorMarkers,
  type ProjectedControlSwitch,
  controlSwitchDiagnosticKey,
} from './results/operatorMarkerProjection';
import { sampleStepCurve } from '../../core/projection/curveSampling';
import { projectDodgeMarkerDiagnostics } from '../../core/projection/dodgeMarkerDiagnostics';
import { projectDodgeMarkerEffects } from '../../core/projection/dodgeMarkerEffects';
import { elementalAttachments } from '../../data/buffs/elementalAttachments';
import { contingencyContractSeasons } from '../../data/contingencyContract/contingencyContractCatalog';
import { ALL_GAME_TEXT_FAMILIES, ensureEditorMessages, setLocale } from '../../i18n';
import { useAppearance } from '../appearance/useAppearance';
import { ELEMENT_COLORS, lightTrackColors } from '../gameColors';
import {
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
import { usePointerDrag } from '../interaction/usePointerDrag';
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
import { useLibraryTouchDrag } from '../interaction/useLibraryTouchDrag';
import { useAsyncModalBoundary } from '../interaction/useAsyncModalBoundary';
import { projectOperatorSkillOutcomes } from '../operators/skillOutcomeRegistry';
import { useRuntimeEnvironment } from '../useRuntimeEnvironment';
import ContingencyContractPanel from './components/ContingencyContractPanel.vue';
import EnemySettingsPanel from './components/EnemySettingsPanel.vue';
import GlobalResourcePanel from './components/GlobalResourcePanel.vue';
import { defineLazyDialog } from './defineLazyDialog';
import TimelineLoadoutDialog from './library/TimelineLoadoutDialog.vue';
import TimelineCornerToolbar from './components/TimelineCornerToolbar.vue';
import TimelineCursorGuide, {
  type TimelineCursorGaugeRow,
} from './components/TimelineCursorGuide.vue';
import TimelineCursorOverlay from './components/TimelineCursorOverlay.vue';
import TimelineBoundaryLine from './components/TimelineBoundaryLine.vue';
import TimelineRecordingReplayPanel from './components/TimelineRecordingReplayPanel.vue';
import { useTimelineRecordingReplay } from './useTimelineRecordingReplay';
import type { BattleInputRecording } from '../../core/input-recording/battleInputRecording';
import type { RecordedButtonPress } from '../../core/input-recording/recordedButtonPresses';
import { skillInputTiming } from '../../data/combat/skillSettings';
import { recordedPressFrame, useRecordedControlName, type PlaybackRow } from './recordedKeycaps';
import { useTimelineProjectMenu } from './useTimelineProjectMenu';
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
import {
  projectDurationBars,
  visibleComboBands,
  visibleSkillBlockHits,
  stableBlockItems,
  skillTypeColor,
  type TimelineBlockDisplay,
} from './results/timelineBlockDisplay';
import type { MenuPosition } from './interaction/TimelineContextMenuPortal.vue';
import TimelineSelectionContextMenu from './interaction/TimelineSelectionContextMenu.vue';
import TimelinePanelHeader from './components/TimelinePanelHeader.vue';
import TimelineActionInspector from './interaction/TimelineActionInspector.vue';
import TimelineConnectionContextMenu from './interaction/TimelineConnectionContextMenu.vue';
import TimelineConnectionLayer from './interaction/TimelineConnectionLayer.vue';
import { isInsideTimelineDropRegion } from './interaction/timelineDropRegion';
import TimelineGroupInsertPrompt from './interaction/TimelineGroupInsertPrompt.vue';
import { resolveTimelineMarkerPointerFrame } from './interaction/timelineMarkerMoveGeometry';
import {
  createTimelineScrollSync,
  createTimelineVerticalScrollSync,
} from './interaction/timelineScrollSync';
import TimelineSkillCastGroupMarker from './interaction/TimelineSkillCastGroupMarker.vue';
import { activeGearSets, loadoutText } from './library/loadoutText';
import { resolveOperatorPanelContributionSourceLabel } from './library/operatorPanelContributionPresentation';
import SkillLibraryCard from './library/SkillLibraryCard.vue';
import TimelineLibrarySkillInspector from './library/TimelineLibrarySkillInspector.vue';
import type { MobileLibraryEntry } from './mobile/MobileTimelineWorkbench.vue';
import {
  groupMobileStatuses,
  mobileCastDamage,
  mobileDurationBars,
  type MobileTrack,
  type MobileCastDamage,
} from './mobile/mobileCastPresentation';
import { operationName } from './operationNames';
import type { BuffDetailTarget } from './results/buffDetail';
import { useTimelinePreferences } from './useTimelinePreferences';
import SimulationPerformanceAudit from './results/SimulationPerformanceAudit.vue';
import TimelineBuffBands from './results/TimelineBuffBands.vue';
import { provideBuffMotion } from './results/useBuffMotion';
import { useBuffPresentation, attachmentBuffIds } from './results/useBuffPresentation';
import TimelineComboWindowBands from './results/TimelineComboWindowBands.vue';
import { useTimelineViewport } from './useTimelineViewport';
import { provideMonitorScroll } from './results/monitorScroll';
import TimelineEnemyEffects from './results/TimelineEnemyEffects.vue';
import type { EnemyDocument, EnemyInstanceDocument } from '../../core/project/schema';
import {
  getEnemyRuntimeDefinitionId,
  getEnemySourceDefinitionId,
} from '../../core/game-data/enemyDefinition';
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
  TIMELINE_ACTION_HEIGHT,
  TIMELINE_TRACK_BASE_HEIGHT,
} from './results/timelineTrackEffectLayout';
import TimelineTrackGauge from './results/TimelineTrackGauge.vue';
import { formatSkillBlockWarnings, indexSkillResourceWarnings } from './skillBlockWarnings';
import { formatTimelineFrame } from './timeFormatting';
import { resolveTimelineLayout } from './timelineLayoutPolicy';
import { sameScenarioSimulationInputs } from '../../application/simulation/scenarioSimulationInputs';
import { useTrackProjections } from './useTrackProjections';
import { useScenarioSimulation } from './useScenarioSimulation';

import { operatorReferenceChoices } from '../../application/editor/operatorReferenceChoices';
import {
  groupPlacedSkillSequence,
  placeLibrarySkillGroup,
  resolveSkillGroupPlacementSkills,
  skillPlacementDisplayFrames,
} from '../../application/editor/skillGroupPlacement';
import {
  loadOperatorBuildPresets,
  saveOperatorBuildPresets,
} from '../../data/browserOperatorBuildPresets';
import type { OperatorBuildPreset } from '../../application/editor/operatorBuildPreset';
import { openProject } from '../../application/openProject';
import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import {
  resolveEffectiveSkillDefinition,
  resolveSkillExecutionDefinition,
} from '../../core/compiler/resolveSkillDefinition';
import { runtimeTargetFromEntityId } from '../../core/game-data/logicalAbilityEntity';
import type { OperationType, SkillDefinition } from '../../core/game-data/operatorDefinition';
import { skillTypeLabelKey } from '../skillTypeLabelKey';
import { createTimelineLabelLookup } from './results/timelineLabelLookup';
import { createEmptyProject } from '../../core/project/createProject';
import {
  getProjectDefinitionLibrary,
  withProjectDefinitions,
} from '../../core/project/projectDefinitionLibrary';
import {
  MAX_BATTLE_DURATION_FRAMES,
  PROJECT_FPS,
  TRACK_INDICES,
  type EndaxisProjectDocument,
  type ScenarioDocument,
  type TrackIndex,
} from '../../core/project/schema';
import { parseProjectDocument } from '../../core/project/serialization';
import {
  trackSkillCastChains,
  resolveSkillCastStartFrames,
} from '../../core/project/skillCastPlacement';
import {
  hasHitOverride,
  projectHitDamageReceipts,
} from '../../core/projection/hitEffectProjection';
import { type PositionedOperatorPassiveUiTimelineSegment } from '../../core/projection/operatorPassiveUiTimelineViz';
import { poiseMaximumAt } from '../../core/projection/poiseCurves';
import type { OperatorUltimateEnergyCurve } from '../../core/projection/resourceCurves';
import {
  projectCastTimeDilationSegments,
  projectSkillCastTiming,
  type TimelineCastTiming,
} from '../../core/projection/timelineDisplayTime';
import type { ProjectGameDataRepository } from '../../data/projectGameDataRepository';
import { sharedBuffAssetId } from '../asset-workspace/workspaceAssetDefinition';
import { useProjectAssetWorkspace } from './definitions/useProjectAssetWorkspace';
import type { ReferenceChoices } from '../definition-editor/fieldInputConfig';
import { getOperatorAvatarPath } from '../gameAssetPaths';
import {
  isKeyboardShortcutIsolationTarget,
  useKeyboardInputRegion,
  useKeyboardShortcutScope,
} from '../keyboard/keyboardShortcutRouter';
import { projectRossiComboSuccessCastIds } from '../operators/rossi/comboSuccessEvidence';
import { appendProjectScenarios } from '../../application/editor/projectTransfer';
import {
  filterHideUiPlacementReceipts,
  hideUiDurations,
  initialHideUiFrames,
  placementInput,
  projectHideUiPlacementIntervals,
  snapSkillPlacementDelta,
} from './interaction/hideUiPlacement';
import {
  findSkillCastGroupInsertion,
  matchPublishedSkillCasts,
  projectMovingSkillCastStartFrames,
  resolveSkillCastGroupSelection,
} from './interaction/skillCastGroupInteraction';
import { SkillPlacementTransaction } from './interaction/skillPlacementTransaction';
import {
  prepareTimeDilationDragPreview,
  projectTimeDilationDragPreview,
} from './interaction/timeDilationDragPreview';
import {
  createEmptyTimelineActionSelection,
  type TimelineActionSelection,
} from './interaction/timelineActionSelection';
import {
  resolveTimelineCastAlignmentFrame,
  projectTimelineCastSpans,
  type TimelineCastAlignmentMode,
} from './interaction/timelineCastAlignment';
import {
  canCopyTimelineItems,
  copyTimelineItems,
  pasteTimelineActions,
  type TimelineActionClipboard,
} from './interaction/timelineClipboard';
import {
  connectionPort,
  removeTimelineConnection,
  updateTimelineConnection,
  type TimelineConnectionPort,
  type UpdateTimelineConnectionInput,
} from './interaction/timelineConnections';
import { useTimelineConnectionDrag } from './interaction/useTimelineConnectionDrag';
import {
  addControlSwitch,
  addCycleBoundary,
  addDodgeMarker,
  placeInteractionMarker,
  clearSimulationRangeBoundary,
  createSkillCastGroup,
  dissolveSkillCastGroups,
  insertSkillCastIntoGroup,
  canCollapseTimelinePrep,
  setBattleDurationFrames,
  setControlSwitchTrack,
  setSimulationRangeBoundary,
  setSkillCastPresentation,
  setHitOverride,
  setHitWeaknessBreakStagger,
  type SkillCastPresentationChange,
  setSkillCastRandomSeed,
  setSkillCastInitialBlackboard,
  setTimelinePrepExpanded,
  updateDodgeMarker,
} from './interaction/timelineDocumentCommands';
import {
  type TimelineFocus,
  reconcileTimelineItems,
  selectedTimelineSkills,
  selectedCastItems,
  selectTimelineItem,
  selectTimelineItemRange,
} from './interaction/timelineEditorSelection';
import {
  collectTimelineItems,
  minimumEditableTimelineInputFrame,
  moveTimelineItems,
  planTimelineItemMove,
  removeTimelineItems,
  timelineItemKey,
  inspectedMarker,
  type TimelineMarker,
  type TimelineItemKind,
  type TimelineMovePlan,
} from './interaction/timelineItems';
import {
  handleTimelineEditorShortcut,
  nextShortcutSkillKey,
  type TimelineKeyboardCommands,
  type SelectionCommand,
} from './interaction/timelineKeyboardShortcuts';
import { shortcutLabel, type SkillShortcutId } from './interaction/timelineShortcutBindings';
import { provideTimelineShortcuts } from './interaction/timelineShortcutContext';
import { resolveTimelineLibraryDropFrame } from './interaction/timelineLibraryDropGeometry';
import {
  COARSE_TIMELINE_SNAP_FRAMES,
  PRECISE_TIMELINE_SNAP_FRAMES,
  snapTimelineFrame,
} from './interaction/timelineSnap';
import { findAdjacentOccupiedTrack } from './interaction/timelineTrackSelection';
import { activeTimelineItemMove, useTimelineItemMove } from './interaction/useTimelineItemMove';
import { useTimelineMarqueeGesture } from './interaction/useTimelineMarqueeGesture';
import type { TimelineActionRectangle } from './interaction/timelineMarqueeSelection';
import { useTimelineViewportPan } from './interaction/useTimelineViewportPan';
import { useTimelineZoom } from './interaction/useTimelineZoom';
import { useTimelineProjectImport, type ProjectImportSelection } from './useTimelineProjectImport';
import {
  compactSkillSelectionByWidths,
  resolveCompactSkillSelection,
} from './library/compactSkillSelection';
import {
  operatorSkillPresentation,
  resolveOperatorPresentationFormKey,
  resolveOperatorSkillIcon,
} from './library/operatorFormPresentation';
import { skillSegmentName, skillVariantName } from './library/skillSegmentNames';
import { indexSkillSlotChanges, lastSkillActionFrame } from './library/skillSlotTimeline';
import {
  collectBasicAttackBindings,
  groupSkillLibrary,
  indexBasicAttackChanges,
  type LibrarySample,
  recommendLibraryEntry,
} from './library/skillLibraryVariants';
import { type LoadoutDialog, useTimelineLoadoutEditor } from './library/useTimelineLoadoutEditor';
import { useTimelineProjectExport } from './useTimelineProjectExport';
import { createProjectDocumentIdAllocator } from '../../application/editor/projectDocumentIdAllocator';
import { useProjectFileSession } from './projectFileSession';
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
  layoutTimelineStatuses,
  layoutEnemyOverview,
  layoutEnemyDetail,
  laneCount,
} from './results/timelineStatusLayout';
import {
  capturePublishedEquipment,
  createCombatSources,
  resolvePublishedEquipmentTrait,
  type PublishedBuffSource,
} from './results/publishedBuffSource';
import { capturePublishedOperatorMetadata } from './results/publishedOperatorMetadata';
import { layoutTimelineHits } from './results/timelineHitLayout';
import { projectPublishedHitDetail } from './results/publishedHitDetail';
import {
  projectTimelineHitOccurrences,
  type TimelineHitEffectLabel,
} from './results/timelineHitEffects';
import { type TimelineHitMarkerView } from './results/timelineHitProjection';
import { usePublishedSimulationDisplay } from './results/usePublishedSimulationDisplay';
import { useSimulationReceiptSelection } from './results/useSimulationReceiptSelection';
import { resetProjectScenarios, type TimelineResetMode } from './scenarioProjectCommands';
import {
  projectTimelineTrack,
  type TimelineSkillCastViewModel,
  type TimelineSkillBlockLayout,
  libraryPlacementFrames,
  type TimelineSkillLibraryEntryViewModel,
  type TimelineTrackViewModel,
} from './timelineEditorViewModel';
import { captureTimelineLongImage, downloadBlob } from './timelineExport';
import { buildHudPlan } from './hud/hudPlan';
import {
  createTimelineAxis,
  frameToTimelinePx,
  resolveTimelineCursorGuidePosition,
  type TimelineCursorGuidePosition,
  timelinePxToExactFrame,
  timelineTotalWidth,
} from './timelineGeometry';
import {
  timelineOperationKeycapLabel,
  type TimelineOperationMarkerInput,
  type TimelineOperation,
  skillKeycapKind,
} from './timelineOperationMarkers';
import {
  indexSkillLibrarySegments,
  type LibraryCardSelection,
  skillLibraryNameEntry,
  skillSegmentLabel,
  timelineSkillBlockLabel,
  type TimelineSkillSegmentDisplay,
  type TimelineSkillSegmentLabels,
} from './timelineSkillLabels';
import {
  mergeSkillRows,
  projectTimelineSkillWindowRows,
  type TimelineSkillWindowRows,
} from './timelineSkillWindows';
import { useTimelineEnemyEditor } from './useTimelineEnemyEditor';

import ConsumableSelectionDialog from './components/ConsumableSelectionDialog.vue';
import TimelineTrackContextMenu, {
  type TrackMenuCommand,
} from './interaction/TimelineTrackContextMenu.vue';
import {
  projectPublishedTimelineDamageAnalysis,
  type TimelineDamageSource,
} from './results/timelineDamageAnalysis';
import {
  ABILITY_ENTITY_SAMPLE_CAST_ID,
  ABILITY_ENTITY_SAMPLE_TRACK_INDEX,
} from './timelineSampleScenario';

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
const SkillGraphEditorDialog = import.meta.env.DEV
  ? defineLazyDialog(() => import('../action-graph/SkillGraphEditorDialog.vue'))
  : undefined;
const ExecutionTraceDialog = defineLazyDialog(async () => {
  const [dialog] = await Promise.all([
    import('../action-graph/ExecutionTraceDialog.vue'),
    ensureEditorMessages(),
  ]);
  return dialog;
});
const executionTraceRequest = shallowRef<{
  operatorSlug?: string;
  label: string;
  definition: SkillDefinition;
  presentation?: SkillGraphPresentation;
  scenario: ScenarioDocument;
  castId: string;
} | null>(null);
function openExecutionTrace() {
  const selected = selectedCastModel.value;
  if (!selected?.currentDefinition) return;
  const cast = selected.cast;
  const definition = selected.operator
    ? resolveSkillExecutionDefinition(
        selected.model.resolved ?? resolveEffectiveSkillDefinition(cast, toRaw(selected.operator)),
        toRaw(selected.operator),
      )
    : (cast.customDefinition ?? toRaw(selected.currentDefinition));
  executionTraceRequest.value = {
    operatorSlug: selected.operator?.slug,
    label: selected.label,
    definition,
    presentation:
      definition === (cast.customDefinition ?? toRaw(selected.currentDefinition))
        ? selected.cast.presentation?.graph
        : undefined,
    scenario: scenario.value,
    castId: selected.cast.id,
  };
  timelineMenu.value = null;
}
const AssetWorkspace = import.meta.env.DEV
  ? defineLazyDialog(() => import('../asset-workspace/AssetWorkspace.vue'))
  : undefined;
const OperatorPresetsDialog = defineLazyDialog(() => import('./library/OperatorPresetsDialog.vue'));
const showOperatorPresets = ref(false);
const OperatorPresetTransferDialog = defineLazyDialog(
  () => import('./library/OperatorPresetTransferDialog.vue'),
);
async function loadExportPresets() {
  let presets: OperatorBuildPreset[] | undefined;
  await openAfterGameDataLoad(['operators', 'weapons', 'gears'], () => {
    presets = loadOperatorBuildPresets();
  });
  return presets;
}
function importPresetSelection(selected: OperatorBuildPreset[]): void {
  try {
    const previous = loadOperatorBuildPresets();
    saveOperatorBuildPresets([...previous, ...selected.map(p => ({ ...p, id: createUuid() }))]);
    incomingPresets.value = null;
    ElMessage.success(t('operatorPresets.imported', { count: selected.length }));
  } catch {
    ElMessage.error(t('operatorPresets.saveError'));
  }
}

const TimelineResetDialog = defineLazyDialog(() => import('./components/TimelineResetDialog.vue'));
const TimelineReceiveDialog = defineLazyDialog(
  () => import('./components/TimelineReceiveDialog.vue'),
);
// 标记详情包含来源图，只在选中标记时加载，避免布局库进入时间轴启动包。
const TimelineMarkerInspector = defineAsyncComponent(
  () => import('./interaction/TimelineMarkerInspector.vue'),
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
const TimelineShortcutDialog = defineLazyDialog(
  () => import('./interaction/TimelineShortcutDialog.vue'),
);
const MobileTimelineWorkbench = defineAsyncComponent(
  () => import('./mobile/MobileTimelineWorkbench.vue'),
);

const { t, te, locale } = useI18n({ useScope: 'global' });
const skillTypeLabel = createTimelineLabelLookup(type => t(skillTypeLabelKey(type)));
const damageElementLabel = createTimelineLabelLookup(element => {
  const key = `timeline.skillEditing.damageTypes.${element}`;
  return te(key) ? t(key) : element;
});
const hitInflictionSuffix = computed(() => t('timeline.hitInflictionSuffix'));
const { appearance, setAppearance } = useAppearance();
const environment = useRuntimeEnvironment();
const mobileLayout = computed(() => resolveTimelineLayout(environment.value) === 'mobile');
const TIMELINE_TRACK_HEADER_WIDTH = 180;
const TIMELINE_RULER_HEIGHT = 60;
const TIMELINE_SCROLLBAR_SIZE = 12;
const {
  showCursorGuide,
  keycapMode,
  buffLayoutMode,
  compactTrackHeights,
  timelineViewLayers,
  toggleTimelineViewLayer,
  isOperatorEffectsVisible,
  toggleOperatorEffectsVisibility,
} = useTimelinePreferences();
const shortcuts = provideTimelineShortcuts();
const {
  timelineZoomPercent,
  pxPerFrame,
  setTimelineZoomPercent,
  updateTimelineZoomPercent,
  handleTimelineWheel,
} = useTimelineZoom({
  viewport: () => timelineScroll.value,
  prepFrames: () => battleSettings.value.prepFrames,
  prepExpanded: () => prepExpanded.value,
  trackHeaderWidth: TIMELINE_TRACK_HEADER_WIDTH,
  verticalPanEnabled: () => buffLayoutMode.value !== 'compact',
});
const boxSelectEnabled = ref(false);
watch(buffLayoutMode, mode => {
  if (mode !== 'compact') return;
  void nextTick(() => {
    if (timelineScroll.value !== null) timelineScroll.value.scrollTop = 0;
    timelineScrollTop.value = 0;
  });
});
async function selectTimelineLocale(next: 'zh-CN' | 'en'): Promise<void> {
  try {
    // 再次选择当前语言也要取消尚未完成的切换。
    await setLocale(next, ALL_GAME_TEXT_FAMILIES);
  } catch {
    ElMessage.error(t('timeline.header.languageLoadFailed'));
  }
}
const selectedTrack = ref<TrackIndex>(ABILITY_ENTITY_SAMPLE_TRACK_INDEX);
const timelineFocus = shallowRef<TimelineFocus>({
  kind: 'items',
  selection: selectedCastItems([ABILITY_ENTITY_SAMPLE_CAST_ID]),
});
const timelineItems = computed(() => collectTimelineItems(scenario.value));
const itemSelection = computed(() =>
  timelineFocus.value?.kind === 'items'
    ? timelineFocus.value.selection
    : createEmptyTimelineActionSelection(),
);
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
const canCopySelection = computed(() => canCopyTimelineItems(selectedItems.value));
const onlySkillsSelected = computed(
  () =>
    selectedItems.value.length > 0 && selectedItems.value.every(item => item.ref.kind === 'skill'),
);
const selectedCastId = computed(() => actionSelection.value.primaryId);
const showDamageAnalysis = ref(false);
const renderAllTimelineEffects = ref(false);
const maxExportDuration = computed(() =>
  Math.max(10, Math.round(scenario.value.battle.durationFrames / PROJECT_FPS)),
);
const showShortcutSettings = ref(false);
const buffDetailTarget = ref<BuffDetailTarget | null>(null);
const passiveUiDetailSegment = ref<PositionedOperatorPassiveUiTimelineSegment | null>(null);
const passiveUiDetailTitle = ref('');
const operatorDefinitionRevision = ref(0);
// 悬停只影响连线和时间膨胀图层，轨道列表不订阅它。
const skillHover = shallowReactive<{ castId: string | null }>({ castId: null });
interface CopiedTimelineActions {
  kind: 'actions';
  data: TimelineActionClipboard;
  readonly presentationFrames: readonly (number | undefined)[];
}
const editorClipboard = shallowRef<
  CopiedTimelineActions | { kind: 'enemy'; data: EnemyTrackClipboard } | null
>(null);
const cursorFrame = ref(30);
const timelineSeekFrame = ref<number | null>(null);
function setCursorFrame(frame: number, previewFrame: number | null = frame): void {
  cursorFrame.value = frame;
  timelineSeekFrame.value = previewFrame;
}
const cursorGuide = shallowRef<TimelineCursorGuidePosition | null>(null);
const timelinePointerClientX = ref<number | null>(null);
const snapFrames = ref<number>(PRECISE_TIMELINE_SNAP_FRAMES);
const timelineSurface = ref<HTMLElement | null>(null);
const timelineScroll = ref<HTMLElement | null>(null);
const timelineHorizontalScrollbar = ref<HTMLElement | null>(null);
const timelineVerticalScrollbar = ref<HTMLElement | null>(null);
const timelineScrollLeft = ref(0);
provideMonitorScroll(timelineScrollLeft);
const timelineScrollTop = ref(0);
const cursorOverlay = {
  left: computed(() =>
    cursorGuide.value === null ? null : TIMELINE_TRACK_HEADER_WIDTH + cursorGuide.value.leftPx,
  ),
  scrollTop: timelineScrollTop,
};
const timelineViewportWidth = ref(1200);
const timelineViewportHeight = ref(0);
const timelineViewport = useTimelineViewport(
  timelineScrollLeft,
  timelineViewportWidth,
  TIMELINE_TRACK_HEADER_WIDTH,
  renderAllTimelineEffects,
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
const selectedConnectionId = computed(() =>
  timelineFocus.value?.kind === 'connection' ? timelineFocus.value.id : null,
);
type TimelineDragPayload = { kind: 'trackOrder'; trackIndex: TrackIndex };

const dragPayload = ref<TimelineDragPayload | null>(null);
const trackOrderDropTarget = ref<TrackIndex | null>(null);
interface TimelineLibraryPlacement {
  readonly entryKey: string;
  readonly operationType: OperationType;
  readonly skillKey: string | undefined;
  readonly firstSkillKey?: string;
  readonly source: 'shortcut' | 'pointer';
}
const libraryPlacement = ref<TimelineLibraryPlacement | null>(null);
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
const selectedLibrarySkill = computed(() =>
  timelineFocus.value?.kind === 'library' ? timelineFocus.value : null,
);
const activeLibrarySelection = computed(() => libraryPlacement.value ?? selectedLibrarySkill.value);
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
const groupInsertPrompt = ref<{
  x: number;
  y: number;
  skillCastId: string;
  insertBeforeCastId: string;
} | null>(null);
const selectedMarker = computed(() => inspectedMarker(primaryItem.value));
type TimelineMenu = MenuPosition &
  (
    | { kind: 'track'; frame: number; trackIndex: TrackIndex }
    | { kind: 'skill' }
    | { kind: 'marker'; id: string; label: string }
    | { kind: 'connection'; id: string }
  );
const timelineMenu = shallowRef<TimelineMenu | null>(null);
const selectionMenu = computed(() => {
  const menu = timelineMenu.value;
  return menu?.kind === 'skill' || menu?.kind === 'marker' ? menu : null;
});
const trackMenu = computed(() =>
  timelineMenu.value?.kind === 'track' ? timelineMenu.value : null,
);
const connectionMenu = computed(() =>
  timelineMenu.value?.kind === 'connection' ? timelineMenu.value : null,
);
const contextConnection = computed(() => {
  const menu = connectionMenu.value;
  return menu
    ? scenario.value.connections.find(connection => connection.id === menu.id)
    : undefined;
});

/** 初始方案只在挂载时读取；编辑会话不回写调用方传入的对象。 */
const props = defineProps<{
  initialScenario?: ScenarioDocument;
  initialProject?: unknown;
  readOnly?: boolean;
  readOnlyScenarioIds?: readonly string[];
  gameDataRepository: ProjectGameDataRepository;
  browserPersistenceEnabled?: boolean;
  browserRestoreError?: string;
  browserRestoreRaw?: string;
}>();
const emit = defineEmits<{
  projectChange: [project: EndaxisProjectDocument];
  initialReady: [];
}>();
const { access, registerConsoleCommand } = useTimelineReadOnly(props);
const projectReadOnly = computed(() => access.readOnly);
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
    isScenarioReadOnly(access, scenario.id) || canCollapseTimelinePrep(scenario)
      ? scenario
      : setTimelinePrepExpanded(scenario, true),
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
const projectSession = new ProjectEditorSession(initialProject, { access });
registerConsoleCommand(() => projectSession.snapshot.activeScenarioId);
const projectDefinitionLibrary = shallowRef(getProjectDefinitionLibrary(initialProject));
const scenarioSession = new ActiveScenarioEditorSession(projectSession);
const projectSnapshot = shallowRef(projectSession.snapshot);
const activeProjectScenarioId = computed(() => projectSnapshot.value.activeScenarioId);
const scenarioReadOnly = computed(() =>
  projectSession.isScenarioReadOnly(activeProjectScenarioId.value),
);
provideTimelineEditorAccess({ projectReadOnly, scenarioReadOnly });

const mobileAnalysisVisible = ref(false);
const damageAnalysis = computed(() =>
  projectPublishedTimelineDamageAnalysis(
    analysisSource.value ?? null,
    publishedOperatorName,
    damageElementLabel,
    slug => {
      const element =
        slug === null ? undefined : publishedSources.value.operators.get(slug)?.element;
      return element === 'physical' ? '#c9c9c9' : (ELEMENT_COLORS[element ?? ''] ?? '#888888');
    },
    damageType =>
      damageType === 'physical' ? '#c9c9c9' : (ELEMENT_COLORS[damageType] ?? '#888888'),
  ),
);
const publishedRandom = computed(
  () => resolveBattleSettings(publishedSimulation.value?.scenario.battle).random,
);
const ids = createProjectDocumentIdAllocator(() => projectSession.snapshot.project);
const { browserSaveError, projectFileReader } = useProjectFileSession(projectSession, {
  persistToBrowser: props.browserPersistenceEnabled === true,
});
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
// 拖动只预览位置。构筑、技能定义和接续关系跟随编辑会话提交。
const committedScenario = computed(() =>
  activeScenario(projectSnapshot.value.project, activeProjectScenarioId.value),
);
const committedTracks = computed(() => committedScenario.value.tracks);
const scenario = shallowRef(committedScenario.value);
const trackDocuments = computed(() => scenario.value.tracks);
const battleSettings = computed(() => scenario.value.battle);
const settings = computed(() => resolveBattleSettings(battleSettings.value));
const hasPrepHistory = computed(() => battleSettings.value.prepFrames > 0);
const canCollapsePrep = computed(() => canCollapseTimelinePrep(scenario.value));
const previewPrepExpanded = ref(new Map<string, boolean>());
const prepExpanded = computed(() =>
  scenarioReadOnly.value
    ? (previewPrepExpanded.value.get(scenario.value.id) ??
      (!canCollapsePrep.value || scenario.value.editor.prepExpanded))
    : scenario.value.editor.prepExpanded,
);
/** 折叠准备区只保留展开入口；此时不能把新的时间轴输入写进不可见历史。 */
const minimumEditableInputFrame = computed(() => minimumEditableTimelineInputFrame(scenario.value));
const timelinePrepPreviewFrames = ref<number | null>(null);
const displayedTimelinePrepFrames = computed(
  () => timelinePrepPreviewFrames.value ?? battleSettings.value.prepFrames,
);
const canUndo = computed(() => {
  void projectSnapshot.value;
  return scenarioSession.canUndo;
});
const canRedo = computed(() => {
  void projectSnapshot.value;
  return scenarioSession.canRedo;
});
const unsubscribeProjectSession = projectSession.subscribe(snapshot => {
  const next = scenarioSession.snapshot.scenario;
  const library = getProjectDefinitionLibrary(snapshot.project);
  const definitionsChanged = projectDefinitionLibrary.value !== library;
  // 场景监听器同步提交模拟，必须先换定义。撤销和重做也从这里进入。
  if (definitionsChanged) {
    projectDefinitionLibrary.value = library;
    operatorDefinitionRevision.value += 1;
    resetSimulationPublication();
    clearSimulationCaches();
  }
  const refreshDefinitionsOnly =
    definitionsChanged && sameScenarioSimulationInputs(scenario.value, next);
  if (next.id !== scenario.value.id) resetTransientScenarioUi();
  scenario.value = next;
  if (refreshDefinitionsOnly) void simulateNow();
  const focus = timelineFocus.value;
  if (focus?.kind === 'items') {
    const selection = reconcileTimelineItems(focus.selection, timelineItems.value);
    if (selection !== focus.selection) applyItemSelection(selection);
  } else if (
    focus?.kind === 'connection' &&
    !next.connections.some(entry => entry.id === focus.id)
  ) {
    clearTimelineSelection();
  }
  if (!projectReadOnly.value) emit('projectChange', snapshot.project);
  projectSnapshot.value = snapshot;
  // 拖动和微调会改写起始帧。即使最终结果在松手后才到，也不能把平移的段当作新增。
  const moving = snapshot.lastCommand === 'moveTimelineItems';
  buffMotion.prepare(moving || definitionsChanged || renderAllTimelineEffects.value ? null : next);
});
onScopeDispose(() => {
  unsubscribeProjectSession();
  scenarioSession.dispose();
});

function commitScenario(
  commandName: string,
  command: (current: ScenarioDocument) => ScenarioDocument,
  historyGroup?: symbol,
): boolean {
  try {
    return scenarioSession.commit(commandName, command, historyGroup);
  } catch (error) {
    if (!(error instanceof ScenarioEditConstraintError)) throw error;
    ElMessage.warning(t('timelineGrid.action.locked'));
    return false;
  }
}

const projectFileInput = ref<HTMLInputElement | null>(null);
function requestOpenProject() {
  if (!projectReadOnly.value) projectFileInput.value?.click();
}
const {
  requestReceiveProject,
  showReceiveDialog,
  receivingProjectCode,
  receiveProjectCode,
  incomingPresets,
  openProjectFile,
  handleProjectFileChange,
  legacyConversionConfirmation,
  finishLegacyConversionConfirmation,
  downloadLegacyJson,
  pendingProjectImport,
  finishProjectImport,
} = useTimelineProjectImport({
  reader: projectFileReader,
  projectReadOnly,
  boundary: serviceModalBoundary,
  repository: gameDataRepository,
  ensureAllGameData,
  definitionsChanged: () => {
    operatorDefinitionRevision.value += 1;
  },
  acceptProject: acceptOpenedProject,
  importRecording: importBattleInputRecording,
});

const {
  exportDialog,
  openFileExport,
  exportProject,
  exportingHud,
  exportHud,
  copyProjectCode,
  exportPresetFile,
  exportImage,
} = useTimelineProjectExport(projectSession, { hud: prepareHudPlan, longImage: renderLongImage });

// 文件面板期间保留预设筛选与草稿。
const presetManagerSuspended = computed(
  () =>
    exportDialog.value !== null ||
    incomingPresets.value !== null ||
    pendingProjectImport.value !== null,
);

function notifyProjectSuccess(message: string) {
  ElMessage.success(
    mobileLayout.value
      ? { message, placement: 'bottom', customClass: 'mobile-project-message' }
      : message,
  );
}

async function acceptOpenedProject(
  project: EndaxisProjectDocument,
  convertedLegacyProject: boolean,
  selection: ProjectImportSelection,
): Promise<boolean> {
  const preparedProject = expandShortPrepInProject(project);
  if (selection.mode === 'append') {
    const merged = appendProjectScenarios(
      projectSession.snapshot.project,
      preparedProject,
      selection.scenarioIds,
      () => `scenario:${createUuid()}`,
    );
    const checked = openProject(merged, { gameDataRepository });
    if (!checked.ok) throw new Error(projectOpenFailureMessage(checked));
    if (!projectSession.commit('importScenarios', () => merged)) return false;
  } else {
    const previousId = activeProjectScenarioId.value;
    if (!projectSession.replaceProject(preparedProject)) return false;
    // 导入同一项目的另一份存档时，方案 ID 可能不变，不能沿用原来的拖动预览与视口。
    if (activeProjectScenarioId.value === previousId) resetTransientScenarioUi();
    scenarioViewports.value = new Map();
    previewPrepExpanded.value.clear();
    clearSimulationCaches();
  }
  resetSimulationPublication();
  activateTrack(0, false);
  editorClipboard.value = null;
  await nextTick();
  void ensureCurrentSimulation();
  notifyProjectSuccess(
    selection.mode === 'append'
      ? t('projectTransfer.imported', { count: selection.scenarioIds.length })
      : convertedLegacyProject
        ? t('timeline.legacyConversion.opened')
        : t('projectTransfer.opened', { name: scenarioSession.snapshot.scenario.name }),
  );
  return true;
}

async function prepareHudPlan() {
  const source = scenario.value;
  const complete = await ensureCurrentSimulation();
  const published = publishedSimulation.value;
  if (
    !complete ||
    !published ||
    source !== scenario.value ||
    !sameScenarioSimulationInputs(published.scenario, source)
  ) {
    throw new Error(simulationError.value ?? t('timeline.export.hudSimulationFailed'));
  }
  const panels = new Map(published.run.operatorPanels.map(panel => [panel.operatorId, panel]));
  return buildHudPlan(
    source,
    trackModels.value,
    {
      frame: published.run.frame,
      resourceCurves: published.run.resourceCurves,
      rows: publishedReceiptEntries.value,
    },
    {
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

        const resolved = cast.resolutionIssue ? undefined : cast.resolved;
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
            candidate.skills.some(skill => skill.skillKey === skillKey),
        );
        const fallback =
          cast.operationType === null ? skillKey : skillTypeLabel(cast.operationType);
        const actionLabel = entry
          ? timelineSkillBlockLabel(entry, skillKey, skillSegmentLabels.value, fallback)
          : fallback;
        const slug = track.operatorAssetSlug ?? track.operatorSlug;
        return {
          name:
            skillVariantName(skillKey, t) ??
            (slug === null
              ? actionLabel
              : getOperatorCombatSkillName(
                  slug,
                  groupKey,
                  locale.value,
                  actionLabel,
                  resolved?.variantKey ?? form,
                )),
          actionLabel,
          element,
          icon:
            operator && resolved
              ? resolveOperatorSkillIcon(
                  {
                    skill: resolved.definition,
                    group: resolved.group,
                  },
                  form,
                  operator,
                )
              : undefined,
        };
      },
      switchName: t('timeline.markerLabels.controlSwitch'),
    },
  );
}

async function renderLongImage(duration: number) {
  try {
    renderAllTimelineEffects.value = true;
    await nextTick();
    const timelineMain = document.querySelector<HTMLElement>('.timeline-main');
    if (timelineMain === null) throw new Error('timeline workspace missing');
    return await captureTimelineLongImage(timelineMain, {
      durationSeconds: duration,
      pxPerFrame: pxPerFrame.value,
      prepWidth: timelineFramePx(0),
      trackHeaderWidth: TIMELINE_TRACK_HEADER_WIDTH,
    });
  } finally {
    renderAllTimelineEffects.value = false;
  }
}

const editorGameDataRepository = withProjectDefinitions(
  gameDataRepository,
  () => projectDefinitionLibrary.value,
);

/** 全局效果的展示名称：项目资产用条目名，内置效果用语言键；未解析时返回 null。 */
function globalEffectDisplayName(id: string): string | null {
  const template = projectDefinitionLibrary.value.globalEffects?.[id];
  if (template !== undefined) return template.name;
  const definition = gameDataRepository.getGlobalEffect(id);
  if (definition === null) return null;
  return definition.nameKey !== undefined && te(definition.nameKey) ? t(definition.nameKey) : id;
}

const definitionBuffNames = computed(() => {
  operatorDefinitionRevision.value;
  return collectBuffDisplayNameKeys([
    editorGameDataRepository.getCommonBuffDefinitions?.() ?? {},
    ...[
      ...editorGameDataRepository.getOperators(),
      ...editorGameDataRepository.getWeapons(),
      ...editorGameDataRepository.getGearSets(),
    ].map(owner => owner.buffDefinitions ?? {}),
  ]);
});

function captureBuffNames(published: ScenarioDocument) {
  const names = new Map<string, BuffDisplayName>(definitionBuffNames.value);
  for (const { effectId } of published.globalConfig.effects ?? []) {
    const template = projectDefinitionLibrary.value.globalEffects?.[effectId];
    const effect = gameDataRepository.getGlobalEffect(effectId);
    if (template || effect)
      names.set(
        `scenario:effect:${effectId}`,
        template ? { text: template.name } : (effect?.nameKey ?? { text: effectId }),
      );
  }
  return names;
}

const equipmentSources = computed(() => {
  operatorDefinitionRevision.value;
  return capturePublishedEquipment(editorGameDataRepository);
});
const buildSources = computed(() =>
  createCombatSources(
    scenario.value,
    capturePublishedOperatorMetadata(scenario.value, editorGameDataRepository),
    equipmentSources.value,
  ),
);

const loadoutEditor = useTimelineLoadoutEditor({
  scenario: committedScenario,
  session: scenarioSession,
  selectedTrack,
  activateTrack,
  gameData: editorGameDataRepository,
  definitionRevision: operatorDefinitionRevision,
  ids,
});

const {
  loadoutDialog,
  openLoadoutDialog: showLoadoutDialog,
  loadoutModels,
  panelResolution,
  buildAttributes,
  buildPreview,
  selectTrack,
  applyBuildPreset,
} = loadoutEditor;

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
    openLoadoutDialog({ kind: 'operator', trackIndex });
  }
}

watch(mobileLayout, () => {
  mobileAnalysisVisible.value = false;
  if (loadoutDialog.value?.kind === 'build') loadoutDialog.value = null;
});

function openLoadoutDialog(target: LoadoutDialog): void {
  if (target.kind === 'panel') return showLoadoutDialog(target);
  if (scenarioReadOnly.value) return;
  if (target.kind === 'build') return showLoadoutDialog(target);
  const group = { operator: 'operators', weapon: 'weapons', gear: 'gears' } as const;
  const source = committedScenario.value;
  void openAfterGameDataLoad(group[target.kind], () => {
    if (!scenarioReadOnly.value && committedScenario.value === source) showLoadoutDialog(target);
  });
}

const {
  enemies,
  instances: enemyInstances,
  selectedInstance: monitoredEnemyInstance,
  selectedIndex: monitoredEnemyIndex,
  selectedDefinition: selectedEnemyDefinition,
  selectDefinitionEnemy,
  selectStageEnemies,
  selectCustomEnemy,
  saveEnemyValues,
  enemyDetailOpen,
  showingEnemyOverview,
  monitoredEnemyId,
  multiEnemyEnabled,
  multiEnemyRequired,
  toggleMultiEnemy,
  openEnemyDetail,
  updateEnemyLifecycle,
  renameEnemyInstance,
  removeEnemyInstance,
  reorderEnemyInstance,
  setEnemyTarget,
  removeEnemyTarget,
  addEnemyInstance,
} = useTimelineEnemyEditor({
  scenario,
  commit: commitScenario,
  ids,
  gameData: editorGameDataRepository,
});

const trackModels = useTrackProjections(committedScenario, (track, index) => {
  void operatorDefinitionRevision.value;
  return projectTimelineTrack(track, index, editorGameDataRepository);
});
const operatorMarkers = computed(() =>
  projectOperatorMarkers(
    receiptGroups.value.actions,
    committedTracks.value,
    settings.value.automaticControlSwitches,
  ),
);

function switchDisplay(
  marker: ProjectedControlSwitch | Extract<ScenarioMarkerDocument, { kind: 'controlSwitch' }>,
  trackIndex: TrackIndex,
) {
  const kind = marker.kind === 'controlSwitch' ? 'manual' : marker.kind;
  const reasons =
    operatorMarkers.value.warnings.get(
      controlSwitchDiagnosticKey(trackIndex, marker.frame, kind),
    ) ?? [];
  const warning = reasons.map(reason => t(`timeline.skillWarnings.${reason}`)).join('\n');
  if (marker.kind === 'controlSwitch')
    return {
      ...markerBindings(marker, t('timeline.markerLabels.controlSwitch')),
      selected: isItemSelected(marker.kind, marker.id),
      dragging: itemDragging(marker.kind, marker.id),
      warning: !!warning,
      title: warning,
    };
  const label = t(
    marker.kind === 'skill'
      ? 'timeline.markerLabels.skillControlSwitch'
      : 'timeline.markerLabels.automaticControlSwitch',
  );
  const help = marker.kind === 'skill' ? label : t('timeline.header.automaticControlSwitchesHelp');
  return {
    projected: true,
    label,
    warning: !!warning,
    title: [help, warning].filter(Boolean).join('\n'),
  };
}
const castsById = computed(() => {
  const index = new Map<
    string,
    { track: TimelineTrackViewModel; model: TimelineSkillCastViewModel }
  >();
  for (const track of trackModels.value) {
    for (const model of track.skillCasts) index.set(model.id, { track, model });
  }
  return index;
});
const exportShareTracks = computed<readonly TimelineShareTrack[]>(() =>
  trackModels.value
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
            : (trackSkillViews.value[track.trackIndex]?.icon(
                cast.operationType,
                cast.source.kind === 'operatorSkill' ? cast.source.skillKey : undefined,
              ) ?? null),
      })),
    })),
);
const initialUltimateEnergyPresetMode = computed(() =>
  resolveInitialUltimateEnergyPresetMode(committedScenario.value),
);
const initialUltimateEnergyDisplayValue = computed(() => {
  const mode = initialUltimateEnergyPresetMode.value;
  if (mode === 'empty') return t('timelineGrid.toolbar.initialGaugeEmptyShort');
  if (mode === 'full') return t('timelineGrid.toolbar.initialGaugeFullShort');
  const values = committedTracks.value.flatMap(track =>
    track === null ? [] : [track.initialState.ultimateEnergy],
  );
  return values.length > 0 && values.every(value => value === values[0])
    ? String(values[0])
    : t('timelineGrid.toolbar.initialGaugeCustomShort');
});
const battleEditor = createBattleSettingsEditor(commitScenario, () =>
  trackModels.value.map(track => track.maxUltimateEnergy),
);
const selectedTrackModel = computed(() => trackModels.value[selectedTrack.value]!);
const mobileStatuses = computed(() =>
  groupMobileStatuses({
    casts: skillWindows.value,
    enemyId: monitoredEnemyId.value,
    origins: publishedOrigins.value,
    buffs: publishedStatus.value.effects.buffs,
    physical: publishedStatus.value.physical,
    attachments: attachmentBuffIds,
    iconOf: segment => buffIcon(segment) ?? resolveImage(segment.icon),
  }),
);
const mobileTracks = computed<MobileTrack[]>(() =>
  trackModels.value.map(track => {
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
              name: loadoutNames.value.weapon(loadout.weapon.weaponSlug),
              icon: resolveImage(loadout.weapon.definition.icon) ?? null,
              level: loadout.weapon.level,
            },
      gears: TRACK_GEAR_SLOTS.map(slot => {
        const gear = loadout?.gears[slot];
        return {
          slot,
          name: gear ? loadoutNames.value.gear(gear.gearSlug) : '',
          icon: resolveImage(gear?.definition.icon) ?? null,
        };
      }),
      casts: track.skillCasts.map(cast => {
        const { startFrame: visualStartFrame, endFrame } = skillWindows.value.get(cast.id)!;
        const statuses = mobileStatuses.value.get(cast.id) ?? [];
        return {
          id: cast.id,
          label: timelineCastLabel(cast, track),
          ...castSegment(cast, track),
          startFrame: cast.startFrame,
          visualStartFrame,
          durationFrames: endFrame - visualStartFrame,
          color: cast.color ?? skillAccentColor(cast.operationType, track.operatorElement),
          operationType: cast.operationType,
          disabled: cast.disabled,
          locked: cast.locked,
          combatBadges: statuses.map(({ segment, icon }) => ({
            id: segment.buffId,
            icon,
            layers: segment.layers,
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
                buffSourceName(segment),
                operatorBuffDisplayNameKeys.value,
              ),
          })),
          durationBars: mobileDurationBars(
            statuses,
            attachmentBuffIds,
            visualStartFrame -
              (skillCastPlacementActualFrames.value.get(cast.id) ?? visualStartFrame),
            compatibleSkillCastReceiptIds.value.has(cast.id)
              ? cooldownsByCast.value.get(cast.id)
              : undefined,
          ),
        };
      }),
    };
  }),
);
function resolveMobileLibrary(selection: LibraryCardSelection | null): MobileLibraryEntry[] {
  return visibleLibrary(selection).map(({ cardKey, entry, variants }) => {
    const { name, typeLabel, variantName } = skillLibraryLabels(entry);
    return {
      cardKey,
      entryKey: entry.entryKey,
      variants,
      groupLabel: variantName ?? (variants ? typeLabel : name),
      operationType: typeLabel,
      ...libraryCardContent(
        entry,
        selection,
        name,
        isSlotOperation(entry.operationType) || variants ? libraryIcon(entry) : '',
      ),
      skills: entry.skills.map(({ skillKey }) => {
        const segment = librarySegment(entry, skillKey);
        return {
          skillKey,
          segmentName: segment?.segmentName,
          icon: segment?.icon,
          label: skillLibraryTypeLabel(entry, skillKey),
        };
      }),
    };
  });
}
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
  const frames = libraryPlacementFrames(entry, skillKey);
  return {
    name: libraryVariantName(entry) ?? skillLibraryTypeLabel(entry, skillKey),
    duration: skillKey === undefined ? libraryDurationSeconds(frames) : frames / PROJECT_FPS,
    color: skillAccentColor(entry.operationType, selectedTrackModel.value.operatorElement),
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

function updateLibraryPlacementPointer(event: Pick<PointerEvent, 'clientX' | 'clientY'>): void {
  lastPlacementPointer = { x: event.clientX, y: event.clientY };
  if (libraryPlacement.value !== null) positionLibraryDragGhost(event.clientX, event.clientY);
}

const libraryTouchDrag = useLibraryTouchDrag<{
  entry: TimelineSkillLibraryEntryViewModel;
  skillKey?: string;
}>({
  allowHorizontalPickup: true,
  pickup({ entry, skillKey }, point) {
    updateLibraryPlacementPointer(point);
    beginLibraryPlacement(pointerPlacement(entry, skillKey));
  },
  move(_item, point) {
    updateLibraryPlacementPointer(point);
  },
  drop(_item, point) {
    const target = document.elementFromPoint(point.clientX, point.clientY);
    if (libraryPlacement.value && !dropLibrarySkillAt(point, target)) cancelLibraryPlacement();
  },
  cancel() {
    if (libraryPlacement.value) cancelLibraryPlacement();
  },
});
watch([mobileLayout, activeProjectScenarioId, selectedTrack], libraryTouchDrag.cancel, {
  flush: 'sync',
});

onMounted(() => {
  window.addEventListener('pointermove', updateLibraryPlacementPointer);
  window.addEventListener('contextmenu', cancelPlacementFromContextMenu, true);
});
onScopeDispose(() => {
  window.removeEventListener('pointermove', updateLibraryPlacementPointer);
  window.removeEventListener('contextmenu', cancelPlacementFromContextMenu, true);
});
watch(selectedTrack, () => {
  const placement = libraryPlacement.value;
  if (placement === null) return;
  const replacement = findPlacementEntry(placement.operationType);
  if (replacement === undefined) {
    cancelLibraryPlacement();
    return;
  }
  libraryPlacement.value =
    placement.source === 'shortcut'
      ? shortcutPlacement(replacement)
      : pointerPlacement(replacement);
});
const simulationService = new WorkerScenarioSimulationService(
  new Worker(
    new URL('../../application/simulation/scenarioSimulation.worker.ts', import.meta.url),
    {
      type: 'module',
    },
  ),
  selection => selection.capture(editorGameDataRepository),
  buildPreview,
);
const currentItemDrag = () => activeTimelineItemMove(interactionSession);
const timelinePreview = new InteractiveTimelinePreview(simulationService, async () => {
  const { createEditorSimulationService } =
    await import('../../application/simulation/editorSimulationService');
  return createEditorSimulationService(editorGameDataRepository);
});
function clearSimulationCaches() {
  simulationService.clearCache();
  timelinePreview.clearCache();
}
onScopeDispose(() => {
  timelinePreview.dispose();
  simulationService.dispose();
});
const skillPlacementTransaction = new SkillPlacementTransaction(
  simulationService,
  () => projectSnapshot.value.revision,
);
onScopeDispose(() => skillPlacementTransaction.cancel());
const {
  published: publishedSimulation,
  dragPreview,
  run: simulationRun,
  error: simulationError,
  performanceSamples: simulationPerformanceSamples,
  diagnosticsByCastId,
  simulateNow,
  ensureCurrentSimulation,
  resetPublication: resetSimulationPublication,
} = useScenarioSimulation({
  scenario,
  service: timelinePreview,
  currentDrag: currentItemDrag,
});
const buffMotion = provideBuffMotion(publishedSimulation);
watch(
  [
    currentItemDrag,
    timelineScrollLeft,
    timelineScrollTop,
    timelineViewportWidth,
    timelineViewportHeight,
    timelineZoomPercent,
    buffLayoutMode,
    timelineViewLayers,
    compactTrackHeights,
    renderAllTimelineEffects,
    timelineSeekFrame,
  ],
  buffMotion.cancel,
  { flush: 'sync' },
);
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
  publishedSources,
  publishedReceiptEntries,
  receiptGroups,
  operatorStatuses,
  publishedOrigins,
  publishedEnemies,
  enemyTimelines,
  timelineStatus,
  publishedStatus,
  dragEnemyEntities,
  hitReceipts,
  operatorPassiveUiTimelineSegments,
  comboWindowSegments,
  controlledComboCooldownBands,
  cooldownsByCast,
  enhancementsByCast,
  ultimateTimeDilationCastIds,
  publishedTimeDilationBands,
} = usePublishedSimulationDisplay(
  publishedSimulation,
  editorGameDataRepository,
  equipmentSources,
  {
    skill: timelineCastLabel,
    buffNameKeys: captureBuffNames,
    operator: name =>
      name.displayName ??
      (name.assetSlug === null
        ? t('timeline.emptyTrack')
        : getOperatorGameName(name.assetSlug, locale.value)),
    color: (cast, track) => skillAccentColor(cast.operationType, track.operatorElement),
  },
  { scenario: committedScenario, tracks: trackModels, dragPreview },
);
const publishedDetails = computed(() => {
  const history = publishedSimulation.value?.run.receiptHistory;
  return history instanceof TimelinePreview ? history.details : undefined;
});
const { result: analysisSource } = useTimelineQuery<TimelineDamageSource>(() => {
  if (!showDamageAnalysis.value && !mobileAnalysisVisible.value) return;
  const scenario = publishedSimulation.value?.scenario;
  if (!scenario) return;
  const details = publishedDetails.value;
  if (!details) return { scenario, origins: publishedOrigins.value };
  return details
    .totals(scenario.battle.simulationRange?.startFrame ?? 0)
    .then(totals => ({ scenario, totals }));
});

const operatorBuffDisplayNameKeys = computed(() => battleLogSnapshot.value?.buffDisplayNameKeys);
const dodgeMarkerResults = computed(() =>
  projectDodgeMarkerDiagnostics(receiptGroups.value.actions),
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
const selectedLibraryInspectorModel = computed(() => {
  const entry = selectedLibraryEntry.value;
  if (entry === null) return null;
  const skillKey = selectedLibrarySkill.value?.skillKey;
  const segment = skillKey ? librarySegment(entry, skillKey) : undefined;
  const { name, typeLabel } = skillLibraryLabels(entry, skillKey);
  return {
    name: segment?.segmentName ?? name,
    icon: libraryIcon(entry, skillKey),
    operatorName: operatorName(selectedTrackModel.value.operatorSlug),
    typeLabel,
    skillGroupKey: entry.skillGroupKey,
    durationFrames: libraryPlacementFrames(entry, skillKey),
    segments: skillSegments(entry, name),
  };
});
const loadoutNames = computed(() => {
  void operatorDefinitionRevision.value;
  return loadoutText(
    editorGameDataRepository,
    locale.value,
    projectDefinitionLibrary.value.gearSets,
  );
});
const loadoutIcons = computed(() =>
  loadoutModels.value.map(loadout => ({
    weaponIcon: resolveImage(loadout?.weapon?.definition.icon) ?? null,
    gearIcons: mapGearSlots(slot => resolveImage(loadout?.gears[slot]?.definition.icon) ?? null),
  })),
);
const activeGearSetLabelsByTrack = computed(() =>
  loadoutModels.value.map(loadout =>
    activeGearSets(Object.values(loadout.gears), loadoutNames.value.gearSet)
      .map(set => set.name)
      .join(' / '),
  ),
);
const trackSkillViews = computed(() =>
  loadoutModels.value.map(({ operator, trackIndex }) =>
    operator
      ? operatorSkillPresentation(
          operator.definition,
          panelResolution.value.panels.get(trackIndex)?.attributes,
        )
      : null,
  ),
);
const operatorFormNamesByTrack = computed(() =>
  loadoutModels.value.map(({ operator, trackIndex }) => {
    const formKey = trackSkillViews.value[trackIndex]?.formKey;
    if (!operator || formKey == null) return null;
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

const selectedCastModel = computed(() => {
  const id = selectedCastId.value;
  if (id === null) return null;
  const entry = castsById.value.get(id);
  if (!entry) return null;
  const { track, model } = entry;
  const document = trackDocuments.value[track.trackIndex];
  const cast = document?.skillCasts.find(candidate => candidate.id === id);
  if (!cast) return null;
  const operator = editorGameDataRepository.getOperator(track.operatorSlug ?? '');
  const currentDefinition = cast.customDefinition ?? model.resolved?.definition ?? null;
  const source = currentDefinition?.levelSource;
  return {
    model,
    trackIndex: track.trackIndex,
    cast,
    label: timelineCastLabel(model, track),
    segment: castSegment(model, track),
    currentDefinition,
    operator,
    skillLevel: source === undefined ? 1 : (document?.operator?.skillLevels[source] ?? 1),
  };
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
  const slug =
    skillGraphEditorTarget.value?.operatorSlug ?? executionTraceRequest.value?.operatorSlug;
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
const workspace = import.meta.env.DEV
  ? useProjectAssetWorkspace(
      editorGameDataRepository,
      projectDefinitionLibrary,
      projectSession,
      ensureAllGameData,
    )
  : undefined;
const workspaceProps = workspace?.current;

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

function openSkillGraphEditor(): void {
  if (scenarioReadOnly.value) return;
  const selected = selectedCastModel.value;
  if (selected?.currentDefinition == null) return;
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
  scenarioSession.commit(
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
}
type TrackActionMarker = Extract<
  ScenarioMarkerDocument,
  {
    kind: 'consumableUse' | 'pickup' | 'operatorHit' | 'dodge';
  }
>;

// 同帧重叠时，闪避覆盖交互标记，交互标记覆盖物品。
const markerOrder = { consumableUse: 0, pickup: 1, operatorHit: 1, dodge: 2 };
const markersByTrack = computed(() => {
  const groups = trackDocuments.value.map(() => ({
    controlSwitch: [] as Extract<ScenarioMarkerDocument, { kind: 'controlSwitch' }>[],
    framed: [] as TrackActionMarker[],
  }));
  for (const { point, trackIndex } of timelineItems.value.values()) {
    if (trackIndex === undefined || !point || !hasOperatorOwner(point)) continue;
    const group = groups[trackIndex]!;
    if (point.kind === 'controlSwitch') group.controlSwitch.push(point);
    else if (
      point.owner.scope === 'operator' ||
      point.kind === 'dodge' ||
      point.kind === 'consumableUse'
    )
      group.framed.push(point);
  }
  for (const group of groups)
    group.framed.sort((a, b) => markerOrder[a.kind] - markerOrder[b.kind]);
  return groups;
});

const controlSwitchRows = computed(() =>
  markersByTrack.value.map(({ controlSwitch }, index) => [
    ...controlSwitch,
    ...(operatorMarkers.value.switches[index] ?? []),
  ]),
);

function actionMarkerDisplay(marker: TrackActionMarker, trackIndex: TrackIndex) {
  let label: string;
  let title: string | undefined;
  let warning: '!' | '?' | undefined;
  let icon: string | undefined;
  let successOffset: number | undefined;
  const left = timelineFramePx(marker.frame);
  switch (marker.kind) {
    case 'consumableUse':
      label = getConsumableGameName(marker.consumableId);
      icon = resolveImage(gameDataRepository.getConsumable(marker.consumableId)?.icon);
      break;
    case 'dodge': {
      label = t(`timeline.markerLabels.${marker.mode.kind}`);
      title = dodgeMarkerDiagnosticsById.value.get(marker.id)?.join('\n');
      const status = dodgeMarkerResults.value.get(marker.id)?.status;
      if (status && status !== 'normal') warning = status === 'warning' ? '!' : '?';
      if (
        selectedMarker.value?.kind === 'dodge' &&
        selectedMarker.value.id === marker.id &&
        marker.mode.kind === 'perfectDodge' &&
        marker.mode.successDelayFrames > 0
      )
        successOffset = timelineFramePx(marker.frame + marker.mode.successDelayFrames) - left;
      break;
    }
    case 'operatorHit':
    case 'pickup':
      label = interactionMarkerTitle(marker);
      if (marker.kind === 'pickup') {
        const slug = trackDocuments.value[trackIndex]?.operator?.operatorSlug;
        if (slug) icon = pickupGroupIcon(slug, marker.group);
        if (
          !settings.value.automaticPickup &&
          marker.owner.scope === 'operator' &&
          marker.frame <= (simulationRun.value?.frame ?? -1) &&
          !operatorMarkers.value.hasPickup(marker.frame, marker.owner.trackId, marker.group)
        ) {
          title = t('timeline.markerInspector.pickupMissed');
          warning = '!';
        }
      }
      break;
  }
  return {
    ...markerBindings(marker, label),
    left,
    title: title || label,
    warning,
    icon,
    successOffset,
    selected: isItemSelected(marker.kind, marker.id),
    dragging: itemDragging(marker.kind, marker.id),
  };
}

function interactionMarkerTitle(marker: InteractionMarker) {
  if (marker.kind === 'pickup' && marker.owner.scope === 'operator') {
    const slug =
      trackDocuments.value[resolveScenarioMarkerTrack(trackDocuments.value, marker.owner)]?.operator
        ?.operatorSlug;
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
const selectedMarkerInteraction = computed(() => {
  const marker = selectedMarker.value;
  if (
    marker?.kind !== 'pickup' &&
    marker?.kind !== 'operatorHit' &&
    marker?.kind !== 'comboCooldownControl'
  )
    return;
  const index = primaryItem.value?.trackIndex;
  const slug =
    index === undefined ? undefined : trackDocuments.value[index]?.operator?.operatorSlug;
  const event = t(`timeline.markerLabels.${interactionMarkerLabel(marker)}`);
  const title = interactionMarkerTitle(marker);
  const target =
    marker.owner.scope === 'team'
      ? t('timeline.markerInspector.teamTarget')
      : slug
        ? operatorName(slug)
        : t('timeline.emptyTrack');
  return { title, event, target };
});
const selectedDodgeEffects = computed(() => {
  const marker = selectedMarker.value;
  const index = primaryItem.value?.trackIndex;
  if (marker?.kind !== 'dodge' || index === undefined) return [];
  const operatorId = trackDocuments.value[index]?.id;
  return operatorId === undefined
    ? []
    : projectDodgeMarkerEffects(publishedReceiptEntries.value, operatorId, marker.id);
});
const occupiedTrackOptions = computed(() =>
  trackDocuments.value.flatMap((track, index) =>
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
function axisSkillBlockLabel(skillCastId: string): string | undefined {
  const entry = castsById.value.get(skillCastId);
  return entry && timelineCastLabel(entry.model, entry.track);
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
const placementChains = useTrackProjections(committedScenario, trackSkillCastChains);
const publishedCastMatch = computed(() =>
  matchPublishedSkillCasts(placementChains.value, publishedSimulation.value?.scenario.tracks),
);
const compatibleSkillCastReceiptIds = computed(() => publishedCastMatch.value.ids);
const publishedCastTiming = computed(() => projectSkillCastTiming(receiptGroups.value.actions));
function compatibleFrames(field: keyof TimelineCastTiming) {
  return computed(() => {
    const compatible = compatibleSkillCastReceiptIds.value;
    return new Map([...publishedCastTiming.value[field]].filter(([id]) => compatible.has(id)));
  });
}
const skillCastActualStartFrames = compatibleFrames('starts');
const skillCastActualDurationFrames = compatibleFrames('durations');
const skillCastPlacementActualFrames = compatibleFrames('placements');
const skillCastInterruptions = compatibleFrames('interruptions');
const resolvedSkillCastStartFrames = computed(() => {
  const { placementOffsets } = publishedCastMatch.value;
  const placements = skillCastPlacementActualFrames.value;
  const starts = placementOffsets.size ? new Map(placements) : placements;
  for (const [id, offset] of placementOffsets) {
    const start = placements.get(id);
    if (start !== undefined) starts.set(id, start + offset);
  }
  return resolveSkillCastStartFrames(
    placementChains.value.flat(),
    cast => castActualDurationFrame(cast.id),
    starts,
  );
});
const timelineDragOptions = {
  interactionSession,
  viewport: timelineScroll,
  headerWidth: TIMELINE_TRACK_HEADER_WIDTH,
  rulerHeight: TIMELINE_RULER_HEIGHT,
  verticalAutoScroll: () => buffLayoutMode.value !== 'compact',
};
const {
  gesture: itemMoveGesture,
  begin: beginItemMove,
  cancel: cancelItemMove,
  discard: discardItemMove,
  consumeClick: consumeItemClick,
  refreshViewport: refreshItemMoveViewport,
} = useTimelineItemMove({
  ...timelineDragOptions,
  readOnly: scenarioReadOnly,
  scenario,
  items: timelineItems,
  selection: itemSelection,
  applySelection: applyItemSelection,
  snapFrames,
  pointerFrame: laneX =>
    timelinePxToExactFrame(
      laneX,
      battleSettings.value.prepFrames,
      pxPerFrame.value,
      prepExpanded.value,
    ),
  commit: commitScenario,
  simulate: ensureCurrentSimulation,
  blocked: () => ElMessage.warning(t('timelineGrid.action.locked')),
  prepareDelta: prepareHideUiMove,
  dropped: (event, items) => {
    itemClickSequence = null;
    if (items.length === 1 && items[0]!.ref.kind === 'skill')
      offerJoinContinuousGroup(event, items[0]!.ref.id);
  },
});
const displayedSkillCastStartFrames = computed(() =>
  projectMovingSkillCastStartFrames(resolvedSkillCastStartFrames.value, itemMoveGesture.value),
);
const skillCastGroupsByTrack = computed(() =>
  placementChains.value.map(chains =>
    chains.filter(chain => chain.casts.length > 1).map(chain => chain.casts.map(cast => cast.id)),
  ),
);
const castSpans = computed(() =>
  projectTimelineCastSpans(skillWindows.value, skillCastGroupsByTrack.value),
);
const publishedPerfectComboCastIds = computed(() =>
  simulationRun.value === null
    ? new Set<string>()
    : projectRossiComboSuccessCastIds(receiptGroups.value.actions),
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
  for (const track of trackModels.value) {
    for (const cast of track.skillCasts) {
      const kind = skillKeycapKind(cast.operationType);
      if (kind === null) continue;
      operations.push({
        id: `cast:${cast.id}`,
        kind,
        trackIndex: track.trackIndex,
        frame: displayedSkillCastStartFrames.value.get(cast.id) ?? cast.startFrame,
        ...(kind === 'combo' && perfectComboCastIds.value.has(cast.id) ? { perfect: true } : {}),
        ...(kind === 'ultimate' ? { durationFrames: castActualDurationFrame(cast.id) } : {}),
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
const hideUiPlacementReceipts = computed(() =>
  filterHideUiPlacementReceipts(receiptGroups.value.actions, compatibleSkillCastReceiptIds.value),
);
function hideUiPlacementIntervals(excluded: ReadonlySet<string> = new Set()) {
  return projectHideUiPlacementIntervals(hideUiPlacementReceipts.value, excluded);
}
const measuredHideUiFrames = computed(() => hideUiDurations(hideUiPlacementReceipts.value));
function castHideUiFrames(id: string) {
  const cast = castsById.value.get(id)?.model;
  if (!cast || cast.disabled || cast.operationType !== 'ultimate') return;
  return (
    measuredHideUiFrames.value.get(id) ??
    (cast.resolved && initialHideUiFrames(cast.resolved.definition))
  );
}
function prepareHideUiMove(plan: TimelineMovePlan, durationFor = castHideUiFrames) {
  const skills = plan.items.filter(item => item.ref.kind === 'skill');
  const intervals = hideUiPlacementIntervals(new Set(skills.map(item => item.ref.id)));
  const inputs = skills.flatMap(({ frame, ref }) =>
    frame === undefined ? [] : [placementInput(frame, durationFor(ref.id))],
  );
  return (delta: number) =>
    snapSkillPlacementDelta(
      inputs,
      Math.max(plan.minimumDelta, Math.min(plan.maximumDelta, delta)),
      intervals,
      plan.maximumDelta,
      plan.minimumDelta,
    );
}
function moveEditableTimelineItems(
  document: ScenarioDocument,
  plan: TimelineMovePlan,
  delta: number,
): ScenarioDocument {
  const snapped = prepareHideUiMove(plan)(delta);
  return snapped === null ? document : moveTimelineItems(document, plan, snapped).scenario;
}
const publishedTimeDilationPreviewFacts = computed(() =>
  prepareTimeDilationDragPreview(
    receiptGroups.value.timeDilation,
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
const visibleEffectCastIds = computed(
  () =>
    new Set(
      trackModels.value.flatMap(track =>
        isOperatorEffectsVisible(track.trackIndex) ? track.skillCasts.map(cast => cast.id) : [],
      ),
    ),
);
function isTimeDilationSourceHighlighted(castId: string): boolean {
  return (
    (castId === skillHover.castId || actionSelection.value.selectedIds.has(castId)) &&
    visibleEffectCastIds.value.has(castId)
  );
}
const timelineAxis = computed(() =>
  createTimelineAxis(battleSettings.value.prepFrames, pxPerFrame.value, prepExpanded.value),
);
const timelineWidth = computed(() =>
  timelineTotalWidth(
    displayedTimelinePrepFrames.value,
    battleSettings.value.durationFrames,
    pxPerFrame.value,
    prepExpanded.value,
  ),
);
function timelineFramePx(frame: number, prepFrames?: number): number {
  return prepFrames === undefined
    ? timelineAxis.value.x(frame)
    : frameToTimelinePx(frame, prepFrames, pxPerFrame.value, prepExpanded.value);
}
const displayedPrepWidthPx = computed(() => timelineFramePx(0, displayedTimelinePrepFrames.value));
const prepToggleLeftPx = computed(
  () =>
    TIMELINE_TRACK_HEADER_WIDTH +
    (displayedPrepWidthPx.value < 18 ? -18 : displayedPrepWidthPx.value - 18),
);
// 准备区折叠只改变原点。等长区间直接按帧数求宽，避免平移后的浮点误差改变同宽块的叠放次序。
function timelineFrameSpanPx(durationFrames: number): number {
  return Math.max(0, durationFrames * pxPerFrame.value);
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
    const observer = new ResizeObserver(entries => {
      updateTimelineViewportMetrics();
      if (entries.some(entry => entry.target === viewport)) {
        refreshItemMoveViewport();
        refreshMarqueeViewport();
      }
    });
    observer.observe(viewport);
    if (surface !== null) observer.observe(surface);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);

type CastDilationBars = readonly { readonly left: number; readonly width: number }[];
const timeDilationSegmentsByCast = computed<Map<string, CastDilationBars>>(previous => {
  const starts = displayedSkillCastStartFrames.value;
  const segments = projectCastTimeDilationSegments(
    timeDilationBands.value,
    starts,
    castActualDurationFrame,
  );
  const result = new Map<string, CastDilationBars>();
  for (const [id, intervals] of segments) {
    const bars = intervals.map(segment => ({
      left: segment.offsetFrames * pxPerFrame.value,
      width: timelineFrameSpanPx(segment.durationFrames),
    }));
    result.set(id, stableBlockItems(bars, previous?.get(id)));
  }
  return result;
});

function setCastHovered(castId: string, hovered: boolean): void {
  if (hovered) skillHover.castId = castId;
  else {
    if (skillHover.castId === castId) skillHover.castId = null;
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
  const source = castSpans.value.span(sourceCastId);
  const target = castSpans.value.span(targetCastId);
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

function alignSelectedCastToTarget(event: PointerEvent, targetCastId: string): boolean {
  if (!onlySkillsSelected.value) return false;
  const sourceCastId = actionSelection.value.primaryId;
  if (!event.altKey || sourceCastId === null || sourceCastId === targetCastId) return false;
  event.preventDefault();
  event.stopPropagation();
  const block = event.currentTarget as HTMLElement;
  const mode = alignmentMode(event, block);
  const source = castSpans.value.span(sourceCastId);
  const target = castSpans.value.span(targetCastId);
  if (source === undefined || target === undefined || source.locked) return true;
  if (source.anchorId === target.anchorId) return true;
  const frame = resolveTimelineCastAlignmentFrame({
    mode,
    targetStartFrame: target.startFrame,
    targetDurationFrames: target.durationFrames,
    sourceDurationFrames: source.durationFrames,
    snapFrames: snapFrames.value,
    minimumFrame: minimumEditableInputFrame.value,
    maximumFrame: battleSettings.value.durationFrames,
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

function castActualDurationFrame(castId: string): number {
  return (
    skillCastActualDurationFrames.value.get(castId) ??
    skillPlacementDisplayFrames(castsById.value.get(castId)?.model.durationFrames ?? 0)
  );
}

const skillWindowRows = computed<TimelineSkillWindowRows>(previous =>
  projectTimelineSkillWindowRows(
    trackModels.value,
    {
      starts: skillCastActualStartFrames.value,
      placements: displayedSkillCastStartFrames.value,
      durations: skillCastActualDurationFrames.value,
      interruptions: skillCastInterruptions.value,
    },
    previous,
  ),
);
const skillWindows = computed(() => mergeSkillRows(skillWindowRows.value.rows));
const skillTrackModels = TRACK_INDICES.map(index => computed(() => trackModels.value[index]!));
const skillLayoutRows = skillTrackModels.map((model, index) => {
  const windows = computed(() => skillWindowRows.value.rows[index]!);
  return computed(() => {
    const track = model.value;
    const layout = new Map<string, TimelineSkillBlockLayout>();
    const blocks = track.skillCasts.map(cast => {
      const { startFrame, endFrame } = windows.value.get(cast.id)!;
      return {
        id: cast.id,
        color: cast.color ?? skillAccentColor(cast.operationType, track.operatorElement),
        left: timelineFramePx(startFrame),
        width: Math.max(2, timelineFrameSpanPx(endFrame - startFrame)),
      };
    });
    // 按实际显示宽度从宽到窄叠放，同宽保留原顺序。
    blocks.sort((a, b) => b.width - a.width);
    blocks.forEach((block, stackOrder) => {
      layout.set(block.id, {
        trackIndex: track.trackIndex,
        color: block.color,
        left: block.left,
        width: block.width,
        stackOrder,
      });
    });
    return layout;
  });
});
const skillCastBlockLayout = computed(() => mergeSkillRows(skillLayoutRows.map(row => row.value)));

function timelinePixelFrame(pointerPx: number): number {
  return timelineAxis.value.frame(pointerPx);
}
function timelinePointerActualFrame(pointerPx: number): number {
  return Math.max(minimumEditableInputFrame.value, timelinePixelFrame(pointerPx));
}
function formatGuideNumber(value: number | null): string {
  if (value === null) return '--';
  return String(Math.round(value * 1000) / 1000);
}

const skillLibraryReverseIndices = computed(() =>
  trackModels.value.map(track => indexSkillLibrarySegments(track.skillLibrary)),
);

const skillResourceWarnings = computed(() =>
  indexSkillResourceWarnings(receiptGroups.value.actions),
);

function castWarningTitle(
  cast: TimelineSkillCastViewModel,
  track: TimelineTrackViewModel,
  skillLabel: string,
): string {
  const definitionUnavailable = cast.resolutionIssue !== undefined;
  const reasons = diagnosticsByCastId.value.get(cast.id);
  if (
    !definitionUnavailable &&
    (!reasons?.length || !compatibleSkillCastReceiptIds.value.has(cast.id))
  )
    return '';
  return formatSkillBlockWarnings({
    reasons: reasons ?? [],
    resourceWarnings: skillResourceWarnings.value.get(cast.id),
    skillLabel,
    definitionUnavailable,
    castLabel: axisSkillBlockLabel,
    actualSkillLabel: skillId => {
      const entries = skillLibraryReverseIndices.value[track.trackIndex]?.get(skillId);
      if (entries === undefined) return undefined;
      return [
        ...new Set(
          entries.map(entry =>
            timelineSkillBlockLabel(
              entry,
              skillId,
              skillSegmentLabels.value,
              skillTypeLabel(entry.operationType),
            ),
          ),
        ),
      ].join(' / ');
    },
    t,
  });
}

const monitoredEnemy = computed(() => monitoredEnemyInstance.value.enemy);
const monitoredEnemyName = computed(() => enemyDisplayName(monitoredEnemyInstance.value));
const enemySettingsProps = computed(() => ({
  multiEnemyEnabled: multiEnemyEnabled.value,
  selectedEnemyIndex: monitoredEnemyIndex.value + 1,
  selectedEnemyName: monitoredEnemyName.value,
  enemy: monitoredEnemy.value,
  buildAttributes: buildAttributes.value?.enemies.get(monitoredEnemyId.value),
  definition: selectedEnemyDefinition.value,
  enemies: enemies.value,
  onSelectStage: selectStageEnemies,
  onSelectDefinition: selectDefinitionEnemy,
  onSelectCustom: selectCustomEnemy,
  onSave: saveEnemyValues,
}));
const monitoredTimeline = computed(() => enemyTimelines.value?.get(monitoredEnemyId.value));
const monitoredCurves = computed(() => monitoredTimeline.value?.curves);
const enemyBuffSample = computed<EnemyBuffSample>(() => {
  const frame = timelineSeekFrame.value;
  if (frame !== null) {
    const run = simulationRun.value;
    return { kind: run && frame <= run.frame ? 'seek' : 'outside', frame };
  }
  const hit = dragPreview.value
    ? dragPreview.value.groups.vitals.findLast(
        entry => entry.event === 'DamageApplied' && entry.targetId === monitoredEnemyId.value,
      )?.frame
    : monitoredCurves.value?.lastDamageFrame;
  return hit == null ? null : { kind: 'lastHit', frame: hit };
});
const monitoredHealthCurve = computed(() => monitoredCurves.value?.health ?? null);
const monitoredPoiseCurve = computed(() => monitoredCurves.value?.poise ?? null);
const enemyEffectViz = computed(
  () => timelineStatus.value.effects.enemies.get(monitoredEnemyId.value) ?? { markers: [] },
);

const collapsedMonitorSectionCount = ref(0);
function durationBarsForCast(cast: TimelineSkillCastViewModel) {
  if (!compatibleSkillCastReceiptIds.value.has(cast.id)) return [];
  const actualStart = skillCastPlacementActualFrames.value.get(cast.id);
  const enhancements = enhancementsByCast.value.get(cast.id);
  return projectDurationBars(
    cast.operationType === 'ultimate',
    cooldownsByCast.value.get(cast.id),
    actualStart ?? cast.startFrame,
    enhancements,
    actualStart ??
      (enhancements?.length ? displayedSkillCastStartFrames.value.get(cast.id) : undefined),
  );
}

const timelineStatuses = computed(() =>
  layoutTimelineStatuses(
    timelineStatus.value.effects.buffs,
    timelineStatus.value.physical,
    operatorPassiveUiTimelineSegments.value,
  ),
);
const enemyEffectRows = computed(() =>
  layoutEnemyDetail(
    enemyEffectViz.value,
    monitoredEnemyId.value,
    timelineStatuses.value,
    attachmentBuffIds,
  ),
);
const enemyOverviewStatuses = computed(() =>
  layoutEnemyOverview(
    timelineStatus.value.effects.enemies,
    timelineStatuses.value,
    timelineStatus.value.effects.skillDamages,
    attachmentBuffIds,
    dragEnemyEntities.value,
  ),
);

function visibleOverviewDamage(id: string) {
  const hits = enemyOverviewStatuses.value.get(id)?.damageHits ?? [];
  const range = timelineViewport.tracks;
  if (!range) return hits;
  const { x } = timelineAxis.value;
  return hits.filter(hit => enemyDamageHitInView(range, x(hit.group[0]!.frame)));
}

const operatorSkillOutcomes = computed(() =>
  projectOperatorSkillOutcomes(receiptGroups.value.actions),
);

const visibleComboCooldownsByTrack = computed(() => {
  const bands = visibleComboBands(
    timelineViewport.tracks,
    controlledComboCooldownBands.value,
    timelineAxis.value.x,
  );
  return trackModels.value.map(track =>
    bands.filter(band => band.operatorId === track.operatorInstanceId),
  );
});

// 同一条轨道的技能、状态和连线共用一份布局。
const trackRows = computed(() =>
  trackModels.value.map(track => {
    const targetId = track.operatorInstanceId;
    const effectsVisible = isOperatorEffectsVisible(track.trackIndex);
    const { upper, lower, passives } = timelineStatuses.value.forOperator(targetId);
    const outcomes = operatorSkillOutcomes.value.filter(outcome => outcome.operatorId === targetId);
    const outcomeLane = Math.max(laneCount(upper), laneCount(passives));
    const layout = projectTimelineTrackEffectLayout({
      mode: buffLayoutMode.value,
      upperLaneCount: effectsVisible ? outcomeLane + (outcomes.length ? 1 : 0) : 0,
      lowerLaneCount: effectsVisible ? laneCount(lower) : 0,
      compactHeight: displayedCompactTrackHeights.value[track.trackIndex],
    });
    const effects = {
      visible: effectsVisible,
      upper,
      lower,
      passives,
      outcomes,
      outcomeLane,
      comboWindows: comboWindowSegments.value.filter(segment => segment.operatorId === targetId),
    };
    return { track, layout, effects };
  }),
);
const trackLayouts = computed(() => trackRows.value.map(row => row.layout));

const trackResize = usePointerDrag('track-resize', interactionSession);
const resizingDivider = ref<TrackIndex | null>(null);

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
  const heights = displayedCompactTrackHeights.value;
  const initialWeights = compactTrackHeights.value;
  const move = (next: PointerEvent) => {
    compactTrackHeights.value = resizeTimelineTrackPair(
      heights,
      dividerIndex,
      next.clientY - event.clientY,
    );
  };
  if (
    !trackResize.begin(event, move, release => {
      if (!release) compactTrackHeights.value = initialWeights;
      resizingDivider.value = null;
      document.documentElement.classList.remove('is-track-resizing');
    })
  )
    return;
  resizingDivider.value = dividerIndex;
  document.documentElement.classList.add('is-track-resizing');
}

function resetCompactTrackLayout(): void {
  trackResize.cancel();
  compactTrackHeights.value = compactTrackHeights.value.map(() => TIMELINE_TRACK_BASE_HEIGHT);
}

/** 各干员元素的轨道充能曲线颜色（与旧版 gauge 的干员元素色一致）。 */
const GAUGE_ELEMENT_COLORS: Readonly<Record<string, string>> = {
  electric: '#ffec3d',
  heat: '#ff5a5f',
  cryo: '#69c0ff',
  nature: '#52c41a',
  physical: '#a5a5a8',
};

function gaugeColorFor(element: TimelineTrackViewModel['operatorElement']): string {
  if (element === 'physical' && appearance.value === 'light') return 'var(--ea-fg-muted)';
  return GAUGE_ELEMENT_COLORS[element ?? ''] ?? '#00e5ff';
}

const operatorEffectsOptions = computed(() =>
  trackModels.value.flatMap(track =>
    track.operatorInstanceId === null
      ? []
      : [
          {
            trackIndex: track.trackIndex,
            name: operatorName(track.operatorSlug),
            color: gaugeColorFor(track.operatorElement),
            visible: isOperatorEffectsVisible(track.trackIndex),
          },
        ],
  ),
);
const visibleEffectTrackIndices = computed(() =>
  trackModels.value
    .filter(track => isOperatorEffectsVisible(track.trackIndex))
    .map(track => track.trackIndex),
);

function gaugeCurveFor(trackIndex: TrackIndex): OperatorUltimateEnergyCurve | null {
  const current = simulationRun.value;
  const track = trackModels.value[trackIndex];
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
      `${publishedEntityDisplayName(damage.targetId)}: ${roundHitDamage(damage.value)}${publishedRandom.value.mode === 'sampled' && damage.isCritical ? '!' : ''} ${damageElementLabel(damage.damageType)}`,
    );
  }
  for (const infliction of label.infliction) {
    parts.push(
      `${publishedEntityDisplayName(infliction.targetId)}: ${damageElementLabel(infliction.element)}${hitInflictionSuffix.value}`,
    );
  }
  return parts.join('\n');
}

const hitTargetFilter = computed(() =>
  showingEnemyOverview.value ? undefined : monitoredEnemyId.value,
);
const publishedHitOccurrences = computed(() =>
  projectTimelineHitOccurrences(hitReceipts.value, hitTargetFilter.value),
);
const hitLayout = computed(() => {
  // 只有能力实体的命中需要跟随状态行换道。普通 Buff 的移动不重算所有技能块。
  const hasEntities = operatorPassiveUiTimelineSegments.value.some(
    segment => segment.kind === 'abilityEntityCount',
  );
  return layoutTimelineHits(
    publishedHitOccurrences.value,
    simulationRun.value === null ? null : compatibleSkillCastReceiptIds.value,
    hasEntities ? timelineStatuses.value.operatorPassives : new Map(),
    hasEntities ? enemyEffectRows.value.entityLanes : new Map(),
    hitMarkerTitle,
  );
});
const mobileStandaloneDamage = computed(() =>
  projectHitDamageReceipts(publishedStatus.value.effects.standaloneDamages, publishedOrigins.value),
);
const mobileSelectedDamage = computed<MobileCastDamage>(() => {
  const cast = selectedCastModel.value?.model;
  const selection = cast && hitLayout.value.forCast(cast);
  if (!cast || !selection) return { hitMarkers: [], effectHits: [] };
  if (selection.kind === 'preview') {
    return {
      hitMarkers: selection.hits.map(marker => ({
        hitId: marker.hitId,
        frame: cast.startFrame + marker.frameOffset,
        damage: 0,
      })),
      effectHits: [],
    };
  }
  return mobileCastDamage(
    cast.id,
    hitTargetFilter.value,
    selection.hits,
    hitReceipts.value.damages,
    mobileStandaloneDamage.value,
  );
});
interface BlockHit extends TimelineHitMarkerView {
  label?: TimelineHitEffectLabel;
}

function castHitMarkers(cast: TimelineSkillCastViewModel, scale: number): BlockHit[] {
  const selection = hitLayout.value.forCast(cast);
  if (!selection) return [];
  if (selection.kind === 'preview') {
    return selection.hits.map(({ stepKey, hitId, frameOffset }) => ({
      stepKey,
      hitId,
      leftPx: frameOffset * scale,
    }));
  }
  const publishedStartFrame = skillCastActualStartFrames.value.get(cast.id) ?? cast.startFrame;
  return selection.hits.map(hit => ({
    stepKey: hit.stepKey,
    hitId: hit.hitId,
    executionFrame: hit.frame,
    leftPx: (hit.frame - publishedStartFrame) * scale,
    triggered: hit.triggered,
    stackIndex: hit.stackIndex,
    linkBuffed: hit.linkBuffed,
    hasOverride: hit.hasOverride,
    label: hit.label,
  }));
}

// 悬停、框选和高亮只改变交互状态，保留各技能块已有的命中和持续条。
const actionBlockLabels = computed(() => ({
  lockedText: t('actionItem.lockedTitle'),
  disabledText: t('actionItem.disabledTitle'),
  editedText: t('actionItem.editedTitle'),
  warningFallbackText: t('common.warning'),
}));

interface SkillBlockModel {
  cast: TimelineSkillCastViewModel;
  layout: TimelineSkillBlockLayout;
  hits: readonly TimelineHitMarkerView[];
  display: TimelineBlockDisplay;
}

// 每轨单独订阅布局。移动其他轨道时，沿用本轨已裁剪的命中、持续条和提示。
const visibleSkillBlocksByTrack = skillTrackModels.map((model, trackIndex) => {
  const skillBlockContents = computed(() => {
    const track = model.value;
    const scale = pxPerFrame.value;
    const visible = isOperatorEffectsVisible(track.trackIndex);
    const showHits = visible && timelineViewLayers.value.hitMarkers;
    const showDecorations = visible && timelineViewLayers.value.skillDecorations;
    return {
      track,
      showDecorations,
      contents: track.skillCasts.map(cast => ({
        cast,
        hits: showHits ? castHitMarkers(cast, scale) : [],
        bars: showDecorations ? durationBarsForCast(cast) : undefined,
      })),
    };
  });

  return computed<SkillBlockModel[]>(previous => {
    const range = timelineViewport.tracks;
    const layouts = skillLayoutRows[trackIndex]!.value;
    const scale = pxPerFrame.value;
    const connecting = connectionDrag.value?.skillCastId;
    const dragging = draggingPlan.value !== null;
    const { track, showDecorations, contents } = skillBlockContents.value;
    const prior = new Map(previous?.map(block => [block.cast.id, block]));
    const blocks: SkillBlockModel[] = [];
    for (const { cast, hits: allHits, bars } of contents) {
      const layout = layouts.get(cast.id)!;
      const hits = visibleSkillBlockHits(
        range,
        layout,
        allHits,
        bars,
        scale,
        isItemSelected('skill', cast.id) ||
          connecting === cast.id ||
          (dragging && itemDragging('skill', cast.id)),
      );
      if (!hits) continue;
      const old = prior.get(cast.id);
      const label = timelineCastLabel(cast, track);
      blocks.push({
        cast,
        layout,
        hits: stableBlockItems(
          hits.map(({ label, ...hit }) => (label ? { ...hit, title: hitMarkerTitle(label) } : hit)),
          old?.hits,
        ),
        display: {
          label,
          segment: castSegment(cast, track),
          showDecorations,
          warningText: castWarningTitle(cast, track, label),
          durationBars: bars && stableBlockItems(bars, old?.display.durationBars),
        },
      });
    }
    return blocks;
  });
});

const hitDetailTarget = useSimulationReceiptSelection(publishedReceiptEntries);
const hitDetail = computed(() => {
  const target = hitDetailTarget.value;
  const published = publishedSimulation.value;
  if (target === null || !published) return null;
  if (typeof target !== 'number') {
    return projectPublishedHitDetail(
      published.scenario,
      hitReceipts.value,
      target,
      hitTargetFilter.value,
    );
  }
  const entry = publishedOrigins.value.receipt(target);
  if (entry?.event !== 'DamageApplied') return null;
  if (mobileLayout.value) return { entries: [entry] };
  const groups = showingEnemyOverview.value
    ? entry.targetId === undefined
      ? undefined
      : enemyOverviewStatuses.value.get(entry.targetId)?.damageHits
    : enemyEffectRows.value.damageHits;
  return {
    entries: groups?.find(hit => hit.group.some(damage => damage.sequence === target))?.group ?? [],
  };
});
const hitDetailEntries = computed(() => hitDetail.value?.entries ?? []);

function hitBuffStackLabel(kind: 'id' | 'tag', key: string) {
  const id =
    kind === 'id'
      ? key
      : elementalAttachments.buffs.find(
          buff => buff.role?.kind === 'elementalAttachment' && buff.applyTags?.includes(key),
        )?.id;
  return id === undefined ? undefined : buffNames.value(id);
}
function damageSourceDescription(entry: CombatReceiptEntry, names = publishedObjectNames.value) {
  const name = names.sourceName({ kind: 'receipt', sequence: entry.sequence });
  if (typeof entry.data?.spellBurstType === 'string')
    return t(`timeline.skillEditing.spellBurstTypes.${entry.data.spellBurstType}`);
  if (entry.data?.reactionDamageKind !== undefined) return name;
  return [entry.sourceId && publishedOperatorInstanceName(entry.sourceId), name]
    .filter(Boolean)
    .join(' · ');
}

function enemyDamageHitTitle(group: readonly CombatReceiptEntry[], showSource = true) {
  return group
    .map(entry => {
      const target = entry.targetId && publishedEntityDisplayName(entry.targetId);
      const label = [target, showSource && damageSourceDescription(entry, statusObjectNames.value)]
        .filter(Boolean)
        .join(' · ');
      const damage = roundHitDamage(Number(entry.data?.expectedDamage ?? entry.data?.value ?? 0));
      return label ? `${label}: ${damage}` : String(damage);
    })
    .join('\n');
}

const statusObjectIcon = computed(() =>
  dragPreview.value
    ? createCombatObjectIconResolver(
        dragPreview.value.groups.operatorStates,
        publishedSources.value,
      )
    : publishedObjectIcon.value,
);
function standaloneDamageIcon(entry: CombatReceiptEntry) {
  const { sourceId, sequence, data } = entry;
  const origins = timelineStatus.value.origins;
  const icon = statusObjectIcon.value;
  if (sourceId && typeof data?.castId === 'string') {
    const action = origins.get({ kind: 'action', ownerId: sourceId, actionId: data.castId });
    const source = icon(action, sequence);
    if (source) return source;
  }
  return icon(origins.get({ kind: 'receipt', sequence }), sequence);
}

function hitWeaknessBreakOptions(targetId: string) {
  const enemy = publishedEnemies.value.get(targetId)?.enemy;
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
  const detail = hitDetail.value;
  const sourceId =
    detail && 'track' in detail
      ? detail.track.id
      : detail?.entries.find(hit => hit.sequence === sequence)?.sourceId;
  return resolveOperatorPanelContributionSourceLabel(entry, {
    operator: sourceId === undefined ? null : (publishedSources.value.owners.get(sourceId) ?? null),
    weapons: publishedSources.value.weapons,
    locale: locale.value,
    translate: t,
  });
}

// 辅助线逐像素跟随鼠标，信息面板只在跨帧时重新采样，不重建整场战斗的 HUD。
const guideSampleFrame = computed(() => cursorGuide.value?.sampleFrame ?? 0);
const cursorGuideMetrics = computed(() => {
  const frame = guideSampleFrame.value;
  let sp: string | null = null;
  let poise: string | null = null;
  let enemyHealth: string | null = null;
  const gauges: TimelineCursorGaugeRow[] = [];
  const current = simulationRun.value;
  const healthCurve = monitoredHealthCurve.value;
  const poiseCurve = monitoredPoiseCurve.value;
  if (current !== null && frame <= current.frame && healthCurve && poiseCurve) {
    const resources = current.resourceCurves;
    sp = String(Math.floor(sampleStepCurve(resources.sp.points, frame).value ?? 0));
    const hp = Math.floor(sampleStepCurve(healthCurve.points, frame).value ?? 0);
    enemyHealth = `${hp.toLocaleString()} / ${Math.floor(healthCurve.maxValue).toLocaleString()}`;
    if (poiseCurve.maxValue > 0) {
      const value = Math.floor(sampleStepCurve(poiseCurve.points, frame).value ?? 0);
      poise = `${value}/${Math.floor(poiseMaximumAt(poiseCurve, frame))}`;
    }
    for (const curve of resources.ultimateEnergy) {
      const operator = publishedSources.value.owners.get(curve.operatorId);
      if (!operator) continue;
      const energy = sampleStepCurve(curve.points, frame).value;
      gauges.push({
        id: curve.operatorId,
        name: publishedOperatorName(operator.slug),
        current: formatGuideNumber(energy),
        max: formatGuideNumber(curve.maxValue),
        color: gaugeColorFor(operator.element),
        isFull: energy !== null && energy >= curve.maxValue,
      });
    }
  }
  return { time: formatTimelineFrame(frame), sp, poise, enemyHealth, gauges };
});

const cursorEnemyEffects = computed(() => {
  const { buffs, overflow } = summarizeActiveEnemyBuffs(
    enemyEffectRows.value.segments,
    guideSampleFrame.value,
    mobileLayout.value ? 8 : 10,
  );
  return {
    effects: buffs.map(segment => ({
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
    })),
    overflow,
  };
});

function publishedOperatorName(slug: string | null): string {
  if (slug === null) return t('timeline.emptyTrack');
  const metadata = publishedSources.value.operators.get(slug);
  return metadata?.displayName ?? getOperatorGameName(metadata?.assetSlug ?? slug, locale.value);
}

function publishedOperatorInstanceName(operatorId: string): string {
  const slug = publishedSources.value.owners.get(operatorId)?.slug;
  return slug === undefined ? operatorId : publishedOperatorName(slug);
}

const publishedObjectIcon = computed(() =>
  createCombatObjectIconResolver(receiptGroups.value.operatorStates, publishedSources.value),
);

function operatorName(slug: string | null): string {
  if (slug === null) return t('timeline.emptyTrack');
  return loadoutNames.value.operator(slug);
}

function enemyName(enemyId: string): string {
  return getEnemyGameName(enemyId, locale.value);
}

type BuffPresentationSource = {
  readonly sourceId?: string;
  readonly sourceActionId?: string;
  readonly targetId?: string;
  readonly instanceId?: number;
  readonly buffId?: string;
};

function contingencyContractBuffName(segment: BuffPresentationSource): string | undefined {
  const presentation = resolveContingencyContractBuffPresentation(
    segment.sourceActionId,
    publishedSimulation.value?.scenario.mechanics.selections ?? [],
  );
  return presentation === undefined
    ? undefined
    : localizedContingencyContractTagName(presentation.tag, locale.value);
}

const buffNames = computed(() => {
  const keys = operatorBuffDisplayNameKeys.value;
  return createTimelineLabelLookup(id => {
    const name = resolveBuffDisplayName(id, { t, te }, undefined, undefined, keys);
    return name === id ? undefined : name;
  });
});

const objectOwnName: CombatObjectOwnName = node => {
  if (node.ref.kind === 'enemy') {
    const instance = publishedEnemies.value.get(node.ref.enemyId);
    return instance && enemyDisplayName(instance);
  }
  if (node.ref.kind === 'buff' && typeof node.fact?.data?.buffId === 'string')
    return buffNames.value(node.fact.data.buffId);
  if (node.ref.kind === 'abilityEntity' && typeof node.fact?.data?.abilityEntityId === 'string') {
    const key = operatorStatuses.value.entityNames.get(node.fact.data.abilityEntityId);
    return key === undefined ? undefined : t(key);
  }
  if (node.ref.kind === 'action')
    return buffSourceName({ sourceId: node.ref.ownerId, sourceActionId: node.ref.actionId });
  if (node.ref.kind === 'operator') {
    const operator = publishedSources.value.owners.get(node.ref.operatorId);
    return operator && publishedOperatorName(operator.slug);
  }
  return undefined;
};
const publishedObjects = computed(() => ({
  origins: publishedOrigins.value,
  details: publishedDetails.value,
  operatorLabel: publishedEntityDisplayName,
  objectIcon: publishedObjectIcon.value,
  objectName: objectOwnName,
  actionPresentation: publishedActionPresentation,
}));
const publishedObjectNames = computed(() =>
  createCombatObjectNameResolver(publishedOrigins.value, objectOwnName),
);
const statusObjectNames = computed(() =>
  dragPreview.value
    ? createCombatObjectNameResolver(timelineStatus.value.origins, objectOwnName)
    : publishedObjectNames.value,
);

const publishedEntityNames = computed(() => {
  const names = publishedObjectNames.value;
  return createTimelineLabelLookup(id => names.display(runtimeTargetFromEntityId(id)) ?? id);
});
function publishedEntityDisplayName(id: string): string {
  return publishedEntityNames.value(id);
}

const buffLabels = { displayName: buffDisplayName, icon: buffIcon, sourceName: buffSourceName };
const trackBuffs = useBuffPresentation(buffLabels, { t, te }, 'track');
const enemyBuffs = useBuffPresentation(buffLabels, { t, te }, 'enemy');

function buffDisplayName(segment: BuffPresentationSource): string | undefined {
  const own = segment.buffId === undefined ? undefined : buffNames.value(segment.buffId);
  if (own !== undefined) return own;
  if (segment.targetId !== undefined && segment.instanceId !== undefined) {
    const name = statusObjectNames.value.display({
      kind: 'buff',
      ownerId: segment.targetId,
      instanceId: segment.instanceId,
    });
    if (name !== undefined) return name;
  }
  return contingencyContractBuffName(segment);
}

function buffIcon(segment: BuffPresentationSource): string | undefined {
  const sources = publishedSources.value;
  return sources.buffIcon(sources.resolve(segment));
}
function buffSourceName(segment: BuffPresentationSource): string | undefined {
  if (segment.targetId !== undefined && segment.instanceId !== undefined) {
    const name = statusObjectNames.value.sourceName({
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
  const source = publishedSources.value.resolve(segment);
  return source === undefined ? undefined : publishedBuffSourceName(source);
}

function buildModifierSourceName(source: {
  sourceId: string;
  sourceActionId: string;
}): string | undefined {
  const origin = buildSources.value.resolve(source);
  return origin === undefined ? undefined : publishedBuffSourceName(origin);
}

function publishedBuffSourceName(source: PublishedBuffSource): string {
  switch (source.kind) {
    case 'custom':
      return source.name;
    case 'skill': {
      const variantName = skillVariantName(source.key, t);
      if (variantName) return variantName;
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
    }
    case 'weapon':
      return source.name ?? getWeaponGameName(source.slug, locale.value);
    case 'gear':
      return source.name ?? getGearPieceGameName(source.slug, locale.value);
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
  const source = publishedSources.value.resolve({ sourceId: ownerId, sourceActionId: actionId });
  if (!source) return;
  let name = publishedBuffSourceName(source);
  if (!name) return;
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
  if (dragPreview.value) return;
  buffDetailTarget.value = target;
}

function openEnemyDamageDetail(sequence: number) {
  if (!dragPreview.value) hitDetailTarget.value = sequence;
}

function openOperatorPassiveUiDetail(
  segment: PositionedOperatorPassiveUiTimelineSegment,
  title: string,
): void {
  passiveUiDetailSegment.value = segment;
  passiveUiDetailTitle.value = title;
}

function skillLibraryEntryName(
  entry: TimelineSkillLibraryEntryViewModel,
  track = selectedTrackModel.value,
): string {
  const assetSlug = track.operatorAssetSlug;
  if (assetSlug === null) return entry.variantKey ?? entry.skillGroupKey;
  const nameEntry =
    entry.operationType === 'finisher' || entry.operationType === 'plungingAttack'
      ? (track.skillLibrary.find(
          candidate =>
            candidate.operationType === 'basicAttack' && candidate.variantKey === undefined,
        ) ?? entry)
      : entry;
  return getOperatorCombatSkillName(
    assetSlug,
    nameEntry.skillGroupKey,
    locale.value,
    undefined,
    nameEntry.variantKey ?? trackSkillViews.value[track.trackIndex]?.formKey,
  );
}

const skillSegmentLabels = computed<TimelineSkillSegmentLabels>(() => ({
  heavyAttack: t('skillType.heavyAttack'),
  battleSkill: t('skillType.skill'),
  comboSkill: t('skillType.link'),
  ultimate: t('skillType.ultimate'),
  formatName: (nameKey, baseName, short) => operationName(nameKey, baseName, short, { t, te }),
}));

function isSlotOperation(type: OperationType) {
  return type === 'battleSkill' || type === 'comboSkill' || type === 'ultimate';
}

function distinctSkillIcons(icons: readonly (string | undefined)[]) {
  return icons.some(icon => icon !== icons[0]) ? icons : undefined;
}

// 同一技能可能被多组引用。按轨道预先解析展示信息，拖动只查表。
const segmentViewsByTrack = skillTrackModels.map(model =>
  computed(() => {
    const track = model.value;
    const groups = new Map<string, Map<string, TimelineSkillSegmentDisplay>>();
    for (const entry of track.skillLibrary) {
      if (!isSlotOperation(entry.operationType)) continue;
      const segmentName = libraryVariantName(entry);
      if (entry.skills.length < 2 && !segmentName) continue;
      const segments =
        groups.get(entry.skillGroupKey) ?? new Map<string, TimelineSkillSegmentDisplay>();
      groups.set(entry.skillGroupKey, segments);
      if (segmentName) {
        // 只有块上的短标签无法说明招式时，才在悬停和详情里补全名称。
        const { skillKey } = entry.skills[0]!;
        if (skillLibraryTypeLabel(entry, skillKey) !== segmentName)
          segments.set(skillKey, { segmentName });
        continue;
      }
      const view = trackSkillViews.value[track.trackIndex];
      const icons = distinctSkillIcons(
        entry.skills.map(skill => view?.icon(entry.operationType, skill.skillKey)),
      );
      for (const [i, { skillKey }] of entry.skills.entries()) {
        const shortLabel = skillSegmentLabel(entry, skillKey, skillSegmentLabels.value, 'library');
        if (!shortLabel) continue;
        segments.set(skillKey, {
          shortLabel,
          segmentName: skillSegmentName(skillKey, t, () => skillLibraryEntryName(entry, track)),
          icon: icons?.[i],
        });
      }
    }
    return groups;
  }),
);

function librarySegment(entry: TimelineSkillLibraryEntryViewModel, skillKey: string) {
  if (entry.skills.length < 2) return;
  return segmentViewsByTrack[selectedTrack.value]!.value.get(entry.skillGroupKey)?.get(skillKey);
}

const skillSlotAtFrame = computed(() => indexSkillSlotChanges(receiptGroups.value.actions));
const lastActionFrame = computed(() => lastSkillActionFrame(publishedCastTiming.value));
const libraryOperator = computed(
  () => loadoutModels.value[selectedTrack.value]?.operator?.definition,
);
const basicAttackBindings = computed(() => {
  const operator = libraryOperator.value;
  return operator && collectBasicAttackBindings(operator);
});
const basicAttackAtFrame = computed(() => {
  const bindings = basicAttackBindings.value;
  const id = selectedTrackModel.value.operatorInstanceId;
  if (id && bindings?.size)
    return indexBasicAttackChanges(bindings, id, receiptGroups.value.effects);
});
const librarySample = computed(() => {
  const track = selectedTrackModel.value;
  // 只有主动定位才覆盖默认接续位置，桌面鼠标经过轨道时保持不变。
  const guideFrame = mobileLayout.value ? cursorGuide.value?.sampleFrame : undefined;
  const seek = guideFrame ?? timelineSeekFrame.value;
  const frame = seek ?? lastActionFrame.value;
  const published = publishedSimulation.value;
  const source = published?.scenario.tracks[track.trackIndex];
  if (
    !published ||
    published.scenario.id !== activeProjectScenarioId.value ||
    source?.id !== track.operatorInstanceId ||
    source.operator?.operatorSlug !== track.operatorSlug ||
    frame > published.run.frame
  )
    return;
  return { operatorId: source.id, frame, seek };
});

const libraryGroups = computed(() =>
  groupSkillLibrary(selectedTrackModel.value.skillLibrary).map(group => ({
    ...group,
    icons:
      group.choices.length > 1
        ? distinctSkillIcons(group.choices.map(choice => libraryIcon(choice)))
        : undefined,
  })),
);
const variantSample = computed<LibrarySample | undefined>(previous => {
  // 拖动期间沿用当前形态，不从中间结果反复重建换槽和普攻模式索引。
  if (draggingPlan.value && previous?.operatorId === selectedTrackModel.value.operatorInstanceId)
    return previous;
  const sample = librarySample.value;
  if (!sample) return;
  // 续排用最后一次操作的帧末。插入时用该帧输入前的形态。
  const frame = sample.seek === null ? sample.frame : sample.frame - 1;
  return {
    operatorId: sample.operatorId,
    frame,
    slotAtFrame: skillSlotAtFrame.value,
    basicAttack: basicAttackAtFrame.value?.(frame),
  };
});
const recommendedGroups = computed(() =>
  libraryGroups.value.map(group => {
    const sample = group.choices.length > 1 ? variantSample.value : undefined;
    const recommended = sample && recommendLibraryEntry(group, libraryOperator.value, sample);
    return { ...group, recommended };
  }),
);

function libraryVariantName(entry: TimelineSkillLibraryEntryViewModel) {
  if (entry.nameKey && entry.skills.length === 1)
    return skillVariantName(entry.skills[0]!.skillKey, t);
}

function skillLibraryLabels(entry: TimelineSkillLibraryEntryViewModel, skillKey?: string) {
  const variantName = libraryVariantName(entry);
  return {
    variantName,
    name:
      variantName ??
      skillLibraryEntryName(skillLibraryNameEntry(entry, selectedTrackModel.value.skillLibrary)),
    typeLabel: variantName
      ? skillTypeLabel(entry.operationType)
      : skillLibraryTypeLabel(entry, skillKey),
  };
}

function skillVariantLabel(entry: TimelineSkillLibraryEntryViewModel) {
  if (!entry.nameKey) return t('skillNames.normal');
  const name = libraryVariantName(entry);
  if (name) return name;
  const key = `${entry.nameKey}.variant`;
  return te(key) ? t(key) : skillLibraryTypeLabel(entry);
}

function visibleLibrary(selection: LibraryCardSelection | null) {
  return recommendedGroups.value.map(({ base, choices, icons, recommended }) => {
    const selected = choices.find(choice => choice.entryKey === selection?.entryKey);
    return {
      cardKey: base.entryKey,
      entry: selected ?? recommended ?? base,
      variants:
        choices.length < 2
          ? undefined
          : choices.map((choice, index) => ({
              entryKey: choice.entryKey,
              label: skillVariantLabel(choice),
              icon: icons?.[index],
              recommended: !selected && choice === recommended,
              selected: choice === selected,
            })),
    };
  });
}

function automaticLibrarySkillKey(entry: TimelineSkillLibraryEntryViewModel) {
  if (entry.skills.length < 2) return;
  if (entry.operationType === 'basicAttack') {
    if (!basicAttackBindings.value?.size) return;
    const binding = variantSample.value?.basicAttack;
    if (
      binding?.kind === 'override' &&
      entry.skills.some(skill => skill.skillKey === binding.skillKey)
    )
      return binding.skillKey;
    return;
  }
  if (entry.variantKey || !isSlotOperation(entry.operationType)) return;
  const operator = libraryOperator.value;
  const route = operator?.playerActionRoutes?.[entry.operationType];
  if (route?.kind !== 'skillSlot') return;
  const slot = operator?.skillSlots?.find(slot => slot.key === route.skillSlotKey);
  if (!slot || slot.baseSkillKey !== entry.skills[0]?.skillKey) return;
  const sample = librarySample.value;
  if (!sample) return;
  const key = skillSlotAtFrame.value(sample.operatorId, slot.key, sample.frame);
  if (key && key !== slot.baseSkillKey && entry.skills.some(skill => skill.skillKey === key))
    return key;
}

// 同一形态内，推荐段只切换图标和分段提示，手动选段才切换名称与时长。
function libraryCardContent(
  entry: TimelineSkillLibraryEntryViewModel,
  selection: LibraryCardSelection | null,
  name: string,
  icon: string,
) {
  const selected = selection?.entryKey === entry.entryKey;
  const recommendedSkillKey = selected ? undefined : automaticLibrarySkillKey(entry);
  const key = selected ? selection.skillKey : recommendedSkillKey;
  const segment = key ? librarySegment(entry, key) : undefined;
  const accentColor = skillAccentColor(
    entry.operationType,
    selectedTrackModel.value.operatorElement,
  );
  return {
    recommendedSkillKey,
    groupSelected: selected && key === undefined,
    accentColor,
    edgeColor: appearance.value === 'light' ? lightTrackColors(accentColor).edge : accentColor,
    name: selected && segment?.segmentName ? segment.segmentName : name,
    icon: segment?.icon ?? icon,
    durationFrames: libraryPlacementFrames(entry, selected && segment ? key : undefined),
  };
}

function castSegment(cast: TimelineSkillCastViewModel, track: TimelineTrackViewModel) {
  if (!cast.resolved || cast.resolutionIssue) return undefined;
  const { group, definition } = cast.resolved;
  return segmentViewsByTrack[track.trackIndex]!.value.get(group.key)?.get(definition.key);
}

function skillLibraryTypeLabel(
  entry: TimelineSkillLibraryEntryViewModel,
  skillKey?: string,
): string {
  const type = skillTypeLabel(entry.operationType);
  return skillKey
    ? timelineSkillBlockLabel(entry, skillKey, skillSegmentLabels.value, type)
    : operationName(entry.nameKey, type, false, { t, te });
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
  cast: Pick<TimelineSkillCastViewModel, 'operationType' | 'source'>,
  track: Pick<TimelineTrackViewModel, 'skillLibrary'>,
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
    : timelineSkillBlockLabel(entry, source.skillKey, skillSegmentLabels.value, fallbackLabel);
}

const OPERATOR_ELEMENT_SKILL_COLORS: Readonly<Record<string, string>> = {
  heat: '#ff4d4f',
  cryo: '#00e5ff',
  electric: '#ffbf00',
  nature: '#52c41a',
  physical: '#e0e0e0',
};

/**
 * 普攻、连携、处决和下落攻击由技能类型定色，
 * 战技与终结技继承干员属性色。轮廓差异仍由 TimelineActionBlock 的技能类型样式负责。
 */
function skillAccentColor(
  operationType: string | null,
  element: TimelineTrackViewModel['operatorElement'],
): string {
  if (
    operationType === 'basicAttack' ||
    operationType === 'comboSkill' ||
    operationType === 'finisher' ||
    operationType === 'plungingAttack'
  )
    return skillTypeColor(operationType);
  if (element !== undefined && element !== null)
    return OPERATOR_ELEMENT_SKILL_COLORS[element] ?? '#8c8c8c';
  return skillTypeColor(operationType);
}

function libraryIcon(
  entry: TimelineSkillLibraryEntryViewModel,
  skillKey = entry.skills[0]?.skillKey,
): string {
  return trackSkillViews.value[selectedTrack.value]?.icon(entry.operationType, skillKey) ?? '';
}

function libraryDurationSeconds(frames: number): number {
  return Math.round((frames / PROJECT_FPS) * 1000) / 1000;
}

function activateTrack(trackIndex: TrackIndex, selectWholeTrack: boolean): void {
  selectedTrack.value = trackIndex;
  timelineFocus.value = selectWholeTrack ? { kind: 'track' } : null;
  if (connectionMenu.value) timelineMenu.value = null;
}

function clearTimelineSelection(): void {
  activateTrack(selectedTrack.value, false);
}

function selectLibrarySkill(entryKey: string, skillKey?: string): void {
  cancelLibraryPlacement();
  timelineFocus.value = {
    kind: 'library',
    entryKey,
    ...(skillKey === undefined ? {} : { skillKey }),
  };
}

function isTrackIdentitySelected(trackIndex: TrackIndex): boolean {
  return timelineFocus.value?.kind === 'track' && selectedTrack.value === trackIndex;
}

function locateBattleLogEntry(frame: number, castId: string | null): void {
  const targetFrame = Math.max(
    -battleSettings.value.prepFrames,
    Math.min(battleSettings.value.durationFrames, frame),
  );
  setCursorFrame(targetFrame);
  if (castId !== null) selectItem('skill', castId);
  void nextTick(() => {
    const viewport = timelineScroll.value;
    if (viewport === null) return;
    const targetLeft =
      TIMELINE_TRACK_HEADER_WIDTH + timelineFramePx(targetFrame) - viewport.clientWidth / 2;
    viewport.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  });
}

const {
  enabled: connectionToolEnabled,
  preview: connectionDrag,
  start: beginConnectionDrag,
  toggle: toggleConnectionTool,
} = useTimelineConnectionDrag({
  session: interactionSession,
  surface: timelineSurface,
  scenario,
  readOnly: scenarioReadOnly,
  commit: commitScenario,
  allocateId: () => ids.allocate('connection'),
});

function deleteTimelineConnection(connectionId: string): boolean {
  const deleted = commitScenario('removeTimelineConnection', current =>
    removeTimelineConnection(current, connectionId),
  );
  if (deleted && connectionMenu.value?.id === connectionId) timelineMenu.value = null;
  return deleted;
}

function selectTimelineConnection(connectionId: string): void {
  timelineFocus.value =
    selectedConnectionId.value === connectionId ? null : { kind: 'connection', id: connectionId };
}

function openConnectionContextMenu(event: MouseEvent, connectionId: string): void {
  if (scenarioReadOnly.value) return;
  timelineFocus.value = { kind: 'connection', id: connectionId };
  timelineMenu.value = { kind: 'connection', id: connectionId, x: event.clientX, y: event.clientY };
}

function updateConnectionContextPort(side: 'from' | 'to', port: TimelineConnectionPort): void {
  const target = connectionMenu.value;
  if (target === null) return;
  updateSelectedCastConnection(target.id, side === 'from' ? { fromPort: port } : { toPort: port });
  timelineMenu.value = null;
}

function beginConnectionRetarget(event: PointerEvent, connectionId: string): void {
  const from = scenario.value.connections.find(entry => entry.id === connectionId)?.from;
  if (
    from &&
    beginConnectionDrag(event, from.skillCastId, connectionPort(from.port, 'right'), connectionId)
  )
    timelineFocus.value = { kind: 'connection', id: connectionId };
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
  if (item?.trackIndex !== undefined) selectedTrack.value = item.trackIndex;
  timelineFocus.value = selection.selectedIds.size ? { kind: 'items', selection } : null;
  if (connectionMenu.value) timelineMenu.value = null;
}
function selectItem(kind: TimelineItemKind, id: string, additive = false, preserve = false): void {
  const item = timelineItems.value.get(timelineItemKey({ kind, id }));
  if (!item) return;
  const current =
    additive && selectedItems.value.some(selected => !selected.multiple)
      ? createEmptyTimelineActionSelection()
      : itemSelection.value;
  applyItemSelection(selectTimelineItem(current, item, additive, preserve));
}
function isItemSelected(kind: TimelineItemKind, id: string): boolean {
  return itemSelection.value.selectedIds.has(timelineItemKey({ kind, id }));
}
const draggingPlan = computed(() => {
  const gesture = itemMoveGesture.value;
  return gesture?.dragStarted && !gesture.committed ? gesture.plan : null;
});
const draggingItemKeys = computed(() => new Set(draggingPlan.value?.items.map(item => item.key)));
function itemDragging(kind: TimelineItemKind, id: string): boolean {
  return draggingItemKeys.value.has(timelineItemKey({ kind, id }));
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
function beginCastMove(event: PointerEvent, id: string): void {
  if (scenarioReadOnly.value || alignSelectedCastToTarget(event, id)) return;
  beginItemMove(event, timelineItemKey({ kind: 'skill', id }));
}
const libraryCards = computed(() => {
  return visibleLibrary(activeLibrarySelection.value).map(({ cardKey, entry, variants }) => {
    const { name, typeLabel } = skillLibraryLabels(entry);
    const { durationFrames, ...card } = libraryCardContent(
      entry,
      activeLibrarySelection.value,
      name,
      libraryIcon(entry),
    );
    return {
      cardKey,
      entry,
      display: {
        ...card,
        variants,
        typeLabel,
        duration: libraryDurationSeconds(durationFrames),
        segments: skillSegments(entry, name),
      },
    };
  });
});

function skillSegments(entry: TimelineSkillLibraryEntryViewModel, name: string) {
  const selection = activeLibrarySelection.value;
  return entry.skills.map(({ skillKey }) => {
    const segment = librarySegment(entry, skillKey);
    return {
      id: skillKey,
      segmentName: segment?.segmentName,
      icon: segment?.icon,
      label:
        segment?.shortLabel ??
        skillSegmentLabel(entry, skillKey, skillSegmentLabels.value, 'library') ??
        name,
      selected: selection?.entryKey === entry.entryKey && selection.skillKey === skillKey,
    };
  });
}

let placedOnLane = false;
function handleTimelineLaneClick(event: MouseEvent): void {
  if (consumeLaneClickSuppression()) return;
  const lane = event.currentTarget as HTMLElement;
  const frame = Math.max(
    -battleSettings.value.prepFrames,
    Math.min(
      battleSettings.value.durationFrames,
      timelinePointerActualFrame(event.clientX - lane.getBoundingClientRect().left),
    ),
  );
  // pointerup 放置后紧随的 click 只定位粘贴光标，不当作用户主动回看。
  setCursorFrame(frame, placedOnLane ? null : frame);
  clearTimelineSelection();
}

function seekTimeline(frame: number): void {
  setCursorFrame(frame);
  clearTimelineSelection();
}

function collectMarqueeRectangles(): TimelineActionRectangle[] {
  const rectangles: TimelineActionRectangle[] = [];
  // 技能滚出视野后会卸载。松手时按每轨的完整布局命中，不为框选额外挂载技能块。
  const clipLeft = prepExpanded.value ? 0 : timelineFramePx(0);
  for (const [index, lane] of trackDropRegions) {
    const bounds = lane.getBoundingClientRect();
    const y = bounds.top + trackLayouts.value[index]!.actionTop;
    for (const [id, block] of skillLayoutRows[index]!.value) {
      const left = Math.max(block.left, clipLeft);
      const width = block.left + block.width - left;
      if (width <= 0) continue;
      rectangles.push({
        id: timelineItemKey({ kind: 'skill', id }),
        x: bounds.left + left,
        y,
        width,
        height: TIMELINE_ACTION_HEIGHT,
      });
    }
  }
  // 标记仍按已开启的图层及各自的实际形状命中。
  timelineSurface.value
    ?.querySelectorAll<HTMLElement>('[data-timeline-item-key]:not([data-timeline-action-id])')
    .forEach(marker => {
      const { left: x, top: y, width, height } = marker.getBoundingClientRect();
      rectangles.push({ id: marker.dataset.timelineItemKey!, x, y, width, height });
    });
  return rectangles;
}
const {
  marqueeStyle,
  beginMarqueeGesture,
  consumeLaneClickSuppression,
  refreshViewport: refreshMarqueeViewport,
} = useTimelineMarqueeGesture({
  ...timelineDragOptions,
  collectRectangles: collectMarqueeRectangles,
  getSelection: () => itemSelection.value,
  applySelection: applyItemSelection,
});
const { isPanning, beginViewportPan } = useTimelineViewportPan({
  viewport: timelineScroll,
  interactionSession,
  verticalPanEnabled: timelineDragOptions.verticalAutoScroll,
});

function captureLibraryPlacementPointerDown(event: PointerEvent): void {
  placedOnLane = false;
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
  if (
    !commitScenario('placeConsumableUse', current =>
      appendScenarioMarkers(current, [
        {
          kind: 'consumableUse',
          id,
          frame: target.frame,
          consumableId,
          owner: operatorOwner(current, target.trackIndex),
        },
      ]),
    )
  )
    return;
  consumableDialogTarget.value = null;
  selectItem('consumableUse', id);
}

function setSelectedConsumableId(value: string): void {
  const selected = selectedMarker.value;
  if (selected?.kind !== 'consumableUse' || selected.consumableId === value) return;
  commitScenario('updateConsumableUse', current => ({
    ...current,
    markers: current.markers.map(marker =>
      marker.kind === 'consumableUse' && marker.id === selected.id
        ? { ...marker, consumableId: value }
        : marker,
    ),
  }));
}

function setItemFrame(key: string, frame: number): void {
  if (!Number.isInteger(frame)) return;
  const item = timelineItems.value.get(key);
  const plan = planTimelineItemMove(timelineItems.value, new Set([key]));
  if (!item || !plan) {
    ElMessage.warning(t('timelineGrid.action.locked'));
    return;
  }
  const origin =
    item.frame ??
    (item.ref.kind === 'skill' ? displayedSkillCastStartFrames.value.get(item.ref.id) : undefined);
  if (origin === undefined) return;
  commitScenario('moveTimelineItems', current =>
    moveEditableTimelineItems(current, plan, frame - origin),
  );
}

function setSelectedItemFrame(frame: number): void {
  const item = primaryItem.value;
  if (item && item.moveAnchor === item.key) setItemFrame(item.key, frame);
}

function removeSelectedMarker(): void {
  const item = primaryItem.value;
  if (item && item.ref.kind !== 'skill')
    commitScenario('removeTimelineItems', current => removeTimelineItems(current, [item]));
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
    prepFrames: battleSettings.value.prepFrames,
    snapFrames: snapFrames.value,
    maximumFrame: battleSettings.value.durationFrames,
    minimumFrame: Math.max(minimumFrame, minimumEditableInputFrame.value),
    prepExpanded: prepExpanded.value,
  });
}

function openTrackContextMenu(event: MouseEvent, trackIndex: TrackIndex): void {
  if (scenarioReadOnly.value) return;
  if (libraryPlacement.value !== null) {
    event.preventDefault();
    event.stopPropagation();
    cancelLibraryPlacement();
    return;
  }
  if ((event.target as HTMLElement).closest('.timeline-action-block, .timeline-marker')) return;
  event.preventDefault();
  timelineMenu.value = {
    kind: 'track',
    x: event.clientX,
    y: event.clientY,
    frame: pointerMarkerFrame(event.clientX, 0, -battleSettings.value.prepFrames),
    trackIndex,
  };
}

function cancelPlacementFromContextMenu(event: MouseEvent): void {
  if (libraryTouchDrag.isTracking()) {
    event.preventDefault();
    return;
  }
  if (libraryPlacement.value === null) return;
  event.preventDefault();
  event.stopPropagation();
  editorShortcuts.cancelPlacement();
}

function markerBindings(marker: TimelineMarker, label: string) {
  const { kind, id } = marker;
  const key = timelineItemKey(marker);
  return {
    'data-timeline-item-key':
      kind === 'simulationStart' || kind === 'simulationEnd' ? undefined : key,
    onPointerdown: (event: PointerEvent) => beginItemMove(event, key),
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      handleItemSelection(event, kind, id);
    },
    onContextmenu: (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      selectItem(kind, id, false, true);
      timelineMenu.value =
        scenarioReadOnly.value && !canCopySelection.value
          ? null
          : { kind: 'marker', id, label, x: event.clientX, y: event.clientY };
    },
  };
}

function addMarkerFromContext(kind: TrackMenuCommand): void {
  const target = trackMenu.value;
  if (!target) return;
  const battleFrame = Math.max(0, target.frame);
  if (kind === 'cycleBoundary') {
    commitScenario('addCycleBoundary', current =>
      addCycleBoundary(current, ids.allocate('cycleBoundary'), battleFrame),
    );
  } else if (kind === 'simulationStart' || kind === 'simulationEnd') {
    const boundary = kind === 'simulationStart' ? 'start' : 'end';
    const hasBoundary = battleSettings.value.simulationRange?.[`${boundary}Frame`] !== undefined;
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
  timelineMenu.value = null;
}

function pickupGroupIcon(slug: string, group: string) {
  return resolveImage(
    editorGameDataRepository.getOperator(slug)?.timelineInteractions?.[group]?.icon,
  );
}
const pickupChoices = computed(() => {
  if (settings.value.automaticPickup) return [];
  const target = trackMenu.value;
  if (!target || target.frame < 0) return [];
  const operator = trackDocuments.value[target.trackIndex]?.operator;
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

const trackPlacementMenu = computed(() => {
  const target = trackMenu.value;
  if (!target) return null;
  const { frame, trackIndex } = target;
  const canTargetTrack = !!trackDocuments.value[trackIndex]?.operator;
  function commit(name: string, command: (current: ScenarioDocument) => ScenarioDocument) {
    commitScenario(name, command);
    timelineMenu.value = null;
  }
  return {
    canTargetTrack,
    canReceiveHit: canTargetTrack && frame >= 0,
    pickups: pickupChoices.value,
    switchTargets: trackModels.value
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
      timelineMenu.value = null;
    },
  };
});

function setSelectedDodgeMode(mode: 'dodge' | 'perfectDodge'): void {
  const marker = selectedMarker.value;
  if (marker?.kind !== 'dodge' || marker.mode.kind === mode) return;
  updateSelectedDodgeMarker({
    mode: mode === 'perfectDodge' ? { kind: mode, successDelayFrames: 0 } : { kind: mode },
  });
}

function setDodgeMarkerModeFromContext(mode: 'dodge' | 'perfectDodge'): void {
  const target = selectionMenu.value;
  if (target?.kind !== 'marker' || target.id !== selectedMarker.value?.id) return;
  setSelectedDodgeMode(mode);
  timelineMenu.value = null;
}

function setPrepExpanded(expanded: boolean): void {
  if (scenarioReadOnly.value) {
    previewPrepExpanded.value.set(scenario.value.id, expanded);
    return;
  }
  commitScenario('setTimelinePrepExpanded', current => setTimelinePrepExpanded(current, expanded));
}

const prepResize = usePointerDrag('timeline-prep-resize', interactionSession);

function beginTimelinePrepResize(event: PointerEvent): void {
  if (scenarioReadOnly.value || !prepExpanded.value) return;
  if (event.button !== 0) return;
  const surface = timelineSurface.value;
  if (surface === null) return;
  event.preventDefault();
  event.stopPropagation();
  const update = (moveEvent: PointerEvent) => {
    const localPx =
      moveEvent.clientX - surface.getBoundingClientRect().left - TIMELINE_TRACK_HEADER_WIDTH;
    const frame = Math.max(
      0,
      Math.round(localPx / pxPerFrame.value / snapFrames.value) * snapFrames.value,
    );
    timelinePrepPreviewFrames.value = frame;
  };
  if (
    prepResize.begin(event, update, release => {
      const frames = timelinePrepPreviewFrames.value;
      timelinePrepPreviewFrames.value = null;
      if (release && frames !== null && frames !== battleSettings.value.prepFrames) {
        battleEditor.setPrepFrames(frames);
      }
    })
  ) {
    timelinePrepPreviewFrames.value = battleSettings.value.prepFrames;
  }
}

function setTimelineDurationFrames(frames: number, minimum = PROJECT_FPS * 30): void {
  const bounded = Math.max(minimum, Math.min(MAX_BATTLE_DURATION_FRAMES, frames));
  commitScenario('setBattleDurationFrames', current => setBattleDurationFrames(current, bounded));
}

function setSelectedMarkerTrack(trackIndex: TrackIndex): void {
  const marker = selectedMarker.value;
  if (marker?.kind === 'dodge') updateSelectedDodgeMarker({ trackIndex });
  if (marker?.kind === 'controlSwitch')
    commitScenario('setControlSwitchTrack', current =>
      setControlSwitchTrack(current, marker.id, trackIndex),
    );
}

function updateSelectedDodgeMarker(patch: Parameters<typeof updateDodgeMarker>[2]): void {
  const marker = selectedMarker.value;
  if (marker?.kind !== 'dodge') return;
  commitScenario('updateDodgeMarker', current => updateDodgeMarker(current, marker.id, patch));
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
  if (!showCursorGuide.value || event.clientY < surfaceRect.top + TIMELINE_RULER_HEIGHT) {
    cursorGuide.value = null;
    return;
  }
  const pointerPx = event.clientX - surfaceRect.left - TIMELINE_TRACK_HEADER_WIDTH;
  cursorGuide.value = resolveTimelineCursorGuidePosition(
    pointerPx,
    battleSettings.value.prepFrames,
    battleSettings.value.durationFrames,
    pxPerFrame.value,
    prepExpanded.value,
  );
}

function hideCursorGuide(): void {
  timelinePointerClientX.value = null;
  cursorGuide.value = null;
}

function findPlacementEntry(type: OperationType, selection?: LibraryCardSelection | null) {
  const group = recommendedGroups.value.find(({ base }) => base.operationType === type);
  if (!group) return;
  return (
    group.choices.find(choice => choice.entryKey === selection?.entryKey) ??
    group.recommended ??
    group.base
  );
}

function pointerPlacement(
  entry: TimelineSkillLibraryEntryViewModel,
  skillKey?: string,
): TimelineLibraryPlacement {
  return {
    entryKey: entry.entryKey,
    operationType: entry.operationType,
    skillKey,
    source: 'pointer',
  };
}

function shortcutPlacement(
  entry: TimelineSkillLibraryEntryViewModel,
  current?: TimelineLibraryPlacement,
): TimelineLibraryPlacement {
  // 同一轮按键固定起点，后续模拟结果也不能打乱手动轮换的顺序。
  const firstSkillKey =
    current?.entryKey === entry.entryKey ? current.firstSkillKey : automaticLibrarySkillKey(entry);
  return {
    entryKey: entry.entryKey,
    operationType: entry.operationType,
    skillKey: nextShortcutSkillKey(entry, current, firstSkillKey),
    firstSkillKey,
    source: 'shortcut',
  };
}

function beginLibraryPlacement(placement: TimelineLibraryPlacement): void {
  if (scenarioReadOnly.value) return;
  if (libraryPlacementLease === null) {
    libraryPlacementLease = interactionSession.tryStart(
      'library-placement',
      cancelLibraryPlacement,
      { blocksKeyboard: false },
    );
    if (libraryPlacementLease === null) return;
  }
  skillPlacementTransaction.cancel();
  libraryPlacement.value = placement;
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

function placePendingLibrarySkill(event: PointerEvent, trackIndex: TrackIndex): boolean {
  if (libraryPlacement.value === null || event.button !== 0) return false;
  event.preventDefault();
  event.stopPropagation();
  if (trackIndex !== selectedTrack.value) {
    ElMessage.warning(t('timeline.shortcut.placeActiveTrackOnly'));
    return true;
  }
  placedOnLane = dropLibrarySkillAt(event, event.target);
  return true;
}

function dropLibrarySkillAt(
  point: Pick<PointerEvent, 'clientX' | 'clientY'>,
  target: EventTarget | null,
): boolean {
  const placement = libraryPlacement.value;
  const entry = placementLibraryEntry.value;
  const lane = resolveLibraryDropRegion(point, target);
  if (placement === null || entry === null || lane === null) return false;
  const frame = resolveTimelineLibraryDropFrame({
    clientX: point.clientX,
    laneLeftPx: lane.getBoundingClientRect().left,
    dragOffsetPx: getDefaultLibraryDragOffsets().dragOffsetX,
    pxPerFrame: pxPerFrame.value,
    prepFrames: battleSettings.value.prepFrames,
    prepExpanded: prepExpanded.value,
    snapFrames: snapFrames.value,
    maximumFrame: battleSettings.value.durationFrames,
  });
  setCursorFrame(frame, null);
  cancelLibraryPlacement();
  void placeGroup(
    entry.skillGroupKey,
    placement.skillKey,
    frame,
    selectedTrack.value,
    entry.variantKey,
    { x: point.clientX, y: point.clientY },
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
  const operatorSlug = trackModels.value[trackIndex]?.operatorSlug ?? null;
  const operator =
    operatorSlug === null ? null : editorGameDataRepository.getOperator(operatorSlug);
  if (operator === null) return;
  const group = operator.skillGroups.find(group => group.key === skillGroupKey);
  const first =
    group?.operationType === 'ultimate'
      ? resolveSkillGroupPlacementSkills(group, operator, variantKey, skillKey)[0]
      : undefined;
  startFrame = Math.max(minimumEditableInputFrame.value, startFrame);
  const snappedStart = snapSkillPlacementDelta(
    [placementInput(startFrame, first && initialHideUiFrames(first))],
    0,
    hideUiPlacementIntervals(),
    battleSettings.value.durationFrames - startFrame,
    minimumEditableInputFrame.value - startFrame,
  );
  if (snappedStart === null) return;
  startFrame += snappedStart;
  const shouldAutoGroup = skillKey === undefined && group?.operationType === 'basicAttack';
  const result = placeLibrarySkillGroup({
    scenario: scenario.value,
    trackIndex,
    operator,
    skillGroupKey,
    ...(variantKey === undefined ? {} : { variantKey }),
    ...(skillKey === undefined ? {} : { skillKey }),
    startFrame,
    ids: ids.batch(),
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
  else selectItem('skill', lastPlacedId);
  if (dropPoint && placedIds.length === 1 && lastPlacedId !== undefined) {
    offerJoinContinuousGroup({ clientX: dropPoint.x, clientY: dropPoint.y }, lastPlacedId);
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
    setCursorFrame(resolvedSkillCastStartFrames.value.get(last.id)! + lastSkillDuration, null);
  }
}

function selectTrackByShortcut(trackIndex: TrackIndex): boolean {
  selectTrack(trackIndex);
  if (trackModels.value[trackIndex]?.operatorSlug === null) {
    openLoadoutDialog({ kind: 'operator', trackIndex });
  }
  return true;
}

function placeSkillByShortcut(skillType: SkillShortcutId): boolean {
  if (scenarioReadOnly.value) return false;
  if (selectedTrackModel.value.operatorSlug === null) {
    ElMessage.warning(t('timeline.shortcut.placeNeedsOperator'));
    openLoadoutDialog({ kind: 'operator', trackIndex: selectedTrack.value });
    return true;
  }
  const entry = findPlacementEntry(skillType, activeLibrarySelection.value);
  if (entry === undefined) {
    ElMessage.warning(t('timeline.shortcut.placeSkillMissing'));
    return true;
  }
  const current =
    libraryPlacement.value?.source === 'shortcut' ? libraryPlacement.value : undefined;
  const placement = shortcutPlacement(entry, current);
  if (current?.entryKey === entry.entryKey && current.skillKey === placement.skillKey) return true;
  beginLibraryPlacement(placement);
  if (current === undefined && libraryPlacement.value !== null) {
    ElMessage.info({
      message:
        entry.skills.length > 1
          ? t('timeline.shortcut.cycleReady', { key: shortcutLabel(shortcuts.value, skillType) })
          : t('timeline.shortcut.placeReady'),
      duration: 1200,
      grouping: true,
    });
  }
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

function resolveLibraryDropRegion(
  point: Pick<PointerEvent, 'clientX' | 'clientY'>,
  target: EventTarget | null,
): HTMLElement | null {
  const viewport = timelineScroll.value;
  const lane = trackDropRegions.get(selectedTrack.value);
  // Do not drop through an unrelated/teleported panel into the canvas behind it.
  if (
    viewport === null ||
    lane === undefined ||
    !lane.isConnected ||
    !(target instanceof Node) ||
    !viewport.contains(target)
  )
    return null;
  const rect = viewport.getBoundingClientRect();
  return isInsideTimelineDropRegion({
    x: point.clientX,
    y: point.clientY,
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
  if (!(event.currentTarget instanceof HTMLElement) || !event.currentTarget.draggable) return;
  lastPlacementPointer = { x: event.clientX, y: event.clientY };
  beginLibraryPlacement(pointerPlacement(entry, skillKey));
}

function beginTrackOrderDrag(event: DragEvent, trackIndex: TrackIndex): void {
  if (scenarioReadOnly.value) {
    event.preventDefault();
    return;
  }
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
  if (selectedTrack.value === fromIndex) selectTrack(toIndex);
  else if (selectedTrack.value === toIndex) selectTrack(fromIndex);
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
const projectMenu = useTimelineProjectMenu(
  projectSession,
  () => projectSnapshot.value,
  serviceModalBoundary,
  {
    open: requestOpenProject,
    receive: requestReceiveProject,
    export: () => openFileExport(),
    reset: () => {
      resetDialogVisible.value = true;
    },
  },
  notifyProjectSuccess,
);

function resetScenario(mode: TimelineResetMode): void {
  const command = (project: EndaxisProjectDocument) =>
    resetProjectScenarios(
      project,
      mode,
      mode === 'all' ? t('timeline.scenario.defaultName', { index: 1 }) : undefined,
    );
  const changed = projectSession.commitScenarioReplacement('resetScenarios', command);
  if (!changed) return;
  resetTransientScenarioUi();
  setCursorFrame(0, null);
  timelineScroll.value?.scrollTo({ left: 0, top: 0 });
}

function resetTransientScenarioUi(): void {
  groupInsertPrompt.value = null;
  workspace?.close();
  executionTraceRequest.value = null;
  skillGraphEditorTarget.value = null;
  // 丢弃旧方案的拖动预览，不能让取消回调把旧草稿写回已切换的方案。
  discardItemMove();
  interactionSession.cancel();
  activateTrack(0, false);
  setCursorFrame(30, null);
  cursorGuide.value = null;
  skillHover.castId = null;
  alignmentGuide.value = null;
  timelineMenu.value = null;
  connectionToolEnabled.value = false;
  cancelLibraryPlacement();
  hitDetailTarget.value = null;
  buffDetailTarget.value = null;
  passiveUiDetailSegment.value = null;
  passiveUiDetailTitle.value = '';
  showDamageAnalysis.value = false;
  exportDialog.value = null;
  loadoutDialog.value = null;
  resetDialogVisible.value = false;
}

watch(scenarioReadOnly, locked => {
  if (!locked) return;
  cancelItemMove();
  interactionSession.cancel();
  connectionToolEnabled.value = false;
  if (timelineMenu.value?.kind !== 'skill') timelineMenu.value = null;
  groupInsertPrompt.value = null;
  if (loadoutDialog.value?.kind !== 'panel') loadoutDialog.value = null;
});

// 视图属于当前编辑会话，不进入方案文档、撤销历史或浏览器存档。
const scenarioViewports = shallowRef(
  new Map<string, { zoom: number; scrollLeft: number; scrollTop: number }>(),
);
let restoringScenarioViewport = false;
watch(
  [activeProjectScenarioId, timelineScroll, scenarioViewports],
  async ([id, viewport, views], [previousId, previousViewport, previousViews], onCleanup) => {
    // pre 阶段读取旧 DOM，避免新方案较短而导致浏览器先裁掉旧滚动位置。
    if (views === previousViews && previousId && previousViewport && !restoringScenarioViewport) {
      views.set(previousId, {
        zoom: timelineZoomPercent.value,
        scrollLeft: previousViewport.scrollLeft,
        scrollTop: previousViewport.scrollTop,
      });
    }
    const saved = views.get(id);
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
      updateTimelineViewportMetrics();
    }
    restoringScenarioViewport = false;
  },
  { immediate: true, flush: 'pre' },
);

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
    if (frame === undefined) continue;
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
  createAuthoring() {
    const batch = ids.batch();
    return {
      repository: editorGameDataRepository,
      allocateCastId: () => batch.allocate('skillCast'),
      allocateMarkerId: kind => batch.allocate(kind),
    };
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
const timelineKeycaps = computed<readonly TimelineOperation[]>(() => {
  if (!recordingReplay.value) return rulerOperations.value;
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
  if (scenarioReadOnly.value || !recordingReplay.value || recordingBusy.value) return;
  const target = trackMenu.value;
  if (target && target.frame >= 0) return target.frame;
});
function replayFromContext(): void {
  const frame = replayContextFrame.value;
  timelineMenu.value = null;
  if (frame === undefined) return;
  workbench.value?.showRight('recordingReplay');
  void rerunRecording(frame);
}

function restoreEditorHistory(direction: 'undo' | 'redo'): boolean {
  const restored = direction === 'undo' ? scenarioSession.undo() : scenarioSession.redo();
  if (!restored) return false;
  clearTimelineSelection();
  timelineMenu.value = null;
  return true;
}

function openCastContextMenu(event: MouseEvent, skillCastId: string): void {
  selectItem('skill', skillCastId, false, true);
  timelineMenu.value = { kind: 'skill', x: event.clientX, y: event.clientY };
}

function offerJoinContinuousGroup(
  point: { clientX: number; clientY: number },
  skillCastId: string,
): void {
  groupInsertPrompt.value = null;
  const insertBeforeCastId = findSkillCastGroupInsertion(
    scenario.value,
    skillCastId,
    displayedSkillCastStartFrames.value,
  );
  if (insertBeforeCastId === undefined) return;
  selectItem('skill', skillCastId);
  timelineMenu.value = null;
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

function setContextCastPresentation(change: SkillCastPresentationChange): void {
  if (selectionMenu.value?.kind !== 'skill' || !onlySkillsSelected.value) return;
  updateCastPresentation(actionSelection.value.selectedIds, change);
  timelineMenu.value = null;
}

function updateCastPresentation(
  ids: ReadonlySet<string>,
  change: SkillCastPresentationChange,
): void {
  commitScenario('setSkillCastPresentation', current =>
    setSkillCastPresentation(current, ids, change),
  );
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
  [...actionSelection.value.selectedIds].some(id => castSpans.value.byCast.has(id)),
);
const skillMenuOptions = computed(() => {
  if (selectionMenu.value?.kind !== 'skill' || !onlySkillsSelected.value || scenarioReadOnly.value)
    return;
  const multi = actionSelection.value.selectedIds.size > 1;
  return {
    presentation: selectedCastModel.value?.cast.presentation,
    compact: multi ? compactSelection.value : undefined,
    group: multi ? continuousGroupSelection.value : undefined,
    canDissolve: selectionIncludesContinuousGroup.value,
  };
});

function createSelectedSkillCastGroup(): void {
  if (!onlySkillsSelected.value) return;
  const selection = continuousGroupSelection.value;
  if (!selection.ok || selection.alreadyGrouped) return;
  const starts = displayedSkillCastStartFrames.value;
  commitScenario('createSkillCastGroup', current =>
    createSkillCastGroup(current, selection.castIds, starts),
  );
  timelineMenu.value = null;
}

function dissolveSelectedSkillCastGroups(): void {
  if (!onlySkillsSelected.value) return;
  const starts = displayedSkillCastStartFrames.value;
  const selectedIds = actionSelection.value.selectedIds;
  commitScenario('dissolveSkillCastGroups', current =>
    dissolveSkillCastGroups(current, selectedIds, starts),
  );
  timelineMenu.value = null;
}

function selectSkillCastGroup(castIds: readonly string[]): void {
  applyItemSelection(selectedCastItems(castIds));
}

async function compactSelectedSkills(): Promise<void> {
  if (!onlySkillsSelected.value) return;
  const selection = compactSelection.value;
  timelineMenu.value = null;
  if (!selection.ok) return;
  const original = scenario.value;
  const widths = new Map(
    trackModels.value.flatMap(track =>
      track.skillCasts.map(cast => [cast.id, castActualDurationFrame(cast.id)] as const),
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

function pasteClipboardAtTimelinePosition(clipboard: CopiedTimelineActions, frame?: number): void {
  const minimumFrame = minimumEditableInputFrame.value;
  const pasteFrame =
    frame ??
    (timelinePointerClientX.value === null
      ? snapTimelineFrame(
          cursorFrame.value,
          snapFrames.value,
          battleSettings.value.durationFrames,
          minimumFrame,
        )
      : pointerMarkerFrame(timelinePointerClientX.value, 0, minimumFrame));
  const result = pasteTimelineActions(
    scenarioSession.snapshot.scenario,
    clipboard.data,
    pasteFrame,
    ids.batch(),
  );
  if (result.rejection) {
    ElMessage.warning(
      t(
        result.rejection === 'unmatchedTracks'
          ? 'timeline.hitMarks.pasteMismatch'
          : 'timeline.shortcut.pasteTooLong',
      ),
    );
    return;
  }
  if (!result.itemRefs.length) return;
  const keys = result.itemRefs.map(timelineItemKey);
  const selectedIds = new Set(keys);
  const pastePlan = planTimelineItemMove(collectTimelineItems(result.scenario), selectedIds);
  const durations = new Map(
    result.skillCastIds.map((id, i) => [id, clipboard.presentationFrames[i]]),
  );
  const pasteDelta =
    pastePlan === null ? 0 : prepareHideUiMove(pastePlan, id => durations.get(id))(0);
  if (pasteDelta === null) return;
  const pastedScenario =
    pastePlan === null
      ? result.scenario
      : moveTimelineItems(result.scenario, pastePlan, pasteDelta).scenario;
  if (!commitScenario('pasteTimelineItems', () => pastedScenario)) return;
  if (result.skippedHitOverrides)
    ElMessage.warning(t('timeline.hitMarks.pasteSkipped', { count: result.skippedHitOverrides }));
  else ElMessage.success({ message: t('timeline.shortcut.pasted'), duration: 800 });
  applyItemSelection({ selectedIds, primaryId: keys.at(-1) ?? null });
}

/** 返回是否消费本次输入。锁定提示已处理按键，但不代表删除成功。 */
function editSelection(command: SelectionCommand, source: 'menu' | 'shortcut' | 'mobile'): boolean {
  if (command !== 'copy' && scenarioReadOnly.value) return false;
  if (command === 'paste') {
    if (editorClipboard.value?.kind !== 'actions') return false;
    pasteClipboardAtTimelinePosition(
      editorClipboard.value,
      source === 'menu' ? trackMenu.value?.frame : undefined,
    );
    return true;
  }
  const items = selectedItems.value;
  if (!items.length) return false;
  if (command !== 'copy' && items.some(item => item.blocked)) {
    ElMessage.warning(t('timelineGrid.action.locked'));
    return true;
  }
  const clipboard =
    command === 'delete'
      ? null
      : copyTimelineItems(scenario.value, items, displayedSkillCastStartFrames.value);
  if (command !== 'delete' && !clipboard) return false;
  // 剪切后原技能和模拟回执都可能已不存在，按复制顺序保留演出时长。
  const copied: CopiedTimelineActions | null = clipboard && {
    kind: 'actions',
    data: clipboard,
    presentationFrames: clipboard.casts.map(({ cast }) => castHideUiFrames(cast.id)),
  };
  if (command !== 'copy') {
    if (!commitScenario('removeTimelineItems', current => removeTimelineItems(current, items)))
      return false;
    clearTimelineSelection();
  }
  // 剪切先提交删除，失败时保留选区和上一次复制内容。
  if (copied) editorClipboard.value = copied;
  if (source === 'shortcut' && command !== 'cut')
    ElMessage.success({
      message: t(
        command === 'copy' ? 'timeline.shortcut.copied' : 'timelineGrid.selection.deleted',
      ),
      duration: 800,
    });
  return true;
}

function editContextSelection(command: SelectionCommand) {
  editSelection(command, 'menu');
  timelineMenu.value = null;
}

const NUDGE_GROUP_INTERVAL_MS = 500;
let nudgeGroup: { id: symbol; lastAt: number } | undefined;
function endNudgeGroup(): void {
  nudgeGroup = undefined;
}
watch([timelineFocus, snapFrames, selectedTrack, activeProjectScenarioId], endNudgeGroup, {
  flush: 'sync',
});

function nudgeSelectedActions(direction: -1 | 1, repeat: boolean): boolean {
  if (scenarioReadOnly.value) return false;
  if (!selectedItems.value.length) return false;
  const plan = planTimelineItemMove(timelineItems.value, itemSelection.value.selectedIds);
  if (!plan) {
    ElMessage.warning(t('timelineGrid.action.locked'));
    return true;
  }
  // 长按的首次自动重复可能晚于点按间隔。切换方向仍是对本次位置的修正。
  const now = performance.now();
  if (!nudgeGroup || (!repeat && now - nudgeGroup.lastAt > NUDGE_GROUP_INTERVAL_MS)) {
    nudgeGroup = { id: Symbol('timeline-nudge'), lastAt: now };
  } else {
    nudgeGroup.lastAt = now;
  }
  commitScenario(
    'moveTimelineItems',
    current => moveEditableTimelineItems(current, plan, direction * snapFrames.value),
    nudgeGroup.id,
  );
  return true;
}

function toggleSnapPrecision(): void {
  snapFrames.value =
    snapFrames.value === PRECISE_TIMELINE_SNAP_FRAMES
      ? COARSE_TIMELINE_SNAP_FRAMES
      : PRECISE_TIMELINE_SNAP_FRAMES;
}

function toggleCursorGuide(): void {
  showCursorGuide.value = !showCursorGuide.value;
}

function toggleBoxSelect(): void {
  boxSelectEnabled.value = !boxSelectEnabled.value;
}

function cycleOccupiedTrack(direction: -1 | 1): boolean {
  const nextTrackIndex = findAdjacentOccupiedTrack(
    trackDocuments.value,
    selectedTrack.value,
    direction,
  );
  if (nextTrackIndex === null) {
    ElMessage.warning(t('timeline.shortcut.cycleNeedsOperator'));
    return true;
  }
  // 只有一个已配置干员时，Tab 仍将技能选区切回整轨。
  selectTrack(nextTrackIndex);
  return true;
}

function restoreEditorHistoryByShortcut(direction: 'undo' | 'redo'): boolean {
  const restored = restoreEditorHistory(direction);
  if (restored) ElMessage.info({ message: t(`timeline.shortcut.${direction}`), duration: 800 });
  return restored;
}

const editorShortcuts: TimelineKeyboardCommands = {
  undo: () => restoreEditorHistoryByShortcut('undo'),
  redo: () => restoreEditorHistoryByShortcut('redo'),
  copy: () => editSelection('copy', 'shortcut'),
  cut: () => editSelection('cut', 'shortcut'),
  paste: () => editSelection('paste', 'shortcut'),
  delete() {
    const connection = selectedConnectionId.value;
    if (connection === null) return editSelection('delete', 'shortcut');
    if (scenarioReadOnly.value) return false;
    if (deleteTimelineConnection(connection))
      ElMessage.success({ message: t('timelineGrid.selection.deleted'), duration: 800 });
    return true;
  },
  selectAll: () => selectItemRange('all'),
  selectTrackItems: () => selectItemRange('track'),
  nudgeLeft: repeat => nudgeSelectedActions(-1, repeat),
  nudgeRight: repeat => nudgeSelectedActions(1, repeat),
  toggleSnapPrecision() {
    toggleSnapPrecision();
    const mode = t(
      snapFrames.value === PRECISE_TIMELINE_SNAP_FRAMES
        ? 'timeline.shortcut.snapModeFrame'
        : 'timeline.shortcut.snapMode01',
    );
    ElMessage.info({ message: t('timeline.shortcut.snapPrecision', { mode }), duration: 1000 });
    return true;
  },
  toggleCursorGuide() {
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
  },
  toggleBoxSelect() {
    toggleBoxSelect();
    ElMessage.info({
      message: t(
        boxSelectEnabled.value ? 'timeline.shortcut.boxSelectOn' : 'timeline.shortcut.boxSelectOff',
      ),
      duration: 1500,
    });
    return true;
  },
  toggleConnectionTool() {
    if (!toggleConnectionTool()) return false;
    const state = t(connectionToolEnabled.value ? 'common.on' : 'common.off');
    ElMessage.info({ message: t('timeline.shortcut.connectionTool', { state }), duration: 1000 });
    return true;
  },
  cycleTrack: cycleOccupiedTrack,
  selectTrack: selectTrackByShortcut,
  placeSkill: placeSkillByShortcut,
  cancelPlacement() {
    const cancelled = cancelLibraryPlacement();
    const selected = selectedLibraryEntry.value;
    if (
      !cancelled &&
      selected &&
      libraryGroups.value.some(
        group => group.choices.length > 1 && group.choices.includes(selected),
      )
    ) {
      clearTimelineSelection();
      return true;
    }
    if (!cancelled && timelineSeekFrame.value !== null) {
      timelineSeekFrame.value = null;
      return true;
    }
    if (cancelled)
      ElMessage.info({ message: t('timeline.shortcut.placeCancelled'), duration: 800 });
    return cancelled;
  },
};

useInteractionBarrier(interactionSession, () => timelineMenu.value !== null);

useKeyboardShortcutScope({
  id: 'timeline-library-placement',
  region: workbenchInputRegion,
  priority: 1100,
  active: () => libraryPlacement.value !== null,
  handle: event => {
    if (event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return false;
    return editorShortcuts.cancelPlacement();
  },
});

useKeyboardShortcutScope({
  id: 'timeline-editor',
  region: workbenchInputRegion,
  priority: 10,
  active: () => timelineMenu.value === null,
  observeKeyboardState: event => {
    if (!event || isKeyboardShortcutIsolationTarget(event.target)) endNudgeGroup();
  },
  handleClipboard: event => {
    if (isKeyboardShortcutIsolationTarget(event.target)) return false;
    return event.type === 'copy' || event.type === 'cut' || event.type === 'paste'
      ? editorShortcuts[event.type]()
      : false;
  },
  handle: event => {
    if (isKeyboardShortcutIsolationTarget(event.target)) return false;
    // WebKit 会把未消费的退格当作后退，包括解绑和按住删除时产生的重复事件。
    return (
      handleTimelineEditorShortcut(event, editorShortcuts, shortcuts.value) ||
      event.key === 'Backspace'
    );
  },
});

function moveTrack(trackIndex: TrackIndex, direction: -1 | 1): void {
  const targetIndex = (trackIndex + direction) as TrackIndex;
  if (targetIndex < 0 || targetIndex > 3) return;
  swapTrackOrder(trackIndex, targetIndex);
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

const comboSkillPriorityOperators = computed(() => {
  const ordered = orderComboOperators(
    trackModels.value,
    battleSettings.value.comboSkillPriority?.operatorOrder,
    track => track.operatorInstanceId,
  );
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
function enemyDisplayName(instance: EnemyInstanceDocument): string {
  const { source } = instance.enemy;
  if (instance.name?.trim()) return instance.name;
  return source.kind === 'custom'
    ? t('resourceMonitor.enemy.custom')
    : enemyName(source.enemyId.replaceAll('_', '-'));
}

const enemyOverviewRows = computed(() =>
  enemyInstances.value.map(instance => ({
    id: instance.id,
    customName: instance.name,
    name: enemyDisplayName(instance),
    icon: enemyOverviewIcon(instance.enemy),
    lifecycle: instance.enemy.lifecycle,
  })),
);
function copyEnemyInstance(id: string): void {
  const current = scenarioSession.snapshot.scenario;
  const enemy = levelEnemies(current.level).find(instance => instance.id === id);
  if (!enemy) return;
  editorClipboard.value = { kind: 'enemy', data: copyEnemyTrack(current, enemy) };
  ElMessage.success({ message: t('timeline.shortcut.copied'), duration: 800 });
}
function pasteEnemyInstance(beforeId?: string): void {
  if (editorClipboard.value?.kind !== 'enemy' || scenarioReadOnly.value) return;
  const result = pasteEnemyTrack(
    scenarioSession.snapshot.scenario,
    editorClipboard.value.data,
    ids.batch(),
    beforeId,
  );
  if (!result || !commitScenario('pasteEnemy', () => result.scenario)) return;
  monitoredEnemyId.value = result.enemyId;
  if (result.skipped)
    ElMessage.warning(t('timeline.shortcut.enemyTargetsSkipped', { count: result.skipped }));
  else ElMessage.success({ message: t('timeline.shortcut.pasted'), duration: 800 });
}

function setSelectedCastPresentation(change: SkillCastPresentationChange): void {
  const selected = selectedCastModel.value;
  if (selected) updateCastPresentation(new Set([selected.cast.id]), change);
}

function selectMobileCast(skillCastId: string): void {
  selectItem('skill', skillCastId);
}

function moveMobileCast(skillCastId: string, _trackIndex: TrackIndex, frame: number): void {
  setItemFrame(timelineItemKey({ kind: 'skill', id: skillCastId }), frame);
}

function placeMobileSkill(
  entryKey: string,
  skillKey: string | undefined,
  trackIndex: TrackIndex,
  frame: number,
): void {
  if (scenarioReadOnly.value) return;
  const entry = trackModels.value[trackIndex]?.skillLibrary.find(
    candidate => candidate.entryKey === entryKey,
  );
  if (entry === undefined) return;
  void placeGroup(entry.skillGroupKey, skillKey, frame, trackIndex, entry.variantKey);
}

function openSkillHitDetail(castId: string, hitId: string, executionFrame?: number): void {
  hitDetailTarget.value = { castId, hitId, executionFrame };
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
    :menu="projectMenu"
    :tracks="mobileTracks"
    :selected-damage="mobileSelectedDamage"
    :resolve-library="resolveMobileLibrary"
    :selected-track="selectedTrack"
    :selected-cast-id="selectedCastId"
    :prep-frames="scenario.battle.prepFrames"
    :can-collapse-prep="canCollapsePrep"
    :duration-frames="scenario.battle.durationFrames"
    :prep-expanded="prepExpanded"
    :minimum-editable-frame="minimumEditableInputFrame"
    :can-undo="canUndo"
    :can-redo="canRedo"
    :enemy-name="monitoredEnemyName"
    :analysis="damageAnalysis"
    :freeze-bands="timeDilationBands"
    :stagger-bands="monitoredTimeline?.broken ?? []"
    :operation-hints="timelineKeycaps"
    :flash="pressFlash"
    :keycap-mode="keycapMode"
    :locale="locale === 'en' ? 'en' : 'zh-CN'"
    :appearance="appearance"
    @undo="restoreEditorHistory('undo')"
    @redo="restoreEditorHistory('redo')"
    @select-track="selectTrack"
    @swap-tracks="swapTrackOrder"
    @open-loadout="openLoadoutDialog"
    @select-cast="selectMobileCast"
    @move-cast="moveMobileCast"
    @place-skill="placeMobileSkill"
    @delete-cast="editSelection('delete', 'mobile')"
    @toggle-cast-disabled="
      setSelectedCastPresentation({
        field: 'disabled',
        value: !selectedCastModel?.cast.presentation?.disabled,
      })
    "
    @set-prep-frames="battleEditor.setPrepFrames"
    @set-duration-frames="setTimelineDurationFrames($event, PROJECT_FPS)"
    @toggle-prep="setPrepExpanded(!prepExpanded)"
    @hit-detail="openSkillHitDetail"
    @analysis-visible="mobileAnalysisVisible = $event"
    @effect-detail="hitDetailTarget = $event"
    @guide-frame="setMobileGuideFrame"
    @replay-from="rerunRecording"
    @set-locale="selectTimelineLocale"
    @set-appearance="setAppearance"
    @set-keycap-mode="keycapMode = $event"
  >
    <template #guide>
      <TimelineCursorGuide
        mobile
        v-bind="cursorGuideMetrics"
        :enemy-effects="cursorEnemyEffects.effects"
        :enemy-effect-overflow="cursorEnemyEffects.overflow"
      />
    </template>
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
      <EnemySettingsPanel v-bind="enemySettingsProps" />
    </template>
  </MobileTimelineWorkbench>
  <TimelineWorkbenchShell
    v-else
    ref="workbench"
    :collapsed-monitor-section-count="collapsedMonitorSectionCount"
  >
    <template #left>
      <section class="skill-sidebar">
        <TimelinePanelHeader>
          {{ operatorName(selectedTrackModel.operatorSlug) }}
          <template v-if="selectedOperatorFormName" #badge>
            <span class="operator-form-badge" :title="selectedOperatorFormName">{{
              selectedOperatorFormName
            }}</span>
          </template>
        </TimelinePanelHeader>
        <div class="skill-section">
          <div class="library-section-title">
            <strong>{{ t('actionLibrary.section.operatorSkillLibrary') }}</strong>
            <span v-if="!scenarioReadOnly">{{ t('actionLibrary.hints.clickOrDrag') }}</span>
          </div>
          <div class="skill-list">
            <SkillLibraryCard
              v-for="{ cardKey, entry, display } in libraryCards"
              :key="cardKey"
              v-bind="display"
              @dragstart="(event, skillKey) => beginSkillDrag(event, entry, skillKey)"
              @touch-skill="(event, skillKey) => libraryTouchDrag.start(event, { entry, skillKey })"
              @select="selectLibrarySkill(entry.entryKey, $event)"
              @select-variant="selectLibrarySkill"
            />
          </div>
        </div>
      </section>
    </template>

    <template #left-bottom="{ tool }">
      <EnemySettingsPanel v-if="tool === 'enemy'" v-bind="enemySettingsProps" />
      <GlobalResourcePanel
        v-else-if="tool === 'global'"
        mode="modifiers"
        :config="scenario.globalConfig"
        @set-modifiers="battleEditor.setModifiers"
        @set-config="battleEditor.setGlobalConfig"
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
        :menu="projectMenu"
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
        :operator-effects="operatorEffectsOptions"
        :locale="locale"
        :appearance="appearance"
        :settings="settings"
        :settings-commands="battleEditor.settings"
        :multi-enemy-enabled="multiEnemyEnabled"
        :multi-enemy-required="multiEnemyRequired"
        :combo-skill-priority-operators="comboSkillPriorityOperators"
        @analysis="showDamageAnalysis = true"
        @shortcuts="showShortcutSettings = true"
        @asset-workspace="workspace?.open()"
        @toggle-view-layer="toggleTimelineViewLayer"
        @toggle-operator-effects="toggleOperatorEffectsVisibility"
        @set-locale="selectTimelineLocale"
        @set-appearance="setAppearance"
        @set-keycap-mode="keycapMode = $event"
        @toggle-multi-enemy="toggleMultiEnemy"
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
          :data-read-only="scenarioReadOnly || undefined"
          :class="{
            'is-library-placing': libraryPlacement !== null,
            'is-history-collapsed': !prepExpanded && hasPrepHistory,
            'is-compact-prep': prepExpanded && hasPrepHistory && displayedPrepWidthPx < 28,
          }"
          :style="timelineSurfaceStyle"
          @mousemove="updateCursorGuide"
          @mouseleave="hideCursorGuide"
          @contextmenu.capture="cancelPlacementFromContextMenu"
        >
          <div class="corner-placeholder">
            <TimelineCornerToolbar
              :prep-frames="scenario.battle.prepFrames"
              :snap-label="snapFrames === PRECISE_TIMELINE_SNAP_FRAMES ? '1f' : '0.1s'"
              :zoom-percent="timelineZoomPercent"
              :initial-gauge-mode="initialUltimateEnergyPresetMode"
              :initial-gauge-display-value="initialUltimateEnergyDisplayValue"
              @toggle-snap-precision="toggleSnapPrecision"
              @cycle-initial-gauge="battleEditor.cycleEnergyMode"
              @set-unified-initial-gauge="battleEditor.setUnifiedEnergy"
              @update-zoom-percent="updateTimelineZoomPercent"
              @set-zoom-percent="setTimelineZoomPercent"
              @set-prep-frames="battleEditor.setPrepFrames"
            />
          </div>
          <TimelineRuler
            class="timeline-ruler"
            :style="{ width: `${timelineWidth}px` }"
            :prep-frames="displayedTimelinePrepFrames"
            :prep-expanded="prepExpanded"
            :duration-frames="scenario.battle.durationFrames"
            :px-per-frame="pxPerFrame"
            :snap-frames="snapFrames"
            :operations="timelineKeycaps"
            :flash="pressFlash"
            :keycap-mode="keycapMode"
            :viewport="timelineViewport"
            @seek="seekTimeline"
            @set-prep-frames="battleEditor.setPrepFrames"
            @set-duration-frames="setTimelineDurationFrames"
          />
          <div
            v-if="hasPrepHistory && (!prepExpanded || displayedPrepWidthPx >= 28)"
            class="timeline-battle-start-boundary"
            :data-read-only="scenarioReadOnly || undefined"
            :class="{ 'is-prep-collapsed': !prepExpanded }"
            :style="{
              left: `${TIMELINE_TRACK_HEADER_WIDTH + timelineFramePx(0, displayedTimelinePrepFrames)}px`,
            }"
            :title="scenarioReadOnly ? undefined : t('timelineGrid.prep.setDurationTitle')"
            @pointerdown="beginTimelinePrepResize"
          ></div>
          <div
            v-if="canCollapsePrep && !prepExpanded"
            class="prep-collapsed-entry"
            :style="{ left: `${TIMELINE_TRACK_HEADER_WIDTH}px` }"
          >
            <span>{{ t('timelineGrid.prep.title') }}</span>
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
              :title="t('timelineGrid.prep.collapseTitle')"
              @click.stop="setPrepExpanded(false)"
            >
              <EaChevronIcon direction="left" :size="16" :stroke-width="3" />
            </EaButton>
          </div>
          <TimelineConnectionLayer
            v-if="timelineViewLayers.effectLinks || connectionDrag !== null"
            :scenario="scenario"
            :prep-expanded="prepExpanded"
            :track-header-width="TIMELINE_TRACK_HEADER_WIDTH"
            :cast-layouts="skillCastBlockLayout"
            :selected-connection-id="selectedConnectionId"
            :tool-enabled="connectionToolEnabled"
            :skill-hover="skillHover"
            :visible-track-indices="visibleEffectTrackIndices"
            :ruler-height="TIMELINE_RULER_HEIGHT"
            :track-layouts="trackLayouts"
            :preview="connectionDrag"
            @select="selectTimelineConnection"
            @contextmenu="openConnectionContextMenu"
            @retarget="beginConnectionRetarget"
          />
          <TimelineCursorOverlay
            v-if="showCursorGuide && marqueeStyle === null"
            :position="cursorOverlay"
          >
            <TimelineCursorGuide
              v-bind="cursorGuideMetrics"
              :enemy-effects="cursorEnemyEffects.effects"
              :enemy-effect-overflow="cursorEnemyEffects.overflow"
            />
          </TimelineCursorOverlay>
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
            :is-source-highlighted="isTimeDilationSourceHighlighted"
            :axis="timelineAxis"
            :horizontal-offset="TIMELINE_TRACK_HEADER_WIDTH"
          />
          <div
            v-if="scenario.battle.simulationRange?.startFrame !== undefined"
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
            :viewport="timelineViewport"
            :selected="isItemSelected(line.kind, line.id)"
            :data-timeline-single-item="line.multiple ? undefined : ''"
            v-bind="markerBindings(line, line.label)"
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
            v-bind="markerBindings(marker, interactionMarkerTitle(marker))"
          >
            <span>{{ formatTimelineFrame(marker.frame) }}</span>
            <b>{{ t(`timeline.markerLabels.${interactionMarkerLabel(marker)}Short`) }}</b>
          </div>

          <div class="track-stack">
            <div
              v-for="{ track, layout, effects } in trackRows"
              :key="track.trackIndex"
              class="track-row"
              :class="{ selected: isTrackIdentitySelected(track.trackIndex) }"
              :style="{ height: `${layout.height}px` }"
            >
              <TimelineTrackHeader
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
                v-bind="loadoutIcons[track.trackIndex]!"
                :active-gear-set-label="activeGearSetLabelsByTrack[track.trackIndex] ?? ''"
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
                @stats="openLoadoutDialog({ kind: 'panel', trackIndex: track.trackIndex })"
                @presets="openOperatorPresets(track.trackIndex)"
                @adjust="openLoadoutDialog({ kind: 'build', trackIndex: track.trackIndex })"
                @weapon="openLoadoutDialog({ kind: 'weapon', trackIndex: track.trackIndex })"
                @gear="
                  openLoadoutDialog({ kind: 'gear', trackIndex: track.trackIndex, slot: $event })
                "
                @update-initial-ultimate-energy="
                  battleEditor.setTrackEnergy(track.trackIndex, $event)
                "
              />
              <div
                :ref="element => registerTrackDropRegion(track.trackIndex, element)"
                class="track-lane"
                :data-track-index="track.trackIndex"
                :style="{
                  width: `${timelineWidth}px`,
                  height: `${layout.height}px`,
                  '--timeline-action-top': `${layout.actionTop}px`,
                  '--timeline-action-guide-top': `${layout.actionTop - 2}px`,
                }"
                @pointerdown.capture="captureLibraryPlacementPointerDown"
                @pointerdown="handleTimelineLanePointerDown"
                @pointerup.capture="placePendingLibrarySkill($event, track.trackIndex)"
                @click="handleTimelineLaneClick"
                @contextmenu="openTrackContextMenu($event, track.trackIndex)"
                @dragover.prevent
                @drop.prevent="dropTrackOrder($event, track.trackIndex)"
              >
                <template v-if="timelineViewLayers.skillDecorations && effects.visible">
                  <div
                    v-for="band in visibleComboCooldownsByTrack[track.trackIndex]"
                    :key="`${band.skillId}:${band.startFrame}`"
                    class="controlled-combo-cooldown-bar"
                    :style="{
                      left: `${timelineFramePx(band.startFrame)}px`,
                      width: `${timelineFrameSpanPx(band.endFrame - band.startFrame)}px`,
                    }"
                  >
                    <span>{{ formatTimelineFrame(band.endFrame - band.startFrame) }}</span
                    ><i></i>
                  </div>
                </template>
                <TimelineTrackGauge
                  v-if="timelineViewLayers.gauge && effects.visible"
                  :curve="gaugeCurveFor(track.trackIndex)"
                  :color="gaugeColorFor(track.operatorElement)"
                  :axis="timelineAxis"
                  :duration-frames="scenario.battle.durationFrames"
                />
                <TimelineBuffBands
                  v-if="timelineViewLayers.upperEffects && effects.visible"
                  :segments="effects.upper"
                  :viewport="timelineViewport"
                  :presentation="trackBuffs"
                  :axis="timelineAxis"
                  placement="upper"
                  :action-top="layout.actionTop"
                  @open-detail="openBuffDetail"
                />
                <TimelineOperatorSkillOutcomes
                  v-if="
                    timelineViewLayers.upperEffects && effects.visible && effects.outcomes.length
                  "
                  :outcomes="effects.outcomes"
                  :viewport="timelineViewport"
                  :frame-px="timelineFramePx"
                  :action-top="layout.actionTop"
                  :lane="effects.outcomeLane"
                />
                <TimelineOperatorPassiveUiBands
                  v-if="timelineViewLayers.upperEffects && effects.visible"
                  :segments="effects.passives"
                  :viewport="timelineViewport"
                  :axis="timelineAxis"
                  :action-top="layout.actionTop"
                  :operator-name="operatorName(track.operatorSlug)"
                  @open-detail="openOperatorPassiveUiDetail"
                  :hits="
                    track.operatorInstanceId
                      ? hitLayout.byOperator.get(track.operatorInstanceId)
                      : undefined
                  "
                  @hit-click="openSkillHitDetail($event.castId, $event.hitId, $event.frame)"
                />
                <TimelineBuffBands
                  v-if="timelineViewLayers.lowerBuffs && effects.visible"
                  :segments="effects.lower"
                  :viewport="timelineViewport"
                  :presentation="trackBuffs"
                  :axis="timelineAxis"
                  placement="lower"
                  :action-top="layout.actionTop"
                  @open-detail="openBuffDetail"
                />
                <TimelineComboWindowBands
                  v-if="timelineViewLayers.comboWindows && effects.visible"
                  :segments="effects.comboWindows"
                  :viewport="timelineViewport"
                  :axis="timelineAxis"
                  :action-top="layout.actionTop"
                  :label="t('timeline.header.viewLayers.comboWindows')"
                  :locked-label="t('timeline.header.viewLayers.comboWindowsLocked')"
                  :perfect-label="t('effects.name.perfectTiming')"
                />
                <div
                  v-if="hasPrepHistory"
                  class="prep-zone"
                  :style="{
                    width: `${timelineFramePx(0, displayedTimelinePrepFrames)}px`,
                  }"
                ></div>
                <div
                  v-if="hasPrepHistory"
                  class="battle-start-line"
                  :style="{
                    left: `${timelineFramePx(0, displayedTimelinePrepFrames)}px`,
                  }"
                ></div>
                <TimelineControlSwitchMarker
                  v-if="timelineViewLayers.switchMarkers && effects.visible"
                  v-for="marker in controlSwitchRows[track.trackIndex]"
                  :key="marker.kind + ':' + marker.id"
                  v-bind="switchDisplay(marker, track.trackIndex)"
                  :left="timelineFramePx(marker.frame)"
                  :avatar="
                    track.operatorSlug
                      ? getOperatorAvatarPath(track.operatorAssetSlug ?? track.operatorSlug)
                      : undefined
                  "
                  :time-label="formatTimelineFrame(marker.frame)"
                />
                <template
                  v-for="marker in markersByTrack[track.trackIndex]!.framed"
                  :key="timelineItemKey(marker)"
                >
                  <TimelineFramedMarker
                    v-if="marker.kind !== 'dodge' || timelineViewLayers.dodgeMarkers"
                    :marker="marker"
                    v-bind="actionMarkerDisplay(marker, track.trackIndex)"
                  />
                </template>
                <TimelineSkillCastGroupMarker
                  v-for="group in castSpans.byTrack[track.trackIndex]"
                  :key="group.anchorId"
                  :left="timelineFramePx(group.startFrame)"
                  :width="timelineFrameSpanPx(group.durationFrames)"
                  :label="t('timeline.continuousGroup.label', { count: group.ids.length })"
                  :selected="group.ids.every(id => actionSelection.selectedIds.has(id))"
                  @select="selectSkillCastGroup(group.ids)"
                />
                <div
                  v-for="{ cast, display, hits, layout: blockLayout } in visibleSkillBlocksByTrack[
                    track.trackIndex
                  ]!.value"
                  :key="cast.id"
                  class="cast-position"
                  :style="{ left: `${blockLayout.left}px` }"
                >
                  <TimelineActionBlock
                    :action-id="cast.id"
                    :hits="hits"
                    v-bind="{
                      ...display,
                      ...blockLayout,
                      ...actionBlockLabels,
                    }"
                    :time-dilation-segments="
                      display.showDecorations ? timeDilationSegmentsByCast.get(cast.id) : undefined
                    "
                    :operation-type="cast.operationType"
                    :duration-pending="skillWindows.get(cast.id)!.durationPending"
                    :selected="actionSelection.selectedIds.has(cast.id)"
                    :perfect="perfectComboCastIds.has(cast.id)"
                    :moving="itemDragging('skill', cast.id)"
                    :data-timeline-item-key="timelineItemKey({ kind: 'skill', id: cast.id })"
                    :disabled="cast.disabled"
                    :locked="cast.locked"
                    :edited="cast.edited"
                    :connection-tool-enabled="connectionToolEnabled"
                    :connection-drag="connectionDrag"
                    :warning="
                      timelineViewLayers.skillErrors &&
                      ((compatibleSkillCastReceiptIds.has(cast.id) &&
                        diagnosticsByCastId.has(cast.id)) ||
                        cast.resolutionIssue !== undefined)
                    "
                    :px-per-frame="pxPerFrame"
                    @select="handleActionSelection"
                    @hit-click="openSkillHitDetail"
                    @connection-pointer-down="beginConnectionDrag"
                    @move-pointer-down="beginCastMove"
                    @pointermove="updateAlignmentGuide"
                    @hover-change="setCastHovered"
                    @contextmenu="openCastContextMenu"
                  />
                </div>
              </div>
              <div
                v-if="buffLayoutMode === 'compact' && track.trackIndex < trackModels.length - 1"
                class="track-row-resizer"
                :class="{
                  'is-active': resizingDivider === track.trackIndex,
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
        v-if="tool === 'global'"
        mode="presets"
        :config="scenario.globalConfig"
        :effects="globalEffectChoices"
        @set-modifiers="battleEditor.setModifiers"
        @set-config="battleEditor.setGlobalConfig"
      />
      <section v-else-if="tool === 'enemy'" class="simulation-panel">
        <div v-if="simulationRun !== null" class="simulation-curves">
          <TimelineEnemyStatusSections
            :key="showingEnemyOverview ? 'overview' : 'detail'"
            :overview="showingEnemyOverview"
            @collapsed-count-change="collapsedMonitorSectionCount = $event"
            :expand-all-token="expandAllToken"
            @collapse-panel="collapsePanel"
          >
            <template #affliction="{ compact }">
              <template v-if="showingEnemyOverview">
                <TimelineEnemyOverview
                  :timeline-width="timelineWidth"
                  :duration-frames="scenario.battle.durationFrames"
                  :axis="timelineAxis"
                  :snap-frames="snapFrames"
                  :key="activeProjectScenarioId"
                  :selected-id="monitoredEnemyId"
                  :health-curve="monitoredHealthCurve"
                  :target-switches="enemyTargetInputs(scenario)"
                  :timelines="enemyTimelines"
                  @reorder="reorderEnemyInstance"
                  @set-target="setEnemyTarget"
                  @remove-target="removeEnemyTarget"
                  :enemies="enemyOverviewRows"
                  :status-lanes="id => enemyOverviewStatuses.get(id)?.laneCount ?? 0"
                  :end-frame="
                    scenario.battle.simulationRange?.endFrame ?? scenario.battle.durationFrames
                  "
                  :header-width="TIMELINE_TRACK_HEADER_WIDTH"
                  :initial-frame="-scenario.battle.prepFrames"
                  :minimum-editable-frame="minimumEditableInputFrame"
                  :automatic-death="scenario.battle.enemyAutomaticDeath ?? false"
                  @update-lifecycle="updateEnemyLifecycle"
                  @select="monitoredEnemyId = $event"
                  @open-detail="openEnemyDetail"
                  @rename="renameEnemyInstance"
                  @remove="removeEnemyInstance"
                  @add="addEnemyInstance"
                  :can-paste="editorClipboard?.kind === 'enemy'"
                  @copy="copyEnemyInstance"
                  @paste="pasteEnemyInstance"
                >
                  <template #hits="{ id, iconSize, statusTop }">
                    <TimelineEnemyEffectMarkers
                      :range="timelineViewport.tracks"
                      :markers="enemyOverviewStatuses.get(id)?.markers ?? []"
                      :positions="enemyOverviewStatuses.get(id)?.markerPositions ?? []"
                      :icon-size="iconSize"
                      :top="statusTop + 2"
                      :frame-px="timelineFramePx"
                      @open-damage-detail="openEnemyDamageDetail"
                    />
                    <TimelineDamageHit
                      v-for="hit in visibleOverviewDamage(id)"
                      :key="hit.group[0]!.sequence"
                      :x="timelineFramePx(hit.group[0]!.frame)"
                      :has-override="hit.group.some(hasHitOverride)"
                      :y="
                        hit.row < 0
                          ? iconSize - 2
                          : statusTop + 2 + hit.row * (iconSize + 4) + iconSize - 3
                      "
                      :title="enemyDamageHitTitle(hit.group)"
                      @activate="openEnemyDamageDetail(hit.group[0]!.sequence)"
                    />
                  </template>
                  <template #states="{ id, iconSize }">
                    <TimelineBuffBands
                      :row-size="iconSize"
                      :segments="enemyOverviewStatuses.get(id)?.segments ?? []"
                      :viewport="timelineViewport"
                      placement="overview"
                      :attachment-conversions="enemyOverviewStatuses.get(id)?.attachmentConversions"
                      :hidden-icons="enemyOverviewStatuses.get(id)?.hiddenIcons"
                      :presentation="enemyBuffs"
                      :axis="timelineAxis"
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
                  @open-damage-detail="openEnemyDamageDetail"
                  :duration-frames="scenario.battle.durationFrames"
                  v-if="monitoredCurves"
                  :viz="enemyEffectViz"
                  :status-rows="enemyEffectRows"
                  :entity-hits="hitLayout.onEnemy"
                  @open-entity-detail="openOperatorPassiveUiDetail"
                  @open-entity-hit="openSkillHitDetail($event.castId, $event.hitId, $event.frame)"
                  :presentation="enemyBuffs"
                  :timeline-width="timelineWidth"
                  :viewport="timelineViewport"
                  :axis="timelineAxis"
                  :track-header-width="TIMELINE_TRACK_HEADER_WIDTH"
                  :buff-sample="enemyBuffSample"
                  :health="monitoredCurves.finalHealth"
                  :enemy-name="monitoredEnemyName"
                  :damage-title="enemyDamageHitTitle"
                  :damage-icon="standaloneDamageIcon"
                  :enemy-level="monitoredEnemy.source.level"
                  @open-buff-detail="openBuffDetail"
                />
              </template>
            </template>
            <template #poise="{ compact }">
              <TimelineResourceCurves
                :viewport="timelineViewport"
                :compact="compact"
                :poise-broken-segments="monitoredTimeline?.broken ?? []"
                :poise-knot-segments="monitoredCurves?.knots ?? []"
                :poise-knot-thresholds="monitoredCurves?.thresholds ?? []"
                :curve="monitoredPoiseCurve"
                :timeline-width="timelineWidth"
                :duration-frames="scenario.battle.durationFrames"
                :cursor-frame="simulationRun.frame"
                :axis="timelineAxis"
                :track-header-width="TIMELINE_TRACK_HEADER_WIDTH"
              />
            </template>
            <template #sp="{ compact }">
              <TimelineResourceCurves
                :viewport="timelineViewport"
                :compact="compact"
                :curve="simulationRun.resourceCurves.sp"
                :timeline-width="timelineWidth"
                :duration-frames="scenario.battle.durationFrames"
                :cursor-frame="cursorFrame"
                :axis="timelineAxis"
                :track-header-width="TIMELINE_TRACK_HEADER_WIDTH"
                :resource-rules="scenario.battle.resourceRules"
                @update-resource-rule="battleEditor.setResourceRule"
              />
            </template>
          </TimelineEnemyStatusSections>
        </div>
        <div v-else class="simulation-panel__empty">—</div>
      </section>
      <ContingencyContractPanel
        :key="contractSeason"
        :season="contractSeason"
        v-else-if="tool === 'contract'"
        :selections="scenario.mechanics.selections"
        :locale="locale"
        @set-selected-tag-ids="battleEditor.setContractTags"
        @set-initial-variable="battleEditor.setContractVariable"
        @clear-initial-variables="battleEditor.clearContractVariables"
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
      <TimelineMarkerInspector
        v-else-if="tool === 'inspector' && selectedMarker && primaryItem"
        :item="primaryItem"
        :marker="selectedMarker"
        :consumables="consumables"
        :interaction="selectedMarkerInteraction"
        :dodge-diagnostics="
          selectedMarker.kind === 'dodge'
            ? (dodgeMarkerDiagnosticsById.get(selectedMarker.id) ?? [])
            : []
        "
        :dodge-effects="selectedDodgeEffects"
        :objects="publishedObjects"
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
        @set-frame="setSelectedItemFrame"
        @set-consumable="setSelectedConsumableId"
        @set-track-index="setSelectedMarkerTrack"
        @set-direction="updateSelectedDodgeMarker({ direction: $event })"
        @set-dodge-mode="setSelectedDodgeMode"
        @set-success-delay-frames="
          updateSelectedDodgeMarker({ mode: { kind: 'perfectDodge', successDelayFrames: $event } })
        "
        @remove="removeSelectedMarker"
      />
      <TimelineActionInspector
        v-else-if="tool === 'inspector' && selectedLibraryEntry === null && selectedMarker === null"
        :cast="selectedCastModel?.cast ?? null"
        :label="selectedCastModel?.label ?? ''"
        :segment="selectedCastModel?.segment"
        :current-definition="selectedCastModel?.currentDefinition ?? null"
        :actual-duration-frames="
          selectedCastId === null ? undefined : skillCastActualDurationFrames.get(selectedCastId)
        "
        :skill-level="selectedCastModel?.skillLevel ?? 1"
        :item="primaryItem"
        :connections="selectedCastConnections"
        :connection-dragging="connectionDrag?.skillCastId === selectedCastId"
        :actual-start-frame="
          selectedCastId === null ? undefined : skillCastPlacementActualFrames.get(selectedCastId)
        "
        :grouped="selectedCastId !== null && castSpans.byCast.has(selectedCastId)"
        @dissolve-group="dissolveSelectedSkillCastGroups"
        @edit-graph="openSkillGraphEditor"
        @execution-trace="openExecutionTrace"
        @set-random-seed="setSelectedCastRandomSeed"
        @set-initial-blackboard="setSelectedCastInitialBlackboard"
        @roll-random-seed="rollSelectedCastRandomSeed"
        @set-frame="setSelectedItemFrame"
        @set-presentation="setSelectedCastPresentation"
        @begin-connection="
          selectedCastModel && beginConnectionDrag(null, selectedCastModel.cast.id, 'right')
        "
        @remove-connection="deleteTimelineConnection"
        @update-connection="updateSelectedCastConnection"
      />
      <TimelineLibrarySkillInspector
        v-else-if="tool === 'inspector' && selectedLibraryInspectorModel"
        v-bind="selectedLibraryInspectorModel"
      />
      <SimulationPerformanceAudit
        v-else-if="tool === 'performance'"
        :samples="simulationPerformanceSamples"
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
    :position="contextConnection ? connectionMenu : null"
    :from-port="connectionPort(contextConnection?.from.port, 'right')"
    :to-port="connectionPort(contextConnection?.to.port, 'left')"
    @close="timelineMenu = null"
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
  <TimelineSelectionContextMenu
    :position="selectionMenu"
    :label="
      selectedItems.length > 1
        ? t('timelineGrid.selection.selectedCount', { count: selectedItems.length })
        : selectionMenu?.kind === 'marker'
          ? selectionMenu.label
          : (selectedCastModel?.label ?? '')
    "
    :can-copy="canCopySelection"
    :delete-disabled="selectedItems.some(item => item.blocked)"
    :dodge-mode="
      selectedItems.length === 1 && selectedMarker?.kind === 'dodge'
        ? selectedMarker.mode.kind
        : undefined
    "
    :skills="skillMenuOptions"
    @command="editContextSelection"
    @compact="compactSelectedSkills"
    @create-group="createSelectedSkillCastGroup"
    @dissolve-group="dissolveSelectedSkillCastGroups"
    @close="timelineMenu = null"
    @set-dodge-mode="setDodgeMarkerModeFromContext"
    @presentation="setContextCastPresentation"
  />
  <TimelineTrackContextMenu
    :position="trackMenu"
    :can-paste="editorClipboard?.kind === 'actions'"
    :simulation-range="battleSettings.simulationRange"
    :can-replay="replayContextFrame !== undefined"
    @close="timelineMenu = null"
    @add="addMarkerFromContext"
    @paste="editContextSelection('paste')"
    @replay="replayFromContext"
  >
    <TimelineTrackMarkerPlacement v-if="trackPlacementMenu" v-bind="trackPlacementMenu" />
  </TimelineTrackContextMenu>
  <ConsumableSelectionDialog
    :visible="consumableDialogTarget !== null"
    :consumables="consumables"
    @close="consumableDialogTarget = null"
    @select="addConsumableFromDialog"
  />
  <TimelineLoadoutDialog
    v-if="loadoutDialog"
    :editor="loadoutEditor"
    :names="loadoutNames"
    :selections="scenario.mechanics.selections"
    :weapons="equipmentSources.weapons"
    :modifier-source-name="buildModifierSourceName"
  />
  <ExecutionTraceDialog
    v-if="executionTraceRequest"
    :definition="executionTraceRequest.definition"
    :presentation="executionTraceRequest.presentation"
    :reference-choices="skillGraphReferenceChoices"
    :label="executionTraceRequest.label"
    :scenario="executionTraceRequest.scenario"
    :cast-id="executionTraceRequest.castId"
    :repository="editorGameDataRepository"
    @close="executionTraceRequest = null"
  />
  <SkillGraphEditorDialog
    v-if="SkillGraphEditorDialog && skillGraphEditorTarget"
    :definition="skillGraphEditorTarget.definition"
    :reference-choices="skillGraphReferenceChoices"
    :custom="skillGraphEditorTarget.custom"
    :read-only="scenarioReadOnly"
    :allow-customize="!scenarioReadOnly"
    :label="skillGraphEditorTarget.label"
    :presentation="skillGraphEditorTarget.presentation"
    :save-definition="saveSkillGraphDefinition"
    @close="skillGraphEditorTarget = null"
  />
  <OperatorPresetsDialog
    v-if="showOperatorPresets"
    :track="scenario.tracks[selectedTrack]"
    :game-data="editorGameDataRepository"
    :apply="applyBuildPreset"
    :suspended="presetManagerSuspended"
    @import-file="requestOpenProject"
    @export-presets="openFileExport('presets', $event)"
    @close="!presetManagerSuspended && (showOperatorPresets = false)"
  />
  <AssetWorkspace
    v-if="AssetWorkspace && workspaceProps"
    v-bind="workspaceProps"
    :read-only="projectReadOnly"
    @close="workspace?.close()"
  />
  <TimelineHitDetailDialog
    :objects="publishedObjects"
    v-if="hitDetailTarget !== null"
    :random-mode="publishedRandom.mode"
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
    :critical-overrides="scenario.battle.hitCriticalOverrides"
    :weakness-breaks="scenario.battle.hitWeaknessBreaks"
    :weakness-break-options="hitWeaknessBreakOptions"
    @set-critical-override="(key, value) => updateHitMark('hitCriticalOverrides', key, value)"
    @set-weakness-break="
      (key, value) => updateHitMark('hitWeaknessBreaks', key, value || undefined)
    "
    @set-weakness-break-stagger="(key, value) => updateHitMark('hitWeaknessBreaks', key, value)"
    :entries="hitDetailEntries"
    :initial-sequence="typeof hitDetailTarget === 'number' ? hitDetailTarget : undefined"
    :contribution-source-label="hitDetailContributionSourceLabel"
    :damage-type-label="damageElementLabel"
    :buff-stack-source-label="hitBuffStackLabel"
    @close="hitDetailTarget = null"
  />
  <TimelineBuffDetailDialog
    :objects="publishedObjects"
    v-if="buffDetailTarget !== null"
    :target="buffDetailTarget"
    @close="buffDetailTarget = null"
  />
  <TimelineOperatorPassiveUiDetailDialog
    :objects="publishedObjects"
    v-if="passiveUiDetailSegment !== null"
    :segment="passiveUiDetailSegment"
    :title="passiveUiDetailTitle"
    @close="passiveUiDetailSegment = null"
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
    :project="pendingProjectImport"
    @close="finishProjectImport(null)"
    @confirm="finishProjectImport"
  />
  <TimelineExportDialog
    v-if="exportDialog && exportDialog.kind !== 'smallImage'"
    :initial-target="exportDialog.kind"
    :preset-operator-slug="exportDialog.operatorSlug"
    :game-data="editorGameDataRepository"
    :load-presets="loadExportPresets"
    @export-presets="exportPresetFile"
    :current-scenario-name="scenario.name"
    :scenarios="projectSnapshot.project.scenarios"
    :max-duration="maxExportDuration"
    :allow-image-export="!mobileLayout"
    :exporting-hud="exportingHud"
    @close="exportDialog = null"
    @export-json="exportProject"
    @export-hud="exportHud"
    @copy-code="copyProjectCode"
    @export-small-image="exportDialog = { kind: 'smallImage', ...$event }"
    @export-image="exportImage"
  />
  <TimelineSmallImageExportDialog
    v-else-if="exportDialog?.kind === 'smallImage'"
    :initial-filename="exportDialog.filename"
    :initial-duration="exportDialog.duration"
    :max-duration="maxExportDuration"
    :scenario-name="scenario.name"
    :tracks="exportShareTracks"
    :prep-frames="scenario.battle.prepFrames"
    :editor-appearance="appearance"
    :keycap-mode="keycapMode"
    @save="exportImage"
    @close="exportDialog = null"
  />
  <DamageAnalysisDialog
    v-if="showDamageAnalysis"
    :analysis="damageAnalysis"
    :random-mode="publishedRandom.mode"
    :global-random-seed="publishedRandom.globalSeed"
    @close="showDamageAnalysis = false"
  />
  <TimelineSimulationErrorNotice :error="simulationError" />
  <TimelineShortcutDialog
    v-if="showShortcutSettings"
    v-model="shortcuts"
    @close="showShortcutSettings = false"
  />
</template>

<style src="./library/skillLibraryEdges.css"></style>
<style>
.time-dilation-segment {
  position: absolute;
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
}
@media (prefers-reduced-motion: no-preference) {
  .time-dilation-segment::after {
    content: '';
    position: absolute;
    inset: 0;
    width: 200%;
    animation: time-dilation-shimmer 1.5s linear infinite;
  }
}
@keyframes time-dilation-shimmer {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(50%);
  }
}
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
/* 拖动只移动轻量定位层，避免反复计算按钮和装饰的样式。层本身不参与命中和叠放。 */
.cast-position {
  position: absolute;
  inset-block: 0;
  width: 0;
}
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
  padding: var(--ea-space-4);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 15px;
  overflow-y: auto;
  scrollbar-width: none;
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

html[data-theme='light'] .library-section-title {
  border-color: var(--ea-border-strong);
}

html[data-theme='light'] .operator-form-badge {
  color: var(--ea-info);
  text-shadow: none;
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

.timeline-battle-start-boundary[data-read-only] {
  cursor: default;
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

.timeline-marker.selected:not(.boundary-line):not(.track-switch-marker):not(.team-event-marker) {
  outline: 2px solid var(--ea-gold);
  outline-offset: 2px;
}

.controlled-combo-cooldown-bar {
  position: absolute;
  top: calc(var(--timeline-action-top) + 57px);
  height: 2px;
  background: var(--ea-gold-line, var(--ea-gold));
  color: var(--ea-gold-ink, var(--ea-gold));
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

html[data-theme='light'] .team-event-marker {
  --combo-control-color: #a12e5a;
}

html[data-theme='light'] .team-event-marker.is-ready {
  --combo-control-color: #08736c;
}

html[data-theme='light'] .team-event-marker > span {
  color: #fff;
  box-shadow: none;
}

html[data-theme='light'] .team-event-marker > b {
  color: var(--combo-control-color);
  text-shadow: none;
}

html[data-theme='light'] .team-event-marker.selected,
html[data-theme='light'] .team-event-marker.selected > span {
  background: var(--ea-selection);
  box-shadow: none;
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
.timeline-surface[data-read-only] .timeline-marker {
  cursor: pointer;
}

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

html[data-theme='light']
  .track-row:has(.timeline-action-block[data-selected='true'])
  .track-identity {
  background: var(--ea-track-row-active);
  box-shadow: inset 3px 0 var(--ea-selection);
}

html[data-theme='light'] .track-row:has(.timeline-action-block[data-selected='true']) .track-lane {
  background-color: var(--ea-track-lane-active);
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
  color: var(--ea-danger);
  font-size: 13px;
  font-weight: 900;
  text-align: center;
  white-space: nowrap;
}
</style>
