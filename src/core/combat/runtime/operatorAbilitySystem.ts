/** 组装干员能力系统。每个技能按定义顺序推进一次共享冷却，再推进已激活的施放。 */
import type { CombatRuntimeOperator } from './combatRuntimeEnvironment';
import { AbilitySystemRuntime, type AbilitySystemHooks } from '../abilities/abilitySystemRuntime';
import type { AbilitySystemState } from '../state/abilityState';
import type { OperatorHost } from './operatorHost';
import type { SkillRuntime } from '../skills/skillRuntime';
import { COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';

interface OperatorAbilitySystemOptions {
  readonly operator: CombatRuntimeOperator & Pick<OperatorHost, 'cooldowns'>;
  readonly state?: AbilitySystemState;
  readonly skills: readonly SkillRuntime[];
  readonly runtime: AbilitySystemHooks;
  readonly onCooldownReady?: (skillId: string) => void;
}

export function bindOperatorAbilitySystem(
  options: OperatorAbilitySystemOptions,
): AbilitySystemRuntime {
  const { operator } = options;
  return new AbilitySystemRuntime(
    {
      ...options.runtime,
      buffRuntime: operator.buffRuntime,
      skills: options.skills,
      skillDefinitions: Array.from(operator.cooldowns.values(), binding => binding.program),
      skillTickPlan: Array.from(operator.cooldowns, ([skillId, binding]) => {
        if (binding.cooldown.runtimeState.timer === undefined) return { skillId };
        return {
          skillId,
          advanceCooldown: deltaSeconds => {
            if (binding.cooldown.ready) return;
            const recoveryScalar =
              binding.program.skillType === 'comboSkill'
                ? (operator.buffRuntime?.getAttributeValue?.('ComboSkillCooldownRecoveryScalar') ??
                  1)
                : 1;
            if (!Number.isFinite(recoveryScalar) || recoveryScalar < 0) {
              throw new RangeError(
                `combo skill cooldown recovery scalar of '${operator.operatorId}' must be non-negative and finite, received ${recoveryScalar}`,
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
      skillSlotGroups: operator.skillSlotGroups,
      playerActionRoutes: operator.playerActionRoutes,
      playerActionModes: operator.playerActionModes,
      actionRuntime: operator.actionRuntime,
    },
    options.state,
  );
}
