/**
 * 保存当前分支普通干员技能的程序绑定。
 * 保存和恢复复制登记表，已绑定的编译程序继续共享。
 */
import type { CompiledSkillProgram } from '../../compiler/combatProgram';

export interface CombatSkillProgramBinding {
  /** 单次施放身份；缺失时这项就是技能的固定定义。 */
  readonly castId?: string;
  readonly key: string;
  /** 固定技能定义。施放绑定直接引用它，不创建带身份的浅层副本。 */
  readonly program: CompiledSkillProgram;
}

function skillKey(operatorId: string, skillId: string, castId?: string): string {
  return `${operatorId}\u0000${skillId}\u0000${castId ?? ''}`;
}

export function combatSkillProgramKey(program: CompiledSkillProgram, castId?: string): string {
  return skillKey(program.operatorId, program.skillId, castId);
}

/** 同一技能身份只能绑定同一个已编译程序对象。 */
export class CombatSkillPrograms {
  readonly #entries = new Map<string, CombatSkillProgramBinding>();
  readonly #casts = new Map<string, readonly CompiledSkillProgram[]>();

  /** 复制固定定义与已提交的施放。未来技能块由候选排程提供，不能从父分支带到新分支。 */
  fork(): CombatSkillPrograms {
    const branch = new CombatSkillPrograms();
    for (const [key, binding] of this.#entries) {
      branch.#entries.set(key, binding);
      if (binding.castId !== undefined) branch.planCast(binding.program, binding.castId);
    }
    return branch;
  }

  /** 换槽前后可能有多个候选技能共用同一施放 ID，明确选择时还要匹配技能 ID。 */
  planCast(program: CompiledSkillProgram, castId: string): void {
    if (!castId) throw new Error('combat cast id must not be empty');
    const planned = this.#casts.get(castId);
    const existing = planned?.find(item => item.skillId === program.skillId);
    if (existing === program) return;
    if (existing)
      throw new Error(
        `combat skill program '${combatSkillProgramKey(program, castId)}' is already bound to another definition`,
      );
    this.#casts.set(castId, planned ? [...planned, program] : [program]);
  }

  register(program: CompiledSkillProgram, castId?: string): CombatSkillProgramBinding {
    const key = combatSkillProgramKey(program, castId);
    const existing = this.#entries.get(key);
    if (existing !== undefined) {
      if (existing.program !== program) {
        throw new Error(`combat skill program '${key}' is already bound to another definition`);
      }
      return existing;
    }
    const binding: CombatSkillProgramBinding = {
      key,
      program,
      ...(castId === undefined ? {} : { castId }),
    };
    if (castId !== undefined) this.planCast(program, castId);
    this.#entries.set(key, binding);
    return binding;
  }

  get(operatorId: string, skillId: string, castId?: string): CompiledSkillProgram | undefined {
    return castId === undefined
      ? this.#entries.get(skillKey(operatorId, skillId))?.program
      : this.#casts
          .get(castId)
          ?.find(item => item.skillId === skillId && item.operatorId === operatorId);
  }

  forCast(castId: string): readonly CompiledSkillProgram[] | undefined {
    return this.#casts.get(castId);
  }

  findBySkillId(skillId: string): CompiledSkillProgram | undefined {
    for (const binding of this.#entries.values())
      if (binding.program.skillId === skillId) return binding.program;
    return undefined;
  }

  resolve(key: string): CombatSkillProgramBinding {
    const binding = this.#entries.get(key);
    if (binding === undefined) throw new Error(`combat skill program '${key}' does not exist`);
    return binding;
  }
}
