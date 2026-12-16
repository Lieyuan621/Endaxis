import {
  ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE,
  baseAttackFactor,
} from '../combat/attributes/operatorAttackAttributes';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import type { AttackComponents } from '../combat/state/foundationState';
import type { ResolvedOperatorPanel } from '../compiler/resolveOperatorPanel';
import { OPERATOR_ATTRIBUTES, type OperatorAttribute } from '../game-data/operatorDefinition';

function attackBreakdown(
  parts: AttackComponents,
  basicTotal: number,
  main: string,
  secondary: string,
  attributes: readonly { key: OperatorAttribute; value: number; coefficient: number }[],
) {
  const baseAttackTotal = parts.operatorBaseAttack + parts.weaponBaseAttack;
  const attributeContributions = attributes
    .map(({ key, value, coefficient }) => {
      return {
        key,
        value,
        coefficient,
        contribution: Math.floor(value) * coefficient,
        isMain: key === main,
        isSecondary: key === secondary,
      };
    })
    .sort(
      (left, right) =>
        Number(right.isMain) - Number(left.isMain) ||
        Number(right.isSecondary) - Number(left.isSecondary),
    );
  return {
    ...parts,
    basicTotal,
    baseAttackTotal,
    attackBonus: baseAttackTotal * parts.attackPercent + parts.flatAttack,
    attributeContributions,
    attributeBonus: attributeContributions.reduce((sum, row) => sum + row.contribution, 0),
  };
}

export type AttackBreakdown = ReturnType<typeof attackBreakdown>;

export function panelAttackBreakdown(
  panel: ResolvedOperatorPanel,
  values?: Readonly<Record<string, number>>,
) {
  if (!panel.attackDetail) return null;
  return attackBreakdown(
    panel.attackDetail,
    values?.Atk ?? panel.attackBeforeAttributeScalar,
    panel.mainAttribute,
    panel.secondaryAttribute,
    OPERATOR_ATTRIBUTES.map(key => ({
      key,
      value: values?.[key] ?? panel.attributes[key],
      coefficient:
        values?.[ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE[key]] ??
        baseAttackFactor(key, panel),
    })).filter(
      row =>
        row.key === panel.mainAttribute ||
        row.key === panel.secondaryAttribute ||
        row.coefficient !== 0,
    ),
  );
}

const attackFields = {
  strength: 'attackDetailStrength',
  agility: 'attackDetailAgility',
  intellect: 'attackDetailIntellect',
  will: 'attackDetailWill',
} as const;

export function receiptAttackAttribute(
  data: NonNullable<CombatReceiptEntry['data']>,
  key: OperatorAttribute,
) {
  const field = attackFields[key];
  const value = data[field],
    coefficient = data[`${field}Coefficient`];
  return {
    key,
    value: typeof value === 'number' ? value : NaN,
    coefficient: typeof coefficient === 'number' ? coefficient : NaN,
  };
}

/** 回执可能只有伤害总量。缺少分量时不从当前面板补值。 */
export function hitAttackBreakdown(data: NonNullable<CombatReceiptEntry['data']>) {
  const {
    attackDetailOperatorBase: operatorBaseAttack,
    attackDetailWeaponBase: weaponBaseAttack,
    attackDetailAttackPercent: attackPercent,
    attackDetailFlatAttack: flatAttack,
    attackDetailMainAttribute: main,
    attackDetailSecondaryAttribute: secondary,
    attackDetailActualBase: actual,
  } = data;
  if (
    typeof main !== 'string' ||
    typeof secondary !== 'string' ||
    typeof operatorBaseAttack !== 'number' ||
    typeof weaponBaseAttack !== 'number' ||
    typeof attackPercent !== 'number' ||
    typeof flatAttack !== 'number'
  )
    return null;
  const parts = { operatorBaseAttack, weaponBaseAttack, attackPercent, flatAttack };
  if (!Object.values(parts).every(Number.isFinite)) return null;
  const base =
    typeof actual === 'number' && Number.isFinite(actual)
      ? actual
      : (operatorBaseAttack + weaponBaseAttack) * (1 + attackPercent) + flatAttack;
  const attributes = OPERATOR_ATTRIBUTES.map(key => receiptAttackAttribute(data, key));
  if (attributes.some(row => !Number.isFinite(row.value) || !Number.isFinite(row.coefficient)))
    return null;
  return attackBreakdown(
    parts,
    base,
    main,
    secondary,
    attributes.filter(row => row.coefficient !== 0),
  );
}
