import type { ActionGraphReference } from '../../../../../packages/game-data-contract/src/actionGraph.ts';
import type {
  NativeActionBodySourceMap,
  NativeActionNodeSource,
  NativeSequenceSource,
} from '../../source/controlFlow.ts';

export type CompiledActionSequenceProgram = ActionGraphReference;

export interface CompiledActionNodeProgram<TStep, TState> {
  readonly steps: readonly TStep[];
  /** 叶子可更新后续兄弟节点使用的编译期上下文，例如已保存的目标组。 */
  readonly state: TState;
}

type ActionKind<TLeaf> = keyof NativeActionBodySourceMap<TLeaf>;
type ActionOf<TLeaf, K extends ActionKind<TLeaf>> = NativeActionNodeSource<TLeaf> & {
  readonly body: NativeActionBodySourceMap<TLeaf>[K];
};
type ControlCompiler<TLeaf, TStep, TState, K extends ActionKind<TLeaf>> = (
  node: ActionOf<TLeaf, K>,
  state: TState,
) => CompiledActionNodeProgram<TStep, TState> | null;

function isAction<TLeaf, K extends ActionKind<TLeaf>>(
  node: NativeActionNodeSource<TLeaf>,
  kind: K,
): node is ActionOf<TLeaf, K> {
  return node.body.kind === kind;
}

export interface CompileActionSequenceProgramOptions<TLeaf, TCondition, TStep, TState> {
  /** 所有分支写入调用方所属资源的同一个图构建器。 */
  readonly sequence: (actions: readonly TStep[]) => ActionGraphReference;
  readonly initialState: () => TState;
  /** 先投影回调，再决定持有动作是否仍有效；不默认回调发生，也不泄漏其局部编译状态。 */
  readonly compileActionWithCallback?: (
    node: ActionOf<TLeaf, 'actionWithCallback'>,
    state: TState,
  ) => CompiledActionNodeProgram<TStep, TState>;
  readonly compileCondition: (
    node: NativeActionNodeSource<TLeaf>,
    state: TState,
  ) => TCondition | null;
  /** 返回值被 Switch/资格判断等外层消费；统一禁止删除决定该结果的尾守卫。 */
  readonly resultIsConsumed?: boolean;
  /** 纯查询的输出和编译期事实都无人读取时，可推迟到确认有有效后继再编译。 */
  readonly canDiscardUnusedLeaf?: (node: NativeActionNodeSource<TLeaf>) => boolean;
  /** 分支已无有效行为时，证明条件没有仍需保留的副作用。 */
  readonly canDiscardCondition?: (node: NativeActionNodeSource<TLeaf>) => boolean;
  readonly createConditionCheckStep: (condition: TCondition) => TStep;
  readonly createInvertNextResultStep: () => TStep;
  readonly createAnyConditionStep: (conditions: readonly ActionGraphReference[]) => TStep;
  readonly createIfElseStep: (input: {
    readonly condition: ActionGraphReference;
    readonly whenTrue: ActionGraphReference;
    readonly whenFalse: ActionGraphReference;
    readonly alwaysNext: boolean;
  }) => TStep;
  readonly compileLeaf: (
    node: NativeActionNodeSource<TLeaf>,
    state: TState,
  ) => CompiledActionNodeProgram<TStep, TState>;
  /** 时间轴控制只接收当前原生动作，不能消费或合并相邻动作。 */
  readonly compileTimelineControl?: (
    node: NativeActionNodeSource<TLeaf>,
    state: TState,
  ) => CompiledActionNodeProgram<TStep, TState> | null;
  /** 条件成立/失败可为对应分支增加编译期事实；分支写入仍不会反向污染外层。 */
  readonly refineIfElseBranch?: (
    node: ActionOf<TLeaf, 'ifElse'>,
    state: TState,
    branch: 'whenTrue' | 'whenFalse',
  ) => CompileActionSequenceProgramOptions<TLeaf, TCondition, TStep, TState> | undefined;
  /** 保留原生逐目标调用及子序列结果隔离；不展开为外层兄弟动作。 */
  readonly compileForEach?: ControlCompiler<TLeaf, TStep, TState, 'forEach'>;
  /** 物理查询只有在宿主证明其全部输出不可见时才可省略；否则必须保持严格阻断。 */
  readonly compilePhysicsCast?: ControlCompiler<TLeaf, TStep, TState, 'physicsCast'>;
  /** 保留一个 Channeling 调用及其 tick 子序列，次数由原生计时规则决定。 */
  readonly compileChanneling?: ControlCompiler<TLeaf, TStep, TState, 'channeling'>;
  /** 宿主须证明执行一次的状态寿命及子序列生命周期可表示；未接入的调用方保持阻断。 */
  readonly compileOnce?: ControlCompiler<TLeaf, TStep, TState, 'once'>;
  /** 领域可在宿主调度区间内保留旧版 TickIntervalAction 的原生周期语义。 */
  readonly compileTickInterval?: ControlCompiler<TLeaf, TStep, TState, 'tickInterval'>;
  /** 保留 TickIntervalActionV2 的执行模式和每次调用的子序列。 */
  readonly compileTickIntervalV2?: ControlCompiler<TLeaf, TStep, TState, 'tickIntervalV2'>;
  /** 多分支保留有序标签、独立实例和返回值；由公共领域投影决定正式表示。 */
  readonly compileSwitch?: ControlCompiler<TLeaf, TStep, TState, 'switch'>;
  /** 领域证明条件与子动作均不进入其可见模型时，允许省略整个原生动态开关。 */
  readonly canOmitTogglable?: (node: ActionOf<TLeaf, 'togglable'>) => boolean;
  readonly rootFilterError: string;
  readonly unsupportedNodeError: (node: NativeActionNodeSource<TLeaf>) => string;
}

/**
 * 原生 SequenceAction 的公共控制流投影。
 *
 * 条件叶子保留独立调用；NotNextCheckAction 反转下一个动作的返回值；IfElse 的两个分支
 * 各自从新的局部编译上下文开始。领域适配器只负责条件和动作叶子的语义。
 */
export function compileActionSequenceProgram<TLeaf, TCondition, TStep, TState>(
  source: NativeSequenceSource<TLeaf>,
  options: CompileActionSequenceProgramOptions<TLeaf, TCondition, TStep, TState>,
): ActionGraphReference {
  return options.sequence(
    compileActionSequenceProgramFromState(source, options, options.initialState()),
  );
}

/** 嵌套控制流继承父序列在分支入口已经建立的编译期事实，但分支写入仍不反向污染父级。 */
function compileActionSequenceProgramFromState<TLeaf, TCondition, TStep, TState>(
  source: NativeSequenceSource<TLeaf>,
  options: CompileActionSequenceProgramOptions<TLeaf, TCondition, TStep, TState>,
  state: TState,
): TStep[] {
  const steps = compileActionNodePrograms(
    source.actions.filter(node => node.metadata.enabled),
    options,
    state,
  );
  // 根守卫是纯准入条件；先看末端是否还有行为，不能让空子树要求额外运行模型。
  // 若外层消费返回值，即使没有副作用也必须保留此支持边界。
  if (
    (source.onlyExecuteWhenSourceIsMainCharacter || source.onlyExecuteWhenSourceIsGuard) &&
    (steps.length > 0 || options.resultIsConsumed)
  ) {
    throw new Error(options.rootFilterError);
  }
  return steps;
}

/** 只向子序列递归。同层动作按原顺序传递状态，避免为每个动作复制或试编整个后缀。 */
export function compileActionNodePrograms<TLeaf, TCondition, TStep, TState>(
  nodes: readonly NativeActionNodeSource<TLeaf>[],
  options: CompileActionSequenceProgramOptions<TLeaf, TCondition, TStep, TState>,
  state: TState,
): TStep[] {
  const steps: TStep[] = [];
  const pending: { node: NativeActionNodeSource<TLeaf>; state: TState }[] = [];
  for (const node of nodes) {
    let compiled = options.compileTimelineControl?.(node, state);
    if (compiled == null) {
      if (
        !options.resultIsConsumed &&
        node.body.kind === 'leaf' &&
        (options.canDiscardCondition?.(node) || options.canDiscardUnusedLeaf?.(node))
      ) {
        pending.push({ node, state });
        continue;
      }
      compiled = compileNode(node, options, state);
      if (node.body.kind === 'negateNextResult' && !options.resultIsConsumed) {
        options = { ...options, resultIsConsumed: true };
      }
    }
    state = compiled.state;
    if (compiled.steps.length === 0) continue;
    // 后继确实会执行，前面的检查仍能短路它。空后缀的纯检查则无需运行时支持。
    for (const guard of pending) {
      for (const step of compileNode(guard.node, options, guard.state).steps) steps.push(step);
    }
    pending.length = 0;
    for (const step of compiled.steps) steps.push(step);
  }
  return steps;
}

function compileNode<TLeaf, TCondition, TStep, TState>(
  node: NativeActionNodeSource<TLeaf>,
  options: CompileActionSequenceProgramOptions<TLeaf, TCondition, TStep, TState>,
  state: TState,
): CompiledActionNodeProgram<TStep, TState> {
  if (node.body.kind === 'anyCondition') {
    // 原生创建时跳过没有启用动作的序列，全部为空时 OR 返回 false。
    const conditions = node.body.conditions
      .filter(sequence => sequence.actions.some(action => action.metadata.enabled))
      .map(sequence =>
        options.sequence(
          compileActionSequenceProgramFromState(
            sequence,
            { ...options, resultIsConsumed: true },
            state,
          ),
        ),
      );
    return { steps: [options.createAnyConditionStep(conditions)], state };
  }
  if (node.body.kind === 'negateNextResult') {
    return { steps: [options.createInvertNextResultStep()], state };
  }
  if (isAction(node, 'ifElse')) return compileBranch(node, options, state);
  const condition = options.compileCondition(node, state);
  if (condition !== null) return { steps: [options.createConditionCheckStep(condition)], state };
  if (node.body.kind === 'leaf') return options.compileLeaf(node, state);

  let result: CompiledActionNodeProgram<TStep, TState> | null | undefined;
  if (isAction(node, 'forEach')) result = options.compileForEach?.(node, state);
  else if (isAction(node, 'physicsCast')) result = options.compilePhysicsCast?.(node, state);
  else if (isAction(node, 'channeling')) result = options.compileChanneling?.(node, state);
  else if (isAction(node, 'once')) result = options.compileOnce?.(node, state);
  else if (isAction(node, 'tickInterval')) result = options.compileTickInterval?.(node, state);
  else if (isAction(node, 'tickIntervalV2')) result = options.compileTickIntervalV2?.(node, state);
  else if (isAction(node, 'switch')) result = options.compileSwitch?.(node, state);
  else if (isAction(node, 'actionWithCallback'))
    result = options.compileActionWithCallback?.(node, state);
  else if (isAction(node, 'togglable') && options.canOmitTogglable?.(node))
    return { steps: [], state };
  if (result == null) throw new Error(options.unsupportedNodeError(node));
  return result;
}

function compileBranch<TLeaf, TCondition, TStep, TState>(
  node: ActionOf<TLeaf, 'ifElse'>,
  options: CompileActionSequenceProgramOptions<TLeaf, TCondition, TStep, TState>,
  state: TState,
): CompiledActionNodeProgram<TStep, TState> {
  const body = node.body;
  const canOmitEmpty =
    !options.resultIsConsumed &&
    body.alwaysNext &&
    body.condition.actions.every(
      child => !child.metadata.enabled || options.canDiscardCondition?.(child),
    );
  if (
    canOmitEmpty &&
    body.whenTrue.actions.every(child => !child.metadata.enabled) &&
    body.whenFalse.actions.every(child => !child.metadata.enabled)
  )
    return { steps: [], state };

  // 原生恒真分支的返回值也可能被外层取反。
  const check = options.compileCondition(node, state);
  if (check !== null) return { steps: [options.createConditionCheckStep(check)], state };

  const project = (branch: 'whenTrue' | 'whenFalse') => {
    const refined = options.refineIfElseBranch?.(node, state, branch);
    return compileActionSequenceProgramFromState(
      body[branch],
      // alwaysNext 覆盖正文返回值，外层消费的是 IfElse 的结果。
      { ...(refined ?? options), resultIsConsumed: !body.alwaysNext },
      refined ? refined.initialState() : state,
    );
  };
  const whenTrue = project('whenTrue');
  const whenFalse = project('whenFalse');
  if (canOmitEmpty && whenTrue.length === 0 && whenFalse.length === 0) return { steps: [], state };

  const condition = compileActionSequenceProgramFromState(
    body.condition,
    { ...options, resultIsConsumed: true },
    state,
  );
  const step = options.createIfElseStep({
    condition: options.sequence(condition),
    whenTrue: options.sequence(whenTrue),
    whenFalse: options.sequence(whenFalse),
    alwaysNext: body.alwaysNext,
  });
  return { steps: [step], state };
}
