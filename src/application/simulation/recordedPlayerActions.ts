import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import type { PlayerSkillInput } from '../../core/game-data/operatorDefinition';

interface RecordedPlayerAction {
  readonly operatorId: string;
  readonly frame: number;
  readonly pressIndex: number;
}

export interface RecordedSkillAction extends RecordedPlayerAction {
  readonly action: PlayerSkillInput;
  readonly skillId: string;
  /** 本次录制中独立受理、随后转为下落攻击的跳跃。技能受理时间仍在 frame。 */
  readonly jumpFrame?: number;
}

export function recordedSkillBlockStart(action: RecordedSkillAction): number {
  return action.jumpFrame ?? action.frame;
}

export function jumpKey(operatorId: string, frame: number): string {
  return `${frame}:${operatorId}`;
}

interface RecordedDodgeAction extends RecordedPlayerAction {
  readonly direction: 'forward' | 'backward';
}

export interface RecordedPlayerActions {
  readonly skills: readonly RecordedSkillAction[];
  readonly controlSwitches: readonly RecordedPlayerAction[];
  readonly dodges: readonly RecordedDodgeAction[];
  readonly jumps: readonly RecordedPlayerAction[];
}

export function projectRecordedPlayerActions(entries: Iterable<CombatReceiptEntry>) {
  const skills: (RecordedSkillAction & { castId: string })[] = [];
  const controlSwitches: RecordedPlayerAction[] = [];
  const dodges: RecordedDodgeAction[] = [];
  const unpairedJumps = new Map<string, RecordedPlayerAction>();
  for (const entry of entries) {
    if (
      entry.event !== 'PlayerSkillStarted' &&
      entry.event !== 'PlayerControlSwitchAccepted' &&
      entry.event !== 'PlayerDodgeAccepted' &&
      entry.event !== 'PlayerJumpAccepted'
    )
      continue;
    const pressIndex = entry.data?.pressIndex;
    if (!entry.sourceId || typeof pressIndex !== 'number')
      throw new Error(`录制操作 ${entry.event} 的回执缺少干员或按压来源`);
    const source = { operatorId: entry.sourceId, frame: entry.frame, pressIndex };
    if (entry.event === 'PlayerSkillStarted') {
      const skillId = entry.data?.skillId;
      const action = entry.data?.action;
      const castId = entry.data?.castId;
      if (
        typeof castId !== 'string' ||
        typeof skillId !== 'string' ||
        (action !== 'basicAttack' &&
          action !== 'battleSkill' &&
          action !== 'ultimate' &&
          action !== 'comboSkill')
      )
        throw new Error('录制施放回执缺少技能或输入类型');
      const jumpFrame = entry.data?.jumpFrame;
      // 起跳可能已由手排或固化标记执行，此时只固化剩余的空中普攻。
      const usesRecordedJump =
        typeof jumpFrame === 'number' &&
        unpairedJumps.delete(jumpKey(source.operatorId, jumpFrame));
      skills.push({ ...source, action, skillId, castId, ...(usesRecordedJump && { jumpFrame }) });
    } else if (entry.event === 'PlayerDodgeAccepted') {
      const direction = entry.data?.direction;
      if (direction !== 'forward' && direction !== 'backward')
        throw new Error('录制闪避回执缺少方向');
      dodges.push({ ...source, direction });
    } else if (entry.event === 'PlayerJumpAccepted') {
      unpairedJumps.set(jumpKey(source.operatorId, source.frame), source);
    } else controlSwitches.push(source);
  }
  return { skills, controlSwitches, dodges, jumps: [...unpairedJumps.values()] };
}
