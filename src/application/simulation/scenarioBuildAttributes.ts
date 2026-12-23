import type { AttributeModifierSlot } from '../../core/combat/attributes/combatAttributes';
import type { ScenarioDocument } from '../../core/project/schema';
import { scenarioBuildInputs } from './scenarioBuildInputs';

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

/** 单独查询构筑，无需时间轴可编译。正常预览直接读取已加载的战斗程序。 */
export function resolveScenarioBuildAttributes(
  scenario: ScenarioDocument,
  service: { readOpeningAttributes(input: ScenarioDocument): ScenarioBuildAttributes },
): ScenarioBuildAttributes {
  const build = scenarioBuildInputs(scenario);
  return service.readOpeningAttributes({
    ...scenario,
    ...build,
    markers: [],
    connections: [],
    battle: { ...build.battle, prepFrames: 0, durationFrames: scenario.battle.durationFrames },
  });
}
