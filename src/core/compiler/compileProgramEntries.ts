/** 把宿主的调度点和事件响应绑定到所属动作图。每个入口保留完整的调用路径。 */
import type { AbilityEventResponse } from '../../../packages/game-data-contract/src/abilityEvents';
import type { ActionGraphReference } from '../../../packages/game-data-contract/src/actionGraph';
import type { AbilityEntityPassiveSkillDefinition } from '../../../packages/game-data-contract/src/skills';
import type {
  AbilityEvent,
  OperatorPassiveSkillDefinition,
  SkillActionProgramDefinition,
} from '../game-data/operatorDefinition';
import { resolveBlackboardValues } from './compileActionValues';
import type {
  CompiledGraphEntry,
  CompiledAbilityEventResponse,
  CompiledTimelineAction,
  CompiledOperatorPassiveProgram,
} from './combatProgram';

export type CompileEntry = (entry: ActionGraphReference, path: string) => CompiledGraphEntry;

export function compileTimelineActions(
  sequences: SkillActionProgramDefinition['scheduledSequences'],
  path: string,
  compile: CompileEntry,
): CompiledTimelineAction[] {
  return sequences.map(({ startFrame, endFrame, sequence }, index) => ({
    startFrame,
    ...(endFrame === undefined ? {} : { endFrame }),
    sequence: compile(sequence, `${path}[${index}].sequence`),
  }));
}

export function compileAbilityResponses<Event extends AbilityEvent>(
  responses: readonly AbilityEventResponse<Event>[],
  path: string,
  compile: CompileEntry,
): CompiledAbilityEventResponse<Event>[] {
  return responses.map(({ event, priority, sequence }, index) => ({
    event,
    priority,
    sequence: compile(sequence, `${path}.abilityEventResponses[${index}].sequence`),
  }));
}

export function compilePassiveProgram(
  passive: OperatorPassiveSkillDefinition | AbilityEntityPassiveSkillDefinition,
  level: number,
  source: 'skill' | 'upgrade',
  path: string,
  compile: CompileEntry,
): CompiledOperatorPassiveProgram {
  return {
    key: passive.key,
    initialBlackboard: resolveBlackboardValues(
      passive.blackboard,
      level,
      `${path}.blackboard`,
      source,
    ),
    enableSequence: compile(passive.enableSequence, `${path}.enableSequence`),
    ...(passive.abilityEventResponses === undefined
      ? {}
      : {
          abilityEventResponses: compileAbilityResponses(
            passive.abilityEventResponses,
            path,
            compile,
          ),
        }),
  };
}
