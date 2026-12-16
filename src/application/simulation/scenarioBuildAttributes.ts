import { mapActiveBuffAttributes } from '../../core/combat/buffs/activeBuffAttributes';
import {
  CombatAttributeSet,
  type AttributeModifierSlot,
} from '../../core/combat/attributes/combatAttributes';
import type { ScenarioDocument } from '../../core/project/schema';
import { scenarioBuildInputs } from './scenarioBuildInputs';
import { resolveOperatorAttack } from '../../core/combat/attributes/operatorAttackAttributes';
import { resolveCombatSkillCooldownMultiplier } from '../../core/combat/runtime/operatorSkillCooldowns';
import type { ScenarioSimulationService } from './scenarioSimulationService';

export interface BuildAttributeModifier {
  readonly buffId: string;
  readonly sourceId: string;
  readonly sourceActionId: string;
  readonly attribute: string;
  readonly slot: AttributeModifierSlot;
  readonly value: number;
}
export interface ScenarioBuildAttributes {
  readonly operatorModifiers: ReadonlyMap<string, readonly BuildAttributeModifier[]>;
  readonly enemies: ReadonlyMap<string, Readonly<Record<string, number>>>;
  readonly operators: ReadonlyMap<string, Readonly<Record<string, number>>>;
}

/** 构筑属性在独立初始化环境中结算，不消费时间轴输入或推进战斗时间。 */
export function resolveScenarioBuildAttributes(
  scenario: ScenarioDocument,
  service: ScenarioSimulationService,
): ScenarioBuildAttributes {
  const build = scenarioBuildInputs(scenario);
  const { runtime, operators } = service.initializeCombat({
    ...scenario,
    ...build,
    markers: [],
    connections: [],
    battle: { ...build.battle, prepFrames: 0, durationFrames: scenario.battle.durationFrames },
  });
  const graph = runtime.stateGraph;
  const capture = (attributes: CombatAttributeSet<string>) =>
    Object.fromEntries(
      [...attributes.runtimeState.definitions.keys()].map(key => [key, attributes.get(key)]),
    );

  const operatorModifiers = new Map<string, BuildAttributeModifier[]>();
  for (const [id, { buffs }] of graph.operators) {
    const details = buffs
      ? mapActiveBuffAttributes(buffs, ({ identity, sourceActionId }, attribute, slot, value) => ({
          buffId: identity.definitionId,
          sourceId: identity.sourceId,
          sourceActionId,
          attribute,
          slot,
          value,
        }))
      : [];
    operatorModifiers.set(id, details);
  }
  const enemies = new Map<string, Record<string, number>>();
  for (const [id, { buffs }] of graph.enemies) {
    if (buffs) enemies.set(id, capture(new CombatAttributeSet(buffs.attributes)));
  }
  const operatorValues = new Map<string, Record<string, number>>();
  for (const operator of operators) {
    const state = graph.operators.get(operator.operatorId)?.buffs;
    if (!state || !operator.panel) continue;
    const attributes = new CombatAttributeSet(state.attributes);
    operatorValues.set(operator.operatorId, {
      ...capture(attributes),
      attack: resolveOperatorAttack(operator.panel, attributes).value,
      comboSkillCooldownMultiplier:
        resolveCombatSkillCooldownMultiplier(operator, 'comboSkill') *
        attributes.get('ComboSkillCooldownScalar'),
    });
  }
  return { operatorModifiers, enemies, operators: operatorValues };
}
