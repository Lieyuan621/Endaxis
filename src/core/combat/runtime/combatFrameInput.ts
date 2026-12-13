import type { ContinuationPlan } from './combatInputRuntime';
import type { AbilitySystemRuntime } from '../abilities/abilitySystemRuntime';
import type { CombatInputExecution } from '../skills/combatInputExecution';
import type {
  CombatSkillInput,
  ConsumableUseInput,
  DodgeInput,
  ExternalCombatEventInput,
  ScheduledSkillInput,
} from '../state/environmentState';
import type { CombatSkillCastProgram } from './combatRuntimeAssembly';
import type { RecordedAttackButtonChange } from '../skills/recordedAttackInput';
import type { RecordedSkillButtonEvent } from '../skills/recordedSkillButtons';

export interface CombatSkillInputPhase extends CombatInputExecution {
  /** 在当前输入阶段查询原生槽位；不执行技能，也不改变运行状态。 */
  resolvePlayerInputSkill(
    input: ScheduledSkillInput,
  ): ReturnType<AbilitySystemRuntime['resolvePlayerInputSkill']>;
  /** 提交输入；自定义程序只能随对应输入一起登记，不能单独写入当前分支。 */
  submit(
    input: ScheduledSkillInput,
    actualFrame: number,
    skillProgram?: CombatSkillCastProgram,
  ): boolean;
  canContinue(previous: ScheduledSkillInput): boolean;
  /** 在提交位置解析临时接续。递归普攻会先执行本次输入的自动主控切换。 */
  resolveContinuation(
    input: ScheduledSkillInput,
    previous: ScheduledSkillInput,
    plan: ContinuationPlan,
  ): string | undefined;
}

/** 一次提交的玩家输入；用于下一帧或尚未提交的起始帧，不能写入已经完成的帧。 */
export interface CombatFrameInput {
  readonly recordedJump?: { readonly pressIndex: number };
  readonly attackButtonChanges?: readonly RecordedAttackButtonChange[];
  /** 已由重推起点之前的下落攻击消费的按压。 */
  readonly consumedAttackPresses?: readonly number[];
  readonly skillButtonEvents?: readonly RecordedSkillButtonEvent[];
  /** 键位映射指向的队员。本帧至多受理一次，pressIndex 指向实际按下的采样。 */
  readonly recordedControlSwitch?: (
    { readonly operatorId: string } | { readonly rotation: readonly string[] }
  ) & { readonly pressIndex: number };
  readonly recordedDodge?: {
    readonly dodgeId: string;
    readonly pressIndex: number;
    readonly hasMovementInput: boolean;
  };
  /** 重推起点之前由已有技能块施放，只推进录制的按住和预输入状态。 */
  readonly replayPrefix?: true | 'airAttackProbe';
  /** 不提供表示保持当前身份，null 表示没有主控干员。 */
  readonly controlledOperatorId?: string | null;
  readonly consumableUses?: readonly ConsumableUseInput[];
  readonly dodges?: readonly DodgeInput[];
  readonly skills?: readonly CombatSkillInput[] | ((phase: CombatSkillInputPhase) => void);
  readonly externalEvents?: readonly ExternalCombatEventInput[];
}
