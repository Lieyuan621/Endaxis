/** 主控身份由手动切人和玩家输入修改；切面仅保存 runtimeState。 */
import type { CombatClock } from '../time/combatClock';
import type { CombatReceiptCollector } from '../receipt/combatReceipt';
import type { PlayerSkillInput, SkillType } from '../../game-data/operatorDefinition';
import type { FrameRuntime } from '../runtime/combatFramePipeline';

type ControlSwitchInput = {
  kind: 'manual' | 'automatic' | 'skill' | 'recorded';
  castId?: string;
  skillId?: string;
};

/** 一次模拟的固定配置，随装配传递，不写入战斗切面。 */
export interface OperatorControlConfiguration {
  readonly initialOperatorId: string | null;
  readonly automaticSwitches: boolean;
  /** 固定排程用；逐帧提交的模拟保持空数组，由 applyInput 接收手动切人。 */
  readonly scheduledSwitches: readonly {
    readonly frame: number;
    readonly operatorId: string | null;
  }[];
}

export interface OperatorControlRuntimeOptions {
  readonly clock: CombatClock;
  readonly state: Map<string, boolean>;
  readonly configuration?: OperatorControlConfiguration;
  /** 未提供场景配置的独立运行环境可以直接提供控制查询。 */
  readonly readControl?: (operatorId: string, frame: number) => boolean;
  readonly isInPresentation?: () => boolean;
  /** 身份变化前结算双方的个人切人冷却。 */
  readonly switching?: (leaving: string, entering: string) => void;
  /** 实际进入或退出主控时清理角色输入状态；先于切人事件执行。 */
  readonly controlChanged?: (operatorId: string, controlled: boolean) => void;
  /** 读取切换前的标签。按键受阻时取消请求，作者编排的切换产生诊断。 */
  readonly controlSwitchBlocker?: (
    operatorId: string,
    entering: boolean,
  ) => 'CantSwitchToCenter' | 'CantMainCharSwitched' | undefined;
  readonly emit?: (
    operatorId: string,
    event: 'ownerSwitchToCenter' | 'ownerSwitchToGuard',
    payload: { sourceId: string; targetId: string },
  ) => void;
  readonly receipt: CombatReceiptCollector;
}

export class OperatorControlRuntime implements FrameRuntime {
  readonly runtimeState: Map<string, boolean>;

  constructor(private readonly options: OperatorControlRuntimeOptions) {
    this.runtimeState = options.state;
  }

  get currentOperatorId(): string | undefined {
    for (const [id, controlled] of this.runtimeState) if (controlled) return id;
  }

  isControlled(operatorId: string): boolean {
    return this.runtimeState.get(operatorId) === true;
  }

  nextLivingOperator(order: readonly string[], alive: (id: string) => boolean): string | undefined {
    const current = order.findIndex(id => this.isControlled(id));
    for (let step = 1; step <= order.length; step++) {
      const candidate = order[(current + step) % order.length]!;
      if (candidate !== order[current] && alive(candidate)) return candidate;
    }
  }

  advanceFrame(controlledOperatorId?: string | null): void {
    if (this.options.configuration !== undefined) {
      this.applyInput(controlledOperatorId);
    } else if (this.options.readControl !== undefined) {
      this.#apply(id => this.options.readControl!(id, this.options.clock.frame));
    }
  }

  /** 在技能输入判定前执行；仍允许模拟有告警的输入，已是主控时不重复发事件或回执。 */
  beforeSkillInput(
    operatorId: string,
    action: PlayerSkillInput | undefined,
    skillType: SkillType | undefined,
    castId?: string,
    switchToCenterBeforeCast = false,
    skillId?: string,
  ): void {
    if (!switchToCenterBeforeCast) {
      if (!this.options.configuration?.automaticSwitches) return;
      if (action !== 'basicAttack' && skillType !== 'finisher' && skillType !== 'plungingAttack')
        return;
    }
    if (this.isControlled(operatorId)) return;
    this.#select(operatorId, {
      kind: switchToCenterBeforeCast ? 'skill' : 'automatic',
      castId,
      skillId,
    });
    this.options.receipt.record({
      frame: this.options.clock.frame,
      time: this.options.clock.time,
      event: switchToCenterBeforeCast ? 'SkillControlSwitched' : 'AutomaticControlSwitched',
      sourceId: operatorId,
      ...(castId === undefined ? {} : { data: { castId } }),
    });
  }

  applyInput(controlledOperatorId?: string | null): void {
    if (controlledOperatorId === undefined) return;
    this.#select(controlledOperatorId);
  }

  /** 玩家按键仅在请求实际改变身份时记为成功。手排的强制切换仍由 applyInput 处理。 */
  tryApplyPlayerInput(operatorId: string, pressIndex: number): void {
    if (!this.runtimeState.has(operatorId)) return;
    if (!this.#select(operatorId, { kind: 'recorded' })) return;
    this.options.receipt.record({
      frame: this.options.clock.frame,
      time: this.options.clock.time,
      event: 'PlayerControlSwitchAccepted',
      sourceId: operatorId,
      data: { pressIndex },
    });
  }

  #select(controlledOperatorId: string | null, input?: ControlSwitchInput): boolean {
    if (controlledOperatorId !== null && !this.runtimeState.has(controlledOperatorId)) {
      throw new Error(`unknown controlled operator '${controlledOperatorId}'`);
    }
    return this.#apply(id => id === controlledOperatorId, input);
  }

  #apply(
    readControl: (id: string) => boolean,
    input: ControlSwitchInput = {
      kind: 'manual',
    },
  ): boolean {
    const changes: [string, boolean][] = [];
    for (const [id, previous] of this.runtimeState) {
      const current = readControl(id);
      if (previous !== current) changes.push([id, current]);
    }
    const leaving = changes.find(([, controlled]) => !controlled)?.[0];
    const entering = changes.find(([, controlled]) => controlled)?.[0];
    if (changes.length && this.options.isInPresentation?.()) {
      if (input.kind === 'recorded') return false;
      if (input.kind === 'manual') {
        this.options.receipt.record({
          frame: this.options.clock.frame,
          time: this.options.clock.time,
          event: 'ControlInputBlockedByPresentation',
          sourceId: entering ?? leaving,
          data: { switchKind: input.kind },
        });
      }
    }
    if (input.kind === 'recorded' && (leaving === undefined || entering === undefined))
      return false;
    // 初始选择、清空主控及重复选择不构成两个干员之间的切换。
    if (leaving !== undefined && entering !== undefined) {
      for (const [id, controlled] of changes) {
        // Skill._TryCastSkill 调用 SwitchCenterBySkill 时 ignoreCurCenterCheck=true。
        if (!controlled && input.kind === 'skill') continue;
        const blocker = this.options.controlSwitchBlocker?.(id, controlled);
        if (blocker === undefined) continue;
        if (input.kind === 'recorded') return false;
        this.options.receipt.record({
          frame: this.options.clock.frame,
          time: this.options.clock.time,
          event: 'ControlSwitchBlockedByTag',
          sourceId: entering,
          targetId: id,
          data: {
            blocker,
            switchKind: input.kind,
            ...(input.castId === undefined ? {} : { castId: input.castId }),
            ...(input.skillId === undefined ? {} : { skillId: input.skillId }),
          },
        });
      }
      this.options.switching?.(leaving, entering);
    }
    // 先完整更新身份，再发通知，避免监听器读到半次切人。
    for (const [id, current] of changes) this.runtimeState.set(id, current);
    for (const [id, current] of changes) this.options.controlChanged?.(id, current);
    for (const [id, current] of changes) {
      this.options.emit?.(id, current ? 'ownerSwitchToCenter' : 'ownerSwitchToGuard', {
        sourceId: id,
        targetId: id,
      });
    }
    return changes.length > 0;
  }
}
