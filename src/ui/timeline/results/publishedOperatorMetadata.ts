import type { ResolvedOperatorPanel } from '../../../core/compiler/resolveOperatorPanel';
import {
  resolveOperatorPresentationFormKey,
  resolveOperatorSkillIcon,
} from '../library/operatorFormPresentation';
import type { OperatorPassiveUiSource } from '../../../core/projection/operatorPassiveUi';
import type {
  AbilityEntityDefinition,
  OperatorDefinition,
} from '../../../core/game-data/operatorDefinition';
import { listOperatorSkillDefinitionBindings } from '../../../core/game-data/operatorSkillDefinitions';
import type { ScenarioDocument } from '../../../core/project/schema';

/** 结果来源显示所需的最小事实，不复制技能树或模拟状态。 */
export interface PublishedOperatorMetadata {
  readonly slug: string;
  readonly assetSlug: string;
  readonly displayName: string | undefined;
  readonly element: OperatorDefinition['element'];
  readonly talents: readonly PublishedUpgradeMetadata[];
  readonly potentials: readonly PublishedUpgradeMetadata[];
  readonly skillKeys: readonly string[];
  /** 发布时捕获的角色专属 Buff 名称键，避免旧日志跟随后续定义编辑漂移。 */
  readonly buffDisplayNameKeys?: Readonly<Record<string, string>>;
  readonly passiveUi?: OperatorDefinition['passiveUi'];
  readonly timelineInteractions?: OperatorDefinition['timelineInteractions'];
  readonly entityDisplays?: ReadonlyMap<
    string,
    NonNullable<AbilityEntityDefinition['presentation']>
  >;
  readonly skillIcons?: Readonly<Record<string, string>>;
  /** 单个技能自己的等级来源，用作缺少独立本地化标题时的显示回退。 */
  readonly skillLevelSources?: Readonly<Record<string, string>>;
}

type PublishedUpgradeMetadata = Pick<OperatorDefinition['talents'][number], 'levels'> & {
  readonly passiveKeys: readonly string[];
};

export function capturePublishedOperatorMetadata(
  scenario: ScenarioDocument,
  index: { getOperator(slug: string): OperatorDefinition | null },
  panels: readonly Pick<ResolvedOperatorPanel, 'operatorId' | 'attributes'>[] = [],
): ReadonlyMap<string, PublishedOperatorMetadata> {
  const result = new Map<string, PublishedOperatorMetadata>();
  for (const track of scenario.tracks) {
    if (track === null) continue;
    const slug = track.operator?.operatorSlug;
    if (slug === undefined || result.has(slug)) continue;
    const definition = index.getOperator(slug);
    if (definition === null) continue;
    const bindings = listOperatorSkillDefinitionBindings(definition);
    const skills = definition.skills;
    const panel = panels.find(panel => panel.operatorId === track.id);
    const formKey = panel ? resolveOperatorPresentationFormKey(definition, panel.attributes) : null;
    result.set(slug, {
      slug: definition.slug,

      assetSlug: definition.assetSlug ?? slug,
      displayName: definition.displayName,
      element: definition.element,
      talents: definition.talents.map(({ levels, passiveSkills }) => ({
        levels,
        passiveKeys: (passiveSkills ?? []).map(skill => skill.key),
      })),
      potentials: definition.potentials.map(({ levels, passiveSkills }) => ({
        levels,
        passiveKeys: (passiveSkills ?? []).map(skill => skill.key),
      })),
      skillKeys: skills.map(skill => skill.key),
      passiveUi: definition.passiveUi && { ...definition.passiveUi },
      timelineInteractions:
        definition.timelineInteractions &&
        Object.fromEntries(
          Object.entries(definition.timelineInteractions).map(([key, rule]) => [
            key,
            { ...rule, entityIds: [...rule.entityIds] },
          ]),
        ),
      entityDisplays: new Map(
        Object.entries(definition.abilityEntityDefinitions ?? {}).flatMap(([id, entity]) =>
          entity.presentation ? [[id, { ...entity.presentation }] as const] : [],
        ),
      ),
      buffDisplayNameKeys: Object.fromEntries(
        Object.entries(definition.buffDefinitions ?? {}).flatMap(([id, buff]) =>
          buff.presentation?.nameKey ? [[id, buff.presentation.nameKey]] : [],
        ),
      ),
      skillIcons: Object.fromEntries(
        bindings.map(binding => [
          binding.skill.key,
          resolveOperatorSkillIcon(binding, formKey, definition),
        ]),
      ),
      skillLevelSources: Object.fromEntries(
        skills
          .filter(skill => skill.levelSource !== undefined)
          .map(skill => [skill.key, skill.levelSource!]),
      ),
    });
  }
  return result;
}

/** 同一次发布的实体名称、伤害归属和状态条必须使用相同的定义。 */
export function projectOperatorStatusSources(
  owners: ReadonlyMap<string, PublishedOperatorMetadata>,
) {
  const entityNames = new Map<string, string>();
  const damageBuffs = new Map<string, string>();
  const passives: OperatorPassiveUiSource[] = [];
  for (const [operatorId, operator] of owners) {
    if (operator.passiveUi) passives.push({ operatorId, definition: operator.passiveUi });
    for (const { entityIds, icon, nameKey } of Object.values(operator.timelineInteractions ?? {})) {
      const abilityEntityId = entityIds[0];
      if (abilityEntityId)
        passives.push({
          operatorId,
          groupedEntityIds: entityIds,
          definition: {
            kind: 'abilityEntityCount',
            placement: 'operator',
            abilityEntityId,
            icon,
            nameKey,
          },
        });
    }
    for (const [abilityEntityId, display] of operator.entityDisplays ?? []) {
      if (display.nameKey) entityNames.set(abilityEntityId, display.nameKey);
      if (display.damageDisplayBuffId)
        damageBuffs.set(abilityEntityId, display.damageDisplayBuffId);
      else
        passives.push({
          operatorId,
          definition: { kind: 'abilityEntityCount', abilityEntityId, ...display },
        });
    }
  }
  return { entityNames, damageBuffs, passives };
}
