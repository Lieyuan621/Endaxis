/**
 * 战斗输入变化时重算，纯展示修改沿用已发布的结果。
 *
 * 已经开始的模拟会跑完，等待中的旧请求由新请求替换。拖动时状态条可以先预览，
 * 分析、详情和诊断只读取正式发布的完整结果。本文件不计算战斗数值。
 */
import {
  computed,
  nextTick,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue';
import type {
  ScenarioSimulationRun,
  ScenarioSimulationPerformanceSample,
  EditorSimulation,
} from '../../application/simulation/editorSimulation';
import {
  releaseTimeline,
  TimelinePreview,
  type TimelineSimulationRun,
} from '../../application/simulation/timelinePreview';
import type { ScenarioDocument } from '../../core/project/schema';
import {
  PREVIEW_HISTORY_LIMIT,
  PREVIEW_IDLE_MS,
  RECEIPT_BATCH_SIZE,
  sameScenarioSimulationInputs,
  sameSimulationSetup,
  previewEndFrame,
} from '../../application/simulation/scenarioSimulationInputs';
import { DragPreviewSchedule } from './dragPreviewSchedule';
import { appendSimulationPerformanceSample } from './results/simulationPerformanceAudit';
import {
  projectSkillCastDiagnostics,
  type TimelineSkillDiagnosticReason,
} from './results/skillCastDiagnostics';

export interface UseScenarioSimulationOptions<
  T extends TimelineSimulationRun = ScenarioSimulationRun,
> {
  readonly scenario: Ref<ScenarioDocument>;
  readonly service: Pick<EditorSimulation, 'subscribePerformance'> & {
    simulate(scenario: ScenarioDocument, endFrame: number): Promise<T>;
    simulateDrag?(scenario: ScenarioDocument, endFrame: number, drag: object): Promise<T>;
  };
  /** 同一次指针拖动共用一个身份。松手、取消和普通编辑时为空。 */
  readonly currentDrag?: () => object | null;
  /** 可选的启动延迟；实时编辑默认立即开始。 */
  readonly debounceMs?: number;
}

/** 一次成功模拟的完整发布单元；后台计算完成前不会改变。 */
export interface PublishedScenarioSimulation<
  T extends TimelineSimulationRun = TimelineSimulationRun,
> {
  readonly scenario: ScenarioDocument;
  readonly run: T;
}

type DragStatusPreview = Pick<TimelinePreview, 'groups' | 'frame'> &
  ReturnType<TimelinePreview['prepareDisplay']>;

export interface UseScenarioSimulationResult<
  T extends TimelineSimulationRun = ScenarioSimulationRun,
> {
  /** 上一次成功模拟的完整快照；新模拟成功后整体替换。 */
  readonly published: ComputedRef<PublishedScenarioSimulation<T> | null>;
  /** 仅用于拖动中的状态展示，不提供临时结果的详情查询。 */
  readonly dragPreview: Readonly<Ref<DragStatusPreview | null>>;
  readonly run: ComputedRef<T | null>;
  readonly running: Ref<boolean>;
  /** 当前展示的结果是否已经落后于最新场景内容。 */
  readonly stale: Ref<boolean>;
  readonly error: Ref<string | null>;
  /** 最近的模拟墙钟耗时样本，供实时性能审计展示。 */
  readonly performanceSamples: Ref<readonly ScenarioSimulationPerformanceSample[]>;
  /** 每个技能块的警告原因列表，键是技能块的 id。 */
  readonly diagnosticsByCastId: ComputedRef<
    ReadonlyMap<string, readonly TimelineSkillDiagnosticReason[]>
  >;
  /** 取消等待并立即模拟，返回本次结果是否成功成为新的已发布快照。 */
  readonly simulateNow: () => Promise<boolean>;
  /** 等待当前输入的完整结果；空闲且已有当前有效发布时不强制重跑。 */
  readonly ensureCurrentSimulation: () => Promise<boolean>;
  /** 导入/替换整个项目时清除结果，即使新项目复用了相同的方案 ID。 */
  readonly resetPublication: () => void;
}

const DEFAULT_DEBOUNCE_MS = 0;

function isExpectedSimulationAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function useScenarioSimulation<T extends TimelineSimulationRun = ScenarioSimulationRun>(
  options: UseScenarioSimulationOptions<T>,
): UseScenarioSimulationResult<T> {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const publishedState = shallowRef<PublishedScenarioSimulation<T> | null>(null);
  const dragPreview = shallowRef<DragStatusPreview | null>(null);
  let displayMs = 0;
  // 只为完全匹配的落点保留查询句柄，停稳或松手时直接发布，继续移动就释放。
  let deferred: PublishedScenarioSimulation<T> | null = null;
  // 仅为紧邻的撤销和重做保留一个落点，不把回执挂到项目的撤销栈上。
  let previousResult: PublishedScenarioSimulation<T> | null = null;
  let releasePrevious: ReturnType<typeof setTimeout> | undefined;
  function forgetPrevious(keep?: T): void {
    if (releasePrevious !== undefined) clearTimeout(releasePrevious);
    releasePrevious = undefined;
    if (previousResult && previousResult.run !== keep) releaseTimeline(previousResult.run);
    previousResult = null;
  }
  function clearResults() {
    displayMs = 0;
    forgetPrevious();
    releaseTimeline(publishedState.value?.run);
    publishedState.value = null;
  }
  function prepareDisplay(history: TimelinePreview) {
    // 先校验来源和状态，再替换当前结果。失败时只释放新结果的查询句柄。
    try {
      return history.prepareDisplay();
    } catch (error) {
      history.details.release();
      throw error;
    }
  }
  function publish(scenario: ScenarioDocument, run: T): void {
    const started = performance.now();
    if (run.receiptHistory instanceof TimelinePreview) prepareDisplay(run.receiptHistory);
    const current = publishedState.value;
    forgetPrevious(run);
    if (
      current &&
      current.run.receiptHistory?.length <= PREVIEW_HISTORY_LIMIT &&
      sameSimulationSetup(current.scenario, scenario) &&
      !sameScenarioSimulationInputs(current.scenario, scenario)
    ) {
      previousResult = current;
      releasePrevious = setTimeout(forgetPrevious, PREVIEW_IDLE_MS);
    } else if (current?.run !== run) releaseTimeline(current?.run);
    dragPreview.value = null;
    const publication = Object.freeze({ scenario, run });
    publishedState.value = publication;
    void nextTick(() => {
      if (publishedState.value === publication) displayMs = performance.now() - started;
    });
  }
  const published = computed(() => publishedState.value);
  const run = computed(() => publishedState.value?.run ?? null);
  const running = ref(false);
  const stale = ref(false);
  const error = ref<string | null>(null);
  const performanceSamples = shallowRef<readonly ScenarioSimulationPerformanceSample[]>([]);
  // 同时只执行一次模拟。切换方案或重置时，即使输入恢复原样，旧请求也不能发布。
  let publicationEpoch = 0;
  let scenarioId = options.scenario.value.id;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let dragSchedule: DragPreviewSchedule | undefined;
  let rerunRequested = false;
  const queuedResolvers: Array<(published: boolean) => void> = [];
  const unsubscribePerformance =
    options.service.subscribePerformance?.(sample => {
      performanceSamples.value = appendSimulationPerformanceSample(
        performanceSamples.value,
        sample,
      );
    }) ?? (() => undefined);

  function cancelPending(): void {
    if (pendingTimer !== null) clearTimeout(pendingTimer);
    pendingTimer = null;
    if (deferred) releaseTimeline(deferred.run);
    deferred = null;
  }

  function resetDragSchedule() {
    dragSchedule?.dispose();
    dragSchedule = undefined;
  }

  function cancelScheduledPreview() {
    cancelPending();
    resetDragSchedule();
    dragPreview.value = null;
  }

  function hasCurrentPublication(): boolean {
    const current = publishedState.value;
    return (
      current !== null && sameScenarioSimulationInputs(current.scenario, options.scenario.value)
    );
  }

  function startScheduled(delayMs: number): void {
    if (dragSchedule && dragSchedule.drag === options.currentDrag?.()) {
      delayMs = Math.max(delayMs, dragSchedule.delayMs());
    }
    if (delayMs <= 0) {
      void runSimulation();
      return;
    }
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      void runSimulation();
    }, delayMs);
  }

  function flushDeferred() {
    const pending = deferred;
    if (!pending) return;
    deferred = null;
    cancelPending();
    publish(options.scenario.value, pending.run);
    dragSchedule?.published();
    stale.value = false;
  }

  async function runSimulation(immediate = false): Promise<boolean> {
    const scenario = options.scenario.value;
    const schedule = dragSchedule;
    schedule?.started();
    const epoch = publicationEpoch;
    let aborted = false;
    running.value = true;
    stale.value = true;
    error.value = null;
    try {
      const endFrame = previewEndFrame(scenario);
      const result = await (schedule && options.service.simulateDrag
        ? options.service.simulateDrag(scenario, endFrame, schedule.drag)
        : options.service.simulate(scenario, endFrame));
      if (epoch !== publicationEpoch) {
        releaseTimeline(result);
        return false;
      }
      const isCurrent = sameScenarioSimulationInputs(options.scenario.value, scenario);
      const returnedToPublishedScenario = !isCurrent && hasCurrentPublication();
      const valid = scenario.id === options.scenario.value.id && !returnedToPublishedScenario;
      const history = result.receiptHistory;
      // 同一手势中允许状态条略落后于指针。小轴不拆分发布，显式刷新和松手也不等待。
      if (
        valid &&
        !immediate &&
        !queuedResolvers.length &&
        schedule &&
        schedule === dragSchedule &&
        schedule.drag === options.currentDrag?.() &&
        history instanceof TimelinePreview &&
        history.rows.length >= RECEIPT_BATCH_SIZE &&
        publishedState.value &&
        sameSimulationSetup(publishedState.value.scenario, scenario) &&
        schedule.previewEffects(isCurrent, displayMs)
      ) {
        const { groups, frame } = history;
        const preview = { groups, frame, ...prepareDisplay(history) };
        schedule.showEffects(() => {
          dragPreview.value = preview;
        });
        if (isCurrent) {
          deferred = { scenario, run: result };
          pendingTimer = setTimeout(flushDeferred, schedule.pauseDelayMs());
          rerunRequested = false;
        } else releaseTimeline(result);
        return false;
      }
      if (!valid || (!isCurrent && rerunRequested)) {
        releaseTimeline(result);
        // 切换手势或重置项目都会丢弃原调度，迟到的结果不能延长新手势的等待。
        if (
          schedule &&
          schedule === dragSchedule &&
          rerunRequested &&
          !returnedToPublishedScenario
        ) {
          schedule.discarded();
        }
        return false;
      }
      publish(isCurrent ? options.scenario.value : scenario, result);
      schedule?.published();
      stale.value = !isCurrent;
      return isCurrent;
    } catch (caught) {
      if (
        epoch !== publicationEpoch ||
        !sameScenarioSimulationInputs(options.scenario.value, scenario)
      )
        return false;
      dragPreview.value = null;
      // Worker 缓存换代和待算位置替换都会主动结束旧请求。这属于调度流程，不能显示成模拟失败。
      aborted = isExpectedSimulationAbort(caught);
      if (aborted) {
        stale.value = !hasCurrentPublication();
        return false;
      }
      error.value = caught instanceof Error ? caught.message : String(caught);
      // 失败不发布半成品，也不拆掉上一份完整快照。
      stale.value = publishedState.value !== null && !hasCurrentPublication();
      return false;
    } finally {
      running.value = false;
      if (rerunRequested) {
        rerunRequested = false;
        const resolvers = queuedResolvers.splice(0);
        // Worker 可提前发布开场属性。换装中途撤销时，即使战斗回执已匹配，
        // 也要刷新被临时构筑替换的属性。仅移动技能后撤销仍复用原结果。
        if (
          !aborted &&
          error.value === null &&
          hasCurrentPublication() &&
          sameSimulationSetup(scenario, options.scenario.value)
        ) {
          stale.value = false;
          for (const resolve of resolvers) resolve(true);
        } else if (!resolvers.length) {
          startScheduled(0);
        } else {
          void runSimulation(true).then(published => {
            for (const resolve of resolvers) resolve(published);
          });
        }
      }
    }
  }

  function scheduleSimulation(): void {
    const switched = scenarioId !== options.scenario.value.id;
    if (switched) {
      scenarioId = options.scenario.value.id;
      publicationEpoch += 1;
    }
    const drag = options.currentDrag?.() ?? undefined;
    if (switched || dragSchedule?.drag !== drag) cancelScheduledPreview();
    else cancelPending();
    if (drag) {
      dragSchedule ??= new DragPreviewSchedule(drag);
      dragSchedule.moved();
    }
    error.value = null;
    // 保留旧结果仅适用于同一方案的编辑，不能跨方案展示另一条轴的曲线。
    if (publishedState.value?.scenario.id !== options.scenario.value.id) {
      clearResults();
    }
    // 场景一变化立即标脏，使诊断不再冒充当前结果；展示层仍可保留上一份投影，
    // 等新模拟完成后原子替换，避免时间映射和效果层在等待期间闪回默认状态。
    stale.value = true;
    if (running.value) {
      // 已开始的计算继续跑完；尚未开始的请求只保留最新场景。
      rerunRequested = true;
      return;
    }
    startScheduled(debounceMs);
  }

  function simulateNow(): Promise<boolean> {
    cancelPending();
    if (running.value) {
      rerunRequested = true;
      return new Promise(resolve => queuedResolvers.push(resolve));
    }
    return runSimulation(true);
  }

  function ensureCurrentSimulation(): Promise<boolean> {
    if (deferred && sameScenarioSimulationInputs(deferred.scenario, options.scenario.value))
      flushDeferred();
    // 仅复用没有失效、没有待执行刷新且绑定当前输入的完整发布。
    // 同引用的显式重跑仍须等待，不能拿刷新前的旧结果提前结束手势。
    const ready =
      !running.value &&
      pendingTimer === null &&
      !stale.value &&
      error.value === null &&
      hasCurrentPublication();
    // 松手时指针会话已经释放，尚未启动的最后一次预览仍可按本次拖动的预算接续。
    const done = ready ? Promise.resolve(true) : simulateNow();
    if (!options.currentDrag?.()) resetDragSchedule();
    return done;
  }

  function resetPublication(): void {
    clearResults();
    cancelScheduledPreview();
    publicationEpoch += 1;
    rerunRequested = false;
    for (const resolve of queuedResolvers.splice(0)) resolve(false);
    error.value = null;
    stale.value = true;
  }

  const stopWatch = watch(
    () => options.scenario.value,
    (next, previous) => {
      const sameInputs = previous && sameScenarioSimulationInputs(previous, next);
      if (sameInputs && previous.battle === next.battle) return;
      const current = publishedState.value;
      if (current && !error.value && sameScenarioSimulationInputs(current.scenario, next)) {
        // 起始线改变统计口径，复用已有回执。撤销待运行的修改也可直接回到本次发布。
        if (current.scenario.battle !== next.battle)
          publishedState.value = Object.freeze({ scenario: next, run: current.run });
        cancelScheduledPreview();
        if (!running.value) stale.value = false;
        else if (!sameInputs) rerunRequested = true;
      } else if (
        !running.value &&
        error.value === null &&
        previousResult &&
        sameScenarioSimulationInputs(previousResult.scenario, next)
      ) {
        cancelScheduledPreview();
        publish(next, previousResult.run);
        stale.value = false;
      } else if (!sameInputs) scheduleSimulation();
    },
    { immediate: true, flush: 'sync' },
  );

  onScopeDispose(() => {
    cancelScheduledPreview();
    clearResults();
    publicationEpoch += 1;
    stopWatch();
    rerunRequested = false;
    for (const resolve of queuedResolvers.splice(0)) resolve(false);
    unsubscribePerformance();
  });

  const diagnosticsByCastId = computed(() => {
    const snapshot = publishedState.value;
    return snapshot === null
      ? new Map<string, readonly TimelineSkillDiagnosticReason[]>()
      : projectSkillCastDiagnostics(snapshot.scenario, snapshot.run);
  });

  return {
    published,
    dragPreview,
    run,
    running,
    stale,
    error,
    performanceSamples,
    diagnosticsByCastId,
    simulateNow,
    ensureCurrentSimulation,
    resetPublication,
  };
}
