import type { BasicAttackMappingRegistration } from './abilityState';

/** 松开普攻后，缓存仍可在剩余时间内提交按下时选中的技能。 */
export interface RecordedAttackRequest {
  readonly operatorId: string;
  readonly skillKey: string;
  readonly mapping?: BasicAttackMappingRegistration;
  readonly pressIndex: number;
  remainingSeconds: number;
}

export interface RecordedAttackState {
  heldPressIndex: number | null;
  pending: RecordedAttackRequest | null;
}

/** 技能键按住期间累计有效时间。终结技演出暂停累计，仍更新上次采样时刻。 */
export interface HeldSlotButton {
  readonly pressIndex: number;
  mode: 'normal' | 'ultimate';
  elapsedUs: number;
  lastTimeUs: number;
}

/** 已提交、仍在等待主控干员可施放的技能请求。 */
export interface RecordedSlotSkillRequest {
  readonly operatorId: string;
  readonly skillId: string;
  readonly action: 'battleSkill' | 'ultimate';
  readonly pressIndex: number;
  remainingSeconds: number;
}
