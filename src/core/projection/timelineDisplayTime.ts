import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';

export interface TimelineCastTiming {
  /** 实际开始；复合输入切换内部技能时保留首次开始帧。 */
  readonly starts: ReadonlyMap<string, number>;
  /** 排列位置优先用开始帧，被拒绝或即时转成 Buff 的输入仍有尝试帧。 */
  readonly placements: ReadonlyMap<string, number>;
  /** 块宽覆盖到下一个可输入帧。未确认边界时由界面暂用定义宽度。 */
  readonly durations: ReadonlyMap<string, number>;
  /** 中断只裁短块体，独立效果仍按自身的生命周期展示。 */
  readonly interruptions: ReadonlyMap<string, number>;
}

/** 单次读取回执。先收齐开始帧，再核对同帧的结束事件。 */
export function projectSkillCastTiming(entries: readonly CombatReceiptEntry[]): TimelineCastTiming {
  const starts = new Map<string, number>();
  const placements = new Map<string, number>();
  const interruptions = new Map<string, number>();
  const boundaries: CombatReceiptEntry[] = [];
  const switched: string[] = [];
  for (const entry of entries) {
    if (entry.event === 'SkillOperableBoundaryReached') {
      boundaries.push(entry);
      continue;
    }
    const id = entry.data?.castId;
    if (typeof id !== 'string') continue;
    switch (entry.event) {
      case 'SkillInputProcessed':
        if (!placements.has(id)) placements.set(id, entry.frame);
        break;
      case 'SkillInputStarted':
      case 'SkillStarted':
        if (!starts.has(id)) {
          starts.set(id, entry.frame);
          placements.set(id, entry.frame);
        }
        break;
      case 'SkillInterrupted':
      case 'SkillInputInterrupted':
        if (entry.data?.nextCastId !== id && !interruptions.has(id))
          interruptions.set(id, entry.frame);
        break;
      case 'SkillSwitchedToBuff':
        switched.push(id);
        break;
    }
  }
  for (const [id, frame] of interruptions) {
    const start = starts.get(id);
    if (start === undefined) interruptions.delete(id);
    else if (frame < start) throw new Error(`cast '${id}' interrupted before start`);
  }
  const durations = new Map<string, number>();
  for (const entry of boundaries) {
    const castId = entry.data?.castId;
    if (typeof castId !== 'string') {
      throw new Error(`skill operable boundary receipt ${entry.sequence} has invalid castId`);
    }
    if (durations.has(castId)) {
      throw new Error(`skill cast '${castId}' reached its operable boundary more than once`);
    }
    const startFrame = starts.get(castId);
    if (startFrame === undefined) {
      throw new Error(`skill cast '${castId}' reached its operable boundary without starting`);
    }
    const elapsedFrames = entry.frame - startFrame;
    if (elapsedFrames < 0) {
      throw new Error(`skill cast '${castId}' has a negative actual duration`);
    }
    // 此事实产生于本帧技能更新阶段；本帧玩家输入已经消费完毕。
    // 块体覆盖到下一输入边界，不能把帧末事实画成该帧开始而留下 1f 缝隙。
    durations.set(castId, elapsedFrames + 1);
  }
  for (const id of switched) durations.set(id, 1);
  return { starts, placements, durations, interruptions };
}

export interface TimelineTimeDilationBand {
  readonly instanceId: number;
  readonly kind: 'global' | 'entity';
  readonly startFrame: number;
  readonly endFrame: number;
  readonly targetId?: string;
  readonly sourceCastId?: string;
}

export interface TimelineCastTimeDilationSegment {
  readonly offsetFrames: number;
  readonly durationFrames: number;
}

/**
 * 把来源于某次施法的实际时间膨胀区间裁剪到该技能块，并转换为相对块起点的实际帧。
 * 多个生命周期实例保持为多个区间，不能合并成从技能起点开始的定义时长预览。
 */
export function projectCastTimeDilationSegments(
  bands: readonly TimelineTimeDilationBand[],
  starts: ReadonlyMap<string, number>,
  durationOf: (castId: string) => number,
): ReadonlyMap<string, readonly TimelineCastTimeDilationSegment[]> {
  const result = new Map<string, TimelineCastTimeDilationSegment[]>();
  for (const band of bands) {
    const id = band.sourceCastId;
    if (id === undefined) continue;
    const start = starts.get(id);
    if (start === undefined) continue;
    const from = Math.max(start, band.startFrame);
    const to = Math.min(start + durationOf(id), band.endFrame);
    if (to <= from) continue;
    const segments = result.get(id) ?? [];
    segments.push({ offsetFrames: from - start, durationFrames: to - from });
    result.set(id, segments);
  }
  return result;
}

/**
 * 把需要在整条时间轴上表达的时间实例配对为实际帧区间。
 * 展示全局 ComboSkill 曲线与终结技时间膨胀；终结技释放没有专用时间膨胀时展示其其他全局实例。
 * 其他实例仍参与模拟并校验生命周期，但不在轴上装饰。
 */
export function projectTimelineTimeDilationBands(
  entries: readonly CombatReceiptEntry[],
  simulationEndFrame: number,
  ultimateCastIds: ReadonlySet<string> = new Set(),
): readonly TimelineTimeDilationBand[] {
  if (!Number.isFinite(simulationEndFrame) || simulationEndFrame < 0) {
    throw new RangeError('simulation end frame must be a non-negative finite number');
  }
  const active = new Map<number, Omit<TimelineTimeDilationBand, 'endFrame'>>();
  const bands: TimelineTimeDilationBand[] = [];
  const visible = new Set<number>();
  const fallbackCastIds = timelineTimeDilationFallbackCastIds(entries, ultimateCastIds);
  for (const entry of entries) {
    if (entry.event === 'TimeDilationStarted') {
      const instance = readTimeDilationInstance(entry);
      if (isTimelineTimeDilationVisible(entry, fallbackCastIds, ultimateCastIds))
        visible.add(instance.instanceId);
      if (active.has(instance.instanceId)) {
        throw new Error(`time dilation instance ${instance.instanceId} started more than once`);
      }
      active.set(instance.instanceId, {
        ...instance,
        startFrame: entry.frame,
        ...(entry.targetId === undefined ? {} : { targetId: entry.targetId }),
      });
      continue;
    }
    if (entry.event !== 'TimeDilationEnded') continue;
    const instanceId = requireInstanceId(entry);
    const started = active.get(instanceId);
    if (started === undefined) {
      throw new Error(`time dilation instance ${instanceId} ended without a start receipt`);
    }
    active.delete(instanceId);
    if (entry.frame > started.startFrame) bands.push({ ...started, endFrame: entry.frame });
  }
  for (const started of active.values()) {
    if (simulationEndFrame > started.startFrame) {
      bands.push({ ...started, endFrame: simulationEndFrame });
    }
  }
  return Object.freeze(
    bands
      .filter(band => visible.has(band.instanceId))
      .sort(
        (left, right) => left.startFrame - right.startFrame || left.instanceId - right.instanceId,
      )
      .map(band => Object.freeze(band)),
  );
}

/** 开始及拒绝回执共用筛选，拖动预览不能把隐藏区间重新显示出来。 */
export function timelineTimeDilationFallbackCastIds(
  entries: readonly CombatReceiptEntry[],
  ultimateCastIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const fallback = new Set(ultimateCastIds);
  for (const entry of entries)
    if (
      entry.event === 'TimeDilationStarted' &&
      entry.data?.kind === 'global' &&
      entry.data.slot === 'ultimate' &&
      typeof entry.data.sourceCastId === 'string'
    )
      fallback.delete(entry.data.sourceCastId);
  return fallback;
}

export function isTimelineTimeDilationVisible(
  entry: CombatReceiptEntry,
  fallbackCastIds: ReadonlySet<string> = new Set(),
  ultimateCastIds: ReadonlySet<string> = new Set(),
): boolean {
  const source = entry.data?.sourceCastId;
  if (typeof source === 'string' && ultimateCastIds.has(source) && !fallbackCastIds.has(source))
    return entry.data?.kind === 'global' && entry.data.slot === 'ultimate';
  return (
    entry.data?.kind === 'global' &&
    (entry.data?.curveKey === 'ComboSkill' ||
      entry.data?.slot === 'ultimate' ||
      (typeof entry.data?.sourceCastId === 'string' &&
        fallbackCastIds.has(entry.data.sourceCastId)))
  );
}

function readTimeDilationInstance(
  entry: CombatReceiptEntry,
): Pick<TimelineTimeDilationBand, 'instanceId' | 'kind' | 'sourceCastId'> {
  const instanceId = requireInstanceId(entry);
  const kind = entry.data?.kind;
  if (kind !== 'global' && kind !== 'entity') {
    throw new Error(`time dilation receipt ${entry.sequence} has invalid kind`);
  }
  const sourceCastId = entry.data?.sourceCastId;
  if (sourceCastId !== undefined && typeof sourceCastId !== 'string') {
    throw new Error(`time dilation receipt ${entry.sequence} has invalid sourceCastId`);
  }
  return {
    instanceId,
    kind,
    ...(sourceCastId === undefined ? {} : { sourceCastId }),
  };
}

function requireInstanceId(entry: CombatReceiptEntry): number {
  const instanceId = entry.data?.instanceId;
  if (!Number.isSafeInteger(instanceId) || (instanceId as number) <= 0) {
    throw new Error(`time dilation receipt ${entry.sequence} has invalid instanceId`);
  }
  return instanceId as number;
}
