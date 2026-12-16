import type { NativeSkillType } from '../../game-data/operatorDefinition';
import type { CombatReceiptSink } from '../receipt/combatReceipt';
import { createOperatorCenterState } from '../state/abilityState';
import type { BuffReference } from '../state/foundationState';
import type { CombatClock } from '../time/combatClock';
import type { DashInput } from '../state/environmentState';
import { recordDodgeReceipt, type DodgeReceiptFact } from './dodgeInputRuntime';

/** 中心状态只消费攻击输入、攻击接续和再次 Dash 的窗口。 */
export interface CenterDashTiming {
  readonly blockAttackFramesInDash: number;
  readonly allowAttackAfterFramesInDash: number;
  readonly blockAttackFramesInPerfectDodge: number;
  readonly allowAttackAfterFramesInPerfectDodge: number;
  readonly blockDashAfterPerfectDodgeFrames: number;
}

/** 应用层一次装配的原生输入规则，各算法只消费自己负责的字段。 */
export interface DashTimingProgram extends CenterDashTiming {
  /** ComboController 的 Dash offset 缓存；不参与中心状态计时。 */
  readonly dashOffsetFrames: number;
  readonly skillOffsetFrames: number;
  readonly dashInputCooldownFrames: number;
  readonly dashSecondDashIntervalFrames: number;
}

/** 原生 _DashToFree 从移动层读取的事实；模拟器未接入移动系统时不得自行伪造这些值。 */
export interface DashToFreeFacts {
  readonly hasMoveCommand: boolean;
  readonly sharedExitCondition: boolean;
  readonly movementModeIsDash: boolean;
  readonly movementBlocksFreeTransition: boolean;
}

export interface DashInterruptionFact {
  readonly skillId: string;
  readonly castId?: string;
  readonly nativeSkillType: NativeSkillType;
  readonly timelineFrame: number | undefined;
}

export interface OperatorCenterStateRuntimeOptions {
  readonly operatorId: string;
  readonly clock: Pick<CombatClock, 'frame' | 'time'>;
  /** 缺少原生配置证据时留空；运行时仍执行可确定的状态转换。 */
  readonly timing?: CenterDashTiming;
  readonly receipt: CombatReceiptSink;
  readonly interruptCurrentSkillForDash: () => DashInterruptionFact | null;
  readonly addDashBuffs: (dashId: string) => readonly BuffReference[];
  readonly clearDashBuffs: (references: readonly BuffReference[], dashId: string) => void;
}

function requireFrames(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be non-negative`);
}

/** 原生中心状态中与 Dash 相关的最小状态机；数据保存在 OperatorCenterState 中。 */
export class OperatorCenterStateRuntime {
  readonly #options: OperatorCenterStateRuntimeOptions;

  constructor(
    options: OperatorCenterStateRuntimeOptions,
    readonly runtimeState = createOperatorCenterState(),
  ) {
    this.#options = { ...options };
    if (options.timing) {
      for (const key of [
        'blockAttackFramesInDash',
        'allowAttackAfterFramesInDash',
        'blockAttackFramesInPerfectDodge',
        'allowAttackAfterFramesInPerfectDodge',
        'blockDashAfterPerfectDodgeFrames',
      ] as const)
        requireFrames(options.timing[key], key);
    }
  }

  enterDash(input: DashInput): DashInterruptionFact | null {
    const state = this.runtimeState;
    if (input.operatorId !== this.#options.operatorId)
      throw new Error(`dash '${input.dodgeId}' targets another operator`);
    this.leaveDash();
    const interrupted = this.#options.interruptCurrentSkillForDash();
    state.state = 'dash';
    state.dashId = input.dodgeId;
    state.direction = input.direction;
    state.dashTimingKnown = this.#options.timing !== undefined;
    state.attackBlockRemainingFrames = this.#options.timing?.blockAttackFramesInDash ?? 0;
    state.attackAllowRemainingFrames = this.#options.timing?.allowAttackAfterFramesInDash ?? 0;
    state.perfectDodgeActive = false;
    state.perfectDodgeConsumed = false;
    state.dashBuffReferences.push(...this.#options.addDashBuffs(input.dodgeId));
    this.recordDodge(input.dodgeId, {
      event: 'DashInputExecuted',
      data: {
        direction: input.direction,
        timingKnown: state.dashTimingKnown,
        ...(interrupted === null
          ? {}
          : {
              interruptedSkillId: interrupted.skillId,
              ...(interrupted.castId === undefined
                ? {}
                : { interruptedCastId: interrupted.castId }),
              interruptedNativeSkillType: interrupted.nativeSkillType,
            }),
      },
    });
    return interrupted;
  }

  recordDodge(dodgeId: string, fact: DodgeReceiptFact) {
    const { receipt, clock, operatorId } = this.#options;
    recordDodgeReceipt(receipt, clock, operatorId, dodgeId, fact);
  }

  /** 声明只提供一次受击。原生监听动作仍须请求闪避技能，进入技能时才确认成功。 */
  declarePerfectDodge(
    dodgeId: string,
    skillId: string | undefined,
    requestByHit?: (skillId: string) => boolean,
  ) {
    const dashNotActive = !this.canDeclarePerfectDodgeSuccess(dodgeId);
    this.recordDodge(dodgeId, { event: 'PerfectDodgeDeclared', data: {} });
    if (skillId === undefined || dashNotActive) {
      this.recordDodge(dodgeId, {
        event: 'PerfectDodgeDeclarationForced',
        data: { missingDodgeProgram: skillId === undefined, dashNotActive },
      });
      return;
    }
    if (!requestByHit) {
      this.recordDodge(dodgeId, {
        event: 'PerfectDodgeDeclarationRejected',
        data: { reason: 'missingAbilityEventPublisher' },
      });
      return;
    }
    this.runtimeState.perfectDodgeConsumed = true;
    this.runtimeState.pendingPerfectDodgeId = dodgeId;
    if (!requestByHit(skillId) && this.runtimeState.pendingPerfectDodgeId === dodgeId) {
      this.runtimeState.pendingPerfectDodgeId = null;
      this.recordDodge(dodgeId, {
        event: 'PerfectDodgeDeclarationRejected',
        data: { reason: 'nativeSuccessNotTriggered' },
      });
    }
  }

  onPostSkillCastResolved() {
    const dodgeId = this.runtimeState.pendingPerfectDodgeId;
    if (dodgeId === null) return;
    this.runtimeState.pendingPerfectDodgeId = null;
    this.recordDodge(dodgeId, {
      event: 'PerfectDodgeDeclarationRejected',
      data: { reason: 'nativeSkillNotStarted' },
    });
  }

  enterPerfectDodgeSkill(dashId: string): boolean {
    const state = this.runtimeState;
    if (
      state.pendingPerfectDodgeId !== dashId &&
      (state.state !== 'dash' || state.dashId !== dashId)
    )
      return false;
    this.leaveDash();
    state.pendingPerfectDodgeId = null;
    state.dashId = dashId;
    state.state = 'skill';
    state.perfectDodgeActive = true;
    state.perfectDodgeConsumed = true;
    state.attackBlockRemainingFrames = this.#options.timing?.blockAttackFramesInPerfectDodge ?? 0;
    state.attackAllowRemainingFrames =
      this.#options.timing?.allowAttackAfterFramesInPerfectDodge ?? 0;
    state.perfectDodgeDashBlockRemainingFrames =
      this.#options.timing?.blockDashAfterPerfectDodgeFrames ?? 0;
    this.recordDodge(dashId, {
      event: 'PerfectDodgeSkillStarted',
      data: {},
    });
    return true;
  }

  /** 只检查用户声明的成功是否仍属于当前这次 Dash；不提前改变状态。 */
  canDeclarePerfectDodgeSuccess(dashId: string): boolean {
    const state = this.runtimeState;
    return state.state === 'dash' && state.dashId === dashId && !state.perfectDodgeConsumed;
  }

  leaveDash(): void {
    const state = this.runtimeState;
    if (state.state !== 'dash') return;
    if (state.dashId !== null) this.#options.clearDashBuffs(state.dashBuffReferences, state.dashId);
    state.dashBuffReferences.length = 0;
    state.state = 'free';
    state.dashId = null;
  }

  /** 由能力系统在技能实际开始/结束时调用；不从下一帧轮询推测当前技能。 */
  onSkillChanged(type: NativeSkillType | null): void {
    const state = this.runtimeState;
    if (type === null) {
      if (state.state === 'dash') return;
      state.state = 'free';
      state.perfectDodgeActive = false;
      state.dashId = null;
      return;
    }
    // 监听器真正发起 Dodge 技能时才消费声明。
    const dashId = state.pendingPerfectDodgeId ?? state.dashId;
    if (type === 'dodge' && dashId !== null && this.enterPerfectDodgeSkill(dashId)) return;
    this.leaveDash();
    state.state = type === 'attack' ? 'attack' : 'skill';
    state.perfectDodgeActive = false;
    state.dashId = null;
  }

  /** 复现原生分支顺序；攻击窗口和 Dash Buff 寿命都不参与 Dash→Free。 */
  shouldLeaveDashForFree(facts: DashToFreeFacts): boolean {
    const state = this.runtimeState;
    if (state.state !== 'dash') return false;
    if (facts.hasMoveCommand || facts.sharedExitCondition) return true;
    if (facts.movementModeIsDash) return false;
    return !facts.movementBlocksFreeTransition;
  }

  /** 原生 CenterBlackboard.Tick 接收角色缩放后的 deltaTime；这里用 30Hz 帧数表示同一增量。 */
  advanceFrame(deltaFrames: number): void {
    const state = this.runtimeState;
    requireFrames(deltaFrames, 'center deltaFrames');
    state.attackBlockRemainingFrames = Math.max(0, state.attackBlockRemainingFrames - deltaFrames);
    state.attackAllowRemainingFrames = Math.max(0, state.attackAllowRemainingFrames - deltaFrames);
    state.perfectDodgeDashBlockRemainingFrames = Math.max(
      0,
      state.perfectDodgeDashBlockRemainingFrames - deltaFrames,
    );
  }

  /** 供诊断与候选查询读取；输入缓存和实际技能路由仍由能力系统负责。 */
  inspect() {
    const state = this.runtimeState;
    const attackWindowActive =
      state.dashTimingKnown &&
      (state.state === 'dash' || (state.state === 'skill' && state.perfectDodgeActive));
    return {
      canConsumeAttack: attackWindowActive ? state.attackBlockRemainingFrames === 0 : null,
      canLeaveForAttack: attackWindowActive ? state.attackAllowRemainingFrames === 0 : null,
      perfectDodgeDashAvailable: !state.dashTimingKnown
        ? null
        : state.perfectDodgeDashBlockRemainingFrames === 0,
    } as const;
  }
}
