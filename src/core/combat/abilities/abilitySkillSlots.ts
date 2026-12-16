import type { CompiledSkillSlotGroup } from '../../compiler/combatProgram';
import { requireNativeSkillType } from './abilitySystemExecution';
import type { AbilitySystemState } from '../state/abilityState';

const nativeTypeBySlot = {
  battleSkill: 'normalSkill',
  comboSkill: 'comboSkill',
  ultimate: 'ultimateSkill',
} as const;

export interface SkillSlotReplacementParameters {
  readonly skillSlotKey: string;
  readonly targetSkillKey: string;
  readonly revertedSkillKey?: string;
  readonly durationSeconds?: number;
  readonly inheritOriginSkillCooldownProgress: boolean;
}

export interface SkillSlotChange {
  readonly skillSlotKey: string;
  readonly targetSkillKey: string;
  readonly previousSkillKey: string;
  readonly inheritOriginSkillCooldownProgress: boolean;
}

/** 槽位和替换登记始终绑定到同一份能力系统状态。恢复时只重新绑定冷却与回执。 */
export class AbilitySkillSlots {
  readonly #keyBySkill = new Map<string, string>();

  constructor(
    private readonly state: AbilitySystemState,
    groups: readonly CompiledSkillSlotGroup[],
    restoring: boolean,
    private readonly onChange?: (change: SkillSlotChange) => void,
  ) {
    const keys = new Set<string>();
    for (const {
      key,
      baseSkillKey,
      input,
      stableSkillKeys = [baseSkillKey],
      replacementSkillKeys,
    } of groups) {
      if (keys.has(key)) throw new Error(`duplicate ability skill slot group '${key}'`);
      keys.add(key);
      if (!stableSkillKeys.includes(baseSkillKey))
        throw new Error(`ability skill slot group '${key}' does not include its base skill`);
      const members = [...stableSkillKeys, ...replacementSkillKeys];
      for (const skill of members) {
        const owner = this.#keyBySkill.get(skill);
        if (owner === key)
          throw new Error(`ability skill slot group '${key}' has duplicate variants`);
        if (owner !== undefined)
          throw new Error(`ability skill '${skill}' owns multiple slot groups`);
        this.#keyBySkill.set(skill, key);
      }
      if (restoring) {
        const slot = state.skillSlotGroups.get(key);
        if (
          !slot ||
          slot.input !== input ||
          slot.baseSkillKey !== baseSkillKey ||
          slot.stableInputSkillKeys.size !== stableSkillKeys.length ||
          stableSkillKeys.some(skill => !slot.stableInputSkillKeys.has(skill)) ||
          slot.allowedSkillKeys.size !== members.length ||
          members.some(skill => !slot.allowedSkillKeys.has(skill)) ||
          !slot.allowedSkillKeys.has(slot.currentSkillKey)
        )
          throw new Error(`restored skill slot '${key}' does not match program`);
      } else
        state.skillSlotGroups.set(key, {
          input,
          baseSkillKey,
          stableInputSkillKeys: new Set(stableSkillKeys),
          allowedSkillKeys: new Set(members),
          currentSkillKey: baseSkillKey,
        });
    }
    if (restoring && state.skillSlotGroups.size !== groups.length)
      throw new Error('restored skill slot groups do not match program');
  }

  keyForSkill(skillId: string) {
    return this.#keyBySkill.get(skillId);
  }

  /** 基础槽保留每个入口的技能身份。替换期间仅重定向稳定入口，显式请求变体不再改写。 */
  resolve(skillId: string) {
    const key = this.keyForSkill(skillId);
    if (key === undefined) return skillId;
    const slot = this.require(key);
    return slot.currentSkillKey !== slot.baseSkillKey && slot.stableInputSkillKeys.has(skillId)
      ? slot.currentSkillKey
      : skillId;
  }

  require(key: string) {
    const group = this.state.skillSlotGroups.get(key);
    if (!group) throw new Error(`unknown ability skill slot group '${key}'`);
    return group;
  }

  /** 换入时写入槽位对应的技能类型。正常撤销保留类型写入，执行失败才回滚。 */
  change(
    skillSlotKey: string,
    targetSkillKey: string,
    inheritOriginSkillCooldownProgress = false,
    cacheTimeSeconds?: number,
    reverting = false,
  ): string {
    const types = this.state.nativeSkillTypeBySkillId;
    const previousType = requireNativeSkillType(this.state, targetSkillKey);
    const group = this.require(skillSlotKey);
    if (!group.allowedSkillKeys.has(targetSkillKey))
      throw new Error(
        `skill '${targetSkillKey}' is not a variant of ability skill slot group '${skillSlotKey}'`,
      );
    const { currentSkillKey: previousSkillKey, cacheTimeSeconds: previousCache } = group;
    if (!reverting && group.input !== 'basicAttack') {
      types.set(targetSkillKey, nativeTypeBySlot[group.input]);
    }
    group.currentSkillKey = targetSkillKey;
    if (cacheTimeSeconds === undefined) delete group.cacheTimeSeconds;
    else group.cacheTimeSeconds = cacheTimeSeconds;
    try {
      this.onChange?.({
        skillSlotKey,
        targetSkillKey,
        previousSkillKey,
        inheritOriginSkillCooldownProgress,
      });
    } catch (error) {
      group.currentSkillKey = previousSkillKey;
      if (previousCache === undefined) delete group.cacheTimeSeconds;
      else group.cacheTimeSeconds = previousCache;
      types.set(targetSkillKey, previousType);
      throw error;
    }
    return previousSkillKey;
  }

  /** 同一槽位只保留一次替换。旧替换撤销后再读取还原目标。 */
  replace(parameters: SkillSlotReplacementParameters): number {
    const {
      skillSlotKey: key,
      targetSkillKey,
      inheritOriginSkillCooldownProgress,
      durationSeconds,
    } = parameters;
    const previous = this.state.skillSlotReplacements.get(key);
    if (previous) this.finish(key, previous.registrationId);
    const revertedSkillKey = parameters.revertedSkillKey ?? this.require(key).currentSkillKey;
    this.change(key, targetSkillKey, inheritOriginSkillCooldownProgress);
    const registrationId = this.state.nextSkillSlotReplacementId++;
    this.state.skillSlotReplacements.set(key, {
      registrationId,
      revertedSkillKey,
      inheritOriginSkillCooldownProgress,
      ...(durationSeconds === undefined ? {} : { remainingSeconds: Math.fround(durationSeconds) }),
    });
    return registrationId;
  }

  /** 先解除登记再还原，旧动作的结束回调不能撤销后来的替换。 */
  finish(key: string, registrationId: number): void {
    const active = this.state.skillSlotReplacements.get(key);
    if (active?.registrationId !== registrationId) return;
    this.state.skillSlotReplacements.delete(key);
    this.change(
      key,
      active.revertedSkillKey,
      active.inheritOriginSkillCooldownProgress,
      undefined,
      true,
    );
  }

  /** 使用全局缩放后的时间。非正初始时长不会自行撤销。 */
  advance(deltaSeconds: number): void {
    const active = this.state.skillSlotReplacements;
    if (!active.size) return;
    const epsilon = Math.fround(1e-5);
    for (const [key, item] of [...active].reverse()) {
      if (item.remainingSeconds === undefined || item.remainingSeconds <= epsilon) continue;
      item.remainingSeconds = Math.fround(item.remainingSeconds - Math.fround(deltaSeconds));
      if (item.remainingSeconds <= epsilon) this.finish(key, item.registrationId);
    }
  }
}
