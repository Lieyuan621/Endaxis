/**
 * 战斗输入变化时重算，纯展示修改沿用已发布的结果。
 *
 * 已经开始的模拟会跑完，等待中的旧请求由新请求替换。完整结果发布后，技能位置和
 * 警告一起更新；计算期间保留上次完整结果。本文件不计算战斗数值。
 */
import { computed, onScopeDispose, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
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
  sameScenarioSimulationInputs,
  sameSimulationSetup,
  previewEndFrame,
} from '../../application/simulation/scenarioSimulationInputs';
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

export interface UseScenarioSimulationResult<
  T extends TimelineSimulationRun = ScenarioSimulationRun,
> {
  /** 上一次成功模拟的完整快照；新模拟成功后整体替换。 */
  readonly published: ComputedRef<PublishedScenarioSimulation<T> | null>;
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
// 只有本次拖动已算出过期结果才合并落点。停顿约两帧就跑，持续移动时定期试探能否快速续算。
const DRAG_PAUSE_MS = 40;
const DRAG_RECHECK_MS = 160;

function isExpectedSimulationAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function useScenarioSimulation<T extends TimelineSimulationRun = ScenarioSimulationRun>(
  options: UseScenarioSimulationOptions<T>,
): UseScenarioSimulationResult<T> {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const publishedState = shallowRef<PublishedScenarioSimulation<T> | null>(null);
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
    forgetPrevious();
    releaseTimeline(publishedState.value?.run);
    publishedState.value = null;
  }
  function publish(scenario: ScenarioDocument, run: T): void {
    // 先校验来源和状态，再替换当前结果。失败时只释放新结果的查询句柄。
    if (run.receiptHistory instanceof TimelinePreview) {
      try {
        run.receiptHistory.prepareDisplay();
      } catch (error) {
        releaseTimeline(run);
        throw error;
      }
    }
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
    publishedState.value = Object.freeze({ scenario, run });
  }
  const published = computed(() => publishedState.value);
  const run = computed(() => publishedState.value?.run ?? null);
  const running = ref(false);
  const stale = ref(false);
  const error = ref<string | null>(null);
  const performanceSamples = shallowRef<readonly ScenarioSimulationPerformanceSample[]>([]);
  let latestRunId = 0;
  let lastPublishedRunId = 0;
  let publicationEpoch = 0;
  let scenarioId = options.scenario.value.id;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let laggingDrag: { id: object; recheckAt: number } | undefined;
  let lastChangeAt = 0;
  let rerunRequested = false;
  let activeRunCount = 0;
  const queuedResolvers: Array<(published: boolean) => void> = [];
  const unsubscribePerformance =
    options.service.subscribePerformance?.(sample => {
      performanceSamples.value = appendSimulationPerformanceSample(
        performanceSamples.value,
        sample,
      );
    }) ?? (() => undefined);

  function cancelPendingTimer(): void {
    if (pendingTimer !== null) clearTimeout(pendingTimer);
    pendingTimer = null;
  }

  function hasCurrentPublication(): boolean {
    const current = publishedState.value;
    return (
      current !== null && sameScenarioSimulationInputs(current.scenario, options.scenario.value)
    );
  }

  function startScheduled(delayMs: number): void {
    if (laggingDrag && laggingDrag.id === options.currentDrag?.()) {
      // 在途计算已消耗的等待时间也计入停顿。不能在收到旧结果后再多等一轮。
      const due = Math.min(lastChangeAt + DRAG_PAUSE_MS, laggingDrag.recheckAt);
      delayMs = Math.max(delayMs, due - performance.now());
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

  async function runSimulation(): Promise<boolean> {
    const scenario = options.scenario.value;
    const drag = options.currentDrag?.();
    laggingDrag = undefined;
    const runId = ++latestRunId;
    const epoch = publicationEpoch;
    let aborted = false;
    activeRunCount += 1;
    running.value = true;
    stale.value = true;
    error.value = null;
    try {
      const result = await options.service.simulate(scenario, previewEndFrame(scenario));
      // 拖动期间若已有更新的落点在等待，旧任务的完整结果也无需发布：
      // 保留上一份完整快照，避免每次 Worker 完成时反复重建所有监控与时间轴投影。
      // 项目切换、重置或更晚结果已发布时，旧任务同样不能覆盖界面。
      const isCurrent =
        runId === latestRunId && sameScenarioSimulationInputs(options.scenario.value, scenario);
      const returnedToPublishedScenario = !isCurrent && hasCurrentPublication();
      const canPublish =
        epoch === publicationEpoch &&
        scenario.id === options.scenario.value.id &&
        runId > lastPublishedRunId &&
        (isCurrent || !rerunRequested) &&
        !returnedToPublishedScenario;
      if (!canPublish) {
        releaseTimeline(result);
        if (
          drag &&
          drag === options.currentDrag?.() &&
          epoch === publicationEpoch &&
          rerunRequested &&
          !returnedToPublishedScenario
        ) {
          laggingDrag = { id: drag, recheckAt: performance.now() + DRAG_RECHECK_MS };
        }
        return false;
      }
      publish(isCurrent ? options.scenario.value : scenario, result);
      lastPublishedRunId = runId;
      stale.value = !isCurrent;
      return isCurrent;
    } catch (caught) {
      if (runId !== latestRunId || !sameScenarioSimulationInputs(options.scenario.value, scenario))
        return false;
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
      activeRunCount -= 1;
      running.value = activeRunCount > 0;
      if (activeRunCount === 0 && rerunRequested) {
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
          void runSimulation().then(published => {
            for (const resolve of resolvers) resolve(published);
          });
        }
      }
    }
  }

  function scheduleSimulation(): void {
    if (scenarioId !== options.scenario.value.id) {
      scenarioId = options.scenario.value.id;
      publicationEpoch += 1;
      laggingDrag = undefined;
    }
    cancelPendingTimer();
    if (options.currentDrag?.()) lastChangeAt = performance.now();
    error.value = null;
    // 保留旧结果仅适用于同一方案的编辑，不能跨方案展示另一条轴的曲线。
    if (publishedState.value?.scenario.id !== options.scenario.value.id) {
      clearResults();
    }
    // 场景一变化立即标脏，使诊断不再冒充当前结果；展示层仍可保留上一份投影，
    // 等新模拟完成后原子替换，避免时间映射和效果层在等待期间闪回默认状态。
    stale.value = true;
    if (activeRunCount > 0) {
      // 已开始的计算继续跑完；尚未开始的请求只保留最新场景。
      rerunRequested = true;
      return;
    }
    // 覆盖仍在防抖等待中的旧请求。
    latestRunId += 1;
    startScheduled(debounceMs);
  }

  function simulateNow(): Promise<boolean> {
    cancelPendingTimer();
    if (activeRunCount > 0) {
      rerunRequested = true;
      return new Promise(resolve => queuedResolvers.push(resolve));
    }
    return runSimulation();
  }

  function ensureCurrentSimulation(): Promise<boolean> {
    // 仅复用没有失效、没有待执行刷新且绑定当前输入的完整发布。
    // 同引用的显式重跑仍须等待，不能拿刷新前的旧结果提前结束手势。
    if (
      activeRunCount === 0 &&
      pendingTimer === null &&
      !stale.value &&
      error.value === null &&
      hasCurrentPublication()
    ) {
      return Promise.resolve(true);
    }
    return simulateNow();
  }

  function resetPublication(): void {
    clearResults();
    laggingDrag = undefined;
    publicationEpoch += 1;
    latestRunId += 1;
    cancelPendingTimer();
    rerunRequested = false;
    for (const resolve of queuedResolvers.splice(0)) resolve(false);
    running.value = activeRunCount > 0;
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
        cancelPendingTimer();
        laggingDrag = undefined;
        if (activeRunCount === 0) stale.value = false;
        else if (!sameInputs) rerunRequested = true;
      } else if (
        activeRunCount === 0 &&
        error.value === null &&
        previousResult &&
        sameScenarioSimulationInputs(previousResult.scenario, next)
      ) {
        cancelPendingTimer();
        laggingDrag = undefined;
        publish(next, previousResult.run);
        stale.value = false;
      } else if (!sameInputs) scheduleSimulation();
    },
    { immediate: true, flush: 'sync' },
  );

  onScopeDispose(() => {
    clearResults();
    publicationEpoch += 1;
    stopWatch();
    cancelPendingTimer();
    latestRunId += 1;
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
