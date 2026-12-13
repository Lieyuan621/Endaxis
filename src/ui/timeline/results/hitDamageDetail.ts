import { roundHitDamage } from './hitDamageDisplay';
import {
  ATTRIBUTE_MODIFIER_SLOTS,
  type AttributeModifierSlot,
  type DamageModifierSide,
} from '../../../../packages/game-data-contract/src/modifiers';
import { ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE } from '../../../core/combat/attributes/operatorAttackAttributes';
import { POISE_BREAK_BUFF_ID } from '../../../core/combat/buffs/poiseBreakBuffRuntime';
import {
  DAMAGE_SCALE_ZONES,
  type AppliedDamageModifier,
  type DamageScaleZone,
} from '../../../core/combat/damage/damageScale';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import type { ActionValueCalculation } from '../../../core/combat/state/foundationState';
import type { OperatorPanelContributionReceipt } from '../../../core/compiler/resolveOperatorPanel';
import type { OperatorAttribute } from '../../../core/game-data/operatorDefinition';
import type { HitDetailLabels } from './hitDetailLabels';

export interface HitDamageSources {
  randomMode: 'expected' | 'sampled';
  sourceDescription?: (entry: CombatReceiptEntry) => string | undefined;
  sourceLabel?: string;
  targetLabel?: string;
  damageZoneLabel?: (zone: DamageScaleZone) => string;
  buffLabel?: (item: AppliedDamageModifier) => string;
  operatorLabel?: (operatorId: string) => string;
  actionPresentation?: (
    ownerId: string,
    actionId: string,
  ) => { name: string; kind: string } | undefined;
  contributionSourceLabel: (
    entry: Pick<OperatorPanelContributionReceipt, 'source'>,
    sequence?: number,
  ) => string;
  damageTypeLabel: (value: string) => string;
  skillTypeLabel: (value: string) => string;
}

interface DetailRow {
  readonly order?: number;
  readonly expandsCriticalDetails?: boolean;
  readonly factor?: number;
  readonly tooltip?: string;
  readonly label: string;
  readonly detail?: string;
  readonly value: string;
}

interface DamageDetail {
  readonly attackFormulaTooltip?: string;
  readonly attributeSources: Readonly<Record<string, readonly DetailRow[]>>;
  readonly formulaTooltip?: string;
  readonly key: number;
  readonly headline: number;
  readonly expectedDamage: number;
  readonly criticalDamage: number;
  readonly nonCriticalDamage: number;
  readonly canCritical: boolean;
  readonly headlineLabel: string;
  readonly isForced: boolean;
  readonly attackValue: string;
  readonly criticalRateRaw: number;
  readonly criticalRateEffective: number;
  readonly criticalDamageIncrease: number;
  readonly criticalRateSources: readonly DetailRow[];
  readonly criticalDamageSources: readonly DetailRow[];
  readonly hasAttackModifiers: boolean;
  readonly attackSlotValues: Readonly<Record<AttributeModifierSlot, number | null>>;
  readonly attackSlotSources: Readonly<Record<AttributeModifierSlot, readonly DetailRow[]>>;
  readonly otherAttackSlots: readonly AttributeModifierSlot[];
  readonly attackDetail: AttackDetail | null;
  readonly contextRows: readonly DetailRow[];
  readonly baseRows: readonly (DetailRow & { kind: 'baseDamage' | 'skillMultiplier' })[];
  readonly skillMultiplierSources: readonly DetailRow[];
  readonly multiplierRows: readonly DetailRow[];
}

interface AttackAttributeContribution {
  readonly coefficient: number;
  readonly key: string;
  readonly value: number;
  readonly contribution: number;
  readonly isMain: boolean;
  readonly isSecondary: boolean;
}

interface AttackDetail {
  readonly formula: string;
  readonly basicTotal: number;
  readonly baseAttackTotal: number;
  readonly operatorBaseAttack: number;
  readonly weaponBaseAttack: number;
  readonly attackBonus: number;
  readonly flatAttack: number;
  readonly attackPercent: number;
  readonly attributeBonus: number;
  readonly attributeContributions: readonly AttackAttributeContribution[];
}
function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function num(value: unknown): string {
  return Math.floor(finiteNumber(value)).toLocaleString();
}

export function hitNumber(value: unknown): string {
  return roundHitDamage(finiteNumber(value)).toLocaleString();
}

const componentFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const factorFormat = new Intl.NumberFormat(undefined, {
  useGrouping: false,
  maximumFractionDigits: 3,
});

export function componentNumber(value: number): string {
  return componentFormat.format(value);
}
export function pct(value: unknown): string {
  return factorFormat.format(finiteNumber(value) * 100) + '%';
}
function mult(value: unknown): string {
  return 'x' + factorFormat.format(finiteNumber(value));
}

function differsFromOne(value: number): boolean {
  return Math.abs(value - 1) > 0.000_001;
}

function renderModifierRows(
  props: HitDamageSources,
  labels: HitDetailLabels,
  items: readonly AppliedDamageModifier[],
  sequence: number,
): DetailRow[] {
  return items.map(item => {
    const name =
      item.panelSource !== undefined
        ? props.contributionSourceLabel({ source: item.panelSource }, sequence)
        : item.buffId !== undefined
          ? (props.buffLabel?.(item) ?? item.buffId)
          : ((item.sourceActionId === undefined
              ? undefined
              : props.actionPresentation?.(item.sourceId, item.sourceActionId)?.name) ??
            props.operatorLabel?.(item.sourceId) ??
            item.sourceId);
    let value: string;
    if (item.kind === 'multiplyValue') value = mult(item.multiplier);
    else if (item.kind === 'damageScale')
      value =
        item.zone === 'product'
          ? mult(1 + item.addition)
          : `${item.addition >= 0 ? '+' : ''}${pct(item.addition)}`;
    else {
      const signed = item.value >= 0 ? '+' : '';
      const absolute = ['Atk', 'strength', 'agility', 'intellect', 'will'].includes(item.attribute);
      value =
        item.slot === 'finalMultiplier' || item.slot === 'baseFinalMultiplier'
          ? mult(item.value)
          : item.slot === 'multiplier' || item.slot === 'baseMultiplier'
            ? `${signed}${pct(item.value)}`
            : item.attribute.endsWith('Resistance')
              ? `${signed}${item.value.toFixed(1)}%`
              : absolute
                ? `${signed}${componentNumber(item.value)}`
                : `${signed}${pct(item.value)}`;
      const factorAttribute = Object.entries(ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE).find(
        ([, attribute]) => attribute === item.attribute,
      )?.[0];
      const label =
        item.attribute === 'criticalRate'
          ? labels.criticalRate
          : item.attribute === 'criticalDamageIncrease'
            ? labels.criticalDamage
            : item.attribute === 'Atk'
              ? labels.attack
              : ['strength', 'agility', 'intellect', 'will'].includes(item.attribute)
                ? labels.attributeLabel(item.attribute)
                : factorAttribute !== undefined
                  ? `${labels.attributeLabel(factorAttribute)} ${labels.scalingCoefficient}`
                  : '';
      if (label) value = `${label} ${value}`;
    }
    return { label: name, value };
  });
}

function projectAttackDetail(
  data: CombatReceiptEntry['data'],
  labels: HitDetailLabels,
): AttackDetail | null {
  if (data === undefined || typeof data.attackDetailMainAttribute !== 'string') return null;
  if (typeof data.attackDetailSecondaryAttribute !== 'string') return null;
  const required = [
    data.attackDetailOperatorBase,
    data.attackDetailWeaponBase,
    data.attackDetailAttackPercent,
    data.attackDetailFlatAttack,
    data.attackDetailStrength,
    data.attackDetailAgility,
    data.attackDetailIntellect,
    data.attackDetailWill,
    data.attackDetailStrengthCoefficient,
    data.attackDetailAgilityCoefficient,
    data.attackDetailIntellectCoefficient,
    data.attackDetailWillCoefficient,
  ];
  if (required.some(value => typeof value !== 'number' || !Number.isFinite(value))) return null;
  const operatorBaseAttack = finiteNumber(data.attackDetailOperatorBase);
  const weaponBaseAttack = finiteNumber(data.attackDetailWeaponBase);
  const attackPercent = finiteNumber(data.attackDetailAttackPercent);
  const flatAttack = finiteNumber(data.attackDetailFlatAttack);
  const baseAttackTotal = operatorBaseAttack + weaponBaseAttack;
  const attributes = ['strength', 'agility', 'intellect', 'will'] as const;
  const values = {
    strength: finiteNumber(data.attackDetailStrength),
    agility: finiteNumber(data.attackDetailAgility),
    intellect: finiteNumber(data.attackDetailIntellect),
    will: finiteNumber(data.attackDetailWill),
  };
  const coefficients = {
    strength: finiteNumber(data.attackDetailStrengthCoefficient),
    agility: finiteNumber(data.attackDetailAgilityCoefficient),
    intellect: finiteNumber(data.attackDetailIntellectCoefficient),
    will: finiteNumber(data.attackDetailWillCoefficient),
  };
  const attributeContributions = attributes
    .map(key => ({
      key,
      value: values[key],
      coefficient: coefficients[key],
      contribution: Math.floor(values[key]) * coefficients[key],
      isMain: key === data.attackDetailMainAttribute,
      isSecondary: key === data.attackDetailSecondaryAttribute,
    }))
    .filter(row => coefficients[row.key] !== 0)
    .sort(
      (left, right) =>
        Number(right.isMain) - Number(left.isMain) ||
        Number(right.isSecondary) - Number(left.isSecondary),
    );
  const basicTotal = finiteNumber(
    data.attackDetailActualBase,
    baseAttackTotal * (1 + attackPercent) + flatAttack,
  );
  const rawBase = finiteNumber(data.attackDetailRawBase, baseAttackTotal);
  const attributeFormula = attributeContributions
    .map(
      row =>
        `${labels.attributeLabel(row.key)} ${Math.floor(row.value)} × ${componentNumber(row.coefficient)}`,
    )
    .join(' + ');
  const formula = [
    `${labels.attack} = ${labels.basicTotal} × (1 + ${labels.attributeBonus})`,
    `≈ ${componentNumber(basicTotal)} × (1 + ${attributeFormula || '0'})`,
    `≈ ${componentNumber(finiteNumber(data.attack))}`,
  ];
  // 基础四槽与最终四槽分阶段显示；不把 Buff 的最终乘数伪装成面板百分比加算。
  const slot = (name: string, fallback = 0) =>
    finiteNumber(data[`attackDetailSlot:${name}`], fallback);
  const armed = finiteNumber(data.attackDetailArmedBase, basicTotal);
  const bounded = (expression: string, value: number) => {
    if (typeof data.attackDetailMinimum === 'number' && value < data.attackDetailMinimum)
      return `max(${componentNumber(data.attackDetailMinimum)}, ${expression})`;
    if (typeof data.attackDetailMaximum === 'number' && value > data.attackDetailMaximum)
      return `min(${componentNumber(data.attackDetailMaximum)}, ${expression})`;
    return expression;
  };
  const baseValue = Math.min(
    finiteNumber(data.attackDetailMaximum, Infinity),
    Math.max(finiteNumber(data.attackDetailMinimum, -Infinity), rawBase + slot('baseAddition')),
  );
  const baseExpression = bounded(
    `(${componentNumber(rawBase)} + ${componentNumber(slot('baseAddition'))})`,
    rawBase + slot('baseAddition'),
  );
  const baseMultiplier =
    attackPercent < -1
      ? `max(0, 1 + ${componentNumber(attackPercent)})`
      : `(1 + ${componentNumber(attackPercent)})`;
  formula.push('', `${labels.basicTotal}:`);
  formula.push(`${baseExpression} × ${baseMultiplier} + ${componentNumber(flatAttack)}`);
  if (slot('baseFinalMultiplier', 1) !== 1)
    formula[formula.length - 1] =
      `(${formula[formula.length - 1]}) × ${componentNumber(slot('baseFinalMultiplier', 1))}`;
  formula[formula.length - 1] =
    bounded(
      formula[formula.length - 1]!,
      (baseValue * Math.max(0, 1 + attackPercent) + flatAttack) * slot('baseFinalMultiplier', 1),
    ) + ` ≈ ${componentNumber(armed)}`;
  if (
    slot('addition') !== 0 ||
    slot('multiplier') !== 0 ||
    slot('finalAddition') !== 0 ||
    slot('finalMultiplier', 1) !== 1
  ) {
    const multiplier =
      slot('multiplier') < -1
        ? `max(0, 1 + ${componentNumber(slot('multiplier'))})`
        : `(1 + ${componentNumber(slot('multiplier'))})`;
    const expression = `((${componentNumber(armed)} + ${componentNumber(slot('addition'))}) × ${multiplier} + ${componentNumber(slot('finalAddition'))}) × ${componentNumber(slot('finalMultiplier', 1))}`;
    formula.push(
      bounded(
        expression,
        ((armed + slot('addition')) * Math.max(0, 1 + slot('multiplier')) + slot('finalAddition')) *
          slot('finalMultiplier', 1),
      ) + ` ≈ ${componentNumber(basicTotal)}`,
    );
  }
  return {
    formula: formula.join('\n'),
    basicTotal,
    baseAttackTotal,
    operatorBaseAttack,
    weaponBaseAttack,
    attackBonus: baseAttackTotal * attackPercent + flatAttack,
    flatAttack,
    attackPercent,
    attributeBonus: attributeContributions.reduce((sum, row) => sum + row.contribution, 0),
    attributeContributions,
  };
}

export function signedNumber(value: number): string {
  return `${value >= 0 ? '+' : ''}${Math.ceil(value).toLocaleString()}`;
}

export function signedPercent(value: number): string {
  return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%`;
}

export function attackSlotValue(slot: AttributeModifierSlot, value: number | null): string {
  if (value === null) return '—';
  if (slot === 'baseFinalMultiplier' || slot === 'finalMultiplier') return mult(value);
  if (slot === 'baseMultiplier' || slot === 'multiplier') return signedPercent(value);
  return signedNumber(value);
}
function multiplierKeyLabel(
  labels: HitDetailLabels,
  key: string | undefined,
  fallback: string,
): string {
  return key === undefined ? fallback : (labels.skillMultiplierKeyLabel(key) ?? fallback);
}

function isNeutralFactor(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value - 1) < 0.000001;
}

type MultiplierTerm =
  | { readonly kind: 'base'; readonly value: number }
  | {
      readonly kind: 'addition' | 'factor';
      readonly value: number;
      readonly label: string;
      readonly detail?: string;
    }
  | { readonly kind: 'hitShare'; readonly value: number };

/** 各种倍率计算路径先转成同一套展示项；仅保留解释算式所需的明细。 */
function multiplierTerms(
  labels: HitDetailLabels,
  calculation: ActionValueCalculation,
  sourceKey: string | undefined,
): MultiplierTerm[] | undefined {
  if (calculation.sourceKind === 'skillBlackboard') {
    return [{ kind: 'base', value: calculation.result }];
  }
  if (calculation.sourceKind === 'skillSetting' && calculation.operation === 'multiply') {
    return [
      { kind: 'base', value: calculation.left },
      ...(isNeutralFactor(calculation.right)
        ? []
        : [
            {
              kind: 'factor' as const,
              label: labels.artsIntensity,
              value: calculation.right,
            },
          ]),
    ];
  }
  if (
    calculation.sourceKind === 'buffIdStackCount' ||
    calculation.sourceKind === 'buffTagStackCount'
  )
    return undefined;
  if (calculation.operation === 'assign') {
    return calculation.rightCalculation === undefined
      ? [{ kind: 'base', value: calculation.result }]
      : multiplierTerms(labels, calculation.rightCalculation, calculation.rightKey ?? sourceKey);
  }
  if (
    calculation.operation !== 'add' &&
    calculation.operation !== 'multiply' &&
    calculation.operation !== 'divide'
  )
    return undefined;
  const terms =
    calculation.leftCalculation === undefined
      ? ([{ kind: 'base', value: calculation.left }] satisfies MultiplierTerm[])
      : multiplierTerms(labels, calculation.leftCalculation, calculation.leftKey ?? sourceKey);
  if (terms === undefined) return undefined;
  if (calculation.operation === 'add') {
    if (Math.abs(calculation.right) < 0.000001) return terms;
    const bonus = calculation.rightCalculation;
    const stackDetail =
      bonus?.operation === 'multiply' && /(?:cnt|count|num|layers?)$/i.test(bonus.rightKey ?? '')
        ? `${labels.stacksDetail(componentNumber(bonus.right))} × ${pct(bonus.left)}`
        : undefined;
    return [
      ...terms,
      {
        kind: 'addition',
        label: multiplierKeyLabel(labels, calculation.rightKey, labels.multiplierAddition),
        value: calculation.right,
        ...(stackDetail === undefined ? {} : { detail: stackDetail }),
      },
    ];
  }
  const factor = calculation.operation === 'divide' ? 1 / calculation.right : calculation.right;
  if (!Number.isFinite(factor)) return undefined;
  if (isNeutralFactor(factor)) return terms;
  const stack = calculation.rightCalculation;
  const stackKind =
    stack?.sourceKind === 'buffIdStackCount'
      ? 'id'
      : stack?.sourceKind === 'buffTagStackCount'
        ? 'tag'
        : undefined;
  const stackName =
    stackKind === undefined || stack?.rightKey === undefined
      ? undefined
      : labels.buffStackSourceLabel?.(stackKind, stack.rightKey);
  if (stackName !== undefined)
    return [
      ...terms,
      {
        kind: 'factor',
        label: stackName,
        detail: labels.stacksDetail(componentNumber(calculation.right)),
        value: factor,
      },
    ];
  if (
    calculation.operation === 'multiply' &&
    calculation.rightKey === undefined &&
    calculation.rightCalculation === undefined &&
    /^atk_scale(?:_|$)/.test(calculation.leftKey ?? sourceKey ?? '') &&
    factor >= 0 &&
    factor <= 1
  )
    return [...terms, { kind: 'hitShare', value: factor }];
  return [
    ...terms,
    {
      kind: 'factor',
      label: multiplierKeyLabel(labels, calculation.rightKey, labels.fixedMultiplier),
      value: factor,
    },
  ];
}

export function skillMultiplierCalculationRows(
  labels: HitDetailLabels,
  calculation: ActionValueCalculation,
  sourceKey: string | undefined,
): DetailRow[] {
  const terms = multiplierTerms(labels, calculation, sourceKey);
  if (terms === undefined || terms.length === 0) return [];
  const displayedResult = terms.reduce(
    (value, term) =>
      term.kind === 'base'
        ? term.value
        : term.kind === 'addition'
          ? value + term.value
          : value * term.value,
    0,
  );
  if (
    !Number.isFinite(displayedResult) ||
    Math.abs(displayedResult - calculation.result) >
      0.0001 * Math.max(1, Math.abs(calculation.result))
  )
    return [];
  // 只有基础倍率时，主行已给出结果；不额外显示无计算步骤的展开区。
  if (terms.length === 1 && terms[0]?.kind === 'base') return [];
  return terms.map(term =>
    term.kind === 'base'
      ? {
          label: labels.baseMultiplier,
          value: pct(term.value),
        }
      : term.kind === 'hitShare'
        ? { label: labels.hitFraction, value: pct(term.value) }
        : {
            label: term.label,
            ...(term.detail === undefined ? {} : { detail: term.detail }),
            value:
              term.kind === 'addition'
                ? `${term.value >= 0 ? '+' : ''}${pct(term.value)}`
                : mult(term.value),
          },
  );
}

/** 只展开当前命中页的冻结数值，详情不读取当前构筑或活动战斗状态。 */
export function projectHitDamageDetail(
  entry: CombatReceiptEntry,
  props: HitDamageSources,
  labels: HitDetailLabels,
): DamageDetail {
  const data = entry.data ?? {};
  const actualValue = finiteNumber(data.value);
  const expectedDamage = finiteNumber(data.expectedDamage, actualValue);
  const nonCriticalDamage = finiteNumber(data.nonCriticalDamage, actualValue);
  const criticalDamage = finiteNumber(data.criticalDamage, actualValue);
  const skillType = typeof data.skillType === 'string' ? data.skillType : null;
  const damageType = typeof data.damageType === 'string' ? data.damageType : null;
  const standardCalculation = data.standardCalculation === true;
  const damageScaleMultiplier = finiteNumber(data.damageScaleMultiplier, 1);
  const criticalRate = finiteNumber(data.criticalRate);
  const criticalRateEffective =
    data.canCritical === false ? 0 : Math.min(Math.max(criticalRate, 0), 1);
  const criticalDamageIncrease = finiteNumber(data.criticalDamageIncrease);
  const criticalExpectation = finiteNumber(data.criticalExpectationMultiplier, 1);
  const criticalMultiplier = finiteNumber(data.criticalMultiplier, 1);
  const isCritical = data.isCritical === true;
  const directMultiplier = finiteNumber(data.directDamageMultiplier, 1);
  const damageTakenMultiplier = finiteNumber(data.damageTakenMultiplier, 1);
  const resistanceMultiplier = finiteNumber(data.resistancePercentMultiplier, 1);
  const contextRows: DetailRow[] = [];
  if (entry.targetId && props.targetLabel) {
    contextRows.push({
      label: props.targetLabel,
      value: props.operatorLabel?.(entry.targetId) ?? entry.targetId,
    });
  }
  const sourceDescription = props.sourceDescription?.(entry);
  if (sourceDescription && props.sourceLabel) {
    contextRows.push({ label: props.sourceLabel, value: sourceDescription });
  }
  if (
    skillType !== null &&
    data.reactionDamageKind === undefined &&
    data.spellBurstType === undefined
  ) {
    contextRows.push({ label: labels.skillType, value: props.skillTypeLabel(skillType) });
  }
  if (damageType !== null) {
    contextRows.push({ label: labels.element, value: props.damageTypeLabel(damageType) });
  }
  const baseRows: DamageDetail['baseRows'] = [
    ...(standardCalculation
      ? [
          {
            kind: 'skillMultiplier' as const,
            label: labels.skillMultiplier,
            value: pct(finiteNumber(data.skillMultiplierPercent) / 100),
          },
        ]
      : []),
    { kind: 'baseDamage', label: labels.baseDamage, value: num(data.baseDamage) },
  ];
  const skillMultiplierSourceKey =
    typeof data.skillMultiplierSourceKey === 'string' ? data.skillMultiplierSourceKey : undefined;
  const skillMultiplierSources: DetailRow[] =
    entry.skillMultiplierCalculation === undefined
      ? []
      : skillMultiplierCalculationRows(
          labels,
          entry.skillMultiplierCalculation,
          skillMultiplierSourceKey,
        );
  const multiplierRows: DetailRow[] = [];
  const modifiers = entry.appliedDamageModifiers ?? [];
  const attributes = (side: DamageModifierSide, keys: readonly string[]) =>
    modifiers.filter(
      item => item.kind === 'attribute' && item.side === side && keys.includes(item.attribute),
    );
  const modifierRows = (items: readonly AppliedDamageModifier[]) =>
    renderModifierRows(props, labels, items, entry.sequence);
  const modifierTooltip = (items: readonly AppliedDamageModifier[]) =>
    modifierRows(items)
      .map(row => `${row.label} ${row.value}`)
      .join('\n') || undefined;
  const criticalTooltip = modifierTooltip(
    attributes('attacker', ['criticalRate', 'criticalDamageIncrease']),
  );
  const criticalSources = (attribute: 'criticalRate' | 'criticalDamageIncrease') =>
    attributes('attacker', [attribute]).map(item => {
      const row = modifierRows([item])[0]!;
      const value =
        item.kind === 'attribute' &&
        (item.slot === 'finalMultiplier' || item.slot === 'baseFinalMultiplier')
          ? mult(item.value)
          : item.kind === 'attribute'
            ? `${item.value >= 0 ? '+' : ''}${pct(item.value)}`
            : row.value;
      return { label: row.label, value };
    });
  const criticalRateSources = criticalSources('criticalRate');
  const criticalDamageSources = criticalSources('criticalDamageIncrease');
  const hasZones = DAMAGE_SCALE_ZONES.some(zone => typeof data[`damageScale:${zone}`] === 'number');
  const staggerSources = modifiers.filter(
    item =>
      item.kind === 'damageScale' && item.zone === 'product' && item.buffId === POISE_BREAK_BUFF_ID,
  );
  const staggerMultiplier = staggerSources.reduce(
    (value, item) => value * (item.kind === 'damageScale' ? 1 + item.addition : 1),
    1,
  );
  const zoneOrder: Record<DamageScaleZone, number> = {
    normal: 0,
    abnormalAndBurst: 1,
    race: 2,
    enhanced: 4,
    product: 5,
    vulnerable: 7,
    combo: 9,
  };
  if (hasZones) {
    for (const zone of DAMAGE_SCALE_ZONES) {
      if (zone === 'normal' && typeof data['damageScale:normal:attacker'] === 'number') {
        for (const side of ['attacker', 'defender'] as const) {
          const value = finiteNumber(data[`damageScale:normal:${side}`], 1);
          const sources = modifiers.filter(
            item => item.kind !== 'multiplyValue' && item.zone === zone && item.side === side,
          );
          if (!differsFromOne(value) && sources.length === 0) continue;
          multiplierRows.push({
            label: side === 'attacker' ? labels.damageBonus : labels.damageTaken,
            order: side === 'attacker' ? 0 : 8,
            detail: `${value >= 1 ? '+' : ''}${pct(value - 1)}`,
            value: mult(value),
            factor: value,
            tooltip: modifierTooltip(sources),
          });
        }
        continue;
      }
      const value =
        finiteNumber(data[`damageScale:${zone}`], 1) /
        (zone === 'product' && staggerMultiplier !== 0 ? staggerMultiplier : 1);
      const sources = modifiers.filter(
        item =>
          item.kind !== 'multiplyValue' && item.zone === zone && !staggerSources.includes(item),
      );
      if (!differsFromOne(value) && sources.length === 0) continue;
      const comboInstances = new Map(
        sources
          .filter(item => item.consumedStacks !== undefined)
          .map(
            item =>
              [
                item.buff ? `${item.buff.ownerId}:${item.buff.instanceId}` : item,
                item.consumedStacks!,
              ] as const,
          ),
      );
      multiplierRows.push({
        label: props.damageZoneLabel?.(zone) ?? labels.damageBonus,
        order: zoneOrder[zone],
        detail:
          zone === 'combo' && comboInstances.size > 0
            ? labels.stacksDetail(
                componentNumber(
                  [...comboInstances.values()].reduce((sum, count) => sum + count, 0),
                ),
              )
            : `${value >= 1 ? '+' : ''}${pct(value - 1)}`,
        value: mult(value),
        factor: value,
        tooltip: modifierTooltip(sources),
      });
    }
  } else if (differsFromOne(damageScaleMultiplier)) {
    multiplierRows.push({
      label: labels.damageBonus,
      order: 0,
      detail: damageScaleMultiplier >= 1 ? `+${pct(damageScaleMultiplier - 1)}` : undefined,
      value: mult(damageScaleMultiplier),
      factor: damageScaleMultiplier,
      tooltip: modifierTooltip(modifiers.filter(item => item.kind === 'damageScale')),
    });
  }
  const forced = typeof data.hitCriticalOverride === 'boolean' && data.canCritical === true;
  const useExpectation = props.randomMode === 'expected' && !forced;
  if (useExpectation) {
    multiplierRows.push({
      expandsCriticalDetails: true,
      label: labels.criticalExpectation,
      order: 3,
      tooltip: criticalTooltip,
      detail: `${pct(criticalRateEffective)} × ${pct(criticalDamageIncrease)}`,
      value: mult(criticalExpectation),
      factor: criticalExpectation,
    });
  } else {
    const criticalResult =
      data.canCritical === false
        ? labels.cannotCritical
        : isCritical
          ? labels.criticalHit
          : labels.nonCriticalHit;
    multiplierRows.push({
      expandsCriticalDetails: !forced,
      label: labels.criticalResult,
      order: 3,
      tooltip: forced ? undefined : criticalTooltip,
      detail: forced
        ? criticalResult
        : `${labels.criticalRate} ${pct(criticalRateEffective)} · ${criticalResult}`,
      value: mult(criticalMultiplier),
      factor: criticalMultiplier,
    });
  }
  if (differsFromOne(directMultiplier)) {
    multiplierRows.push({
      label: labels.directMultiplier,
      order: 6,
      tooltip: modifierTooltip([
        ...modifiers.filter(item => item.kind === 'multiplyValue'),
        ...attributes('attacker', ['weaknessDamageMultiplier']),
        ...attributes('defender', ['shelterDamageMultiplier']),
      ]),
      value: mult(directMultiplier),
      factor: directMultiplier,
    });
  }
  if (differsFromOne(damageTakenMultiplier)) {
    multiplierRows.push({
      label: labels.damageTaken,
      order: 8,
      detail: damageTakenMultiplier >= 1 ? `+${pct(damageTakenMultiplier - 1)}` : undefined,
      value: mult(damageTakenMultiplier),
      factor: damageTakenMultiplier,
    });
  }
  multiplierRows.push({
    label: labels.defenseMultiplier,
    order: 10,
    detail: labels.defenseDetail(num(data.enemyDefense)),
    value: mult(finiteNumber(data.defenseMultiplier, 1)),
    factor: finiteNumber(data.defenseMultiplier, 1),
  });
  if (typeof data.levelCoefficient === 'number') {
    multiplierRows.push({
      label: labels.levelCoefficient,
      order: 14,
      detail:
        typeof data.sourceLevel === 'number'
          ? labels.levelDetail(componentNumber(data.sourceLevel))
          : undefined,
      value: mult(data.levelCoefficient),
      factor: data.levelCoefficient,
      tooltip: modifierTooltip(
        attributes('attacker', ['IgniteDamageScalar', 'PhysicalInflictionDamageScalar']),
      ),
    });
  }
  if (typeof data.artsIntensityMultiplier === 'number') {
    multiplierRows.push({
      label: labels.artsIntensity,
      order: 15,
      detail:
        typeof data.artsIntensity === 'number'
          ? labels.artsIntensityDetail(componentNumber(data.artsIntensity))
          : undefined,
      value: mult(data.artsIntensityMultiplier),
      factor: data.artsIntensityMultiplier,
    });
  }
  if (differsFromOne(resistanceMultiplier)) {
    multiplierRows.push({
      label: labels.resistanceMultiplier,
      order: 11,
      tooltip: modifierTooltip(
        attributes('defender', [
          (
            {
              physical: 'PhysicalResistance',
              heat: 'FireResistance',
              electric: 'PulseResistance',
              cryo: 'CrystResistance',
              nature: 'NaturalResistance',
              ether: 'EtherResistance',
            } as Record<string, string>
          )[damageType ?? ''] ?? '',
        ]),
      ),
      detail:
        typeof data.enemyBaseResistancePercent === 'number' &&
        data.enemyBaseResistancePercent !== data.enemyResistancePercent
          ? `${pct(data.enemyBaseResistancePercent / 100)} → ${pct(finiteNumber(data.enemyResistancePercent) / 100)}`
          : pct(finiteNumber(data.enemyResistancePercent) / 100),
      value: mult(resistanceMultiplier),
      factor: resistanceMultiplier,
    });
  }
  for (const row of [
    {
      label: labels.staggerMultiplier,
      order: 12,
      factor: staggerMultiplier,
      tooltip: modifierTooltip(staggerSources),
    },
    {
      label: labels.finisherMultiplier,
      order: 13,
      factor: finiteNumber(data.finisherMultiplier, 1),
    },
    {
      label: labels.additionalScale,
      order: 16,
      factor: finiteNumber(data.additionalScaleMultiplier, 1),
    },
  ]) {
    if (differsFromOne(row.factor)) multiplierRows.push({ ...row, value: mult(row.factor) });
  }
  multiplierRows.sort((left, right) => (left.order ?? 0) - (right.order ?? 0));
  const formulaFactors = multiplierRows.map(
    row => `${row.label}（${componentNumber(row.factor ?? 1)}）`,
  );
  const formulaBase = standardCalculation
    ? `${labels.attack}（${componentNumber(finiteNumber(data.attack))}）\n× ${labels.skillMultiplier}（${componentNumber(finiteNumber(data.skillMultiplierPercent) / 100)}）`
    : `${labels.baseDamage}（${componentNumber(finiteNumber(data.baseDamage))}）`;
  const formulaResult = useExpectation ? expectedDamage : actualValue;
  let formulaLabel = useExpectation ? labels.expectedDamage : labels.actualDamage;
  if (forced)
    formulaLabel = data.hitCriticalOverride ? labels.forcedDamage : labels.forcedNonCriticalDamage;
  const formulaTooltip =
    typeof data.baseDamage === 'number'
      ? [
          formulaBase,
          ...formulaFactors.map(factor => `× ${factor}`),
          `≈ ${formulaLabel}（${hitNumber(formulaResult)}）`,
        ].join('\n')
      : undefined;
  const attackDetail = projectAttackDetail(entry.data, labels);
  const attackModifiers = attributes('attacker', ['Atk']);
  const attackSlotValues = Object.fromEntries(
    ATTRIBUTE_MODIFIER_SLOTS.map(slot => {
      const value = data[`attackDetailSlot:${slot}`];
      return [slot, typeof value === 'number' && Number.isFinite(value) ? value : null];
    }),
  ) as Record<AttributeModifierSlot, number | null>;
  const attackSlotSources = Object.fromEntries(
    ATTRIBUTE_MODIFIER_SLOTS.map(slot => [
      slot,
      modifierRows(attackModifiers.filter(item => item.kind === 'attribute' && item.slot === slot)),
    ]),
  ) as Record<AttributeModifierSlot, DetailRow[]>;
  return {
    formulaTooltip,
    attackFormulaTooltip: attackDetail?.formula,
    attributeSources: Object.fromEntries(
      (attackDetail?.attributeContributions ?? []).map(row => [
        row.key,
        [
          ...modifierRows(
            attributes('attacker', [
              row.key,
              ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE[row.key as OperatorAttribute],
            ]),
          ),
        ],
      ]),
    ),
    key: entry.sequence,
    headlineLabel: formulaLabel,
    headline: formulaResult,
    isForced: forced,
    expectedDamage,
    criticalDamage,
    nonCriticalDamage,
    canCritical: data.canCritical !== false,
    attackValue: num(data.attack),
    criticalRateRaw: criticalRate,
    criticalRateEffective,
    criticalDamageIncrease,
    criticalRateSources,
    criticalDamageSources,
    hasAttackModifiers: attackModifiers.length > 0,
    attackSlotValues,
    attackSlotSources,
    otherAttackSlots: (
      [
        'baseAddition',
        'baseMultiplier',
        'baseFinalAddition',
        'baseFinalMultiplier',
        'addition',
        'multiplier',
        'finalAddition',
        'finalMultiplier',
      ] as const
    ).filter(
      slot =>
        (attackSlotSources[slot].length > 0 ||
          (attackSlotValues[slot] !== null &&
            Math.abs(
              attackSlotValues[slot] -
                (slot === 'baseFinalMultiplier' || slot === 'finalMultiplier' ? 1 : 0),
            ) > 0.000_001)) &&
        (attackDetail === null || (slot !== 'baseMultiplier' && slot !== 'baseFinalAddition')),
    ),
    attackDetail,
    contextRows,
    baseRows,
    skillMultiplierSources,
    multiplierRows,
  };
}
