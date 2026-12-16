import type { AttackBreakdown } from '../../core/projection/attackBreakdown';

export interface StatSource {
  readonly label: string;
  readonly value: string;
}

export interface StatDetailRow extends StatSource {
  readonly indent: number;
  readonly dim?: boolean;
  readonly isMain?: boolean;
  readonly isSecondary?: boolean;
}

export function attackDetailLabels(t: (key: string, values?: Record<string, string>) => string) {
  return {
    basicTotal: t('statDetail.basicTotal'),
    baseAttack: t('statDetail.baseAtk'),
    operatorAttack: t('statDetail.operatorAtk'),
    weaponAttack: t('statDetail.weaponAtk'),
    attackBonus: t('statDetail.atkBonus'),
    flatAttack: t('statDetail.flatAtk'),
    percentageAttack: t('statDetail.percentageAtk'),
    attributeBonus: t('statDetail.attributeBonus'),
    attributeLabel: (attribute: string) => t(`stats.${attribute}`),
    fromSource: (name: string) => t('statDetail.fromSource', { name }),
  };
}

export function attackDetailRows(
  detail: AttackBreakdown,
  labels: ReturnType<typeof attackDetailLabels>,
  format: {
    number: (value: number) => string;
    percent: (value: number) => string;
    signedNumber: (value: number) => string;
    signedPercent: (value: number) => string;
  },
  sources: {
    flat: readonly StatSource[];
    percent: readonly StatSource[];
    attributes?: Readonly<Record<string, readonly StatSource[]>>;
  },
): StatDetailRow[] {
  const lines: StatDetailRow[] = [];
  const add = (indent: number, label: string, value: string, dim = false) =>
    lines.push({ indent, label, value, dim });
  function contributions(indent: number, items: readonly StatSource[] = []) {
    for (const item of items) add(indent, labels.fromSource(item.label), item.value, true);
  }
  add(1, labels.basicTotal, format.number(detail.basicTotal));
  add(2, labels.baseAttack, format.number(detail.baseAttackTotal));
  add(3, labels.operatorAttack, format.number(detail.operatorBaseAttack), true);
  add(3, labels.weaponAttack, format.number(detail.weaponBaseAttack), true);
  add(2, labels.attackBonus, format.signedNumber(detail.attackBonus));
  add(3, labels.flatAttack, format.signedNumber(detail.flatAttack), true);
  contributions(4, sources.flat);
  add(3, labels.percentageAttack, format.percent(detail.attackPercent), true);
  contributions(4, sources.percent);
  add(1, labels.attributeBonus, format.signedPercent(detail.attributeBonus));
  for (const { key, contribution, isMain, isSecondary } of detail.attributeContributions) {
    lines.push({
      indent: 2,
      dim: true,
      isMain,
      isSecondary,
      label: labels.fromSource(labels.attributeLabel(key)),
      value: format.signedPercent(contribution),
    });
    contributions(3, sources.attributes?.[key]);
  }
  return lines;
}
