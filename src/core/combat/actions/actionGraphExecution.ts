import type {
  ResolvedCombatStepForKind,
  ResolvedCombatStepParameters,
} from '../../compiler/combatProgram';
import type {
  CompiledCondition,
  CompiledGraphStepForKind,
  CompiledTargetQuery,
  CompiledValueInput,
} from '../../compiler/compiledGraphData';
import { conditionInputExpression, conditionInvokesAction } from '../../compiler/compiledGraphData';
import type { BuffReference } from '../state/foundationState';
import type { ExecutionTracePhase } from './actionExecutionTrace';
import { endChanneling, tickChanneling } from './channelingActionExecution';
import type { ActionGraphReference } from '../../../../packages/game-data-contract/src/actionGraph';
import type {
  CompiledActionGraph,
  CompiledGraphOperation,
} from '../../compiler/compileActionGraph';
import type { RuntimeTargetGroup, RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import { includesRuntimeTarget, sameRuntimeTarget } from '../abilities/runtimeTargetContext';
import { deriveAnonymousDamageStepKey } from '../timeline/deriveHitId';
import type { EventResponseExecution } from './combatActionEventListener';
import { CombatActionTagQueryListener } from './combatActionEventListener';
import {
  COMBAT_STEP_STATE,
  STEP_RESULT_MODE,
  type AuraInfluenceState,
  type CombatEventListenerState,
  type SequenceExecutionState,
  createActionStepState,
  createChannelingActionState,
  createRepeatedActionState,
  createTimelineJumpState,
  type ActionGraphExecutionState,
  type ActionGraphNodeData,
  type ActionGraphNodeState,
  STATELESS_ACTION_DATA,
} from '../state/actionState';
import { advanceActionStep, type ActionPhase } from './actionSequenceExecution';
import type { CombatStep, ActionResetReason } from './combatStep';
import {
  executeRepeatedAction,
  finishRepeatedAction,
  resetRepeatedAction,
  tickRepeatedAction,
} from './repeatedActionExecution';
import { executeTimelineJump, resetTimelineJump, tickTimelineJump } from './sequenceControl';

export interface ActionGraphExecutionHost {
  readonly channelingCountTarget?: (target: RuntimeTargetRef) => RuntimeTargetRef;
  observeOwnerTags?(changed: () => void): () => void;
  ownerTagsMatch?(parameters: CompiledGraphStepForKind<'listenForTagQuery'>['parameters']): boolean;
  /** 只观察已经取得的结果，不参与求值或执行策略。 */
  readonly observeCondition?: (input: CompiledCondition, result: boolean) => void;
  readonly comboQte?: {
    register(earlySeconds: number, activeSeconds: number): number;
    bind(registration: number, triggered: () => void): void;
    end(registration: number): void;
  };
  readonly frame?: () => number;
  readonly inputTarget?: RuntimeTargetRef;
  selectTargets?(
    selection: CompiledTargetQuery,
    input: RuntimeTargetRef | null,
  ): RuntimeTargetGroup;
  readonly requestTimelineJump: ((frame: number) => void) | undefined;
  readonly executionPolicy: SequenceExecutionState;
  readonly trace?: <T>(
    program: CompiledActionGraph,
    nodeId: string,
    invocation: string,
    phase: ExecutionTracePhase,
    execute: () => T,
  ) => T;
  listener(
    responses: CompiledGraphStepForKind<'listenForCombatEvents'>['parameters']['responses'],
    state: CombatEventListenerState<ActionGraphExecutionState>,
    create: (
      reference: ActionGraphReference,
      index: number,
      host: ActionGraphExecutionHost,
      saved?: ActionGraphExecutionState,
    ) => EventResponseExecution<ActionGraphExecutionState>,
  ): { execute(): void; end(): void; reset(): void };
  targets(
    parameters: ResolvedCombatStepForKind<'forEachContextTarget'>['parameters'],
  ): RuntimeTargetGroup;
  withTarget(target: RuntimeTargetRef, asInput?: boolean): ActionGraphExecutionHost;
  withSavedInput(target: RuntimeTargetRef | null): ActionGraphExecutionHost;
  aura?(parameters: ResolvedCombatStepParameters['aura']): {
    activeChanged?(active: boolean): void;
    targets(opening: boolean): readonly RuntimeTargetRef[];
    apply(target: RuntimeTargetRef): BuffReference[];
    finish(references: readonly BuffReference[]): void;
  };
  bindOperation(action: CompiledGraphOperation): CombatStep;
  canExecute(): boolean;
  evaluate(condition: CompiledCondition): boolean;
  value(operand: CompiledValueInput): number;
}

interface GraphNodeBinding extends Pick<CombatStep, 'tryExecute' | 'reset' | 'tick' | 'end'> {
  readonly executionData: ActionGraphNodeData;
  /** 内部动作在父序列里按原顺序枚举，不创造额外生命周期门禁。 */
  inline?(create: boolean): ActionGraphExecution | undefined;
  /** 自动提取的中间段不增加包装动作，只保存可恢复的子执行状态。 */
  readonly inlineOnly?: boolean;
}

interface MacroScope {
  readonly identities?: Readonly<Record<string, string>>;
  readonly substitute?: <T>(value: T) => T;
}

/** 宏参数只代入操作数，黑板仍在消费点读取。没有引用参数的分支沿用原定义。 */
function bindMacroParameters(args: Readonly<Record<string, CompiledValueInput>>) {
  const memo = new WeakMap<object, unknown>();
  const substitute = <T>(value: T): T => {
    if (!value || typeof value !== 'object') return value;
    // 独立资源及其编译入口属于另一个参数作用域，不替换内部节点。
    if ('actionGraph' in value || ('graph' in value && 'entry' in value && 'callSite' in value))
      return value;
    const cached = memo.get(value);
    if (cached !== undefined) return cached as T;
    if (Array.isArray(value)) {
      const items = value.map(item => substitute(item));
      const result = items.some((item, index) => item !== value[index]) ? items : value;
      memo.set(value, result);
      return result as T;
    }
    const record = value as Record<string, unknown>;
    if (record.kind === 'parameter') {
      const name = record.parameter;
      if (typeof name !== 'string' || !Object.hasOwn(args, name))
        throw new Error(`macro parameter '${String(name)}' has no argument at this call site`);
      return args[name] as T;
    }
    const entries = Object.entries(record).map(([key, item]) => [key, substitute(item)] as const);
    const result = entries.some(([key, item]) => item !== record[key])
      ? Object.fromEntries(entries)
      : value;
    memo.set(value, result);
    return result as T;
  };
  return substitute;
}

/** 图程序保持共享，子调用按执行、重置或恢复的需要绑定。 */
export class ActionGraphExecution {
  readonly runtimeState: ActionGraphExecutionState;
  // 程序按 ID 索引，实例只绑定沿 next 到达的前缀。运行和恢复使用同一顺序。
  readonly #bindings: GraphNodeBinding[] = [];
  #next: string | null;
  #evaluations?: Map<string, ActionGraphExecution>;

  constructor(
    readonly program: CompiledActionGraph,
    entry: string | null,
    invocation: string,
    readonly host: ActionGraphExecutionHost,
    state?: ActionGraphExecutionState,
    callSite: string = invocation,
    readonly macro?: MacroScope,
  ) {
    this.#next = entry;
    if (!invocation) throw new Error('graph execution requires a call-site identity');
    if (entry !== null && !program.nodes.has(entry))
      throw new Error(`missing graph entry: ${entry}`);
    if (
      state &&
      (state.revision !== program.revision ||
        state.entry !== entry ||
        state.invocation !== invocation ||
        state.callSite !== callSite)
    )
      throw new Error('graph checkpoint does not match program or call site');
    this.runtimeState = state ?? {
      revision: program.revision,
      entry,
      invocation,
      callSite,
      closed: false,
      nodes: [],
    };
    if (state) {
      let id = entry;
      for (const node of state.nodes) {
        if (id !== node.id) throw new Error(`checkpoint sequence is out of order: ${node.id}`);
        if (!Object.hasOwn(COMBAT_STEP_STATE, node.state))
          throw new Error(`invalid checkpoint node lifecycle: ${id}`);
        id = program.nodes.get(id)!.next;
      }
      for (const node of state.nodes) this.#bind(node.id, node);
    }
  }

  createRuntimeInstance(): ActionGraphExecution {
    return new ActionGraphExecution(
      this.program,
      this.runtimeState.entry,
      this.runtimeState.invocation,
      this.host,
      undefined,
      this.runtimeState.callSite,
      this.macro,
    );
  }

  #child(
    id: string,
    port: number,
    entry: string | null,
    state?: ActionGraphExecutionState,
    host: ActionGraphExecutionHost = this.host,
    dynamicId?: number,
    program = this.program,
    macro = this.macro,
  ): ActionGraphExecution {
    const path = `${encodeURIComponent(this.#identity(id))}:${port}`;
    return new ActionGraphExecution(
      program,
      entry,
      `${this.runtimeState.invocation}/${path}${dynamicId === undefined ? '' : `@${dynamicId}`}`,
      host,
      state,
      `${this.runtimeState.callSite}/${path}`,
      program === this.program ? macro : undefined,
    );
  }

  /** 循环体只有一份动作状态。连续处理同一目标时复用绑定，切换目标或退出时换回对应宿主。 */
  #targetBody(id: string, entry: string | null, state: { body: ActionGraphExecutionState | null }) {
    let bound: ActionGraphExecution | undefined;
    let previous: RuntimeTargetRef | undefined;
    return (target?: RuntimeTargetRef) => {
      if (
        bound &&
        (previous === target || (previous && target && sameRuntimeTarget(previous, target)))
      )
        return bound;
      const host = target ? this.host.withTarget(target, true) : this.host;
      bound = this.#child(id, 0, entry, state.body ?? undefined, host);
      state.body = bound.runtimeState;
      previous = target;
      return bound;
    };
  }

  #identity(id: string): string {
    return this.macro?.identities?.[id] ?? id;
  }

  #evaluation(input: CompiledCondition, consumer: string, inputPath: string): ActionGraphExecution {
    const expression = conditionInputExpression(input);
    if (expression.kind !== 'checkActionResult' || input.kind !== 'conditionNode')
      throw new Error('checkActionResult requires a data node identity');
    const key = JSON.stringify([this.#identity(consumer), inputPath, input.nodeId]);
    let execution = this.#evaluations?.get(key);
    if (!execution) {
      const states = (this.runtimeState.evaluations ??= new Map());
      execution = this.#child(key, 0, expression.action.$sequence, states.get(key));
      states.set(key, execution.runtimeState);
      (this.#evaluations ??= new Map()).set(key, execution);
    }
    return execution;
  }

  #resetEvaluation(
    input: CompiledCondition,
    consumer: string,
    reason: ActionResetReason | undefined,
    inputPath = 'condition',
  ): void {
    if (!conditionInvokesAction(input)) return;
    const expression = conditionInputExpression(input);
    if (expression.kind === 'checkActionResult')
      this.#evaluation(input, consumer, inputPath).reset(reason);
    else if (expression.kind === 'all' || expression.kind === 'any')
      expression.conditions.forEach((condition, index) =>
        this.#resetEvaluation(condition, consumer, reason, `${inputPath}/${index}`),
      );
    else if (expression.kind === 'not')
      this.#resetEvaluation(expression.condition, consumer, reason, `${inputPath}/not`);
  }

  #evaluate(input: CompiledCondition, consumer: string, inputPath = 'condition'): boolean {
    const result = this.#evaluateInput(input, consumer, inputPath);
    this.host.observeCondition?.(input, result);
    return result;
  }

  #evaluateInput(input: CompiledCondition, consumer: string, inputPath: string): boolean {
    if (!conditionInvokesAction(input)) return this.host.evaluate(input);
    const expression = conditionInputExpression(input);
    if (expression.kind === 'checkActionResult')
      return this.#evaluation(input, consumer, inputPath).executeInstant();
    // 顺序求值且短路，不能先把所有输入替换为常量：输入可能会执行行为。
    if (expression.kind === 'all')
      return expression.conditions.every((condition, index) =>
        this.#evaluate(condition, consumer, `${inputPath}/${index}`),
      );
    if (expression.kind === 'any')
      return expression.conditions.some((condition, index) =>
        this.#evaluate(condition, consumer, `${inputPath}/${index}`),
      );
    if (expression.kind === 'not')
      return !this.#evaluate(expression.condition, consumer, `${inputPath}/not`);
    return this.host.evaluate(input);
  }

  #evaluateBranchCondition(
    input: CompiledCondition,
    consumer: string,
    inputPath = 'condition',
  ): boolean {
    if (conditionInvokesAction(input)) return this.#evaluate(input, consumer, inputPath);
    // 原生控制节点的条件是即时执行的动作。去掉单个纯判断的 checkCondition 包装后，
    // 仍在此消费一次执行门禁与 NotNext；转接序列已经处理过，不能再反转一次。
    const mode = this.host.executionPolicy.resultMode;
    const result = this.host.canExecute() && this.#evaluate(input, consumer);
    if (mode === STEP_RESULT_MODE.invertNextResult) {
      this.host.executionPolicy.resultMode = STEP_RESULT_MODE.normal;
      return !result;
    }
    return result;
  }

  /** 同一入口被多次引用时，各分支仍独立保存进度。恢复只绑定已有分支，不重新选择。 */
  #bindBranch(
    id: string,
    action: CompiledGraphStepForKind<'physicsCast' | 'ifElse' | 'conditional' | 'switch'>,
    saved?: ActionGraphNodeData,
  ): GraphNodeBinding {
    if (saved && saved.kind !== 'graphBranch') throw new Error(`expected branch state: ${id}`);
    const data = saved ?? {
      kind: 'graphBranch' as const,
      activeBranch: null,
      branches: new Map<number, ActionGraphExecutionState>(),
    };
    const count =
      action.kind === 'switch'
        ? action.options.length
        : action.kind === 'conditional' && action.whenFalse === undefined
          ? 1
          : 2;
    const probe =
      action.kind === 'physicsCast'
        ? this.host.bindOperation({ kind: 'physicsCast', parameters: action.parameters })
        : undefined;
    const children: ActionGraphExecution[] = [];
    const branch = (index: number) => {
      if (index < 0 || index >= count || !Number.isInteger(index))
        throw new Error(`invalid graph branch: ${id}/${index}`);
      if (children[index]) return children[index];
      const entry =
        action.kind === 'switch'
          ? action.options[index]!.sequence
          : action.kind === 'physicsCast'
            ? index === 0
              ? action.whenHit
              : action.whenMiss
            : index === 0
              ? action.whenTrue
              : action.whenFalse!;
      const child = this.#child(id, index, entry.$sequence, data.branches.get(index));
      children[index] = child;
      data.branches.set(index, child.runtimeState);
      return child;
    };
    for (const index of data.branches.keys()) branch(index);
    if (data.activeBranch !== null && !data.branches.has(data.activeBranch))
      throw new Error(`missing selected graph branch: ${id}`);

    return {
      executionData: data,
      tryExecute: () => {
        if (action.kind === 'physicsCast') {
          data.activeBranch = probe!.tryExecute() ? 0 : 1;
          branch(data.activeBranch).tryExecute();
          // 物理查询不传播命中判定或回调的返回值。
          return true;
        }
        if (action.kind === 'switch') {
          data.activeBranch = null;
          const choice = Math.fround(this.host.value(action.parameters.choice));
          for (let index = 0; index < count; index++) {
            const value = Math.fround(this.host.value(action.options[index]!.value));
            // 原生减法收窄到 float32。NaN 不匹配，命中后不再求值。
            if (Math.abs(Math.fround(value - choice)) <= Math.fround(1e-5)) {
              data.activeBranch = index;
              break;
            }
          }
        } else {
          // 等条件及其同步通知完成后再更换分支。
          const passed =
            action.kind === 'ifElse'
              ? this.#evaluateBranchCondition(action.condition, id)
              : this.#evaluate(action.parameters.condition, id);
          data.activeBranch = passed ? 0 : count === 2 ? 1 : null;
        }
        const result = data.activeBranch !== null && branch(data.activeBranch).tryExecute();
        return action.parameters.alwaysNext === true || result;
      },
      reset: reason => {
        if (action.kind === 'ifElse') this.#resetEvaluation(action.condition, id, reason);
        if (action.kind === 'conditional')
          this.#resetEvaluation(action.parameters.condition, id, reason);
        // 未选分支也可能准备攻击快照。Switch 到下次执行时才清空选择。
        for (let index = 0; index < count; index++) branch(index).reset(reason);
        if (action.kind !== 'switch') data.activeBranch = null;
      },
      tick: delta => {
        if (action.kind === 'physicsCast') return;
        if (action.kind === 'ifElse') {
          branch(0).tick(delta);
          branch(1).tick(delta);
        } else if (data.activeBranch !== null) branch(data.activeBranch).tick(delta);
      },
      end: () => {
        if (action.kind === 'physicsCast') {
          for (const index of data.branches.keys()) children[index]!.end();
        } else if (action.kind === 'ifElse') {
          branch(0).end();
          branch(1).end();
        } else if (data.activeBranch !== null) branch(data.activeBranch).end();
      },
    };
  }

  #bind(id: string, node?: ActionGraphNodeState): GraphNodeBinding {
    const { action: definition, next } = this.program.nodes.get(id)!;
    const action = this.macro?.substitute?.(definition) ?? definition;
    const saved = node?.data;
    let binding: GraphNodeBinding;
    if (action.kind === 'callMacro' || action.kind === 'callResource') {
      if (saved && saved.kind !== 'graphMacro') throw new Error(`expected macro state: ${id}`);
      const data = saved ?? { kind: 'graphMacro' as const, body: null };
      const entry = action.kind === 'callResource' ? action.entry.entry : action.entry;
      const program = action.kind === 'callResource' ? action.entry.graph : this.program;
      const identities = action.kind === 'callMacro' ? action.nodeBindings : undefined;
      const scope: MacroScope = {
        substitute:
          action.kind === 'callMacro' && action.arguments
            ? bindMacroParameters(action.arguments)
            : undefined,
        identities:
          identities === undefined
            ? undefined
            : Object.fromEntries(
                Object.entries(identities).map(([node, identity]) => [
                  node,
                  this.#identity(identity),
                ]),
              ),
      };
      const createBody = (state?: ActionGraphExecutionState) =>
        identities === undefined
          ? this.#child(id, 0, entry, state, this.host, undefined, program, scope)
          : new ActionGraphExecution(
              program,
              entry,
              this.runtimeState.invocation,
              this.host,
              state,
              this.runtimeState.callSite,
              scope,
            );
      let body = data.body === null ? undefined : createBody(data.body);
      const getBody = () => {
        if (!body) {
          body = createBody();
          data.body = body.runtimeState;
        }
        return body;
      };
      binding =
        identities === undefined
          ? {
              executionData: data,
              tryExecute: () => getBody().tryExecute(),
              reset: reason => getBody().reset(reason),
              tick: delta => body?.tick(delta),
              end: () => body?.end(),
            }
          : {
              executionData: data,
              tryExecute: () => true,
              inlineOnly: true,
              inline: create => (create ? getBody() : body),
            };
    } else if (action.kind === 'anyCondition') {
      if (saved && saved.kind !== 'stateless') throw new Error(`expected condition state: ${id}`);
      binding = {
        executionData: STATELESS_ACTION_DATA,
        tryExecute: () =>
          action.conditions.some((input, index) =>
            this.#evaluateBranchCondition(input, id, `conditions/${index}`),
          ),
        reset: reason =>
          action.conditions.forEach((input, index) =>
            this.#resetEvaluation(input, id, reason, `conditions/${index}`),
          ),
      };
    } else if (action.kind === 'checkCondition' || action.kind === 'invertNextResult') {
      if (saved && saved.kind !== 'stateless') throw new Error(`expected check state: ${id}`);
      binding = {
        executionData: STATELESS_ACTION_DATA,
        tryExecute: () => {
          if (action.kind === 'checkCondition')
            return this.#evaluate(action.parameters.condition, id);
          this.host.executionPolicy.resultMode = STEP_RESULT_MODE.invertNextResult;
          return true;
        },
        reset: reason => {
          if (action.kind === 'checkCondition')
            this.#resetEvaluation(action.parameters.condition, id, reason);
        },
      };
    } else if (
      action.kind === 'conditional' &&
      action.whenFalse === undefined &&
      action.parameters.alwaysNext !== true
    ) {
      if (saved && saved.kind !== 'graphGuard') throw new Error(`expected guard state: ${id}`);
      const data = saved ?? { kind: 'graphGuard' as const, body: null };
      let body =
        data.body === null ? undefined : this.#child(id, 0, action.whenTrue.$sequence, data.body);
      binding = {
        executionData: data,
        tryExecute: () => this.#evaluate(action.parameters.condition, id),
        reset: reason => this.#resetEvaluation(action.parameters.condition, id, reason),
        inline: create => {
          if (!body && create) {
            body = this.#child(id, 0, action.whenTrue.$sequence);
            data.body = body.runtimeState;
          }
          return body;
        },
      };
    } else if (
      action.kind === 'conditional' ||
      action.kind === 'switch' ||
      action.kind === 'ifElse' ||
      action.kind === 'physicsCast'
    ) {
      binding = this.#bindBranch(id, action, saved);
    } else if (action.kind === 'listenForTagQuery') {
      if (saved && saved.kind !== 'graphTagListener')
        throw new Error(`expected tag listener state: ${id}`);
      const data = saved ?? {
        kind: 'graphTagListener' as const,
        target: this.host.inputTarget ?? null,
        listener: { active: false, matched: false, body: null },
      };
      const host = this.host;
      if (!host.observeOwnerTags || !host.ownerTagsMatch)
        throw new Error('tag query listener requires an owner tag container');
      const listener = new CombatActionTagQueryListener(
        data.listener,
        action.parameters.executeOnMatch,
        () => host.ownerTagsMatch!(action.parameters),
        changed => host.observeOwnerTags!(changed),
        state =>
          this.#child(
            id,
            0,
            action.parameters.sequence.$sequence,
            state,
            host.withSavedInput(data.target),
          ),
      );
      binding = {
        executionData: data,
        tryExecute: () => {
          listener.execute();
          return true;
        },
        end: () => listener.end(),
        reset: () => listener.reset(),
      };
    } else if (action.kind === 'listenForCombatEvents') {
      if (saved && saved.kind !== 'graphListener')
        throw new Error(`expected graph listener state: ${id}`);
      const data = saved ?? { kind: 'graphListener' as const, listener: { responses: [] } };
      const listener = this.host.listener(
        action.parameters.responses,
        data.listener,
        (reference, index, host, state) => this.#child(id, index, reference.$sequence, state, host),
      );
      binding = {
        executionData: data,
        tryExecute: () => {
          listener.execute();
          return true;
        },
        end: () => listener.end(),
        reset: () => listener.reset(),
      };
    } else if (action.kind === 'playAnimation') {
      if (saved && saved.kind !== 'graphAnimation')
        throw new Error(`expected animation state: ${id}`);
      const data = saved ?? {
        kind: 'graphAnimation' as const,
        active: false,
        remainingSeconds: 0,
        target: null,
        body: null,
      };
      let child: ActionGraphExecution | undefined;
      const body = () => {
        if (!child) {
          child = this.#child(
            id,
            0,
            action.onEnd.$sequence,
            data.body ?? undefined,
            this.host.withSavedInput(data.target),
          );
          data.body = child.runtimeState;
        }
        return child;
      };
      if (data.body !== null) body();
      const finish = () => {
        if (!data.active) return;
        data.active = false;
        if (data.remainingSeconds <= 0 || !action.parameters.executeOnNormalEndOnly)
          body().executeInstant();
        data.target = null;
      };
      binding = {
        executionData: data,
        tryExecute: () => {
          data.active = true;
          data.remainingSeconds = Math.fround(
            Math.fround(action.parameters.durationSeconds) -
              Math.fround(action.parameters.blendOutSeconds),
          );
          data.target = this.host.inputTarget === undefined ? null : { ...this.host.inputTarget };
          child = undefined;
          return true;
        },
        tick: delta => {
          if (!data.active) return;
          data.remainingSeconds = Math.fround(data.remainingSeconds - Math.fround(delta));
          if (data.remainingSeconds <= 0) finish();
        },
        end: finish,
        reset: reason => body().reset(reason),
      };
    } else if (action.kind === 'showComboRingQte') {
      if (saved && saved.kind !== 'graphComboQte') throw new Error(`expected QTE state: ${id}`);
      const data = saved ?? {
        kind: 'graphComboQte' as const,
        registration: null,
        target: null,
        body: null,
      };
      const qte = this.host.comboQte;
      if (!qte) throw new Error('QTE runtime is not configured');
      let child: ActionGraphExecution | undefined;
      const body = () => {
        if (!child) {
          child = this.#child(
            id,
            0,
            action.triggeredAction.$sequence,
            data.body ?? undefined,
            this.host.withSavedInput(data.target),
          );
          data.body = child.runtimeState;
        }
        return child;
      };
      const bind = () => {
        if (data.registration !== null) qte.bind(data.registration, () => body().executeInstant());
      };
      if (data.body !== null) body();
      bind();
      binding = {
        executionData: data,
        tryExecute: () => {
          if (data.registration !== null) qte.end(data.registration);
          data.target = this.host.inputTarget === undefined ? null : { ...this.host.inputTarget };
          child = undefined;
          data.registration = qte.register(
            this.host.value(action.parameters.earlyDurationSeconds),
            this.host.value(action.parameters.activeDurationSeconds),
          );
          bind();
          return true;
        },
        reset: reason => body().reset(reason),
        end: () => {
          if (data.registration !== null) qte.end(data.registration);
          data.registration = null;
          body().end();
          data.target = null;
        },
      };
    } else if (action.kind === 'aura') {
      if (saved && saved.kind !== 'graphAura') throw new Error(`expected Aura state: ${id}`);
      const data = saved ?? {
        kind: 'graphAura' as const,
        active: false,
        influences: [],
        influenceCounts: [],
      };
      const { influences, influenceCounts } = data;
      const influence = this.host.aura?.(action.parameters);
      if (!influence) throw new Error('Aura runtime is not configured');
      const callbacks = new Map<
        number,
        { enter?: ActionGraphExecution; exit?: ActionGraphExecution }
      >();
      const enter = action.onEnter.$sequence;
      const exit = action.onExit.$sequence;
      const bind = (index: number) => {
        if (enter === null && exit === null) return;
        let pair = callbacks.get(index);
        if (pair) return pair;
        const item = influences[index]!;
        const host = this.host.withTarget(item.target, true);
        pair = {
          enter:
            enter === null
              ? undefined
              : this.#child(id, 0, enter, item.enter ?? undefined, host, index),
          exit:
            exit === null
              ? undefined
              : this.#child(id, 1, exit, item.exit ?? undefined, host, index),
        };
        item.enter = pair.enter?.runtimeState ?? null;
        item.exit = pair.exit?.runtimeState ?? null;
        callbacks.set(index, pair);
        return pair;
      };
      // 恢复只重新绑定已有程序和状态，不执行进入、退出或重新施加。
      influences.forEach((_item, index) => bind(index));
      const leave = (index: number) => {
        const item = influences[index]!;
        if (!item.active) return;
        item.active = false;
        influence.finish(item.buffs);
        item.buffs.length = 0;
        bind(index)?.exit?.executeInstant();
      };
      const isActive = (target: RuntimeTargetRef) => {
        for (const item of influences)
          if (item.active && sameRuntimeTarget(item.target, target)) return true;
        return false;
      };
      const synchronize = (opening: boolean) => {
        if (!data.active) return;
        const targets = influence.targets(opening);
        for (let index = influences.length - 1; index >= 0; index--) {
          const item = influences[index]!;
          if (item.active && !includesRuntimeTarget(targets, item.target)) leave(index);
        }
        for (const target of targets) {
          if (!data.active) break;
          if (isActive(target)) continue;
          const maximum = action.parameters.maxInfluenceCountPerTarget;
          if (maximum !== undefined) {
            const previous = influenceCounts.find(item => sameRuntimeTarget(item.target, target));
            if (previous !== undefined && previous.count >= maximum) continue;
            if (previous === undefined) influenceCounts.push({ target: { ...target }, count: 1 });
            else previous.count++;
          }
          const index = influences.length;
          const item: AuraInfluenceState = {
            target: { ...target },
            buffs: [],
            active: true,
            enter: null,
            exit: null,
          };
          influences.push(item);
          const references = influence.apply(target);
          if (!data.active || !item.active) {
            influence.finish(references);
            continue;
          }
          item.buffs.push(...references);
          bind(index)?.enter?.executeInstant();
        }
      };
      binding = {
        executionData: data,
        tryExecute: () => {
          influenceCounts.length = 0;
          const opening = !data.active;
          if (opening) influence.activeChanged?.(true);
          data.active = true;
          synchronize(opening);
          return true;
        },
        tick: () => synchronize(false),
        end: () => {
          if (data.active) influence.activeChanged?.(false);
          data.active = false;
          for (let index = influences.length - 1; index >= 0; index--) leave(index);
          for (const pair of callbacks.values()) {
            pair.enter?.end();
            pair.exit?.end();
          }
        },
        reset: reason => {
          if (data.active) influence.activeChanged?.(false);
          data.active = false;
          for (const pair of callbacks.values()) {
            pair.enter?.reset(reason);
            pair.exit?.reset(reason);
          }
          callbacks.clear();
          influences.length = 0;
        },
      };
    } else if (action.kind === 'jumpTimeline') {
      if (saved && saved.kind !== 'graphJump') throw new Error(`expected jump state: ${id}`);
      const data = saved ?? {
        kind: 'graphJump' as const,
        jump: createTimelineJumpState(),
      };
      const jumpHost = {
        evaluate: () => this.#evaluateBranchCondition(action.condition, id),
        resolveRequest: () => {
          const request = this.host.requestTimelineJump;
          if (!request) throw new Error('jumpTimeline requires a timeline host');
          return () => request(action.parameters.destinationFrame);
        },
      };
      binding = {
        executionData: data,
        tryExecute: () => {
          executeTimelineJump(data.jump, jumpHost);
          return true;
        },
        tick: () => tickTimelineJump(data.jump, jumpHost),
        // 条件每次求值均即时 End，父动作结束时没有存活的条件动作。
        reset: reason => {
          resetTimelineJump(data.jump);
          this.#resetEvaluation(action.condition, id, reason);
        },
      };
    } else if (action.kind === 'forEachContextTarget') {
      if (saved && saved.kind !== 'graphTargets')
        throw new Error(`expected target loop state: ${id}`);
      const data = saved ?? { kind: 'graphTargets' as const, body: null };
      const body = this.#targetBody(id, action.body.$sequence, data);
      binding = {
        executionData: data,
        tryExecute: () => {
          // 原生先复制目标列表，循环体复用同一实例和变量环境。
          const targets = this.host.targets(action.parameters).map(target => ({ ...target }));
          for (const target of targets) body(target).executeInstant();
          return true;
        },
        end: () => {
          if (data.body) body().end();
        },
        reset: reason => {
          if (data.body) body().reset(reason);
        },
      };
    } else if (
      action.kind === 'repeatEachTick' &&
      action.parameters.nativeChanneling !== undefined
    ) {
      if (saved && saved.kind !== 'channeling') throw new Error(`expected channeling state: ${id}`);
      const data = saved ?? {
        kind: 'channeling' as const,
        channeling: createChannelingActionState(),
      };
      const state = data.channeling;
      const parameters = action.parameters.nativeChanneling;
      const body = this.#targetBody(id, action.body.$sequence, state);
      const tick = (delta: number) => {
        if (!this.host.frame || !this.host.selectTargets)
          throw new Error('Channeling requires a frame clock and target resolver');
        tickChanneling(
          state,
          parameters,
          this.host.frame(),
          delta,
          () => this.host.selectTargets!(parameters.target, state.inputTarget),
          target => body(target).executeInstant(),
          this.host.channelingCountTarget,
        );
      };
      binding = {
        executionData: data,
        tryExecute: () => {
          endChanneling(state);
          state.inputTarget = this.host.inputTarget == null ? null : { ...this.host.inputTarget };
          state.checkFrame = -1;
          tick(0);
          return true;
        },
        tick,
        end: () => {
          body().end();
          endChanneling(state);
        },
        reset: reason => body().reset(reason),
      };
    } else if (action.kind === 'once' || action.kind === 'repeatEachTick') {
      if (action.kind === 'once') {
        if (saved && saved.kind !== 'graphOnce') throw new Error(`expected once state: ${id}`);
        const data = saved ?? { kind: 'graphOnce' as const, executed: false, body: null };
        const inputKey = action.parameters.delayedTriggerInputKey;
        const childHost =
          inputKey === undefined
            ? this.host
            : this.host.withSavedInput(
                this.host.targets({ targets: { kind: 'context', key: inputKey } })[0] ?? null,
              );
        const body = this.#child(id, 0, action.body.$sequence, data.body ?? undefined, childHost);
        data.body = body.runtimeState;
        binding = {
          executionData: data,
          tryExecute: () => {
            if (inputKey !== undefined) {
              if (data.executed) return false;
              data.executed = true;
              return body.executeInstant();
            }
            if (!data.executed) {
              body.executeInstant();
              data.executed = true;
            }
            return true;
          },
          reset: reason => {
            if (reason !== 'afterInstant') data.executed = false;
            body.reset(reason);
          },
          end: () => body.end(),
        };
      } else {
        if (saved && saved.kind !== 'repeat') throw new Error(`expected repeat state: ${id}`);
        const data = saved ?? { kind: 'repeat' as const, repetition: createRepeatedActionState() };
        // 周期之间复用子动作实例；恢复不重放已执行的动作。
        let persistentBody: ActionGraphExecution | null = null;
        const bodyHost = () =>
          action.parameters.nativeTickIntervalV2
            ? this.host.withSavedInput(data.repetition.inputTarget)
            : this.host;
        if (data.repetition.body !== null)
          persistentBody = this.#child(
            id,
            0,
            action.body.$sequence,
            data.repetition.body,
            bodyHost(),
          );
        const run = () => {
          const existingBody = persistentBody;
          if (persistentBody === null) {
            persistentBody = this.#child(
              id,
              0,
              action.body.$sequence,
              data.repetition.body ?? undefined,
              bodyHost(),
            );
            data.repetition.body = persistentBody.runtimeState;
          }
          if (action.parameters.nativeExecuteInterval !== undefined) {
            existingBody?.end();
            persistentBody.reset();
            persistentBody.tryExecute();
            return;
          }
          if (
            !persistentBody.executeInstant() &&
            action.parameters.nativeTickInterval === undefined &&
            action.parameters.nativeTickIntervalV2 === undefined
          )
            throw new Error(
              'repeatEachTick body returned false; repeated short-circuit is not modeled',
            );
        };
        binding = {
          executionData: data,
          tryExecute: () => {
            if (action.parameters.nativeTickIntervalV2) {
              data.repetition.inputTarget =
                this.host.inputTarget == null ? null : { ...this.host.inputTarget };
              persistentBody = null;
            }
            executeRepeatedAction(data.repetition, action.parameters, run);
            return true;
          },
          tick: delta =>
            tickRepeatedAction(data.repetition, action.parameters, delta, run, this.host.frame?.()),
          reset: reason => {
            persistentBody?.reset(reason);
            if (!action.parameters.nativeTickIntervalV2) resetRepeatedAction(data.repetition);
          },
          end: () => {
            finishRepeatedAction(data.repetition, action.parameters, run);
            persistentBody?.end();
            data.repetition.inputTarget = null;
          },
        };
      }
    } else {
      // 宏保留提取前的命中预览键。登记及结束数据由本次调用的节点持有。
      const keyed =
        action.kind === 'dealDamage' && action.key === undefined
          ? {
              ...action,
              key: deriveAnonymousDamageStepKey(this.runtimeState.callSite, this.#identity(id)),
            }
          : action;
      const operation = this.host.bindOperation(keyed);
      if (saved) operation.bindExecutionData(saved);
      binding = operation;
    }
    const executionData = binding.executionData;
    if (this.host.trace) {
      const original = binding;
      const trace = this.host.trace;
      binding = {
        executionData,
        ...(original.inline ? { inline: original.inline, inlineOnly: original.inlineOnly } : {}),
        tryExecute: () =>
          trace(this.program, id, this.runtimeState.invocation, 'execute', () =>
            original.tryExecute(),
          ),
        tick: delta =>
          trace(this.program, id, this.runtimeState.invocation, 'tick', () =>
            original.tick?.(delta),
          ),
        reset: reason =>
          trace(this.program, id, this.runtimeState.invocation, 'reset', () =>
            original.reset?.(reason),
          ),
        end: () =>
          trace(this.program, id, this.runtimeState.invocation, 'end', () => original.end?.()),
      };
    }
    if (!node)
      this.runtimeState.nodes.push({ id, data: executionData, ...createActionStepState() });
    this.#next = next;
    this.#bindings.push(binding);
    return binding;
  }

  /** 内联动作在父序列中原地执行，实时读取父宿主的门禁和关闭状态。 */
  #run(
    phase: ActionPhase,
    deltaTime = 0,
    reason?: ActionResetReason,
    root: ActionGraphExecution = this,
  ): boolean {
    const executing = phase === 'execute' || phase === 'instant';
    const create = executing || phase === 'reset';
    for (let index = 0; ; index++) {
      if (executing && (root.runtimeState.closed || this.runtimeState.closed)) break;
      let binding = this.#bindings[index];
      if (!binding) {
        if (!create || this.#next === null) break;
        binding = this.#bind(this.#next);
      }
      if (
        !binding.inlineOnly &&
        !advanceActionStep(
          phase,
          binding,
          this.runtimeState.nodes[index]!,
          root.host,
          deltaTime,
          reason,
        )
      )
        return false;
      if (!binding.inline) continue;
      if (executing && (root.runtimeState.closed || this.runtimeState.closed)) break;
      const body = binding.inline(create);
      if (body && !body.#run(phase, deltaTime, reason, root)) return false;
    }
    return true;
  }

  tryExecute(): boolean {
    return this.#run('execute');
  }

  executeInstant(): boolean {
    return this.#run('instant');
  }

  execute(): void {
    this.tryExecute();
  }

  reset(reason?: ActionResetReason): void {
    this.runtimeState.closed = false;
    this.#run('reset', 0, reason);
    this.runtimeState.closed = false;
  }

  tick(deltaTime: number): void {
    this.#run('tick', deltaTime);
  }

  end(): void {
    this.runtimeState.closed = true;
    this.#run('end');
  }
}
