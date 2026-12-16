import type { DodgeInputRuntimeState, DodgeInput, DashInput } from '../state/environmentState';
import type { CombatClock } from '../time/combatClock';
import type { CombatReceiptSink } from '../receipt/combatReceipt';

export const DODGE_FORCED_REASONS = [
  'duringPresentation',
  'operatorNotControlled',
  'perfectDodgeDashBlocked',
  'repeatDashTooEarly',
  'multiDashLimitReached',
  'ultimateCannotDash',
  'inImmobilized',
  'inDisableDash',
  'hasSuperArmor',
  'playerActionDisabled',
  'movementGaitTooLow',
  'isInAir',
] as const;
export const DODGE_UNKNOWN_REASONS = [
  'missingDashTiming',
  'missingDodgeProgram',
  'missingDashTagRules',
] as const;

/** 输入执行、作者声明、原生技能启动是三种不同事实。所有回执统一使用 dodgeId。 */
interface DodgeReceiptDetails {
  PlayerDodgeAccepted: { direction: 'forward' | 'backward'; pressIndex: number };
  DashInputExecuted: {
    direction: 'forward' | 'backward';
    timingKnown: boolean;
    interruptedSkillId?: string;
    interruptedCastId?: string;
    interruptedNativeSkillType?: string;
  };
  DodgeInputForced: Partial<Record<(typeof DODGE_FORCED_REASONS)[number], boolean>> & {
    interruptedSkillId?: string;
    interruptedTimelineFrame?: number | undefined;
  };
  DodgeInputPartiallySimulated: Partial<Record<(typeof DODGE_UNKNOWN_REASONS)[number], boolean>>;
  PerfectDodgeDeclared: Record<string, never>;
  PerfectDodgeSkillStarted: Record<string, never>;
  PerfectDodgeDeclarationForced: { missingDodgeProgram: boolean; dashNotActive: boolean };
  PerfectDodgeDeclarationRejected: {
    reason: 'missingAbilityEventPublisher' | 'nativeSuccessNotTriggered' | 'nativeSkillNotStarted';
  };
}
export type DodgeReceiptFact = {
  [Event in keyof DodgeReceiptDetails]: { event: Event; data: DodgeReceiptDetails[Event] };
}[keyof DodgeReceiptDetails];

/** 由输入协议统一写入身份与来源，避免生产者和详情各自约定字段名。 */
export function recordDodgeReceipt(
  receipt: CombatReceiptSink,
  clock: Pick<CombatClock, 'frame' | 'time'>,
  operatorId: string,
  dodgeId: string,
  fact: DodgeReceiptFact,
): void {
  receipt.record({
    frame: clock.frame,
    time: clock.time,
    event: fact.event,
    sourceId: operatorId,
    producedBy: { kind: 'action', ownerId: operatorId, actionId: `dash:${dodgeId}` },
    data: { ...fact.data, dodgeId },
  });
}

export interface DodgeInputRuntimeOptions {
  readonly executeDash: (input: DashInput, recordedPressIndex?: number) => boolean;
  readonly declarePerfectDodgeSuccess: (
    input: Extract<DodgeInput, { readonly kind: 'perfectDodgeSuccess' }>,
  ) => void;
}

/** 处理当前帧的闪避输入、极限闪避判定和延迟生效的结果。 */
export class DodgeInputRuntime {
  constructor(private readonly options: DodgeInputRuntimeOptions) {}

  /** 同一帧的所有 Dash 先于完美闪避成功事件。 */
  applyInputs(state: DodgeInputRuntimeState, inputs: readonly DodgeInput[] | undefined): void {
    if (!inputs?.length) return;
    for (const kind of ['dash', 'perfectDodgeSuccess'] as const)
      for (const input of inputs) if (input.kind === kind) this.applyInput(state, input);
  }

  applyInput(state: DodgeInputRuntimeState, input: DodgeInput): void {
    if (input.kind === 'dash') {
      this.applyDash(state, input);
      return;
    }
    if (state.declaredSuccessIds.has(input.dodgeId))
      throw new Error(`duplicate perfectDodgeSuccess input '${input.dodgeId}'`);
    state.declaredSuccessIds.add(input.dodgeId);
    this.options.declarePerfectDodgeSuccess(input);
  }

  applyDash(state: DodgeInputRuntimeState, input: DashInput, recordedPressIndex?: number): void {
    if (state.executedDashIds.has(input.dodgeId))
      throw new Error(`duplicate dash input '${input.dodgeId}'`);
    if (this.options.executeDash(input, recordedPressIndex))
      state.executedDashIds.add(input.dodgeId);
  }
}
