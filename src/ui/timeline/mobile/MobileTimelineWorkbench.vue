<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { VideoPlay } from '@element-plus/icons-vue';
import { roundHitDamage } from '../results/hitDamageDisplay';
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  toRefs,
  watch,
} from 'vue';
import { useDisplayPreference } from '../../useDisplayPreference';
import { useInteractionSession } from '../../interaction/interactionSessionContext';
import { usePointerDrag } from '../../interaction/usePointerDrag';
import { preferenceFields } from '../../../data/browserPreferences';
import { useI18n } from 'vue-i18n';
import {
  EaButton,
  EaCloseButton,
  EaCopyIcon,
  EaDeleteIcon,
  EaDrawer,
  EaExportIcon,
  EaImportIcon,
  EaNumberInput,
  EaPlusIcon,
  EaPopover,
  EaSelect,
  type EaSelectValue,
} from '@/design-system';
import { notifyNativeAppReady, registerBackHandler } from '@/platform/nativeBridge';
import {
  MAX_BATTLE_DURATION_FRAMES,
  PROJECT_FPS,
  type TrackIndex,
} from '../../../core/project/schema';
import type { TimelineDamageAnalysis } from '../results/timelineDamageAnalysis';
import TimelineCursorOverlay from '../components/TimelineCursorOverlay.vue';
import TimelineAppearanceIcon from '../components/TimelineAppearanceIcon.vue';
import { formatTimelineFrame } from '../timeFormatting';
import { TOUCH_DRAG_HOLD_MS, useLibraryTouchDrag } from '../../interaction/useLibraryTouchDrag';

import MobileCastBlock from './MobileCastBlock.vue';
import {
  type MobileCast,
  type MobileTrack,
  type MobileCastDamage,
  formatMobileSeconds as formatFrame,
  PX_PER_FRAME,
  PX_PER_SECOND,
} from './mobileCastPresentation';

export interface MobileLibraryEntry {
  entryKey: string;
  label: string;
  operationType: string;
  color: string;
  icon: string;
  durationFrames: number;
  skills: readonly { skillKey: string; label: string }[];
}

export interface MobileOperationHint {
  textWidth?: number;
  durationFrames?: number;
  id: string;
  frame: number;
  label: string;
  kind: 'skill' | 'combo' | 'ultimate' | 'switch' | 'recorded';
  perfect: boolean;
}

const props = defineProps<{
  scenarioName: string;
  scenarios: readonly { id: string; name: string }[];
  activeScenarioId: string;
  hasRecording?: boolean;
  tracks: readonly MobileTrack[];
  library: readonly MobileLibraryEntry[];
  selectedTrack: TrackIndex;
  selectedCastId: string | null;
  selectedDamage: MobileCastDamage;
  prepFrames: number;
  canCollapsePrep: boolean;
  durationFrames: number;
  prepExpanded: boolean;
  minimumEditableFrame: number;
  canUndo: boolean;
  canRedo: boolean;
  enemyName: string;
  analysis: TimelineDamageAnalysis;
  freezeBands: readonly { startFrame: number; endFrame: number; sourceCastId?: string }[];
  staggerBands: readonly { startFrame: number; endFrame: number }[];
  operationHints: readonly MobileOperationHint[];
  flash?: { id: string; sequence: number };
  keycapMode: 'keyboard' | 'gamepad';
  locale: 'zh-CN' | 'en';
  appearance: 'light' | 'dark';
}>();

const emit = defineEmits<{
  selectScenario: [id: string];
  renameScenario: [name: string];
  addScenario: [];
  duplicateScenario: [];
  deleteScenario: [];
  undo: [];
  redo: [];
  openProject: [];
  exportProject: [];
  resetProject: [];
  selectTrack: [index: TrackIndex];
  swapTracks: [from: TrackIndex, to: TrackIndex];
  openOperator: [index: TrackIndex];
  openWeapon: [index: TrackIndex];
  openGear: [index: TrackIndex, slot: 'armor' | 'gloves' | 'accessory1' | 'accessory2'];
  openOperatorBuild: [];
  openWeaponBuild: [];
  openGearBuild: [];
  openStats: [index: TrackIndex];
  selectCast: [id: string];
  moveCast: [id: string, index: TrackIndex, frame: number];
  placeSkill: [entryKey: string, skillKey: string | undefined, index: TrackIndex, frame: number];
  deleteCast: [];
  toggleCastDisabled: [];
  setPrepFrames: [frames: number];
  setDurationFrames: [frames: number];
  togglePrep: [];
  effectDetail: [sequence: number];
  hitDetail: [index: TrackIndex, castId: string, hitId: string, executionFrame?: number];
  guideFrame: [frame: number | null];
  replayFrom: [frame: number];
  setLocale: [locale: 'zh-CN' | 'en'];
  setAppearance: [appearance: 'light' | 'dark'];
  setKeycapMode: [mode: 'keyboard' | 'gamepad'];
  receiveProject: [];
}>();

const { projectReadOnly, scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n();
const MobileAnalysisView = defineAsyncComponent(() => import('./MobileAnalysisView.vue'));
const view = ref<'timeline' | 'analysis'>('timeline');
const libraryOpen = ref(false);
const loadoutOpen = ref(false);
const inspectorOpen = ref(false);
const skillDamageOpen = ref(true);
const effectDamageOpen = ref(true);
const enemyOpen = ref(false);
const moreOpen = ref(false);
const recordingOpen = ref(false);
function openRecordingReplay() {
  moreOpen.value = false;
  recordingOpen.value = true;
}
function replayFromGuide() {
  const frame = guideFrame.value;
  if (!props.hasRecording || frame === null || frame < 0) return;
  openRecordingReplay();
  emit('replayFrom', frame);
}
function locateRecordingPress(frame: number) {
  recordingOpen.value = false;
  view.value = 'timeline';
  guideFrame.value = Math.max(startFrame.value, Math.min(displayEndFrame.value, frame));
  emit('guideFrame', guideFrame.value);
  const target = guideFrame.value;
  void nextTick(() => {
    const viewport = mobileScroll.value;
    if (viewport) viewport.scrollTop = Math.max(0, frameY(target) - viewport.clientHeight / 3);
  });
}
defineExpose({ openRecordingReplay });

const displayPrefs = useDisplayPreference('endaxis:mobile-timeline-prefs:v1', value => {
  const stored = preferenceFields(value);
  return {
    ...stored,
    showFreezeEffects: stored.showFreezeEffects !== false,
    showStaggerBreaks: stored.showStaggerBreaks !== false,
    showDurationBars: stored.showDurationBars !== false,
    showOperationHints: stored.showOperationHints !== false,
    showAnomalies:
      typeof stored.showAnomalies === 'boolean' ? stored.showAnomalies : stored.showBuffs !== false,
  };
});
const {
  showFreezeEffects,
  showStaggerBreaks,
  showDurationBars,
  showOperationHints,
  showAnomalies,
} = toRefs(displayPrefs.value);

const renameActive = ref(false);
const renameDraft = ref(props.scenarioName);
const placement = ref<{ entryKey: string; skillKey?: string; label: string } | null>(null);
type LibrarySelection = NonNullable<typeof placement.value>;
const libraryDrag = ref<{ label: string; x: number; y: number; frame: number | null } | null>(null);
const guideFrame = ref<number | null>(null);
const timelineDrag = usePointerDrag('mobile-timeline', useInteractionSession());
const mobileScroll = ref<HTMLElement | null>(null);
const drag = ref<{
  id: string;
  index: TrackIndex;
  clientX: number;
  clientY: number;
  lastClientY: number;
  startScrollTop: number;
  startFrame: number;
  visualStartFrame: number;
  previewFrame: number;
  dragging: boolean;
  scrolling: boolean;
} | null>(null);
let longPressTimer: number | null = null;
let autoScrollFrame: number | null = null;
let suppressCastClickUntil = 0;
const trackDrag = ref<{
  index: TrackIndex;
  clientX: number;
  target: TrackIndex;
  moved: boolean;
} | null>(null);
let suppressTrackClickUntil = 0;

watch(
  () => props.scenarioName,
  name => (renameDraft.value = name),
);
watch(
  () => props.selectedCastId,
  id => {
    if (id === null) inspectorOpen.value = false;
  },
);
watch(scenarioReadOnly, locked => {
  if (!locked) return;
  timelineDrag.cancel();
  libraryTouch.cancel();
  placement.value = null;
  renameActive.value = false;
});
watch(
  () => props.activeScenarioId,
  () => {
    timelineDrag.cancel();
    libraryTouch.cancel();
    placement.value = null;
    inspectorOpen.value = false;
    libraryOpen.value = false;
    clearGuide();
  },
);
watch(
  () => props.selectedTrack,
  () => {
    libraryTouch.cancel();
    placement.value = null;
  },
);
watch(libraryOpen, open => {
  if (!open && !libraryDrag.value) libraryTouch.cancel();
});
watch(view, next => {
  if (next === 'analysis') {
    timelineDrag.cancel();
    libraryTouch.cancel();
    clearGuide();
  }
});

function setAxisSeconds(field: 'prep' | 'duration', seconds: number | undefined): void {
  if (seconds == null) return;
  const frames = Math.round(seconds * PROJECT_FPS);
  if (!Number.isSafeInteger(frames)) return;
  if (field === 'prep') emit('setPrepFrames', frames);
  else emit('setDurationFrames', frames);
}

const COLLAPSED_PREP_PX = 18;
const startFrame = computed(() => (props.prepExpanded ? -props.prepFrames : 0));
const prepHeight = computed(() =>
  props.prepExpanded
    ? props.prepFrames * PX_PER_FRAME
    : props.prepFrames > 0
      ? COLLAPSED_PREP_PX
      : 0,
);

function frameY(frame: number): number {
  if (props.prepExpanded) return (frame + props.prepFrames) * PX_PER_FRAME;
  if (frame < 0)
    return props.prepFrames > 0
      ? ((frame + props.prepFrames) / props.prepFrames) * COLLAPSED_PREP_PX
      : 0;
  return prepHeight.value + frame * PX_PER_FRAME;
}

function yFrame(y: number): number {
  if (props.prepExpanded) return y / PX_PER_FRAME - props.prepFrames;
  if (y < prepHeight.value)
    return props.prepFrames > 0 ? (y / COLLAPSED_PREP_PX - 1) * props.prepFrames : 0;
  return (y - prepHeight.value) / PX_PER_FRAME;
}

function snapFrame(frame: number): number {
  return Math.max(
    props.minimumEditableFrame,
    Math.min(props.durationFrames, Math.round(frame / 3) * 3),
  );
}

const displayEndFrame = computed(() => {
  let end = props.durationFrames;
  for (const track of props.tracks) {
    for (const cast of track.casts) {
      end = Math.max(end, cast.visualStartFrame + cast.durationFrames);
      for (const bar of cast.durationBars) end = Math.max(end, bar.endFrame);
    }
  }
  return end;
});
const guidePosition = {
  top: computed(() => (guideFrame.value === null ? null : frameY(guideFrame.value))),
};
const timelineHeight = computed(() => Math.max(250, frameY(displayEndFrame.value) + 40));
const ticks = computed(() => {
  const result: { frame: number; top: number; major: boolean }[] = [];
  const first = Math.ceil(startFrame.value / PROJECT_FPS) * PROJECT_FPS;
  for (let frame = first; frame <= displayEndFrame.value; frame += PROJECT_FPS) {
    result.push({ frame, top: frameY(frame), major: frame % (5 * PROJECT_FPS) === 0 });
  }
  return result;
});
const mobileRailWidth = 48;
const operationLayout = computed(() => {
  const laneBottoms: number[] = [];
  const placed = [...props.operationHints]
    .sort((left, right) => left.frame - right.frame)
    .map(hint => {
      const top = frameY(hint.frame);
      const recorded = hint.kind === 'recorded';
      const height = recorded
        ? Math.max(hint.textWidth ?? 14, frameY(hint.frame + (hint.durationFrames ?? 0)) - top)
        : 14;
      const start = recorded ? top : top - 7;
      let lane = laneBottoms.findIndex(bottom => start >= bottom + 2);
      if (lane < 0) {
        lane = laneBottoms.length;
        laneBottoms.push(-Infinity);
      }
      laneBottoms[lane] = start + height;
      return { ...hint, top, lane, height };
    });
  const laneCount = Math.min(4, Math.max(1, laneBottoms.length));
  const capGap = 2;
  const width = Math.min(46, Math.max(24, 2 + laneCount * 10 + (laneCount - 1) * capGap));
  const capWidth = Math.max(8, Math.floor((width - 2 - (laneCount - 1) * capGap) / laneCount));
  return {
    items: placed.flatMap(hint =>
      hint.lane < laneCount
        ? [hint]
        : props.flash?.id === hint.id
          ? [{ ...hint, lane: laneCount - 1 }]
          : [],
    ),
    vars: {
      '--opw': `${width}px`,
      '--capw': `${capWidth}px`,
      '--capfs': `${capWidth <= 10 ? 8 : 9}px`,
      '--capgap': `${capGap}px`,
    },
  };
});

const selectedTrackModel = computed(() => props.tracks[props.selectedTrack]);
const selectedCastTrack = computed(() =>
  props.tracks.find(track => track.casts.some(cast => cast.id === props.selectedCastId)),
);
const selectedCast = computed(() =>
  selectedCastTrack.value?.casts.find(cast => cast.id === props.selectedCastId),
);
const freezeBandsByCast = computed(() => {
  const bands = new Map<string, (typeof props.freezeBands)[number][]>();
  for (const band of props.freezeBands) {
    if (band.sourceCastId === undefined) continue;
    const group = bands.get(band.sourceCastId);
    if (group) group.push(band);
    else bands.set(band.sourceCastId, [band]);
  }
  return bands;
});
const activeFreezeBands = computed(() => {
  const castId = drag.value?.dragging
    ? drag.value.id
    : inspectorOpen.value
      ? props.selectedCastId
      : null;
  return castId === null ? [] : (freezeBandsByCast.value.get(castId) ?? []);
});
const selectedCastDamage = computed(() =>
  props.selectedDamage.hitMarkers.reduce((sum, hit) => sum + hit.damage, 0),
);
const selectedEffectDamage = computed(() =>
  props.selectedDamage.effectHits.reduce((sum, hit) => sum + hit.damage, 0),
);
const placementHint = computed(() => placement.value?.label ?? '');

function beginPlacement(entry: MobileLibraryEntry, skillKey?: string, label = entry.label): void {
  placement.value = { entryKey: entry.entryKey, ...(skillKey ? { skillKey } : {}), label };
  libraryOpen.value = false;
  view.value = 'timeline';
}

function libraryFrameAt(x: number, y: number): number | null {
  const scroll = mobileScroll.value;
  const lane = scroll?.querySelector<HTMLElement>(`[data-drop-track="${props.selectedTrack}"]`);
  const header = scroll?.querySelector('.mobile-tracks-header');
  if (!scroll || !lane || !header) return null;
  const rect = lane.getBoundingClientRect();
  const viewport = scroll.getBoundingClientRect();
  if (
    x < rect.left ||
    x >= rect.right ||
    y < Math.max(rect.top, header.getBoundingClientRect().bottom, viewport.top) ||
    y >= Math.min(rect.bottom, viewport.bottom)
  )
    return null;
  return snapFrame(yFrame(y - rect.top));
}

function clearLibraryDrag(): void {
  libraryDrag.value = null;
  stopAutoScroll();
}

const libraryTouch = useLibraryTouchDrag<LibrarySelection>({
  pickup(item, point) {
    placement.value = null;
    libraryOpen.value = false;
    libraryDrag.value = { label: item.label, x: point.clientX, y: point.clientY, frame: null };
  },
  move(item, point) {
    libraryDrag.value = {
      label: item.label,
      x: point.clientX,
      y: point.clientY,
      frame: libraryFrameAt(point.clientX, point.clientY),
    };
    if (autoScrollFrame === null) autoScrollFrame = window.requestAnimationFrame(autoScroll);
  },
  drop(item, point) {
    const frame = libraryFrameAt(point.clientX, point.clientY);
    clearLibraryDrag();
    if (!scenarioReadOnly.value && frame !== null)
      emit('placeSkill', item.entryKey, item.skillKey, props.selectedTrack, frame);
  },
  cancel: clearLibraryDrag,
});

function beginPlacementOnTrack(event: PointerEvent, index: TrackIndex): void {
  const pending = placement.value;
  const lane = event.currentTarget;
  if (
    event.button !== 0 ||
    !pending ||
    scenarioReadOnly.value ||
    index !== props.selectedTrack ||
    !(lane instanceof HTMLElement)
  )
    return;
  const moved = (point: PointerEvent) =>
    Math.hypot(point.clientX - event.clientX, point.clientY - event.clientY) > 8;
  timelineDrag.begin(
    event,
    point => {
      if (moved(point)) timelineDrag.cancel();
    },
    release => {
      if (
        !release ||
        moved(release) ||
        pending !== placement.value ||
        index !== props.selectedTrack ||
        scenarioReadOnly.value
      )
        return;
      const rect = lane.getBoundingClientRect();
      if (
        release.clientX < rect.left ||
        release.clientX >= rect.right ||
        release.clientY < rect.top ||
        release.clientY >= rect.bottom
      )
        return;
      suppressCastClickUntil = Date.now() + 350;
      placement.value = null;
      emit(
        'placeSkill',
        pending.entryKey,
        pending.skillKey,
        index,
        snapFrame(yFrame(release.clientY - rect.top)),
      );
    },
  );
}

function openCast(id: string): void {
  emit('selectCast', id);
  inspectorOpen.value = true;
}

function handleCastClick(id: string): void {
  if (placement.value || Date.now() < suppressCastClickUntil) return;
  openCast(id);
}

function openLoadoutDialog(action: () => void): void {
  loadoutOpen.value = false;
  action();
}

function beginCastDrag(event: PointerEvent, cast: MobileCast, index: TrackIndex): void {
  if (event.button !== 0 || placement.value || drag.value) return;
  event.stopPropagation();
  if (!timelineDrag.begin(event, moveCastDrag, finishCastDrag)) return;
  drag.value = {
    id: cast.id,
    index,
    clientX: event.clientX,
    clientY: event.clientY,
    lastClientY: event.clientY,
    startScrollTop: mobileScroll.value?.scrollTop ?? 0,
    startFrame: cast.startFrame,
    visualStartFrame: cast.visualStartFrame,
    previewFrame: cast.startFrame,
    dragging: false,
    scrolling: false,
  };
  longPressTimer = window.setTimeout(() => {
    const gesture = drag.value;
    if (gesture && !gesture.scrolling && !cast.locked && !scenarioReadOnly.value) {
      gesture.dragging = true;
      suppressCastClickUntil = Date.now() + 500;
    }
    longPressTimer = null;
  }, TOUCH_DRAG_HOLD_MS);
}

function moveCastDrag(event: PointerEvent): void {
  const gesture = drag.value;
  if (!gesture) return;
  gesture.lastClientY = event.clientY;
  const deltaY = event.clientY - gesture.clientY;
  if (!gesture.dragging) {
    if (Math.hypot(event.clientX - gesture.clientX, deltaY) <= 8) return;
    clearLongPress();
    gesture.scrolling = true;
    suppressCastClickUntil = Date.now() + 250;
    if (mobileScroll.value) mobileScroll.value.scrollTop = gesture.startScrollTop - deltaY;
    return;
  }
  event.preventDefault();
  updateDragPreview();
  if (autoScrollFrame === null) autoScrollFrame = window.requestAnimationFrame(autoScroll);
}

function finishCastDrag(release?: PointerEvent): void {
  const gesture = drag.value;
  clearLongPress();
  stopAutoScroll();
  if (!gesture) return;
  if (release && gesture.dragging) {
    gesture.lastClientY = release.clientY;
    updateDragPreview();
  }
  drag.value = null;
  if (!release || gesture.dragging || gesture.scrolling) suppressCastClickUntil = Date.now() + 350;
  if (
    release &&
    gesture.dragging &&
    gesture.previewFrame !== gesture.startFrame &&
    !scenarioReadOnly.value
  ) {
    emit('moveCast', gesture.id, gesture.index, gesture.previewFrame);
  }
}

function clearLongPress(): void {
  if (longPressTimer !== null) window.clearTimeout(longPressTimer);
  longPressTimer = null;
}

function stopAutoScroll(): void {
  if (autoScrollFrame !== null) window.cancelAnimationFrame(autoScrollFrame);
  autoScrollFrame = null;
}

function updateDragPreview(): void {
  const gesture = drag.value;
  if (!gesture || !gesture.dragging) return;
  const movement =
    gesture.lastClientY -
    gesture.clientY +
    (mobileScroll.value?.scrollTop ?? 0) -
    gesture.startScrollTop;
  const visualTarget = yFrame(frameY(gesture.visualStartFrame) + movement);
  gesture.previewFrame =
    movement === 0
      ? gesture.startFrame
      : snapFrame(gesture.startFrame + visualTarget - gesture.visualStartFrame);
}

function autoScroll(): void {
  autoScrollFrame = null;
  const library = libraryDrag.value;
  const y = library?.y ?? (drag.value?.dragging ? drag.value.lastClientY : undefined);
  const scroll = mobileScroll.value;
  if (y === undefined || !scroll || (library && library.frame === null)) return;
  const bounds = scroll.getBoundingClientRect();
  const top = library
    ? (scroll.querySelector('.mobile-tracks-header')?.getBoundingClientRect().bottom ?? bounds.top)
    : bounds.top;
  const edge = 48;
  const speed =
    y < top + edge
      ? -Math.min(12, (top + edge - y) / 4)
      : y > bounds.bottom - edge
        ? Math.min(12, (y - bounds.bottom + edge) / 4)
        : 0;
  if (speed === 0) return;
  const before = scroll.scrollTop;
  scroll.scrollTop += speed;
  if (scroll.scrollTop === before) return;
  if (library) library.frame = libraryFrameAt(library.x, y);
  else updateDragPreview();
  autoScrollFrame = window.requestAnimationFrame(autoScroll);
}

let unregisterBackHandler: (() => void) | null = null;
let readyFrame: number | null = null;
onMounted(() => {
  readyFrame = window.requestAnimationFrame(() => {
    readyFrame = window.requestAnimationFrame(() => {
      readyFrame = null;
      notifyNativeAppReady();
    });
  });
  unregisterBackHandler = registerBackHandler(() => {
    if (libraryDrag.value) {
      libraryTouch.cancel();
      return true;
    }
    if (drag.value || trackDrag.value) {
      timelineDrag.cancel();
      return true;
    }
    const visibleDialog = Array.from(document.querySelectorAll<HTMLElement>('.el-dialog'))
      .filter(dialog => dialog.getClientRects().length > 0)
      .at(-1);
    const dialogClose = visibleDialog?.querySelector<HTMLButtonElement>('.el-dialog__headerbtn');
    if (dialogClose) {
      dialogClose.click();
      return true;
    }
    if (visibleDialog) return true;
    const drawers = [recordingOpen, moreOpen, enemyOpen, inspectorOpen, loadoutOpen, libraryOpen];
    const openDrawer = drawers.find(drawer => drawer.value);
    if (openDrawer) {
      openDrawer.value = false;
      return true;
    }
    if (placement.value) {
      placement.value = null;
      return true;
    }
    if (guideFrame.value !== null) {
      clearGuide();
      return true;
    }
    if (view.value === 'analysis') {
      view.value = 'timeline';
      return true;
    }
    return false;
  });
});
onUnmounted(() => {
  if (readyFrame !== null) window.cancelAnimationFrame(readyFrame);
  unregisterBackHandler?.();
  emit('guideFrame', null);
});

function beginTrackDrag(event: PointerEvent, index: TrackIndex): void {
  if (
    scenarioReadOnly.value ||
    event.button !== 0 ||
    !timelineDrag.begin(event, moveTrackDrag, finishTrackDrag)
  )
    return;
  trackDrag.value = {
    index,
    clientX: event.clientX,
    target: index,
    moved: false,
  };
}

function moveTrackDrag(event: PointerEvent): void {
  const gesture = trackDrag.value;
  if (!gesture) return;
  if (Math.abs(event.clientX - gesture.clientX) > 10) gesture.moved = true;
  const target = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>('[data-mobile-track]');
  gesture.target =
    props.tracks.find(track => track.index === Number(target?.dataset.mobileTrack))?.index ??
    gesture.index;
}

function finishTrackDrag(release?: PointerEvent): void {
  const gesture = trackDrag.value;
  if (!gesture) return;
  if (release) moveTrackDrag(release);
  trackDrag.value = null;
  if (gesture.moved) {
    suppressTrackClickUntil = Date.now() + 350;
    if (release && gesture.target !== gesture.index && !scenarioReadOnly.value)
      emit('swapTracks', gesture.index, gesture.target);
  }
}

function openTrackLoadout(index: TrackIndex): void {
  if (Date.now() < suppressTrackClickUntil) return;
  emit('selectTrack', index);
  loadoutOpen.value = true;
}

function beginGuide(event: PointerEvent): void {
  const rail = event.currentTarget;
  if (event.button !== 0 || !(rail instanceof HTMLElement)) return;
  const inspect = (point: PointerEvent) => {
    const frame = Math.round(yFrame(point.clientY - rail.getBoundingClientRect().top));
    const next = Math.max(startFrame.value, Math.min(displayEndFrame.value, frame));
    if (next === guideFrame.value) return;
    guideFrame.value = next;
    emit('guideFrame', next);
  };
  if (
    timelineDrag.begin(event, inspect, release => {
      if (release) inspect(release);
    })
  )
    inspect(event);
}

function clearGuide(): void {
  timelineDrag.cancel();
  guideFrame.value = null;
  emit('guideFrame', null);
}

function commitRename(): void {
  renameActive.value = false;
  const name = renameDraft.value.trim();
  if (!scenarioReadOnly.value && name && name !== props.scenarioName) emit('renameScenario', name);
  else renameDraft.value = props.scenarioName;
}

const DEFAULT_ICON = `${import.meta.env.BASE_URL}icons/default_icon.webp`;

const formatDamage = computed(
  () => new Intl.NumberFormat(props.locale, { maximumFractionDigits: 0 }).format,
);

function setScenario(value: EaSelectValue | EaSelectValue[]): void {
  if (typeof value === 'string') emit('selectScenario', value);
}
</script>

<template>
  <div class="mobile-viewer-root">
    <div v-if="view === 'timeline'" class="mobile-topbar">
      <div class="mobile-topbar-actions">
        <div v-if="!projectReadOnly" class="mobile-scenario-tools">
          <EaButton
            :disabled="scenarioReadOnly"
            variant="ghost"
            size="sm"
            icon-only
            class="mobile-scenario-tool"
            :aria-label="t('timeline.scenario.renameTooltip')"
            @click="renameActive = true"
            ><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
              <path
                d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
              /></svg
          ></EaButton>
          <EaButton
            variant="ghost"
            size="sm"
            icon-only
            class="mobile-scenario-tool"
            :aria-label="t('timeline.scenario.duplicateTooltip')"
            @click="emit('duplicateScenario')"
          >
            <EaCopyIcon />
          </EaButton>
          <EaButton
            :disabled="scenarioReadOnly"
            v-if="scenarios.length > 1"
            size="sm"
            icon-only
            class="mobile-scenario-tool"
            variant="danger"
            :aria-label="t('timeline.scenario.deleteTooltip')"
            @click="emit('deleteScenario')"
            ><EaDeleteIcon
          /></EaButton>
          <EaButton
            variant="ghost"
            size="sm"
            icon-only
            class="mobile-scenario-tool"
            :aria-label="t('timeline.scenario.addTooltip')"
            @click="emit('addScenario')"
            ><EaPlusIcon
          /></EaButton>
        </div>
        <div class="mobile-topbar-secondary">
          <input
            v-if="renameActive"
            v-model="renameDraft"
            class="mobile-rename"
            :aria-label="t('timeline.scenario.renameTooltip')"
            @blur="commitRename"
            @keydown.enter="commitRename"
            @keydown.esc="renameActive = false"
          />
          <EaSelect
            v-else
            class="mobile-scenario-select"
            size="sm"
            :model-value="activeScenarioId"
            :options="scenarios.map(item => ({ label: item.name, value: item.id }))"
            @change="setScenario"
          />
          <EaPopover
            v-model:visible="moreOpen"
            trigger="click"
            placement="bottom-end"
            :teleported="true"
            :width="260"
            :show-arrow="true"
            popper-class="mobile-more-popper"
          >
            <template #reference>
              <EaButton
                size="sm"
                icon-only
                class="mobile-more-trigger"
                :aria-label="t('timeline.header.more')"
                :aria-expanded="moreOpen"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="5" r="1.6" />
                  <circle cx="12" cy="12" r="1.6" />
                  <circle cx="12" cy="19" r="1.6" />
                </svg>
              </EaButton>
            </template>
            <div class="mobile-more-panel">
              <section class="mobile-more-section">
                <h4 class="mobile-more-section__title">
                  {{ t('timeline.header.sectionProject') }}
                </h4>
                <div class="mobile-project-actions">
                  <EaButton
                    :disabled="projectReadOnly"
                    size="sm"
                    class="mobile-project-action"
                    @click="
                      moreOpen = false;
                      emit('openProject');
                    "
                    ><EaImportIcon :size="14" /><span>{{ t('common.load') }}</span></EaButton
                  ><EaButton
                    :disabled="projectReadOnly"
                    size="sm"
                    class="mobile-project-action"
                    @click="
                      moreOpen = false;
                      emit('receiveProject');
                    "
                    ><svg
                      viewBox="0 0 24 24"
                      width="14"
                      height="14"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="9 11 12 14 22 4" />
                      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg
                    ><span>{{ t('timeline.mobile.import') }}</span></EaButton
                  ><EaButton
                    size="sm"
                    class="mobile-project-action mobile-project-action--wide"
                    @click="
                      moreOpen = false;
                      emit('exportProject');
                    "
                    ><EaExportIcon :size="14" /><span>{{ t('common.export') }}</span></EaButton
                  >
                  <EaButton
                    size="sm"
                    class="mobile-project-action mobile-project-action--wide"
                    @click="openRecordingReplay"
                  >
                    <VideoPlay width="14" height="14" aria-hidden="true" /><span>{{
                      t('battleInput.replay')
                    }}</span>
                  </EaButton>
                  <EaButton
                    :disabled="scenarioReadOnly"
                    v-if="hasRecording && guideFrame !== null && guideFrame >= 0"
                    size="sm"
                    class="mobile-project-action mobile-project-action--wide"
                    @click="replayFromGuide"
                  >
                    <VideoPlay width="14" height="14" aria-hidden="true" /><span>{{
                      t('battleInput.inferFromHere')
                    }}</span>
                  </EaButton>
                </div>
              </section>
              <section class="mobile-more-section">
                <h4 class="mobile-more-section__title">{{ t('timeline.mobile.display.title') }}</h4>
                <div class="header-more-checklist header-more-checklist--grid">
                  <EaButton
                    class="header-more-check-row header-more-check-row--compact"
                    :pressed="showDurationBars"
                    @click="showDurationBars = !showDurationBars"
                    ><svg
                      viewBox="0 0 16 16"
                      width="12"
                      height="12"
                      fill="none"
                      stroke="color-mix(in srgb, var(--ea-gold) 85%, transparent)"
                      stroke-width="1.5"
                      aria-hidden="true"
                    >
                      <rect x="1" y="1" width="14" height="14" rx="2" />
                      <polyline
                        v-if="showDurationBars"
                        points="3,8 6.5,11.5 13,4.5"
                        stroke-width="2"
                      /></svg
                    ><span>{{ t('timeline.mobile.display.showDurationBars') }}</span></EaButton
                  ><EaButton
                    class="header-more-check-row header-more-check-row--compact"
                    :pressed="showFreezeEffects"
                    @click="showFreezeEffects = !showFreezeEffects"
                    ><svg
                      viewBox="0 0 16 16"
                      width="12"
                      height="12"
                      fill="none"
                      stroke="color-mix(in srgb, var(--ea-gold) 85%, transparent)"
                      stroke-width="1.5"
                      aria-hidden="true"
                    >
                      <rect x="1" y="1" width="14" height="14" rx="2" />
                      <polyline
                        v-if="showFreezeEffects"
                        points="3,8 6.5,11.5 13,4.5"
                        stroke-width="2"
                      /></svg
                    ><span>{{ t('timeline.mobile.display.showFreezeEffects') }}</span></EaButton
                  ><EaButton
                    class="header-more-check-row header-more-check-row--compact"
                    :pressed="showStaggerBreaks"
                    @click="showStaggerBreaks = !showStaggerBreaks"
                    ><svg
                      viewBox="0 0 16 16"
                      width="12"
                      height="12"
                      fill="none"
                      stroke="color-mix(in srgb, var(--ea-gold) 85%, transparent)"
                      stroke-width="1.5"
                      aria-hidden="true"
                    >
                      <rect x="1" y="1" width="14" height="14" rx="2" />
                      <polyline
                        v-if="showStaggerBreaks"
                        points="3,8 6.5,11.5 13,4.5"
                        stroke-width="2"
                      /></svg
                    ><span>{{ t('timeline.mobile.display.showStaggerBreaks') }}</span></EaButton
                  ><EaButton
                    class="header-more-check-row header-more-check-row--compact"
                    :pressed="showAnomalies"
                    @click="showAnomalies = !showAnomalies"
                    ><svg
                      viewBox="0 0 16 16"
                      width="12"
                      height="12"
                      fill="none"
                      stroke="color-mix(in srgb, var(--ea-gold) 85%, transparent)"
                      stroke-width="1.5"
                      aria-hidden="true"
                    >
                      <rect x="1" y="1" width="14" height="14" rx="2" />
                      <polyline
                        v-if="showAnomalies"
                        points="3,8 6.5,11.5 13,4.5"
                        stroke-width="2"
                      /></svg
                    ><span>{{ t('timeline.mobile.display.showAnomalies') }}</span></EaButton
                  ><EaButton
                    class="header-more-check-row header-more-check-row--compact"
                    :pressed="showOperationHints"
                    @click="showOperationHints = !showOperationHints"
                    ><svg
                      viewBox="0 0 16 16"
                      width="12"
                      height="12"
                      fill="none"
                      stroke="color-mix(in srgb, var(--ea-gold) 85%, transparent)"
                      stroke-width="1.5"
                      aria-hidden="true"
                    >
                      <rect x="1" y="1" width="14" height="14" rx="2" />
                      <polyline
                        v-if="showOperationHints"
                        points="3,8 6.5,11.5 13,4.5"
                        stroke-width="2"
                      /></svg
                    ><span>{{ t('timeline.mobile.display.showOperationHints') }}</span></EaButton
                  >
                </div>
              </section>
              <section class="mobile-more-section">
                <h4 class="mobile-more-section__title">
                  {{ t('timeline.mobile.timeSettings.title') }}
                </h4>
                <div class="mobile-time-settings">
                  <label class="mobile-time-setting-row"
                    ><span>{{ t('timeline.mobile.timeSettings.prepDuration') }}</span
                    ><span class="mobile-time-setting-row__control"
                      ><EaNumberInput
                        :model-value="prepFrames / PROJECT_FPS"
                        size="sm"
                        :disabled="scenarioReadOnly"
                        :min="0"
                        :step="0.5"
                        :precision="2"
                        controls-position="right"
                        @change="setAxisSeconds('prep', $event)"
                      />{{ t('timeline.mobile.timeSettings.seconds') }}</span
                    ></label
                  ><label class="mobile-time-setting-row"
                    ><span>{{ t('timeline.mobile.timeSettings.battleDuration') }}</span
                    ><span class="mobile-time-setting-row__control"
                      ><EaNumberInput
                        :model-value="durationFrames / PROJECT_FPS"
                        size="sm"
                        :disabled="scenarioReadOnly"
                        :max="MAX_BATTLE_DURATION_FRAMES / PROJECT_FPS"
                        :min="1"
                        :step="10"
                        :precision="0"
                        controls-position="right"
                        @change="setAxisSeconds('duration', $event)"
                      />{{ t('timeline.mobile.timeSettings.seconds') }}</span
                    ></label
                  >
                </div>
                <EaButton
                  v-if="canCollapsePrep"
                  class="header-more-check-row header-more-check-row--compact mobile-prep-setting"
                  :pressed="prepExpanded"
                  @click="emit('togglePrep')"
                  ><svg
                    viewBox="0 0 16 16"
                    width="12"
                    height="12"
                    fill="none"
                    stroke="color-mix(in srgb, var(--ea-gold) 85%, transparent)"
                    stroke-width="1.5"
                    aria-hidden="true"
                  >
                    <rect x="1" y="1" width="14" height="14" rx="2" />
                    <polyline
                      v-if="prepExpanded"
                      points="3,8 6.5,11.5 13,4.5"
                      stroke-width="2"
                    /></svg
                  ><span>{{ t('timeline.mobile.timeSettings.expandPrep') }}</span></EaButton
                >
              </section>
              <section class="mobile-more-section">
                <h4 class="mobile-more-section__title">{{ t('timeline.header.sectionPrefs') }}</h4>
                <h5 class="mobile-more-subtitle">{{ t('common.language') }}</h5>
                <div class="mobile-locale" role="group" :aria-label="t('common.language')">
                  <EaButton
                    size="sm"
                    class="mobile-locale__btn"
                    :pressed="locale === 'zh-CN'"
                    @click="emit('setLocale', 'zh-CN')"
                    >{{ t('locale.zhCN') }}</EaButton
                  ><EaButton
                    size="sm"
                    class="mobile-locale__btn"
                    :pressed="locale === 'en'"
                    @click="emit('setLocale', 'en')"
                    >{{ t('locale.en') }}</EaButton
                  >
                </div>
                <div class="mobile-appearance-row">
                  <span class="mobile-appearance-row__label">{{ t('common.appearance') }}</span>
                  <div
                    class="mobile-appearance-row__btns"
                    role="group"
                    :aria-label="t('common.appearance')"
                  >
                    <EaButton
                      size="sm"
                      class="mobile-appearance-btn"
                      :pressed="appearance === 'light'"
                      :title="t('common.appearanceLight')"
                      :aria-label="t('common.appearanceLight')"
                      @click="emit('setAppearance', 'light')"
                      ><TimelineAppearanceIcon mode="light" /></EaButton
                    ><EaButton
                      size="sm"
                      class="mobile-appearance-btn"
                      :pressed="appearance === 'dark'"
                      :title="t('common.appearanceDark')"
                      :aria-label="t('common.appearanceDark')"
                      @click="emit('setAppearance', 'dark')"
                      ><TimelineAppearanceIcon mode="dark"
                    /></EaButton>
                  </div>
                </div>
                <h5 class="mobile-more-subtitle mobile-more-subtitle--spaced">
                  {{ t('display.keycapMode') }}
                </h5>
                <EaSelect
                  size="sm"
                  :model-value="keycapMode"
                  :options="[
                    { label: t('display.keyboardKeycaps'), value: 'keyboard' },
                    { label: t('display.gamepadKeycaps'), value: 'gamepad' },
                  ]"
                  @change="
                    value => {
                      if (typeof value === 'string')
                        emit('setKeycapMode', value as 'keyboard' | 'gamepad');
                    }
                  "
                />
              </section>
              <section class="mobile-more-section">
                <div class="mobile-project-actions mobile-project-actions--danger">
                  <EaButton
                    :disabled="projectReadOnly"
                    size="sm"
                    variant="danger"
                    class="mobile-project-action"
                    @click="
                      moreOpen = false;
                      emit('resetProject');
                    "
                    ><svg
                      viewBox="0 0 24 24"
                      width="14"
                      height="14"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="3 6 5 6 21 6" />
                      <path
                        d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"
                      /></svg
                    ><span>{{ t('common.reset') }}</span></EaButton
                  >
                </div>
              </section>
            </div>
          </EaPopover>
        </div>
      </div>
    </div>

    <div v-if="view === 'timeline'" class="mobile-editbar">
      <EaButton class="mobile-editbar__library" @click="libraryOpen = true"
        ><svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M4 5h16M4 12h16M4 19h10" /></svg
        ><span>{{
          selectedTrackModel?.avatar
            ? `${selectedTrackModel.name} · ${t('timeline.mobile.skillLibrary.title')}`
            : t('timeline.mobile.skillLibrary.selectTrack')
        }}</span></EaButton
      >
      <EaButton class="mobile-editbar__enemy" @click="enemyOpen = true"
        ><svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="7" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" /></svg
        ><span>{{ enemyName }}</span></EaButton
      >
      <EaButton
        class="mobile-editbar__icon mobile-editbar__icon--undo"
        :disabled="projectReadOnly || !canUndo"
        :aria-label="t('timeline.mobile.undo')"
        @click="emit('undo')"
        ><svg
          viewBox="0 0 24 24"
          width="17"
          height="17"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M9 7l-5 5 5 5M5 12h8a6 6 0 0 1 6 6" /></svg
      ></EaButton>
      <EaButton
        class="mobile-editbar__icon mobile-editbar__icon--redo"
        :disabled="projectReadOnly || !canRedo"
        :aria-label="t('timeline.mobile.redo')"
        @click="emit('redo')"
        ><svg
          viewBox="0 0 24 24"
          width="17"
          height="17"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M15 7l5 5-5 5M19 12h-8a6 6 0 0 0-6 6" /></svg
      ></EaButton>
    </div>

    <div v-if="view === 'timeline' && placement" class="mobile-placement-banner">
      <div>
        <strong>{{ placementHint }}</strong
        ><span>{{ t('timeline.mobile.skillLibrary.placeHint') }}</span>
      </div>
      <EaButton size="sm" @click="placement = null">{{ t('common.cancel') }}</EaButton>
    </div>

    <div
      v-if="view === 'timeline'"
      ref="mobileScroll"
      class="mobile-scroll"
      :style="{ '--mobile-rail-width': `${mobileRailWidth}px` }"
    >
      <div class="mobile-tracks-header">
        <span class="mobile-time-head">{{ t('timeline.mobile.time') }}</span>
        <div
          v-for="track in tracks"
          :key="track.index"
          class="mobile-track-head"
          :data-mobile-track="track.index"
          :class="{
            'is-active': track.index === selectedTrack,
            'is-drop-target': trackDrag?.target === track.index && trackDrag?.moved,
          }"
        >
          <EaButton
            class="mobile-avatar mobile-avatar-btn"
            :aria-label="t('timeline.mobile.loadout.openAria', { name: track.name })"
            @pointerdown="beginTrackDrag($event, track.index)"
            @click.stop="openTrackLoadout(track.index)"
          >
            <img :src="track.avatar || DEFAULT_ICON" :alt="track.name" />
          </EaButton>
        </div>
      </div>
      <div
        class="mobile-timeline-wrap"
        :style="{ height: `${timelineHeight}px`, '--mobile-sec-px': `${PX_PER_SECOND}px` }"
      >
        <div
          class="mobile-time-rail"
          :style="showOperationHints ? operationLayout.vars : { '--opw': '0px' }"
          @pointerdown.prevent="beginGuide"
        >
          <div v-if="showStaggerBreaks" class="mobile-stagger-layer">
            <div
              v-for="(band, index) in staggerBands"
              :key="index"
              class="mobile-stagger-band"
              :style="{
                top: `${frameY(band.startFrame)}px`,
                height: `${Math.max(1, frameY(band.endFrame) - frameY(band.startFrame))}px`,
              }"
            />
          </div>
          <div v-if="showOperationHints" class="mobile-operation-layer">
            <span
              v-for="hint in operationLayout.items"
              :key="flash?.id === hint.id ? hint.id + ':' + flash.sequence : hint.id"
              class="mobile-operation-keycap"
              :class="[`is-${hint.kind}`, { 'recorded-keycap-pulse': flash?.id === hint.id }]"
              :style="{ top: `${hint.top}px`, height: `${hint.height}px`, '--lane': hint.lane }"
              :title="hint.label"
              >{{ hint.label }}<i v-if="hint.perfect"
            /></span>
          </div>
          <div class="mobile-time-ticks">
            <div
              v-for="tick in ticks"
              :key="tick.frame"
              class="mobile-time-tick"
              :class="{ 'is-major': tick.major, 'is-battle-start': tick.frame === 0 }"
              :style="{ top: `${tick.top}px` }"
            >
              <span class="mobile-time-mark" /><span class="mobile-time-label">{{
                formatTimelineFrame(tick.frame)
              }}</span>
            </div>
          </div>
        </div>
        <div class="mobile-timeline">
          <div
            v-if="prepFrames > 0"
            class="mobile-prep-zone mobile-prep-zone--grid"
            :class="{ 'is-collapsed': !prepExpanded }"
            :style="{ height: `${prepHeight}px` }"
          >
            <EaButton
              v-if="canCollapsePrep"
              class="mobile-prep-center-label"
              size="sm"
              @click="emit('togglePrep')"
              ><span>{{ t('timelineGrid.prep.title') }}</span
              ><span class="mobile-prep-title-icon" :class="{ 'is-collapsed': !prepExpanded }"
                ><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                  <path
                    d="M3 10l5-5 5 5"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  /></svg></span
            ></EaButton>
          </div>
          <div class="mobile-battle-start-line" :style="{ top: `${frameY(0)}px` }" />
          <div v-if="showFreezeEffects && activeFreezeBands.length" class="mobile-freeze-layer">
            <div
              v-for="(band, index) in activeFreezeBands"
              :key="index"
              class="mobile-freeze-band"
              :style="{
                top: `${frameY(band.startFrame)}px`,
                height: `${Math.max(1, frameY(band.endFrame) - frameY(band.startFrame))}px`,
              }"
            >
              <span>{{ formatFrame(band.endFrame - band.startFrame) }}</span>
            </div>
          </div>
          <div
            v-for="track in tracks"
            :key="track.index"
            class="mobile-track-col"
            :data-drop-track="track.index"
            :class="{
              'is-placement-target': (placement || libraryDrag) && track.index === selectedTrack,
              'is-placement-muted': (placement || libraryDrag) && track.index !== selectedTrack,
            }"
            @pointerdown="beginPlacementOnTrack($event, track.index)"
          >
            <div
              v-if="libraryDrag?.frame != null && track.index === selectedTrack"
              class="mobile-library-drop-line"
              :style="{ top: `${frameY(libraryDrag.frame)}px` }"
            />
            <MobileCastBlock
              v-for="cast in track.casts"
              :key="cast.id"
              :cast="cast"
              :frame-y="frameY"
              :selected="inspectorOpen && cast.id === selectedCastId"
              :drag="drag?.id === cast.id && drag.dragging ? drag : undefined"
              :show-duration-bars="showDurationBars"
              :show-anomalies="showAnomalies"
              :freeze-bands="showFreezeEffects ? freezeBandsByCast.get(cast.id) : undefined"
              @start="beginCastDrag($event, cast, track.index)"
              @select="handleCastClick(cast.id)"
              @open="openCast(cast.id)"
            />
          </div>
        </div>
        <TimelineCursorOverlay :position="guidePosition">
          <slot name="guide" />
          <EaCloseButton
            size="sm"
            :label="t('common.close')"
            @pointerdown.stop.prevent
            @click.stop="clearGuide"
          />
        </TimelineCursorOverlay>
      </div>
    </div>

    <MobileAnalysisView v-if="view === 'analysis'" :analysis="analysis" />

    <nav class="mobile-bottom-nav" :aria-label="t('timeline.mobile.app.navigation')">
      <EaButton :aria-current="view === 'timeline' ? 'page' : undefined" @click="view = 'timeline'"
        ><svg
          class="nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="18" height="16" />
          <path d="M6 15c2.2 0 2.8-6 5-6s2.8 6 5 6c1.5 0 2.1-2.1 3-3.3" /></svg
        >{{ t('timeline.mobile.app.timeline') }}</EaButton
      >
      <EaButton :aria-current="view === 'analysis' ? 'page' : undefined" @click="view = 'analysis'"
        ><svg
          class="nav-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 1 1-9-9v9z" />
          <path d="M12 3a9 9 0 0 1 9 9h-9z" /></svg
        >{{ t('timeline.mobile.app.analysis') }}</EaButton
      >
    </nav>

    <Teleport to="body">
      <div
        v-if="libraryDrag"
        class="mobile-library-drag-preview"
        :style="{ left: `${libraryDrag.x}px`, top: `${libraryDrag.y}px` }"
      >
        {{ libraryDrag.label }}
        <span v-if="libraryDrag.frame !== null">{{ formatFrame(libraryDrag.frame) }}</span>
      </div>
    </Teleport>
    <EaDrawer v-model="libraryOpen" size="78%">
      <div class="skill-library-shell">
        <header class="skill-library-header">
          <div class="skill-library-heading">
            <strong>{{ t('timeline.mobile.skillLibrary.title') }}</strong>
            <span v-if="selectedTrackModel?.avatar"
              >{{ selectedTrackModel.name }}
              <template v-if="library.length && !scenarioReadOnly">
                · {{ t('timeline.mobile.skillLibrary.dragHint') }}</template
              >
            </span>
            <span v-else>{{ t('timeline.mobile.skillLibrary.selectTrack') }}</span>
          </div>
          <EaButton size="lg" icon-only :aria-label="t('common.close')" @click="libraryOpen = false"
            ><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                d="M18 6L6 18M6 6l12 12"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
              /></svg
          ></EaButton>
        </header>
        <div v-if="library.length" class="skill-library-list">
          <article
            v-for="entry in library"
            :key="entry.entryKey"
            class="skill-library-item"
            :style="{ '--skill-accent': entry.color }"
          >
            <EaButton
              :disabled="scenarioReadOnly"
              class="skill-library-main"
              @touchstart="
                !scenarioReadOnly &&
                libraryTouch.start($event, { entryKey: entry.entryKey, label: entry.label })
              "
              @contextmenu.prevent
              @click="beginPlacement(entry)"
            >
              <img
                v-if="entry.icon"
                :src="entry.icon"
                alt=""
                draggable="false"
                class="skill-library-icon"
              />
              <span class="skill-library-copy"
                ><span class="skill-library-meta"
                  >{{ entry.operationType }} · {{ formatFrame(entry.durationFrames) }}</span
                ><strong>{{ entry.label }}</strong></span
              >
            </EaButton>
            <div v-if="entry.skills.length > 1" class="skill-segment-list">
              <EaButton
                :disabled="scenarioReadOnly"
                v-for="skill in entry.skills"
                :key="skill.skillKey"
                class="skill-segment-button"
                @touchstart="
                  !scenarioReadOnly &&
                  libraryTouch.start($event, {
                    entryKey: entry.entryKey,
                    skillKey: skill.skillKey,
                    label: skill.label,
                  })
                "
                @contextmenu.prevent
                @click="beginPlacement(entry, skill.skillKey, skill.label)"
                >{{ skill.label }}</EaButton
              >
            </div>
          </article>
        </div>
        <div v-else class="skill-library-empty">{{ t('timeline.mobile.skillLibrary.empty') }}</div>
      </div>
    </EaDrawer>

    <EaDrawer v-model="loadoutOpen" size="85%">
      <div class="m-drawer">
        <header class="m-drawer__header">
          <strong class="m-drawer__title">{{ t('timeline.mobile.loadout.title') }}</strong
          ><EaCloseButton size="lg" :label="t('common.close')" @click="loadoutOpen = false" />
        </header>
        <div class="m-drawer__content">
          <EaButton
            :disabled="scenarioReadOnly"
            class="loadout-header loadout-editable tech-style"
            @click="openLoadoutDialog(() => emit('openOperator', selectedTrack))"
          >
            <span class="loadout-operator"
              ><span class="loadout-operator__avatar"
                ><img :src="selectedTrackModel?.avatar || DEFAULT_ICON" alt="" /></span
              ><span class="loadout-operator__meta"
                ><strong class="loadout-operator__name">{{
                  selectedTrackModel?.avatar
                    ? selectedTrackModel.name
                    : t('timeline.mobile.loadout.selectOperator')
                }}</strong
                ><small
                  v-if="selectedTrackModel?.operatorLevel !== null"
                  class="loadout-operator__sub"
                  >Lv{{ selectedTrackModel?.operatorLevel }} · {{ t('armory.common.potential') }}
                  {{ selectedTrackModel?.operatorPotential ?? 0 }}</small
                ><small v-if="selectedTrackModel?.setBonus" class="loadout-operator__bonus">{{
                  selectedTrackModel.setBonus
                }}</small></span
              ></span
            >
          </EaButton>
          <div v-if="selectedTrackModel?.avatar" class="loadout-quick-actions">
            <EaButton
              size="sm"
              :disabled="!selectedTrackModel?.avatar"
              @click="openLoadoutDialog(() => emit('openOperatorBuild'))"
              >{{ t('timeline.mobile.loadout.operatorStatus') }}</EaButton
            >
            <EaButton
              size="sm"
              :disabled="!selectedTrackModel?.weapon"
              @click="openLoadoutDialog(() => emit('openWeaponBuild'))"
              >{{ t('timeline.mobile.loadout.weapon') }}</EaButton
            >
            <EaButton
              size="sm"
              :disabled="!selectedTrackModel?.gears.some(gear => gear.name)"
              @click="openLoadoutDialog(() => emit('openGearBuild'))"
              >{{ t('timeline.mobile.loadout.equipment') }}</EaButton
            >
          </div>
          <EaButton
            v-if="selectedTrackModel?.avatar"
            size="sm"
            class="loadout-stat-action"
            :disabled="!selectedTrackModel?.avatar"
            @click="openLoadoutDialog(() => emit('openStats', selectedTrack))"
            >{{ t('statDetail.button') }}</EaButton
          >
          <EaButton
            v-if="selectedTrackModel?.avatar"
            size="sm"
            variant="primary"
            class="loadout-skill-action"
            :disabled="!selectedTrackModel?.avatar"
            @click="
              libraryOpen = true;
              loadoutOpen = false;
            "
            >{{ t('timeline.mobile.skillLibrary.title') }}</EaButton
          >
          <section class="m-field">
            <h3 class="m-label">{{ t('timeline.mobile.loadout.weapon') }}</h3>
            <EaButton
              :disabled="scenarioReadOnly"
              class="loadout-item loadout-editable tech-style"
              @click="
                openLoadoutDialog(() =>
                  selectedTrackModel?.avatar
                    ? emit('openWeapon', selectedTrack)
                    : emit('openOperator', selectedTrack),
                )
              "
              ><span class="loadout-item__icon"
                ><img :src="selectedTrackModel?.weapon?.icon || DEFAULT_ICON" alt="" /></span
              ><span class="loadout-item__main"
                ><strong class="loadout-item__title">{{
                  selectedTrackModel?.weapon?.name || t('actionLibrary.fallback.noWeapon')
                }}</strong
                ><small v-if="selectedTrackModel?.weapon" class="loadout-item__sub"
                  >Lv{{ selectedTrackModel.weapon.level }}</small
                ></span
              ></EaButton
            >
          </section>
          <section class="m-field">
            <h3 class="m-label">{{ t('timeline.mobile.loadout.equipment') }}</h3>
            <div class="loadout-eq-list">
              <EaButton
                :disabled="scenarioReadOnly"
                v-for="gear in selectedTrackModel?.gears"
                :key="gear.slot"
                class="loadout-item loadout-editable tech-style border-gear"
                :class="{ 'is-empty': !gear.name }"
                @click="
                  openLoadoutDialog(() =>
                    selectedTrackModel?.avatar
                      ? emit('openGear', selectedTrack, gear.slot)
                      : emit('openOperator', selectedTrack),
                  )
                "
                ><span class="loadout-item__icon"
                  ><img :src="gear.icon || DEFAULT_ICON" alt="" /></span
                ><span class="loadout-item__main"
                  ><strong class="loadout-item__title"
                    ><span class="slot-label">{{
                      t(`timelineGrid.equipmentSlot.${gear.slot}`)
                    }}</span
                    ><span>{{ gear.name || t('actionLibrary.fallback.noEquip') }}</span></strong
                  ></span
                ></EaButton
              >
            </div>
          </section>
        </div>
      </div>
    </EaDrawer>

    <EaDrawer v-model="inspectorOpen" size="85%">
      <div class="m-drawer">
        <header class="m-drawer__header">
          <strong class="m-drawer__title">{{ t('timeline.mobile.actionInfo.title') }}</strong
          ><EaCloseButton size="lg" :label="t('common.close')" @click="inspectorOpen = false" />
        </header>
        <div class="m-drawer__content">
          <div v-if="selectedCast" class="actioninfo-hero">
            <div class="actioninfo-hero__top">
              <div class="actioninfo-hero__avatar">
                <img v-if="selectedCastTrack?.avatar" :src="selectedCastTrack.avatar" alt="" />
              </div>
              <div class="actioninfo-hero__meta">
                <strong class="actioninfo-hero__name">{{ selectedCast.label }}</strong
                ><span class="actioninfo-hero__sub">{{ selectedCastTrack?.name }}</span>
              </div>
            </div>
            <div class="actioninfo-hero__time">
              <div class="time-chip">
                <span class="time-chip__label">{{ t('timeline.mobile.actionInfo.start') }}</span
                ><strong class="time-chip__val">{{
                  formatFrame(selectedCast.visualStartFrame)
                }}</strong>
              </div>
              <div class="time-chip">
                <span class="time-chip__label">{{ t('timeline.mobile.actionInfo.end') }}</span
                ><strong class="time-chip__val">{{
                  formatFrame(selectedCast.visualStartFrame + selectedCast.durationFrames)
                }}</strong>
              </div>
              <div class="time-chip">
                <span class="time-chip__label">{{ t('timeline.mobile.actionInfo.duration') }}</span
                ><strong class="time-chip__val">{{
                  formatFrame(selectedCast.durationFrames)
                }}</strong>
              </div>
            </div>
          </div>
          <section v-if="selectedCast" class="actioninfo-damage">
            <div class="actioninfo-damage__summary">
              <span>{{ t('timeline.mobile.actionInfo.totalDamage') }}</span
              ><strong>{{ formatDamage(selectedCastDamage + selectedEffectDamage) }}</strong>
            </div>
            <div
              v-if="selectedDamage.hitMarkers.length || selectedDamage.effectHits.length"
              class="actioninfo-damage__groups"
            >
              <section v-if="selectedDamage.hitMarkers.length" class="actioninfo-damage__group">
                <EaButton
                  class="actioninfo-damage__group-toggle"
                  :aria-expanded="skillDamageOpen"
                  @click="skillDamageOpen = !skillDamageOpen"
                  ><span class="actioninfo-damage__group-title"
                    >{{ t('battleLog.ui.skillDamage')
                    }}<small>{{ selectedDamage.hitMarkers.length }}</small></span
                  ><span class="actioninfo-damage__group-value"
                    ><strong>{{ formatDamage(selectedCastDamage) }}</strong
                    ><svg
                      viewBox="0 0 24 24"
                      width="14"
                      height="14"
                      :class="{ 'is-open': skillDamageOpen }"
                      aria-hidden="true"
                    >
                      <path
                        d="m8 10 4 4 4-4"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      /></svg></span
                ></EaButton>
                <div v-show="skillDamageOpen" class="actioninfo-damage__hits">
                  <EaButton
                    v-for="(hit, index) in selectedDamage.hitMarkers"
                    :key="`${hit.hitId}-${hit.frame}`"
                    class="actioninfo-damage-hit"
                    @click="
                      emit(
                        'hitDetail',
                        selectedCastTrack!.index,
                        selectedCast.id,
                        hit.hitId,
                        hit.executionFrame,
                      )
                    "
                    ><span class="actioninfo-damage-hit__label"
                      >{{ t('timeline.mobile.actionInfo.damageHit', { index: index + 1 })
                      }}<small
                        >+{{ formatFrame(hit.frame - selectedCast.visualStartFrame) }}</small
                      ></span
                    ><strong>{{ formatDamage(roundHitDamage(hit.damage)) }}</strong></EaButton
                  >
                </div>
              </section>
              <section v-if="selectedDamage.effectHits.length" class="actioninfo-damage__group">
                <EaButton
                  class="actioninfo-damage__group-toggle"
                  :aria-expanded="effectDamageOpen"
                  @click="effectDamageOpen = !effectDamageOpen"
                  ><span class="actioninfo-damage__group-title"
                    >{{ t('battleLog.ui.effectDamage')
                    }}<small>{{ selectedDamage.effectHits.length }}</small></span
                  ><span class="actioninfo-damage__group-value"
                    ><strong>{{ formatDamage(selectedEffectDamage) }}</strong
                    ><svg
                      viewBox="0 0 24 24"
                      width="14"
                      height="14"
                      :class="{ 'is-open': effectDamageOpen }"
                      aria-hidden="true"
                    >
                      <path
                        d="m8 10 4 4 4-4"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      /></svg></span
                ></EaButton>
                <div v-show="effectDamageOpen" class="actioninfo-damage__hits">
                  <EaButton
                    v-for="(hit, index) in selectedDamage.effectHits"
                    :key="hit.sequence"
                    class="actioninfo-damage-hit"
                    @click="emit('effectDetail', hit.sequence)"
                    ><span class="actioninfo-damage-hit__label"
                      >{{ t('timeline.mobile.actionInfo.damageHit', { index: index + 1 })
                      }}<small
                        >+{{ formatFrame(hit.frame - selectedCast.visualStartFrame) }}</small
                      ></span
                    ><strong>{{ formatDamage(roundHitDamage(hit.damage)) }}</strong></EaButton
                  >
                </div>
              </section>
            </div>
            <div v-else class="actioninfo-damage__empty">
              {{ t('timeline.mobile.actionInfo.noDamage') }}
            </div>
          </section>
          <div class="actioninfo-actions">
            <EaButton
              :disabled="scenarioReadOnly || !selectedCast"
              @click="emit('toggleCastDisabled')"
              >{{
                selectedCast?.disabled
                  ? t('timeline.mobile.actionInfo.enable')
                  : t('timeline.mobile.actionInfo.disable')
              }}</EaButton
            ><EaButton
              variant="danger"
              :disabled="scenarioReadOnly || !selectedCast"
              @click="
                emit('deleteCast');
                inspectorOpen = false;
              "
              >{{ t('common.delete') }}</EaButton
            >
          </div>
        </div>
      </div>
    </EaDrawer>

    <EaDrawer
      v-model="recordingOpen"
      size="80%"
      :aria-label="t('battleInput.replay')"
      destroy-on-close
    >
      <div class="mobile-replay-drawer">
        <EaCloseButton
          class="mobile-replay-close"
          :label="t('common.close')"
          @click="recordingOpen = false"
        />
        <slot name="recording-replay" :locate="locateRecordingPress" />
      </div>
    </EaDrawer>

    <EaDrawer v-model="enemyOpen" size="85%"
      ><div class="mobile-drawer">
        <header>
          <strong>{{ t('resourceMonitor.enemy.dialogTitle') }}</strong
          ><EaButton size="sm" @click="enemyOpen = false">{{ t('common.close') }}</EaButton>
        </header>
        <slot name="enemy" /></div
    ></EaDrawer>
  </div>
</template>

<style scoped>
.mobile-viewer-root {
  height: 100vh;
  height: 100dvh;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--ea-bg-gradient);
  color: var(--ea-fg);
}
.mobile-topbar {
  height: calc(44px + env(safe-area-inset-top));
  flex: none;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: env(safe-area-inset-top) 10px 0;
  border-bottom: 1px solid var(--ea-border-soft);
  background: var(--ea-chrome);
  backdrop-filter: blur(8px);
  box-sizing: border-box;
}
.mobile-topbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
}
.mobile-scenario-tools {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.mobile-scenario-tool.ea-button {
  width: 28px;
  min-width: 28px;
  height: 26px;
  padding: 0;
}
.mobile-topbar-secondary {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
  margin-left: auto;
}
.mobile-scenario-select {
  min-width: 0;
  width: 288px;
  max-width: 288px;
  flex: 1 1 288px;
  --el-fill-color-blank: var(--ea-fill-strong);
  --el-border-color: var(--ea-btn-secondary-border);
  --el-border-color-hover: var(--ea-btn-secondary-hover-border);
  --el-text-color-regular: var(--ea-fg-secondary);
}
.mobile-scenario-select :deep(.el-select__wrapper) {
  background: var(--ea-fill-strong);
  box-shadow: inset 0 0 0 1px var(--ea-btn-secondary-border);
  border-radius: 0;
}
.mobile-more-trigger.ea-button {
  width: 34px;
  min-width: 34px;
  height: 24px;
  padding: 0;
  border-radius: 0;
}
:global(.mobile-more-popper) {
  max-height: min(78vh, 640px);
  overflow-y: auto;
}
.mobile-more-panel {
  display: flex;
  flex-direction: column;
}
.mobile-more-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.mobile-more-section + .mobile-more-section {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--ea-border);
}
.mobile-more-section__title {
  margin: 0;
  color: color-mix(in srgb, var(--ea-gold) 90%, transparent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.5px;
}
.mobile-more-subtitle {
  margin: 0;
  color: var(--ea-fg-muted);
  font-size: 11px;
  font-weight: 600;
}
.mobile-more-subtitle--spaced {
  margin-top: 4px;
}
.mobile-locale {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
.mobile-locale__btn.ea-button,
.mobile-appearance-btn.ea-button {
  min-width: 0;
  --ea-control-bg: var(--ea-fill-soft);
  --ea-control-border: var(--ea-border);
  --ea-control-fg: var(--ea-fg-secondary);
  --ea-control-bg-hover: var(--ea-btn-primary-hover-bg);
  --ea-control-border-hover: var(--ea-btn-primary-border);
  --ea-control-fg-hover: var(--ea-btn-primary-fg);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
.mobile-locale__btn.ea-button {
  width: 100%;
  padding: 5px 4px;
  font-size: 11px;
  white-space: nowrap;
}
.mobile-locale__btn.ea-button[aria-pressed='true'],
.mobile-appearance-btn.ea-button[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--ea-gold) 50%, transparent);
  background: color-mix(in srgb, var(--ea-gold) 10%, transparent);
  color: #ffe38a;
}
:global(html[data-theme='light'] .mobile-locale__btn.ea-button[aria-pressed='true']),
:global(html[data-theme='light'] .mobile-appearance-btn.ea-button[aria-pressed='true']) {
  border-color: rgba(180, 140, 0, 0.55);
  background: rgba(180, 140, 0, 0.12);
  color: var(--ea-gold);
}
.mobile-appearance-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  margin-top: 2px;
}
.mobile-appearance-row__label {
  color: var(--ea-fg-muted);
  font-size: 11px;
  font-weight: 600;
}
.mobile-appearance-row__btns {
  display: inline-grid;
  grid-template-columns: repeat(2, 28px);
  gap: 4px;
}
.mobile-appearance-btn.ea-button {
  width: 28px;
  min-width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.mobile-time-settings {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.mobile-time-setting-row {
  display: flex;
  min-height: 32px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--ea-fg-secondary);
  font-size: 12px;
  font-weight: 700;
}
.mobile-time-setting-row__control {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  color: var(--ea-fg-muted);
  font:
    10px 'Roboto Mono',
    Consolas,
    monospace;
}
.mobile-time-setting-row__control :deep(.ea-number-input) {
  width: 116px;
}
.mobile-prep-setting {
  width: 100%;
}
.mobile-project-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.mobile-project-actions--danger {
  grid-template-columns: minmax(0, 1fr);
}
.mobile-project-action--wide {
  grid-column: 1 / -1;
}
.mobile-project-action.ea-button {
  width: 100%;
  min-width: 0;
  justify-content: flex-start;
  --ea-control-bg: var(--ea-fill-soft);
  --ea-control-border: var(--ea-border);
  --ea-control-fg: var(--ea-fg-secondary);
}
.mobile-rename {
  min-width: 0;
  max-width: 288px;
  flex: 1 1 288px;
  background: var(--ea-fill-strong);
  border: 1px solid var(--ea-btn-secondary-border);
  color: var(--ea-fg-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
}
.mobile-editbar {
  height: 72px;
  flex: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 34px 34px;
  grid-template-rows: 30px 30px;
  gap: 6px;
  padding: 5px 8px;
  border-bottom: 1px solid var(--ea-border-soft);
  background: var(--ea-chrome);
  box-sizing: border-box;
}
.mobile-editbar__library,
.mobile-editbar__enemy,
.mobile-editbar__icon {
  display: inline-flex;
  height: 30px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--ea-border);
  background: var(--ea-fill-soft);
  color: var(--ea-fg-secondary);
  border-radius: 0;
}
.mobile-editbar__library,
.mobile-editbar__enemy {
  min-width: 0;
  justify-content: flex-start;
  gap: 7px;
  padding: 0 10px;
  font-size: 11px;
  font-weight: 800;
}
.mobile-editbar__enemy {
  grid-column: 1;
  grid-row: 1;
  width: 100%;
  color: var(--ea-danger-soft, #ff7875);
}
.mobile-editbar__library {
  grid-column: 1/-1;
  grid-row: 2;
  width: 100%;
}
.mobile-editbar__library span,
.mobile-editbar__enemy span {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.mobile-editbar__icon {
  width: 34px;
  padding: 0;
  touch-action: manipulation;
}
.mobile-editbar__icon--undo {
  grid-column: 2;
  grid-row: 1;
}
.mobile-editbar__icon--redo {
  grid-column: 3;
  grid-row: 1;
}
.mobile-editbar__icon:disabled {
  border-color: var(--ea-border-soft);
  background: transparent;
  color: var(--ea-fg-faint);
  opacity: 0.38;
}
.mobile-placement-banner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--ea-gold) 55%, var(--ea-border));
  background: color-mix(in srgb, var(--ea-gold) 10%, var(--ea-panel));
}
.mobile-placement-banner div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  font-size: 11px;
}
.mobile-placement-banner span {
  color: var(--ea-fg-muted);
}
.mobile-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-y;
}
.mobile-tracks-header {
  position: sticky;
  top: 0;
  z-index: 10;
  display: grid;
  grid-template-columns: var(--mobile-rail-width) repeat(4, minmax(0, 1fr));
  padding: 6px 6px 8px;
  background: var(--ea-chrome-sticky);
  border-bottom: 1px solid var(--ea-border-soft);
}
.mobile-time-head {
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 1px;
  color: var(--ea-fg-muted);
}
.mobile-track-head {
  position: relative;
  display: grid;
  place-items: center;
}
.mobile-track-head.is-drop-target {
  background: color-mix(in srgb, var(--ea-gold) 16%, transparent);
  box-shadow: inset 0 -2px var(--ea-gold);
}
.mobile-avatar {
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--ea-border);
  border-radius: 0;
  overflow: hidden;
  touch-action: pan-y;
  background: var(--ea-fill-soft);
  box-shadow: 0 6px 18px var(--ea-shadow);
}
.mobile-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.mobile-avatar-btn.ea-button {
  padding: 0;
  border: 0;
  background: transparent;
  line-height: 0;
}
.mobile-timeline-wrap {
  position: relative;
  display: grid;
  grid-template-columns: var(--mobile-rail-width) minmax(0, 1fr);
  overflow: hidden;
}
.mobile-time-rail {
  position: relative;
  border-right: 1px solid var(--ea-border);
  background: var(--ea-fill-muted);
  touch-action: none;
  cursor: crosshair;
}
.mobile-time-ticks {
  position: absolute;
  inset: 0 -1px 0 0;
  padding-left: var(--opw, 26px);
  pointer-events: none;
}
.mobile-time-tick {
  position: absolute;
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: 2px;
  color: var(--ea-fg-muted);
  --mark-len: 12px;
  --mark-color: var(--ea-mark);
}
.mobile-time-mark {
  height: 1px;
  width: 100%;
  background: linear-gradient(
    to left,
    var(--mark-color) 0 var(--mark-len),
    transparent var(--mark-len)
  );
}
.mobile-time-label {
  width: 100%;
  padding-right: 2px;
  box-sizing: border-box;
  color: var(--ea-fg-muted);
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
  text-align: right;
  white-space: nowrap;
}
.mobile-time-tick.is-major {
  --mark-len: 18px;
  --mark-color: var(--ea-mark-major);
}
.mobile-time-tick.is-battle-start {
  --mark-len: 22px;
  --mark-color: var(--ea-mark-strong);
}
.mobile-time-tick.is-battle-start .mobile-time-label {
  color: var(--ea-fg-secondary);
}
.mobile-operation-layer {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 2px;
  width: var(--opw, 22px);
  pointer-events: none;
}
.mobile-operation-keycap {
  position: absolute;
  left: calc(1px + var(--lane, 0) * (var(--capw, 20px) + var(--capgap, 2px)));
  width: var(--capw, 20px);
  height: 14px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  transform: translateY(-50%);
  border: 1px solid var(--ea-keycap-border);
  background: var(--ea-keycap-bg);
  color: var(--ea-fg);
  border-radius: 2px;
  font:
    700 var(--capfs, 9px) Consolas,
    Monaco,
    monospace;
  white-space: nowrap;
  overflow: hidden;
  box-shadow: 0 1px 1px var(--ea-shadow);
}
.mobile-operation-keycap.is-recorded {
  transform: none;
  writing-mode: vertical-rl;
  text-orientation: sideways;
  font-size: 9px;
}
.mobile-operation-keycap.is-skill,
.mobile-operation-keycap.is-combo,
.mobile-operation-keycap.is-ultimate {
  border-color: var(--ea-keycap-skill-border);
  background: var(--ea-keycap-skill-bg);
}
.mobile-operation-keycap.is-combo i {
  position: absolute;
  right: -3px;
  top: -3px;
  width: 4px;
  height: 4px;
  background: var(--ea-gold);
}
.mobile-timeline {
  position: relative;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  overflow: hidden;
  background:
    linear-gradient(180deg, var(--ea-grid-wash), transparent 25%),
    repeating-linear-gradient(
      to bottom,
      var(--ea-grid-line) 0px,
      var(--ea-grid-line) 1px,
      transparent 1px,
      transparent var(--mobile-sec-px)
    );
}
.mobile-prep-zone {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  z-index: 6;
  background: var(--ea-prep-fill);
  border-bottom: 1px solid var(--ea-border);
  pointer-events: none;
}
.mobile-prep-center-label.ea-button {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  gap: 3px;
  min-height: 28px;
  border: 0;
  background: transparent;
  color: var(--ea-fg-faint);
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 2px;
  pointer-events: auto;
}
.mobile-prep-zone.is-collapsed .mobile-prep-center-label {
  min-height: 18px;
  font-size: 9px;
  letter-spacing: 0;
}
.mobile-prep-title-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
}
.mobile-prep-title-icon.is-collapsed svg {
  transform: rotate(180deg);
}
.mobile-battle-start-line {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 2;
  height: 2px;
  background: var(--ea-mark-strong);
  transform: translateY(-1px);
  pointer-events: none;
}
.mobile-track-col {
  position: relative;
  z-index: 3;
  border-left: 1px solid var(--ea-border-soft);
}
.mobile-track-col:first-child {
  border-left: 0;
}
.mobile-track-col.is-placement-target {
  background: color-mix(in srgb, var(--ea-gold) 8%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ea-gold) 55%, transparent);
}
.mobile-track-col.is-placement-muted {
  opacity: 0.48;
}
.mobile-bottom-nav {
  min-height: 58px;
  flex: none;
  display: grid;
  grid-template-columns: 1fr 1fr;
  padding-bottom: env(safe-area-inset-bottom);
  border-top: 1px solid var(--ea-border);
  background: var(--ea-chrome);
}
.mobile-bottom-nav :deep(.ea-button) {
  position: relative;
  height: auto;
  min-width: 0;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--ea-fg-muted);
  font-size: 10px;
}
.mobile-bottom-nav :deep([aria-current='page']) {
  color: var(--ea-gold);
}
.mobile-bottom-nav :deep([aria-current='page']::before) {
  content: '';
  position: absolute;
  top: 0;
  left: 50%;
  width: 28px;
  height: 2px;
  background: var(--ea-gold);
  transform: translateX(-50%);
}
.nav-icon {
  width: 21px;
  height: 21px;
  flex: 0 0 21px;
}
.mobile-freeze-layer {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}
.mobile-freeze-band {
  position: absolute;
  left: 0;
  right: 0;
  min-height: 2px;
  box-sizing: border-box;
  border-block: 1px dashed color-mix(in srgb, var(--ea-fg) 24%, transparent);
  background: color-mix(in srgb, var(--ea-panel) 52%, transparent);
  box-shadow: inset 0 0 14px color-mix(in srgb, #000 38%, transparent);
}
.mobile-freeze-band span {
  position: absolute;
  top: 50%;
  right: 4px;
  transform: translateY(-50%);
  color: var(--ea-fg-muted);
  font-size: 9px;
  font-weight: 800;
  white-space: nowrap;
}
.mobile-stagger-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.mobile-stagger-band {
  position: absolute;
  left: 0;
  right: 0;
  min-height: 2px;
  box-sizing: border-box;
  border-top: 1px solid rgba(255, 213, 145, 0.45);
  border-bottom: 1px solid rgba(255, 213, 145, 0.32);
  background:
    repeating-linear-gradient(135deg, rgba(255, 213, 145, 0.58) 0 2px, transparent 2px 10px),
    rgba(255, 156, 110, 0.1);
}
.mobile-replay-drawer {
  position: relative;
  height: 100%;
  min-height: 0;
}
.mobile-replay-close {
  position: absolute;
  top: 10px;
  right: 12px;
  z-index: 1;
}
.mobile-drawer {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 100%;
  padding: 12px;
  box-sizing: border-box;
  background: var(--ea-panel);
  color: var(--ea-fg);
}
.mobile-drawer header {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ea-border);
  background: var(--ea-panel);
}
.mobile-drawer > label {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.mobile-drawer > label :deep(.ea-number-input),
.mobile-drawer > label :deep(.ea-select) {
  width: min(55%, 205px);
  flex: 0 0 min(55%, 205px);
}
.mobile-drawer :deep(.enemy-settings-panel) {
  height: auto;
  overflow: visible;
  flex: none;
}
.mobile-drawer :deep(.enemy-settings-panel .stats-summary) {
  flex: none;
  min-height: auto;
}
.skill-library-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  color: var(--ea-fg);
}
.skill-library-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px;
  border-bottom: 1px solid var(--ea-border-soft);
}
.skill-library-heading {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}
.skill-library-heading strong {
  font-size: 14px;
}
.skill-library-heading span {
  overflow: hidden;
  color: var(--ea-fg-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.skill-library-list {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px calc(18px + env(safe-area-inset-bottom));
  overflow-y: auto;
  overscroll-behavior: contain;
}
.skill-library-item {
  border-left: 3px solid var(--skill-accent);
  background: var(--ea-fill-soft);
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
.mobile-library-drag-preview {
  position: fixed;
  z-index: 4000;
  transform: translate(-50%, calc(-100% - 16px));
  padding: 5px 9px;
  border: 1px solid var(--ea-gold);
  background: var(--ea-panel);
  color: var(--ea-fg);
  pointer-events: none;
  white-space: nowrap;
}
.mobile-library-drop-line {
  position: absolute;
  inset-inline: 0;
  z-index: 6;
  border-top: 2px solid var(--ea-gold);
  pointer-events: none;
}
.skill-library-main.ea-button {
  display: flex;
  width: 100%;
  min-height: 58px;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--ea-border-soft);
  border-left: 0;
  background: transparent;
  color: var(--ea-fg);
  text-align: left;
}
.skill-library-icon {
  width: 38px;
  height: 38px;
  flex: 0 0 auto;
  object-fit: contain;
}
.skill-library-copy {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 3px;
}
.skill-library-copy strong {
  overflow-wrap: anywhere;
  font-size: 13px;
}
.skill-library-meta {
  color: var(--ea-fg-muted);
  font-size: 10px;
}
.skill-segment-list {
  display: flex;
  gap: 6px;
  padding: 8px 10px 9px;
  overflow-x: auto;
}
.skill-segment-button.ea-button {
  min-width: 36px;
  height: 30px;
  flex: 0 0 auto;
  border: 1px solid var(--ea-border);
  background: var(--ea-fill-muted);
  color: var(--ea-fg-secondary);
  font:
    700 11px 'Roboto Mono',
    monospace;
}
.skill-library-empty {
  padding: 36px 16px;
  color: var(--ea-fg-muted);
  font-size: 13px;
  text-align: center;
}
@media (min-width: 769px) and (max-width: 1366px) {
  .skill-library-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-content: start;
  }
}
.m-drawer {
  height: 100%;
  overflow-y: auto;
  background: var(--ea-panel);
  color: var(--ea-fg);
}
.m-drawer__header {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 12px 10px;
  background: var(--ea-panel);
}
.m-drawer__title {
  font-size: 14px;
  font-weight: 900;
}
.m-drawer__content {
  padding: 12px 12px calc(16px + env(safe-area-inset-bottom));
}
.m-field {
  margin-bottom: 14px;
}
.m-label {
  margin: 0 0 8px;
  color: var(--ea-fg-muted);
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.5px;
}
.tech-style {
  background: linear-gradient(135deg, var(--ea-fill-soft) 0%, transparent 100%);
  border: 1px solid var(--ea-border);
  border-left: 3px solid var(--ea-gold);
  padding: 14px;
  overflow: visible;
}
.tech-style.border-gear {
  border-left-color: var(--ea-gear-accent, #2dd4bf);
}
.loadout-header.ea-button {
  display: flex;
  height: auto;
  min-height: 76px;
  width: 100%;
  justify-content: flex-start;
  margin-bottom: 14px;
  padding: 14px;
  border: 1px solid var(--ea-border);
  border-left: 3px solid var(--ea-gold);
  background: linear-gradient(135deg, var(--ea-fill-soft) 0%, transparent 100%);
  text-align: left;
}
.loadout-operator {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 12px;
}
.loadout-operator__avatar {
  display: grid;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--ea-gold) 22%, transparent);
  background: color-mix(in srgb, var(--ea-gold) 6%, transparent);
  overflow: hidden;
}
.loadout-operator__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.loadout-operator__meta,
.loadout-item__main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}
.loadout-operator__name,
.loadout-item__title {
  overflow: hidden;
  color: var(--ea-fg);
  font-size: 13px;
  text-overflow: ellipsis;
}
.loadout-operator__name {
  font-size: 14px;
  font-weight: 900;
}
.loadout-operator__sub,
.loadout-item__sub {
  color: var(--ea-fg-faint);
  font-size: 11px;
}
.loadout-operator__bonus {
  color: var(--ea-gold);
  font-size: 10px;
}
.loadout-quick-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 8px;
}
.loadout-quick-actions :deep(.ea-button) {
  min-width: 0;
  white-space: normal;
}
.loadout-stat-action.ea-button,
.loadout-skill-action.ea-button {
  width: 100%;
  margin-bottom: 8px;
}
.loadout-eq-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.loadout-item.ea-button {
  display: flex;
  width: 100%;
  height: auto;
  min-height: 66px;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--ea-border);
  border-left: 3px solid var(--ea-gold);
  background: linear-gradient(135deg, var(--ea-fill-soft) 0%, transparent 100%);
  text-align: left;
}
.loadout-item.border-gear.ea-button {
  border-left-color: var(--ea-gear-accent, #2dd4bf);
}
.loadout-item.is-empty {
  opacity: 0.72;
}
.loadout-item__icon {
  display: grid;
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  place-items: center;
  border: 1px solid var(--ea-border);
  background: var(--ea-fill-soft);
  overflow: hidden;
}
.loadout-eq-list .loadout-item__icon {
  border-color: var(--ea-gear-accent, #2dd4bf);
}
.loadout-item__icon img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.loadout-item__title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 10px;
  line-height: 1.2;
}
.loadout-item__title .slot-label {
  color: var(--ea-gear-accent-fg);
  font-size: 13px;
}
.loadout-editable:not(:disabled):hover {
  border-color: var(--ea-gold);
}
.actioninfo-hero {
  margin-bottom: 14px;
}
.actioninfo-hero__top {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.actioninfo-hero__avatar {
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--ea-gold) 22%, transparent);
  background: color-mix(in srgb, var(--ea-gold) 6%, transparent);
}
.actioninfo-hero__avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.actioninfo-hero__meta {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
}
.actioninfo-hero__name {
  color: var(--ea-fg);
  font-size: 14px;
  font-weight: 900;
  line-height: 1.15;
}
.actioninfo-hero__sub {
  color: var(--ea-fg-muted);
  font-size: 11px;
}
.actioninfo-hero__time {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
  margin-top: 12px;
}
.time-chip {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border: 1px solid var(--ea-border-soft);
  background: var(--ea-fill-soft);
}
.time-chip__label {
  color: var(--ea-fg-muted);
  font-size: 11px;
  font-weight: 900;
}
.time-chip__val {
  color: var(--ea-fg-secondary);
  font:
    700 12px 'Roboto Mono',
    Consolas,
    monospace;
}
.actioninfo-damage {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--ea-border-soft);
}
.actioninfo-damage__summary,
.actioninfo-damage-hit {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.actioninfo-damage__summary {
  color: var(--ea-fg-secondary);
  font-size: 12px;
}
.actioninfo-damage__summary strong {
  color: var(--ea-gold);
  font-size: 17px;
}
.actioninfo-damage__groups {
  display: flex;
  flex-direction: column;
  margin-top: 8px;
  border-top: 1px solid var(--ea-border-soft);
}
.actioninfo-damage__group {
  border-bottom: 1px solid var(--ea-border-soft);
}
.actioninfo-damage__group-toggle.ea-button {
  display: flex;
  width: 100%;
  min-height: 40px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 2px;
  border: 0;
  background: transparent;
  color: var(--ea-fg-secondary);
  text-align: left;
}
.actioninfo-damage__group-title,
.actioninfo-damage__group-value {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.actioninfo-damage__group-title {
  font-size: 11px;
  font-weight: 800;
}
.actioninfo-damage__group-title small {
  min-width: 18px;
  padding: 1px 5px;
  border: 1px solid var(--ea-border-soft);
  color: var(--ea-fg-muted);
  font-size: 9px;
  text-align: center;
}
.actioninfo-damage__group-value strong {
  color: var(--ea-fg);
  font-size: 12px;
}
.actioninfo-damage__group-value svg {
  color: var(--ea-fg-muted);
  transition: transform 140ms ease;
}
.actioninfo-damage__group-value svg.is-open {
  transform: rotate(180deg);
}
.actioninfo-damage__hits {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--ea-border-soft);
}
.actioninfo-damage-hit.ea-button {
  width: 100%;
  min-height: 38px;
  padding: 6px 2px;
  border: 0;
  border-bottom: 1px solid var(--ea-border-soft);
  background: transparent;
  color: var(--ea-fg-secondary);
  text-align: left;
}
.actioninfo-damage-hit:disabled {
  opacity: 1;
}
.actioninfo-damage-hit__label {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  font-size: 11px;
  font-weight: 700;
}
.actioninfo-damage-hit__label small,
.actioninfo-damage__empty {
  color: var(--ea-fg-muted);
  font-size: 10px;
  font-weight: 500;
}
.actioninfo-damage-hit strong {
  flex: 0 0 auto;
  color: var(--ea-fg);
  font-size: 12px;
}
.actioninfo-damage__empty {
  padding-top: 8px;
}
.actioninfo-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
}
</style>
