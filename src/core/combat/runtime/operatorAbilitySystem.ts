/** 组装干员能力系统。每个技能按定义顺序推进一次共享冷却，再推进已激活的施放。 */
import type { CombatOperatorProgram } from './combatRuntimeAssembly';
import {
  AbilitySystemRuntime,
  type AbilitySystemRuntimeOptions,
} from '../abilities/abilitySystemRuntime';
import type { AbilitySystemState } from '../state/abilityState';
import type { SkillCooldownBinding } from './operatorSkillCooldowns';
import type { SkillRuntime } from '../skills/skillRuntime';
import { COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';

export interface OperatorAbilitySystemOptions {
  readonly operator: CombatOperatorProgram;
  readonly state?: AbilitySystemState;
  readonly skills: readonly SkillRuntime[];
  readonly cooldowns: ReadonlyMap<string, SkillCooldownBinding>;
  readonly runtime: Omit<
    AbilitySystemRuntimeOptions,
    | 'skills'
    | 'skillDefinitions'
    | 'skillTickPlan'
    | 'skillSlotGroups'
    | 'playerActionRoutes'
    | 'playerActionModes'
    | 'buffRuntime'
    | 'actionRuntime'
  >;
  readonly onCooldownReady?: (skillId: string) => void;
}

export function bindOperatorAbilitySystem(
  options: OperatorAbilitySystemOptions,
): AbilitySystemRuntime {
  return new AbilitySystemRuntime(
    {
      ...options.runtime,
      buffRuntime: options.operator.buffRuntime,
      skills: options.skills,
      skillDefinitions: Array.from(options.cooldowns.values(), binding => binding.program),
      skillTickPlan: Array.from(options.cooldowns, ([skillId, binding]) => {
        if (binding.cooldown.runtimeState.timer === undefined) return { skillId };
        return {
          skillId,
          advanceCooldown: deltaSeconds => {
            if (binding.cooldown.ready) return;
            const recoveryScalar =
              binding.program.skillType === 'comboSkill'
                ? (options.operator.buffRuntime?.getAttributeValue?.(
                    'ComboSkillCooldownRecoveryScalar',
                  ) ?? 1)
                : 1;
            if (!Number.isFinite(recoveryScalar) || recoveryScalar < 0) {
              throw new RangeError(
                `combo skill cooldown recovery scalar of '${options.operator.operatorId}' must be non-negative and finite, received ${recoveryScalar}`,
              );
            }
            if (
              binding.cooldown.advance(deltaSeconds * COMBAT_FRAMES_PER_SECOND * recoveryScalar)
            ) {
              options.onCooldownReady?.(skillId);
            }
          },
        };
      }),
      skillSlotGroups: options.operator.skillSlotGroups,
      playerActionRoutes: options.operator.playerActionRoutes,
      playerActionModes: options.operator.playerActionModes,
      actionRuntime: options.operator.actionRuntime,
    },
    options.state,
  );
}
