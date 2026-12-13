/** 能力实体子技能、投射物回调各自持有一份目录。分支沿用编号，程序按对象身份区分。 */
import type { CompiledAbilityEntityChildSkillProgram } from '../../compiler/combatProgram';

import { ProgramIndex } from '../runtime/programIndex';

export class CallbackSkillPrograms extends ProgramIndex<CompiledAbilityEntityChildSkillProgram> {
  constructor() {
    super('callback skill program');
  }

  override resolve(id: number, skillId?: string): CompiledAbilityEntityChildSkillProgram {
    const program = super.resolve(id);
    if (skillId !== undefined && program.skillId !== skillId)
      throw new Error(
        `callback skill program ${id} belongs to '${program.skillId}', expected '${skillId}'`,
      );
    return program;
  }
}
