import {
  listOperatorSkillDefinitionBindings,
  type OperatorSkillDefinitionBinding,
} from '../../../core/game-data/operatorSkillDefinitions';
import { resolveImage } from '../../imageResources';
import { defaultOperatorSkillIconPath, getWeaponActionIconPath } from '../../gameAssetPaths';
import type { OperatorPanelAttributes } from '../../../core/compiler/resolveOperatorPanel';
import type { OperatorDefinition, OperationType } from '../../../core/game-data/operatorDefinition';
import { compareCombatNumbers } from '../../../core/math/combatNumbers.ts';

/** 按定义中的构筑条件和最终面板选择展示形态。 */
export function resolveOperatorPresentationFormKey(
  definition: Readonly<OperatorDefinition>,
  attributes: Readonly<OperatorPanelAttributes>,
): string | null {
  for (const group of definition.skillGroups) {
    for (const variant of group.presentationVariants ?? []) {
      if (
        compareCombatNumbers(
          attributes[variant.condition.left],
          attributes[variant.condition.right],
          variant.condition.operator,
        )
      ) {
        return variant.key;
      }
    }
  }
  return null;
}

/** 普通武器动作固定使用武器图标；其余按条件覆盖、指定名称、默认图标解析。 */
export function resolveOperatorSkillIcon(
  { skill, group }: Pick<OperatorSkillDefinitionBinding, 'skill' | 'group'>,
  formKey: string | null,
  operator: Pick<OperatorDefinition, 'slug' | 'assetSlug' | 'weaponType'>,
): string {
  const slug = operator.assetSlug ?? operator.slug;
  const fallback = defaultOperatorSkillIconPath(slug, operator.weaponType, skill.skillType);
  if (['basicAttack', 'plungingAttack', 'finisher'].includes(skill.skillType)) return fallback;
  const icon =
    (skill.useSkillGroupIcon
      ? group.presentationVariants?.find(variant => variant.key === formKey)?.icon
      : undefined) ?? skill.icon;
  return resolveImage(icon) ?? fallback;
}

/** 每个构筑只解析一次技能和形态。技能被多个组引用时沿用定义顺序的首个入口。 */
export function operatorSkillPresentation(
  definition: OperatorDefinition,
  attributes?: Readonly<OperatorPanelAttributes> | null,
) {
  const formKey = attributes ? resolveOperatorPresentationFormKey(definition, attributes) : null;
  const bindings = listOperatorSkillDefinitionBindings(definition);
  return {
    formKey,
    bindings,
    icon(type: OperationType, skillKey?: string): string {
      const binding = bindings.find(({ skill, group }) =>
        skillKey ? skill.key === skillKey : group.operationType === type,
      );
      return binding
        ? resolveOperatorSkillIcon(binding, formKey, definition)
        : getWeaponActionIconPath(definition.weaponType);
    },
  };
}
