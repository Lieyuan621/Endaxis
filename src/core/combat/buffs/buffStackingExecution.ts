import { ActionBlackboard } from '../actions/actionBlackboard';
import type { BuffStackingState } from '../state/instanceState';
import type {
  CombatBuff,
  CombatBuffContainer,
  CombatBuffAddOptions,
  CombatBuffDefinition,
  BuffStackingType,
} from './combatBuffs';
import { resolveBuffCount, resolveBuffDuration } from './buffNumbers';

const BUFF_PRIORITY_EPSILON = 0.00001;

function canEnhance(state: BuffStackingState): boolean {
  return state.maxStackCount <= 0 || state.currentStackCount < state.maxStackCount;
}

export function isEnhancement(type: BuffStackingType): boolean {
  return (
    type === 'enhance' ||
    type === 'enhanceAndRefresh' ||
    type === 'enhanceAndOverwriteDuration' ||
    type === 'timedGrowingEnhance'
  );
}

/** BeforeEnhance 可以同步改变层数，因此上限判定必须在它返回后执行。 */
export function applyBuffEnhancement(
  state: BuffStackingState,
  host: {
    before(): void;
    enhance(): void;
    resetPeriod?(): void;
    after(): void;
  },
): void {
  const previousCount = state.currentStackCount;
  host.before();
  if (canEnhance(state)) {
    state.currentStackCount++;
    host.enhance();
  }
  if (
    previousCount < state.maxStackCount &&
    state.maxStackCount > 0 &&
    state.currentStackCount >= state.maxStackCount
  )
    host.resetPeriod?.();
  host.after();
}

function compareBuffPriority<Key extends string>(
  left: CombatBuff<Key>,
  right: CombatBuff<Key>,
): number {
  const priority = compareDescending(left.priority, right.priority);
  if (priority !== 0) return priority;

  const duration = compareDurationDescending(left.remainingDuration, right.remainingDuration);
  return duration !== 0 ? duration : left.instanceId - right.instanceId;
}

function compareDurationDescending(left: number | null, right: number | null): number {
  if (left === null) return right === null ? 0 : -1;
  if (right === null) return 1;
  return compareDescending(left, right);
}

function compareDescending(left: number, right: number): number {
  if (Math.abs(left - right) <= BUFF_PRIORITY_EPSILON) return 0;
  return left > right ? -1 : 1;
}

interface StackingMember {
  readonly isFinished: boolean;
  readonly enhanceCount: number;
  enable(): void;
  disable(): void;
}

/** 排序后持有本批对象。同步启停可能回收另一成员，每次启停前都要重新检查。 */
export function refreshBuffStackingPriority<T extends StackingMember>(
  members: Iterable<T>,
  enabledLimit: number,
  compare: (a: T, b: T) => number,
): void {
  let enabledCount = 0;
  for (const member of [...members].sort(compare)) {
    if (member.isFinished) continue;
    if (enabledCount++ < enabledLimit) member.enable();
    else member.disable();
  }
}

export function countBuffStacks(
  members: Iterable<Pick<StackingMember, 'isFinished' | 'enhanceCount'>>,
  unit: 'instances' | 'layers',
): number {
  let count = 0;
  for (const member of members)
    if (!member.isFinished) count += unit === 'instances' ? 1 : member.enhanceCount;
  return count;
}

function incomingBlackboard<Key extends string>(
  definition: CombatBuffDefinition<Key>,
  options?: CombatBuffAddOptions,
) {
  const blackboard = new ActionBlackboard(definition.blackboard);
  blackboard.assign(options?.blackboardValues);
  return blackboard;
}

/** 叠层组有独立于容器的登记时点。切面只保存编号，恢复按原顺序绑定，不重放启停。 */
export class BuffStackingGroup<Key extends string> {
  readonly #members = new Map<number, CombatBuff<Key>>();

  constructor(
    private readonly owner: CombatBuffContainer<Key>,
    private readonly key: string,
    readonly runtimeState: BuffStackingState,
  ) {}

  bindRestored(buff: CombatBuff<Key>): void {
    if (
      this.runtimeState.members[this.#members.size] !== buff.instanceId ||
      this.#members.has(buff.instanceId)
    )
      throw new Error(`invalid restored member ${buff.instanceId} in stacking group '${this.key}'`);
    this.#members.set(buff.instanceId, buff);
    buff.attachStackingGroup(this);
  }

  removeRecycled(buff: CombatBuff<Key>): void {
    if (!this.#members.delete(buff.instanceId)) return;
    const index = this.runtimeState.members.indexOf(buff.instanceId);
    if (index >= 0) this.runtimeState.members.splice(index, 1);
  }

  refreshAfterFinish(): void {
    const state = this.runtimeState;
    state.currentStackCount = countBuffStacks(this.#members.values(), 'instances');
    if (state.stackingType === 'highPriority' || state.stackingType === 'highPriorityWithMaxStack')
      this.#refreshPriority();
  }

  refreshAfterEnhanceDecrease(): void {
    this.runtimeState.currentStackCount = countBuffStacks(this.#members.values(), 'layers');
  }

  #refreshPriority(): void {
    const { stackingType, maxStackCount } = this.runtimeState;
    refreshBuffStackingPriority(
      this.#members.values(),
      stackingType === 'highPriority' ? 1 : maxStackCount,
      compareBuffPriority,
    );
  }

  canTimedGrow(buff: CombatBuff<Key>): boolean {
    return (
      this.runtimeState.stackingType === 'timedGrowingEnhance' &&
      this.#members.has(buff.instanceId) &&
      !buff.isFinished &&
      canEnhance(this.runtimeState)
    );
  }

  growTimed(buff: CombatBuff<Key>): boolean {
    if (!this.canTimedGrow(buff)) return false;
    this.runtimeState.currentStackCount++;
    buff.enhance(buff.sourceId, { producedBy: { kind: 'buff', ...buff.reference } });
    return true;
  }

  stack(
    definition: CombatBuffDefinition<Key>,
    sourceId: string,
    options?: CombatBuffAddOptions,
  ): CombatBuff<Key> | null {
    const state = this.runtimeState;
    const type = state.stackingType;
    if (definition.stackingType !== type)
      throw new Error(
        `buff stacking key '${this.key}' changed type from '${type}' to '${definition.stackingType}'`,
      );
    switch (type) {
      case 'stack':
      case 'highPriority':
      case 'highPriorityWithMaxStack':
      case 'unlimited':
        return this.#allocate(definition, sourceId, options);
      case 'unique':
        return this.#firstActive() ? null : this.#allocate(definition, sourceId, options);
      case 'modify':
      case 'refresh':
      case 'extend':
      case 'overwriteDuration':
      case 'enhance':
      case 'enhanceAndRefresh':
      case 'enhanceAndOverwriteDuration':
      case 'timedGrowingEnhance': {
        const existing = this.#firstActive();
        if (!existing) return this.#allocate(definition, sourceId, options);
        if (type === 'modify') existing.modify(options);
        else if (isEnhancement(type)) this.#enhance(existing, definition, sourceId, options);
        else {
          // 更新寿命只借用本次输入，不修改已有实例的黑板。
          const duration = resolveBuffDuration(definition, incomingBlackboard(definition, options));
          if (type === 'refresh') existing.refreshDuration(duration);
          else if (type === 'extend') existing.extendDuration(duration);
          else existing.overwriteDuration(duration);
        }
        return existing;
      }
      default:
        throw new Error(`buff stacking type '${type}' is not implemented`);
    }
  }

  #firstActive() {
    for (const buff of this.#members.values()) if (!buff.isFinished) return buff;
  }

  #enhance(
    existing: CombatBuff<Key>,
    definition: CombatBuffDefinition<Key>,
    sourceId: string,
    options?: CombatBuffAddOptions,
  ): void {
    const { stackingType: type } = definition;
    // 求值失败不能留下增强事件，达到上限后仍要执行时长及 after 逻辑。
    const duration =
      type === 'enhanceAndRefresh' || type === 'enhanceAndOverwriteDuration'
        ? resolveBuffDuration(definition, incomingBlackboard(definition, options))
        : null;
    applyBuffEnhancement(this.runtimeState, {
      before: () => existing.executeBeforeEnhance(sourceId),
      enhance: () => existing.enhance(sourceId, options),
      resetPeriod:
        type === 'timedGrowingEnhance' ? () => existing.resetTimedGrowthPeriod() : undefined,
      after: () => {
        if (type === 'enhanceAndRefresh') existing.refreshDuration(duration);
        else if (type === 'enhanceAndOverwriteDuration') existing.overwriteDuration(duration);
        existing.executeAfterEnhance(sourceId, options?.skillCastInfo ?? null);
      },
    });
  }

  #allocate(
    definition: CombatBuffDefinition<Key>,
    sourceId: string,
    options?: CombatBuffAddOptions,
  ): CombatBuff<Key> {
    const state = this.runtimeState;
    const type = state.stackingType;
    const enhanced = isEnhancement(type);
    const limited =
      (type === 'stack' || type === 'highPriorityWithMaxStack') && state.currentStackCount === 0;
    const limit =
      enhanced || limited
        ? resolveBuffCount(
            definition.id,
            'max stack count',
            definition.maxStackCount,
            incomingBlackboard(definition, options),
          )
        : 0;
    const buff = this.owner.allocateBuff(definition, sourceId, options);
    buff.attachStackingGroup(this);
    const publish = () => {
      this.#members.set(buff.instanceId, buff);
      state.members.push(buff.instanceId);
    };
    if (limited) state.maxStackCount = limit;
    if (type === 'stack') {
      if (state.maxStackCount > 0 && state.currentStackCount >= state.maxStackCount)
        [...this.#members.values()]
          .filter(member => !member.isFinished)
          .sort(compareBuffPriority)
          .at(-1)
          ?.finish('other', null);
      publish();
      state.currentStackCount = countBuffStacks(this.#members.values(), 'instances');
      buff.enable();
    } else if (type === 'highPriority' || type === 'highPriorityWithMaxStack') {
      publish();
      state.currentStackCount++;
      this.#refreshPriority();
    } else {
      buff.enable();
      publish();
      if (enhanced) {
        state.currentStackCount = 1;
        state.maxStackCount = limit;
        if (type !== 'timedGrowingEnhance')
          buff.executeAfterEnhance(sourceId, options?.skillCastInfo ?? null);
      }
    }
    return buff;
  }
}
