import type { CompiledSkillProgram } from '../../compiler/combatProgram';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { skillStateKey } from '../skills/combatSkillPrograms';
import {
  SkillRuntime,
  type RestoredSkill,
  type SkillRuntimeDependencies,
} from '../skills/skillRuntime';
import type { CombatOperatorState } from '../state/combatState';
import { TimedMarkerContainer, type TimedMarkerClock } from '../status/timedMarkers';
import type { CombatRuntimeOperator } from './combatRuntimeEnvironment';
import { bindOperatorSkillCooldowns, type SkillCooldownBinding } from './operatorSkillCooldowns';

/** 每个模拟分支只为一个干员绑定一次这些对象。固定技能和后续按需创建的施放共用它们。 */
export interface OperatorHost extends CombatRuntimeOperator {
  readonly entityBlackboard: ActionBlackboard;
  readonly cooldowns: ReadonlyMap<string, SkillCooldownBinding>;
  readonly skillStates: CombatOperatorState['skills'];
  readonly comboConditions: CombatOperatorState['comboConditions'];
  readonly timedMarkers: TimedMarkerContainer;
}

export function bindOperatorHost(
  operator: CombatRuntimeOperator,
  entityClock: TimedMarkerClock,
  globalScaled: TimedMarkerClock,
  saved?: CombatOperatorState,
): OperatorHost {
  const { operatorId, buffRuntime } = operator;
  const entityBlackboard =
    buffRuntime?.entityBlackboard ??
    (saved ? ActionBlackboard.bindRuntimeState(saved.blackboard) : new ActionBlackboard());
  if (saved) {
    if ((buffRuntime?.runtimeState ?? null) !== saved.buffs)
      throw new Error(
        `restored operator '${operatorId}' Buff target does not bind its saved state`,
      );
    if (entityBlackboard.runtimeState !== saved.blackboard)
      throw new Error(`restored operator '${operatorId}' Buff target uses another blackboard`);
  } else {
    entityBlackboard.assign(operator.initialEntityBlackboard);
  }
  return {
    ...operator,
    entityBlackboard,
    cooldowns: bindOperatorSkillCooldowns(operator, saved?.cooldowns),
    skillStates: saved?.skills ?? new Map(),
    comboConditions: saved?.comboConditions ?? new Map(),
    timedMarkers: new TimedMarkerContainer(
      operatorId,
      entityClock,
      undefined,
      saved?.timedMarkers,
      { globalScaled },
    ),
  };
}

export function bindOperatorSkill(
  owner: Pick<OperatorHost, 'operatorId' | 'entityBlackboard' | 'cooldowns' | 'skillStates'>,
  program: CompiledSkillProgram,
  dependencies: SkillRuntimeDependencies,
  restored?: RestoredSkill,
): SkillRuntime {
  const { operatorId, entityBlackboard, cooldowns, skillStates } = owner;
  if (program.operatorId !== operatorId)
    throw new Error(
      `skill '${program.skillId}' belongs to '${program.operatorId}', expected '${operatorId}'`,
    );
  const binding = cooldowns.get(program.skillId);
  if (!binding) throw new Error(`skill '${operatorId}:${program.skillId}' has no shared cooldown`);
  const key = skillStateKey(program.skillId, dependencies.castId);
  if (skillStates.get(key) !== restored?.state)
    throw new Error(`unexpected skill state '${operatorId}:${key}'`);
  const runtime = new SkillRuntime(
    program,
    {
      ...dependencies,
      entityBlackboard,
      cooldown: binding.cooldown,
      advancesCooldown: false,
    },
    restored,
  );
  if (!restored) skillStates.set(key, runtime.runtimeState);
  return runtime;
}
