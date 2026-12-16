/**
 * 把场景轨道上的装备 Build 引用解析为按干员归属的定义贡献。
 * 这里只连接已有装备 DSL，不计算面板，也不安装运行时事件监听器。
 */
import type { ActionGraphDefinitionRepository } from './actionGraphDefinitionRepository';
import {
  type CompiledEquipmentContribution,
  type CompiledEquipmentModifierContribution,
  compileGearContributions,
  compileGearSetContribution,
  compileWeaponContributions,
  compileWeaponBuffDefinitions,
} from './compileEquipment';
import type { ScenarioDocument } from '../project/schema';
import {
  resolveScenarioBuilds,
  type ResolvedScenarioBuild,
  type ScenarioBuildIndex,
} from './resolveScenarioBuilds';

export interface CompiledScenarioOperatorEquipment {
  readonly operatorId: string;
  readonly contributions: readonly CompiledEquipmentContribution[];
  readonly buffDefinitions?: ReturnType<typeof compileWeaponBuffDefinitions>;
}

function collectContributions(
  { operator, weapon, gears, activeGearSets }: ResolvedScenarioBuild,
  programs: ActionGraphDefinitionRepository | 'modifiersOnly',
) {
  const attributes = { main: operator.mainAttribute, secondary: operator.secondaryAttribute };
  const contributions: CompiledEquipmentContribution[] = [];

  if (weapon !== null) {
    contributions.push(
      ...compileWeaponContributions(
        weapon.definition,
        weapon.instance.traitLevels,
        attributes,
        programs,
      ),
    );
  }

  for (const gear of gears) {
    contributions.push(
      ...compileGearContributions(gear.definition, gear.instance.artificingLevels, attributes),
    );
  }
  for (const gearSet of activeGearSets) {
    contributions.push(compileGearSetContribution(gearSet, attributes, programs));
  }
  return contributions;
}

/** 属性预览只解析词条的静态修正，不读取动作图、事件和 Buff。 */
export function compileEquipmentModifiers(
  build: ResolvedScenarioBuild,
): readonly CompiledEquipmentModifierContribution[] {
  return collectContributions(build, 'modifiersOnly');
}

export function compileResolvedScenarioEquipment(
  builds: readonly ResolvedScenarioBuild[],
  programs: ActionGraphDefinitionRepository,
): readonly CompiledScenarioOperatorEquipment[] {
  return builds.map(build => {
    const { track, weapon } = build;
    return {
      operatorId: track.id,
      contributions: collectContributions(build, programs),
      ...(weapon === null
        ? {}
        : {
            buffDefinitions: compileWeaponBuffDefinitions(weapon.definition, programs),
          }),
    };
  });
}

/** 按轨道顺序解析并编译上场干员的武器、装备词条与三件套贡献。 */
export function compileScenarioEquipment(
  scenario: ScenarioDocument,
  index: ScenarioBuildIndex,
  programs: ActionGraphDefinitionRepository,
): readonly CompiledScenarioOperatorEquipment[] {
  return compileResolvedScenarioEquipment(resolveScenarioBuilds(scenario, index), programs);
}
