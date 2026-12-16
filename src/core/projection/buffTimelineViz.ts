import { reserveTimelineLane } from './timelineLanes';
import { requireData, requireNumber, requireBoolean, requireString } from './receiptFields';
import { projectCountShieldTimeline } from './countShieldTimeline';
/**
 * 把 Buff 生命周期回执投影成时间轴可画的持续段。
 * 这里只解释已发生的施加、叠层、数值变化和结束事实；展示位置和样式属于 UI。
 */
import type {
  BuffAttributeEffect,
  BuffDamageEffect,
  CombatReceiptEntry,
  CombatReceiptValue,
} from '../combat/receipt/combatReceipt';

/** 腐蚀展示包括三种附着转化的 wrapper，以及内部减抗状态。 */
export function isCorrosionTimelineBuff(buffId: string | undefined): boolean {
  return (
    buffId === 'buff_common_natural_natural_corrupt_do' ||
    buffId === 'buff_common_natural_cryst_triggered_wrapper' ||
    buffId === 'buff_common_natural_fire_triggered_wrapper' ||
    buffId === 'buff_common_natural_pulse_triggered_wrapper'
  );
}

export interface BuffTimelineSegment {
  readonly maxStackCount?: number;
  readonly attributeEffects?: readonly BuffAttributeEffect[];
  readonly damageEffects?: readonly BuffDamageEffect[];
  readonly sourceId?: string;
  readonly sourceActionId?: string;
  readonly targetId: string;
  readonly buffId: string;
  readonly instanceId: number;
  readonly startFrame: number;
  /** 形成这一展示段的回执序号；同帧的多次叠层或改值仍保留各自历史。 */
  readonly startSequence?: number;
  readonly endFrame: number;
  /** 切段或生命周期结束回执序号，区分同帧先命中后改值与相反顺序。 */
  readonly endSequence?: number;
  /** 图标持续条的原生倒计时终点；缺省与 Buff 生命周期终点一致。 */
  readonly durationEndFrame?: number;
  /** 原生容器是否选中此实例；禁用候选仍保留生命周期，不能计入生效层数。 */
  readonly enabled: boolean;
  /** 实例原始增强次数；合并展示段为生效成员的总和，原值保存在 windows 中。 */
  readonly enhanceCount: number;
  /** 原生明确提供的显示等级（如法术异常）；不以增强次数冒充等级。 */
  readonly displayCount?: number;
  /** 图标显示数量；原始段为显示等级或增强次数，合并段只统计生效成员。 */
  readonly layers: number;
  /** 当前展示段从何种生命周期或数值变化开始。 */
  readonly startReason?:
    | 'applied'
    | 'reapplied'
    | 'presentationStarted'
    | 'modifierChanged'
    | 'enabledChanged'
    | 'stackChanged';
  /** 当前展示段为何结束；simulationEnd 表示模拟结束时 Buff 仍然存在。 */
  readonly endReason?:
    | 'reapplied'
    | 'modifierChanged'
    | 'enabledChanged'
    | 'stackChanged'
    | 'lifetime'
    | 'ignite'
    | 'early'
    | 'dispelled'
    | 'absorbed'
    | 'other'
    | 'released'
    | 'simulationEnd';
  /** 再次施加同一实例时，用于说明刷新、延长或叠层等具体行为。 */
  readonly stackingType?: string;
  /** 纯展示子 Buff 所跟随的父 Buff。 */
  readonly parentBuffId?: string;
  /** 原生 Buff 是否具有有限生命周期；用于 Default 图标样式的原生回退。 */
  readonly hasFiniteLifetime?: boolean;
  /** 旧版可视分区：干员来源位于技能块上方，配装来源位于下方。 */
  readonly placement: 'upper' | 'lower';
  /** 严格单属性修正的事实字段；本地化摘要由 UI 生成。 */
  readonly simpleModifierAttribute?: string;
  readonly simpleModifierSlot?: string;
  readonly simpleModifierValue?: number;
  readonly icon?: string;
  readonly showInHeadBarCommon?: boolean;
  readonly showInHeadBarAttached?: boolean;
  readonly showInSquadIcon?: boolean;
  readonly iconStyleInSquad?: string;
  readonly abnormalColorType?: string;
}

export interface PositionedBuffTimelineSegment extends BuffTimelineSegment {
  readonly lane: number;
}

/** 时间轴展示段。members 是该时段内实际生效的 Buff 实例切段。 */
export interface DisplayBuffTimelineSegment extends BuffTimelineSegment {
  /** 当前层数阶段内实际生效的实例切段。 */
  readonly members: readonly BuffTimelineSegment[];
  /** 连续展示多个数值阶段时，保留每个阶段已合并的属性，按起始帧升序排列。 */
  readonly attributeHistory?: readonly Pick<
    BuffTimelineSegment,
    'startFrame' | 'attributeEffects'
  >[];
  /** 本次重叠合并包含的全部原始窗口，供详情面板切换。 */
  readonly windows: readonly BuffTimelineSegment[];
}

export interface PositionedDisplayBuffTimelineSegment extends DisplayBuffTimelineSegment {
  readonly lane: number;
}

interface BuffInstanceRun {
  readonly startFrame: number;
  endFrame: number;
  readonly segments: BuffTimelineSegment[];
}

function buildContinuousInstanceRuns(
  segments: readonly BuffTimelineSegment[],
): readonly BuffInstanceRun[] {
  const byInstance = new Map<number, BuffTimelineSegment[]>();
  for (const segment of segments) {
    const values = byInstance.get(segment.instanceId) ?? [];
    values.push(segment);
    byInstance.set(segment.instanceId, values);
  }

  const runs: BuffInstanceRun[] = [];
  for (const values of byInstance.values()) {
    let current: BuffInstanceRun | undefined;
    for (const segment of values.sort((a, b) => a.startFrame - b.startFrame)) {
      if (!current || segment.startFrame > current.endFrame) {
        current = { startFrame: segment.startFrame, endFrame: segment.endFrame, segments: [] };
        runs.push(current);
      }
      current.segments.push(segment);
      current.endFrame = Math.max(current.endFrame, segment.endFrame);
    }
  }
  return runs.sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame);
}

/**
 * 仅合并挂在同一目标上的同 ID Buff，且不同实例的连续生命周期必须真正重叠。
 * 每个输出段对应一次层数、数值或启用状态变化；只统计原生容器启用的成员。
 * 同 ID 可以属于不同 stackingKey 分组，不能由叠加类型猜测应生效几份。
 */
export function mergeOverlappingBuffTimelineSegments(
  segments: readonly BuffTimelineSegment[],
): readonly DisplayBuffTimelineSegment[] {
  const groups = new Map<string, BuffTimelineSegment[]>();
  for (const segment of segments) {
    const key = `${segment.targetId.length}:${segment.targetId}${segment.buffId}`;
    const values = groups.get(key) ?? [];
    values.push(segment);
    groups.set(key, values);
  }

  const result: DisplayBuffTimelineSegment[] = [];
  for (const values of groups.values()) {
    if (values.length === 1) {
      appendInstance(result, values);
      continue;
    }
    const runs = buildContinuousInstanceRuns(values);
    for (let i = 0; i < runs.length;) {
      const start = i;
      const first = runs[i++]!;
      let end = first.endFrame;
      while (i < runs.length && runs[i]!.startFrame < end) end = Math.max(end, runs[i++]!.endFrame);
      if (i === start + 1) {
        appendInstance(result, first.segments);
        continue;
      }
      const componentSegments = runs.slice(start, i).flatMap(run => run.segments);
      const events = buffBoundaries(componentSegments);
      const active = new Set<number>();
      for (let index = 0; index < events.length - 1; index++) {
        const left = events[index]!,
          right = events[index + 1]!;
        for (const offset of left.removed) active.delete(offset);
        for (const offset of left.added) active.add(offset);
        if (!active.size) continue;
        // 修正器、详情和代表图标都沿用实例顺序，不能按最近一次叠层的先后排列。
        const members = Array.from(active)
          .sort((a, b) => a - b)
          .map(offset => componentSegments[offset]!);
        const layers = members.reduce((sum, segment) => sum + segment.layers, 0);
        if (layers <= 0) continue;
        const representative = members.at(-1)!;
        const {
          simpleModifierAttribute: _attribute,
          simpleModifierSlot: _slot,
          simpleModifierValue: _value,
          displayCount: _displayCount,
          startSequence: _startSequence,
          endSequence: _endSequence,
          ...presentation
        } = representative;
        const modifier = unambiguousModifierFact(members);
        result.push({
          ...presentation,
          attributeEffects: members.flatMap(member => member.attributeEffects ?? []),
          damageEffects: members.flatMap(member => member.damageEffects ?? []),
          ...(modifier ?? {}),
          ...(members.every(member => member.displayCount !== undefined)
            ? { displayCount: layers }
            : {}),
          enhanceCount: members.reduce((sum, member) => sum + member.enhanceCount, 0),
          startFrame: left.frame,
          ...(left.lastSequence === undefined ? {} : { startSequence: left.lastSequence }),
          endFrame: right.frame,
          ...(right.firstSequence === undefined ? {} : { endSequence: right.firstSequence }),
          durationEndFrame: right.frame,
          layers,
          members,
          windows: componentSegments,
        });
      }
    }
  }
  // 腐蚀的逐秒减抗用连续过程展示，不把每次数值更新变成独立状态或详情页。
  // 仅合并相同生效实例、层数和启用状态的数值切段；原始回执保持不变。
  const displayed = groupBuffTimelineRuns(result).flatMap(run => {
    if (!isCorrosionTimelineBuff(run[0]!.buffId) || run.length === 1) return run;
    const first = run[0]!;
    const last = run.at(-1)!;
    const mergeWindow = (window: BuffTimelineSegment): BuffTimelineSegment => ({
      ...window,
      endFrame: last.endFrame,
      endSequence: last.endSequence,
      endReason: last.endReason,
      durationEndFrame: last.durationEndFrame ?? last.endFrame,
    });
    return [
      {
        ...mergeWindow(first),
        attributeHistory: run.map(({ startFrame, attributeEffects }) => ({
          startFrame,
          attributeEffects,
        })),
        members: run.flatMap(segment => segment.members),
        windows: first.windows.map(mergeWindow),
      },
    ];
  });
  return displayed.sort(byStart);
}

/** 同帧改值后的末段负责展示，禁用和瞬时的中间状态仅供查看历史。 */
function appendInstance(
  result: DisplayBuffTimelineSegment[],
  segments: readonly BuffTimelineSegment[],
) {
  // 没有禁用或瞬时切段时，每个阶段只需展示自己，也没有额外的历史窗口。
  if (segments.every(s => s.enabled && s.layers > 0 && s.startFrame !== s.endFrame)) {
    for (const segment of segments) {
      const members = segments.length === 1 ? segments : [segment];
      result.push({ ...segment, members, windows: members });
    }
    return;
  }
  const disabled = segments.filter(s => !s.enabled);
  for (let i = 0; i < segments.length;) {
    const start = i;
    const frame = segments[start]!.startFrame;
    while (i < segments.length && segments[i]!.startFrame === frame) i++;
    const group = segments.slice(start, i);
    const visible = group.filter(s => s.enabled && s.layers > 0 && s.endFrame !== frame);
    if (!visible.length) continue;
    const previous = disabled.filter(s => s.startFrame < frame);
    for (const s of group) if (!s.enabled || s.endFrame === frame) previous.push(s);
    for (const s of disabled) if (s.startFrame > frame) previous.push(s);
    for (const segment of visible)
      result.push({ ...segment, members: [segment], windows: [segment, ...previous] });
  }
}

interface BuffBoundary {
  frame: number;
  added: number[];
  removed: number[];
  firstSequence?: number;
  lastSequence?: number;
}

/** 合并段按帧拆分。同一帧最早的变化结束前段，最后的变化开启后段。 */
function buffBoundaries(segments: readonly BuffTimelineSegment[]) {
  const events = new Map<number, BuffBoundary>();
  function at(frame: number, sequence?: number) {
    let event = events.get(frame);
    if (!event) {
      event = { frame, added: [], removed: [] };
      events.set(frame, event);
    }
    if (sequence !== undefined) {
      event.firstSequence = Math.min(event.firstSequence ?? sequence, sequence);
      event.lastSequence = Math.max(event.lastSequence ?? sequence, sequence);
    }
    return event;
  }
  segments.forEach((s, index) => {
    const start = at(s.startFrame, s.startSequence);
    const end = at(s.endFrame, s.endSequence);
    if (s.enabled && s.startFrame < s.endFrame) {
      start.added.push(index);
      end.removed.push(index);
    }
  });
  return Array.from(events.values()).sort((a, b) => a.frame - b.frame);
}

/** 原生修正槽可以非加算；摘要只保留各生效实例完全一致的事实，不推测合并公式。 */
function unambiguousModifierFact(
  members: readonly BuffTimelineSegment[],
): SimpleModifierFact | undefined {
  const first = members[0];
  if (
    first?.simpleModifierAttribute === undefined ||
    first.simpleModifierSlot === undefined ||
    first.simpleModifierValue === undefined ||
    !members.every(
      member =>
        member.simpleModifierAttribute === first.simpleModifierAttribute &&
        member.simpleModifierSlot === first.simpleModifierSlot &&
        member.simpleModifierValue === first.simpleModifierValue,
    )
  )
    return undefined;
  return {
    simpleModifierAttribute: first.simpleModifierAttribute,
    simpleModifierSlot: first.simpleModifierSlot,
    simpleModifierValue: first.simpleModifierValue,
  };
}

/** 仅使用执行实例的可见段；末帧伤害可归属结束段，叠层边界优先使用新段。 */
export function findBuffTimelineSegmentForDamage<T extends BuffTimelineSegment>(
  entry: CombatReceiptEntry,
  segments: readonly T[],
): T | undefined {
  if (
    entry.event !== 'DamageApplied' ||
    typeof entry.data?.buffId !== 'string' ||
    typeof entry.data.buffOwnerId !== 'string' ||
    !Number.isInteger(entry.data.buffInstanceId)
  )
    return undefined;
  // Start 内的首次伤害可能先记录，Applied 随后才写入；只允许首次施加作同帧回退。
  const isInitialStart = (candidate: BuffTimelineSegment) =>
    candidate.startFrame === entry.frame &&
    (candidate.startReason === 'applied' || candidate.startReason === 'presentationStarted');
  const matchesInstance = (candidate: BuffTimelineSegment) =>
    candidate.targetId === entry.targetId &&
    candidate.targetId === entry.data!.buffOwnerId &&
    candidate.buffId === entry.data!.buffId &&
    candidate.instanceId === entry.data!.buffInstanceId &&
    candidate.startFrame <= entry.frame &&
    candidate.endFrame >= entry.frame &&
    (candidate.startFrame !== entry.frame ||
      candidate.startSequence === undefined ||
      candidate.startSequence <= entry.sequence ||
      isInitialStart(candidate));
  const matchesInitialStart = (candidate: BuffTimelineSegment) =>
    matchesInstance(candidate) && isInitialStart(candidate);
  let best: T | undefined;
  for (const segment of segments) {
    if (segment.startFrame > entry.frame || segment.endFrame < entry.frame) continue;
    // 同种 Buff 叠层按整段的变化顺序匹配。其他状态合并到该图标时按自身的时间匹配，
    // 例如击飞回执写入之前，破防就可能已经叠层并触发碎冰。
    const matches =
      segment.buffId === entry.data.buffId &&
      segment.startFrame === entry.frame &&
      (segment.startSequence ?? -1) > entry.sequence
        ? matchesInitialStart
        : matchesInstance;
    const member =
      'members' in segment && Array.isArray(segment.members)
        ? segment.members.some(matches)
        : matches(segment);
    // 同帧终结伤害的来源可能已从最终生效成员中移除，仍可用原始窗口追溯。
    if (
      !member &&
      !('windows' in segment && Array.isArray(segment.windows) && segment.windows.some(matches))
    )
      continue;
    if (
      !best ||
      segment.startFrame > best.startFrame ||
      (segment.startFrame === best.startFrame &&
        (segment.startSequence ?? -1) > (best.startSequence ?? -1))
    ) {
      best = segment;
    }
  }
  return best;
}

function optionalString(
  data: Readonly<Record<string, CombatReceiptValue>>,
  key: string,
): string | undefined {
  const value = data[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

interface SimpleModifierFact {
  readonly simpleModifierAttribute: string;
  readonly simpleModifierSlot: string;
  readonly simpleModifierValue: number;
}

function simpleModifierFact(
  data: Readonly<Record<string, CombatReceiptValue>>,
): SimpleModifierFact | undefined {
  const simpleModifierAttribute = optionalString(data, 'simpleModifierAttribute');
  const simpleModifierSlot = optionalString(data, 'simpleModifierSlot');
  const simpleModifierValue = optionalNumber(data, 'simpleModifierValue');
  return simpleModifierAttribute === undefined ||
    simpleModifierSlot === undefined ||
    simpleModifierValue === undefined
    ? undefined
    : { simpleModifierAttribute, simpleModifierSlot, simpleModifierValue };
}

function sourceFrameKey(entry: CombatReceiptEntry): string | undefined {
  if (entry.targetId === undefined || entry.data === undefined) return undefined;
  const sourceActionId = optionalString(entry.data, 'sourceActionId');
  return sourceActionId === undefined
    ? undefined
    : `${entry.targetId.length}:${entry.targetId}${sourceActionId}\u0000${entry.frame}`;
}

/**
 * 原生“战斗修正父 Buff + 纯展示子 Buff”会在同帧使用同一 sourceActionId。
 * 仅当该来源帧只有一种严格单属性事实时才允许展示子项继承摘要；多项效果保持无摘要。
 */
interface InheritedModifierFact {
  readonly fact: SimpleModifierFact;
  readonly sourceInstances: Set<string>;
}

function buffOwnerInstanceKey(ownerId: string, instanceId: number): string {
  return `${ownerId}\u0000${instanceId}`;
}

/** 同一宿主的实例号决定候选范围。最终匹配还需检查 Buff、起止帧和同帧回执顺序。 */
export function indexBuffSegments<T extends BuffTimelineSegment>(
  segments: readonly T[],
  scope: 'all' | 'primary' = 'all',
) {
  const index = new Map<string, T[]>();
  const windows = new Map<readonly BuffTimelineSegment[], T[]>();
  const keyOf = (item: BuffTimelineSegment) => buffOwnerInstanceKey(item.targetId, item.instanceId);
  if (scope === 'all')
    for (const segment of segments) {
      if (!('windows' in segment) || !Array.isArray(segment.windows) || segment.windows.length < 2)
        continue;
      const group = windows.get(segment.windows);
      if (group) group.push(segment);
      else windows.set(segment.windows, [segment]);
    }
  for (const segment of segments) {
    const add = (item: BuffTimelineSegment, primary = false) => {
      const key = keyOf(item);
      const group = index.get(key);
      if (!group) index.set(key, [segment]);
      else if (primary || group.at(-1) !== segment) group.push(segment);
    };
    add(segment, true);
    if (scope === 'primary') continue;
    if ('members' in segment && Array.isArray(segment.members))
      for (const member of segment.members) add(member);
    if (
      'windows' in segment &&
      Array.isArray(segment.windows) &&
      (windows.get(segment.windows)?.length ?? 0) <= 1
    )
      for (const window of segment.windows) add(window);
  }
  // 叠层切段共用原始窗口。通常整组候选也可共用，避免把实例与切段展开成平方数量的引用。
  let order: Map<T, number> | undefined;
  for (const [source, group] of windows) {
    if (group.length === 1) continue;
    const keys = new Set(source.map(keyOf));
    for (const id of keys) {
      const own = index.get(id);
      if (!own || own.every(segment => 'windows' in segment && segment.windows === source)) {
        index.set(id, group);
      } else {
        order ??= new Map(segments.map((segment, i) => [segment, i]));
        const union = [...new Set([...own, ...group])];
        index.set(
          id,
          union.sort((a, b) => order!.get(a)! - order!.get(b)!),
        );
      }
    }
  }
  function get(ownerId: string, instanceId: number): readonly T[] {
    return index.get(buffOwnerInstanceKey(ownerId, instanceId)) ?? [];
  }
  function forDamage(entry: CombatReceiptEntry): readonly T[] {
    const owner = entry.data?.buffOwnerId;
    const id = entry.data?.buffInstanceId;
    return typeof owner === 'string' && typeof id === 'number' ? get(owner, id) : [];
  }
  return { get, forDamage };
}

function collectBuffFacts(entries: readonly CombatReceiptEntry[], includeTimeline: boolean) {
  const changes: CombatReceiptEntry[] = [];
  const parents = new Map<string, string>();
  const hidden = new Set<string>();
  const iconEnds = new Map<string, number>();
  // null 表示同一来源同一帧存在多种修正，之后再遇到同值也不能恢复单一归属。
  const modifiers = new Map<string, InheritedModifierFact | null>();
  for (const entry of entries) {
    if (entry.event === 'AbilityEntityFinished' || entry.event === 'TimedMarkerFinished') {
      if (entry.targetId !== undefined) iconEnds.set(entry.targetId, entry.frame);
      continue;
    }
    if (!entry.event.startsWith('Buff')) continue;
    changes.push(entry);
    if (entry.event !== 'BuffApplied' || !entry.data) continue;
    if (includeTimeline && entry.targetId) {
      const instanceId = optionalNumber(entry.data, 'instanceId');
      if (instanceId !== undefined) {
        const key = buffOwnerInstanceKey(entry.targetId, instanceId);
        if (!isVisibleBuff(entry.data)) hidden.add(key);
        if (entry.producedBy?.kind === 'buff')
          parents.set(
            key,
            buffOwnerInstanceKey(entry.producedBy.ownerId, entry.producedBy.instanceId),
          );
      }
    }
    const fact = simpleModifierFact(entry.data);
    if (!fact) continue;
    const key = sourceFrameKey(entry);
    if (key === undefined) continue;
    let previous = modifiers.get(key);
    if (previous === null) continue;
    if (previous === undefined) {
      previous = { fact, sourceInstances: new Set() };
      modifiers.set(key, previous);
    } else if (
      previous.fact.simpleModifierAttribute !== fact.simpleModifierAttribute ||
      previous.fact.simpleModifierSlot !== fact.simpleModifierSlot ||
      previous.fact.simpleModifierValue !== fact.simpleModifierValue
    ) {
      modifiers.set(key, null);
      continue;
    }
    const instanceId = optionalNumber(entry.data, 'instanceId');
    if (entry.targetId !== undefined && instanceId !== undefined)
      previous.sourceInstances.add(buffOwnerInstanceKey(entry.targetId, instanceId));
  }
  // 隐藏的直接父实例可为子图标提供修正。其余无图标宿主不需要生成窗口。
  const parentWindows = new Map<string, BuffTimelineSegment[]>();
  for (const parent of parents.values()) {
    if (hidden.has(parent)) parentWindows.set(parent, []);
  }
  return { changes, modifiers, iconEnds, parents, parentWindows };
}

function presentationPlacement(
  sourceActionId: string | undefined,
): BuffTimelineSegment['placement'] {
  const equipmentInitialization =
    sourceActionId?.startsWith('upgrade-initialization:weapon-trait:') === true ||
    sourceActionId?.startsWith('upgrade-initialization:gear-trait:') === true ||
    sourceActionId?.startsWith('upgrade-initialization:gear-set:') === true;
  return sourceActionId?.startsWith('equipment:') === true || equipmentInitialization
    ? 'lower'
    : 'upper';
}

/** 轴上只展示原生头顶或队伍栏开启图标的 Buff。 */
function isVisibleBuff(data: Readonly<Record<string, CombatReceiptValue>>): boolean {
  return (
    data.visible !== false &&
    (data.showInHeadBarCommon === true ||
      data.showInHeadBarAttached === true ||
      data.showInSquadIcon === true)
  );
}

function inheritParentEffects(
  visible: readonly BuffTimelineSegment[],
  { parents, parentWindows }: ReturnType<typeof collectBuffFacts>,
): readonly BuffTimelineSegment[] {
  if (!parentWindows.size) return visible;
  // 仅用于展示。无自身修正的图标借用隐藏直接父实例在同一时段的修正。
  // 创建关系只能证明来源，故只追一层，且不再乘以子层数。
  return visible.flatMap(segment => {
    if (segment.attributeEffects?.length || segment.damageEffects?.length || !segment.enabled)
      return [segment];
    const parent = parents.get(buffOwnerInstanceKey(segment.targetId, segment.instanceId));
    const windows = parent ? parentWindows.get(parent) : undefined;
    if (!windows?.length || segment.startFrame === segment.endFrame) return [segment];
    const boundaries = [
      ...new Set([
        segment.startFrame,
        segment.endFrame,
        ...windows.flatMap(window =>
          [window.startFrame, window.endFrame].filter(
            frame => frame > segment.startFrame && frame < segment.endFrame,
          ),
        ),
      ]),
    ].sort((a, b) => a - b);
    return boundaries.slice(0, -1).map((startFrame, index) => {
      const parentWindow = windows
        .filter(window => window.startFrame <= startFrame && window.endFrame > startFrame)
        .at(-1);
      return {
        ...segment,
        startFrame,
        endFrame: boundaries[index + 1]!,
        attributeEffects: parentWindow?.enabled
          ? parentWindow.attributeEffects
          : segment.attributeEffects,
        damageEffects: parentWindow?.enabled ? parentWindow.damageEffects : segment.damageEffects,
      };
    });
  });
}

/** 仅显示头顶或队伍栏状态。伤害图标还需要额外的内部 Buff 身份。 */
export function projectBuffTimelineViz(entries: readonly CombatReceiptEntry[], endFrame: number) {
  return projectBuffSegments(entries, endFrame, 'timeline').visible;
}

export function projectBuffIconTimelineMetadata(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
) {
  return projectBuffSegments(entries, endFrame, 'icons').icons;
}

/** 同一份回执同时用于技能伤害归属与状态条时，共用实例生命周期和切段边界。 */
export function projectBuffPresentation(entries: readonly CombatReceiptEntry[], endFrame: number) {
  return projectBuffSegments(entries, endFrame, 'both');
}

function closeBuffWindow(
  active: BuffTimelineSegment,
  entry: CombatReceiptEntry,
  endReason: NonNullable<BuffTimelineSegment['endReason']>,
): BuffTimelineSegment {
  return {
    ...active,
    endFrame: entry.frame,
    endSequence: entry.sequence,
    endReason,
    ...(active.durationEndFrame === undefined
      ? {}
      : { durationEndFrame: Math.min(active.durationEndFrame, entry.frame) }),
  };
}

type SegmentDraft = { -readonly [K in keyof BuffTimelineSegment]: BuffTimelineSegment[K] };

interface ActiveBuffWindow {
  segment: BuffTimelineSegment;
  visible: boolean;
  icon: boolean;
  parentWindows?: BuffTimelineSegment[];
  modifierSource?: string;
}

function byStart(a: BuffTimelineSegment, b: BuffTimelineSegment): number {
  return a.startFrame - b.startFrame || a.instanceId - b.instanceId;
}

function projectBuffSegments(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
  view: 'timeline' | 'icons' | 'both',
): {
  readonly visible: readonly BuffTimelineSegment[];
  readonly icons: readonly BuffTimelineSegment[];
} {
  if (!Number.isInteger(endFrame) || endFrame < 0) {
    throw new RangeError('endFrame must be a non-negative integer');
  }
  const facts = collectBuffFacts(entries, view !== 'icons');
  // 同一实例可以有多个展示图标。按实例找状态变化的接收者，收尾时保留各图标的打开顺序。
  const open = new Set<ActiveBuffWindow>();
  const byInstance = new Map<string, ActiveBuffWindow[]>();
  const visible: BuffTimelineSegment[] = [];
  const icons: BuffTimelineSegment[] = [];
  function emit(window: ActiveBuffWindow, segment: BuffTimelineSegment) {
    if (window.visible) visible.push(segment);
    if (window.icon) icons.push(segment);
    window.parentWindows?.push(segment);
  }

  for (const entry of facts.changes) {
    const isApplied = entry.event === 'BuffApplied' || entry.event === 'BuffPresentationStarted';
    const isFinished =
      entry.event === 'BuffFinished' ||
      entry.event === 'BuffReleased' ||
      entry.event === 'BuffPresentationFinished';
    const isModifierChanged = entry.event === 'BuffModifierChanged';
    const isEnabledChanged = entry.event === 'BuffEnabledChanged';
    const isStackChanged = entry.event === 'BuffStackChanged';
    if (!isApplied && !isFinished && !isModifierChanged && !isEnabledChanged && !isStackChanged)
      continue;
    if (entry.targetId === undefined) {
      throw new Error(`receipt ${entry.sequence} '${entry.event}' has no targetId`);
    }
    const data = requireData(entry);
    const buffId = requireString(entry, 'buffId');
    const instanceId = requireNumber(entry, 'instanceId');
    const key = buffOwnerInstanceKey(entry.targetId, instanceId);
    const group = byInstance.get(key);
    if (isEnabledChanged || isStackChanged) {
      const enabled = isEnabledChanged ? requireBoolean(entry, 'enabled') : undefined;
      const enhanceCount = isStackChanged ? requireNumber(entry, 'layers') : undefined;
      // 只有同一实例的虚拟子图标沿用父状态；真正创建的子 Buff 拥有自己的启用与叠层事实。
      // 首次 Applied 前的启用通知没有旧展示段，后续 Applied 会给出完整状态。
      for (const window of group ?? []) {
        const active = window.segment;
        if (active.buffId !== buffId && active.parentBuffId !== buffId) continue;
        if (
          (isEnabledChanged && active.enabled === enabled) ||
          (isStackChanged && active.enhanceCount === enhanceCount)
        )
          continue;
        const reason = isEnabledChanged ? 'enabledChanged' : 'stackChanged';
        emit(window, closeBuffWindow(active, entry, reason));
        window.segment = {
          ...active,
          ...(enabled === undefined ? {} : { enabled }),
          ...(enhanceCount === undefined
            ? {}
            : { enhanceCount, layers: active.displayCount ?? enhanceCount }),
          startFrame: entry.frame,
          startSequence: entry.sequence,
          startReason: reason,
        };
      }
      continue;
    }

    if (isModifierChanged) {
      // 子图标沿用真实父实例的属性摘要；不改变层数、来源或生命周期。
      const fact = simpleModifierFact(data);
      for (const window of open) {
        const active = window.segment;
        const isOwnOrPresentation =
          active.targetId === entry.targetId &&
          active.instanceId === instanceId &&
          (active.buffId === buffId || active.parentBuffId === buffId);
        const isProducedChild = window.modifierSource === key;
        if (!isOwnOrPresentation && !isProducedChild) continue;
        if (
          active.simpleModifierAttribute === fact?.simpleModifierAttribute &&
          active.simpleModifierSlot === fact?.simpleModifierSlot &&
          active.simpleModifierValue === fact?.simpleModifierValue &&
          (!isOwnOrPresentation ||
            JSON.stringify(active.attributeEffects ?? []) ===
              JSON.stringify(entry.buffAttributeEffects ?? [])) &&
          (!isOwnOrPresentation ||
            JSON.stringify(active.damageEffects ?? []) ===
              JSON.stringify(entry.buffDamageEffects ?? []))
        )
          continue;
        emit(window, closeBuffWindow(active, entry, 'modifierChanged'));
        const {
          simpleModifierAttribute: _attribute,
          simpleModifierSlot: _slot,
          simpleModifierValue: _value,
          ...unchanged
        } = active;
        window.segment = {
          ...unchanged,
          attributeEffects: isOwnOrPresentation
            ? (entry.buffAttributeEffects ?? [])
            : active.attributeEffects,
          damageEffects: isOwnOrPresentation
            ? (entry.buffDamageEffects ?? [])
            : active.damageEffects,
          ...(fact ?? {}),
          startFrame: entry.frame,
          startSequence: entry.sequence,
          startReason: 'modifierChanged',
        };
      }
      continue;
    }

    const window = group?.find(item => item.segment.buffId === buffId);
    if (isFinished) {
      if (group && window) {
        open.delete(window);
        if (group.length === 1) byInstance.delete(key);
        else group.splice(group.indexOf(window), 1);
        const finishReason = optionalString(data, 'reason');
        emit(
          window,
          closeBuffWindow(
            window.segment,
            entry,
            entry.event === 'BuffReleased'
              ? 'released'
              : finishReason === 'lifetime' ||
                  finishReason === 'ignite' ||
                  finishReason === 'early' ||
                  finishReason === 'dispelled' ||
                  finishReason === 'absorbed' ||
                  finishReason === 'other'
                ? finishReason
                : 'other',
          ),
        );
      }
      continue;
    }
    const iconId = optionalString(data, 'icon');
    const hasIcon = data.visible !== false && iconId !== undefined;
    const child = hasIcon && entry.event === 'BuffPresentationStarted';
    const show = view !== 'icons' && (child || isVisibleBuff(data));
    const icon = view !== 'timeline' && (hasIcon || data.visible === true);
    const parentWindows = facts.parentWindows.get(key);
    if (!show && !icon && !parentWindows) continue;
    const ownModifierFact = simpleModifierFact(data);
    const frameKey = ownModifierFact === undefined ? sourceFrameKey(entry) : undefined;
    const inheritedFact = frameKey === undefined ? undefined : facts.modifiers.get(frameKey);
    const modifierFact = ownModifierFact ?? inheritedFact?.fact;
    let modifierSource: string | undefined;
    // 真正创建出的子 Buff 与父 Buff 的实例号不同。只有摘要来自明确的产生者时才跟随其更新，
    // 同帧同来源的旧回退本身不构成父子关系，也不能把相同数值的其他实例误连起来。
    if (inheritedFact && entry.producedBy?.kind === 'buff') {
      const sourceKey = buffOwnerInstanceKey(entry.producedBy.ownerId, entry.producedBy.instanceId);
      if (inheritedFact.sourceInstances.has(sourceKey)) modifierSource = sourceKey;
    }
    if (window !== undefined) {
      emit(window, {
        ...window.segment,
        endFrame: entry.frame,
        endSequence: entry.sequence,
        endReason: 'reapplied',
      });
    }
    const enhanceCount = requireNumber(entry, 'layers');
    const displayCount = optionalNumber(data, 'displayCount');
    const maxStackCount = optionalNumber(data, 'maxStackCount');
    const durationSource = optionalString(data, 'iconDurationSourceTargetId');
    const sourceActionId = optionalString(data, 'sourceActionId');
    const segment: SegmentDraft = {
      targetId: entry.targetId,
      buffId,
      instanceId,
      startFrame: entry.frame,
      startSequence: entry.sequence,
      endFrame,
      startReason:
        entry.event === 'BuffPresentationStarted'
          ? 'presentationStarted'
          : window
            ? 'reapplied'
            : 'applied',
      endReason: 'simulationEnd',
      enabled: requireBoolean(entry, 'enabled'),
      enhanceCount,
      layers: displayCount ?? enhanceCount,
      placement: presentationPlacement(sourceActionId),
    };
    if (entry.buffAttributeEffects) segment.attributeEffects = entry.buffAttributeEffects;
    if (entry.buffDamageEffects) segment.damageEffects = entry.buffDamageEffects;
    if (entry.sourceId !== undefined) segment.sourceId = entry.sourceId;
    if (sourceActionId !== undefined) segment.sourceActionId = sourceActionId;
    if (iconId !== undefined) segment.icon = iconId;
    if (durationSource !== undefined)
      segment.durationEndFrame = facts.iconEnds.get(durationSource) ?? endFrame;
    if (maxStackCount !== undefined) segment.maxStackCount = maxStackCount;
    if (displayCount !== undefined) segment.displayCount = displayCount;
    if (modifierFact) Object.assign(segment, modifierFact);
    for (const field of [
      'stackingType',
      'parentBuffId',
      'iconStyleInSquad',
      'abnormalColorType',
    ] as const) {
      const value = optionalString(data, field);
      if (value !== undefined) segment[field] = value;
    }
    for (const field of [
      'hasFiniteLifetime',
      'showInHeadBarCommon',
      'showInHeadBarAttached',
      'showInSquadIcon',
    ] as const) {
      const value = data[field];
      if (typeof value === 'boolean') segment[field] = value;
    }
    const current = { visible: show, icon, parentWindows, modifierSource, segment };
    if (window) Object.assign(window, current);
    else {
      open.add(current);
      if (group) group.push(current);
      else byInstance.set(key, [current]);
    }
  }
  for (const window of open) emit(window, window.segment);
  for (const windows of facts.parentWindows.values()) windows.sort(byStart);
  if (view !== 'icons') {
    visible.sort(byStart);
    visible.push(...projectCountShieldTimeline(entries, endFrame));
  }
  return { visible: inheritParentEffects(visible, facts), icons: icons.sort(byStart) };
}

function optionalNumber(
  data: Readonly<Record<string, CombatReceiptValue>>,
  key: string,
): number | undefined {
  const value = data[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 数值历史保持独立，只把同一组生效实例的连续数值段作为整体占位。 */
export function groupBuffTimelineRuns<T extends BuffTimelineSegment>(
  segments: readonly T[],
): readonly T[][] {
  const ordered = [...segments].sort((a, b) => a.startFrame - b.startFrame);
  function membersOf(segment: T) {
    return 'members' in segment ? (segment as T & DisplayBuffTimelineSegment).members : [segment];
  }
  if (
    !ordered.some(segment =>
      membersOf(segment).some(member => member.startReason === 'modifierChanged'),
    )
  )
    return ordered.map(segment => [segment]);
  const runs: T[][] = [];
  const lastByIdentity = new Map<string, T[]>();
  const identity = (m: BuffTimelineSegment) =>
    [m.instanceId, m.layers, m.enhanceCount, m.enabled] as const;
  for (const segment of ordered) {
    const members = membersOf(segment);
    const signature = JSON.stringify([
      segment.targetId,
      segment.buffId,
      segment.layers,
      members.length === 1
        ? identity(members[0]!)
        : members.map(identity).sort((a, b) => a[0] - b[0]),
    ]);
    const previous = lastByIdentity.get(signature);
    const tail = previous?.at(-1);
    const changes = members.filter(member => member.startFrame === segment.startFrame);
    if (
      tail &&
      tail.endFrame === segment.startFrame &&
      changes.length > 0 &&
      changes.every(m => m.startReason === 'modifierChanged')
    )
      previous!.push(segment);
    else {
      const run = [segment];
      runs.push(run);
      lastByIdentity.set(signature, run);
    }
  }
  return runs;
}

/** 按整段连续寿命占位，数值区间不能各自抢占更靠上的空行。 */
export function layoutBuffTimelineSegments<T extends BuffTimelineSegment>(
  segments: readonly T[],
): readonly (T & PositionedBuffTimelineSegment)[] {
  const laneEnds: number[] = [];
  const positioned = new Map<T, T & PositionedBuffTimelineSegment>();
  for (const run of groupBuffTimelineRuns(segments)) {
    const lane = reserveTimelineLane(laneEnds, run[0]!.startFrame, run.at(-1)!.endFrame);
    run.forEach(segment => positioned.set(segment, { ...segment, lane }));
  }
  return segments.map(segment => positioned.get(segment)!);
}
