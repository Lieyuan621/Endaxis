import type { ResolvedCombatStepForKind } from '../../compiler/combatProgram';
import type { ResolvedOperatorCombatModifier } from '../../compiler/resolveOperatorPanel';
import type { AppliedDamageModifier } from './damageScale';
/**
 * 把场景编译得到的干员面板和敌人静态输入冻结为单次玩家伤害快照。
 *
 * 这里只安装当前构筑已经解析的静态数值；Buff、即时修正、目标状态和随机暴击仍由命中生命周期
 * 在对应阶段提供。调用方必须按具体伤害步骤重新解析，避免带筛选条件的配装加成污染其他命中。
 */
import type {
  DamageType,
  UpgradeStaticDamageIncreaseTarget,
} from '../../game-data/operatorDefinition';
import { CombatAttributeSet, attributeModifierValues } from '../attributes/combatAttributes';
import {
  EQUIPMENT_DAMAGE_SCALE_ATTRIBUTES,
  resolveOperatorAttack,
} from '../attributes/operatorAttackAttributes';
import type { CombatEffectContext } from '../runtime/combatRuntimeAssembly';
import { captureAttackReceiptSnapshot } from './attackReceiptDetail';
import { DAMAGE_SCALE_ATTRIBUTE_KEYS, type DamageScaleAttributeKey } from './damageScaleAttributes';
import type {
  DamageResistanceSnapshot,
  PlayerDamageDefenderSnapshot,
} from './playerActiveDamageInput';
import {
  DAMAGE_RESISTANCES,
  usesDamageResistance,
  type ResistibleDamageType,
} from './damageResistance';
import type { PlayerDamageAttributeSnapshots } from './playerDamageContext';

type DamageStep = ResolvedCombatStepForKind<'dealDamage'>;

/** 安装敌人战斗属性，Buff 修改、伤害和治疗必须读取同一属性集。 */
export function initializeEnemyCombatAttributes(
  attributes: CombatAttributeSet<string>,
  defender: PlayerDamageDefenderSnapshot,
): void {
  for (const { type, resistance, damageTaken } of DAMAGE_RESISTANCES) {
    const input = defender.resistances[type];
    attributes.define(resistance, input.percent, {});
    attributes.define(damageTaken, input.damageTakenMultiplier, {});
  }
  // 与干员共用既有区间属性键及零基数；不额外猜造易伤属性的上下限。
  for (const attribute of DAMAGE_SCALE_ATTRIBUTE_KEYS) attributes.define(attribute, 0, {});
  // 1.4.4 AttributeMetaTable[63] 无上下限；敌方庇护进入既有公式的独立区间。
  attributes.define('shelterDamageMultiplier', defender.shelterDamageMultiplier, {});
  // WeakAction 可以把同一关键词载体挂到任意实体；敌人虽不主动攻击，仍须承载并显示该 Buff。
  attributes.define('weaknessDamageMultiplier', 1, {});
  // 保存减速状态的原生属性；木桩不据此模拟移动。
  attributes.define('SlowActionSpeedScalar', 0, {});
  // 木桩没有基础治疗加成；合约回血仍使用双方治疗属性及其 Buff 修正。
  attributes.define('healOutputIncrease', 0, {});
  attributes.define('healTakenIncrease', 0, {});
}

const DAMAGE_INCREASE_ATTRIBUTE: Partial<Record<DamageType, DamageScaleAttributeKey>> = {
  physical: 'physicalDamageIncrease',
  heat: 'heatDamageIncrease',
  electric: 'electricDamageIncrease',
  cryo: 'cryoDamageIncrease',
  nature: 'natureDamageIncrease',
  ether: 'etherDamageIncrease',
};

const STATIC_DAMAGE_INCREASE_ATTRIBUTE: Readonly<
  Record<UpgradeStaticDamageIncreaseTarget, DamageScaleAttributeKey>
> = {
  normalAttack: 'normalAttackDamageIncrease',
  battleSkill: 'normalSkillDamageIncrease',
  physical: 'physicalDamageIncrease',
  nature: 'natureDamageIncrease',
  electric: 'electricDamageIncrease',
  cryo: 'cryoDamageIncrease',
};

const EMPTY_DAMAGE_SCALES = Object.freeze(
  Object.fromEntries(DAMAGE_SCALE_ATTRIBUTE_KEYS.map(key => [key, 0])) as Record<
    DamageScaleAttributeKey,
    number
  >,
);

function calculationAttribute(
  step: DamageStep,
  side: 'attacker' | 'defender',
  attributes: CombatAttributeSet<string> | undefined,
) {
  if (
    step.parameters.calculation !== 'attribute' ||
    (step.parameters.attributeSource === 'target') !== (side === 'defender')
  )
    return;
  const attribute = step.parameters.calculationAttribute;
  if (attribute === undefined || !attributes?.has(attribute)) {
    throw new Error(
      `damage calculation attribute '${attribute ?? ''}' is not available on the ${side}`,
    );
  }
  return { calculationAttributeValue: attributes.get(attribute) };
}

/** 所有受击者在同一阶段冻结即时属性。只有敌人有独立的关卡基础抗性。 */
export function captureDamageDefender(
  step: DamageStep,
  base: PlayerDamageDefenderSnapshot | undefined,
  attributes: CombatAttributeSet<string> | undefined,
  modifiers?: readonly AppliedDamageModifier[],
): PlayerDamageAttributeSnapshots['defender'] {
  const type = step.parameters.damageType;
  const baseResistancePercent = usesDamageResistance(type)
    ? base?.resistances[type].percent
    : undefined;
  const calculation = calculationAttribute(step, 'defender', attributes);
  const modifierDetails = modifiers && { modifierDetails: [...modifiers] };
  if (!attributes) {
    if (!base) throw new Error('defender attributes are required');
    return {
      ...calculation,
      baseResistancePercent,
      ...EMPTY_DAMAGE_SCALES,
      ...base,
      ...modifierDetails,
    };
  }
  const scales = { ...EMPTY_DAMAGE_SCALES };
  for (const key of DAMAGE_SCALE_ATTRIBUTE_KEYS) scales[key] = attributes.get(key);
  const resistances = {} as Record<ResistibleDamageType, DamageResistanceSnapshot>;
  for (const { type, resistance, damageTaken } of DAMAGE_RESISTANCES)
    resistances[type] = {
      percent: attributes.get(resistance),
      damageTakenMultiplier: attributes.get(damageTaken),
    };
  return {
    ...calculation,
    baseResistancePercent,
    ...scales,
    defense: base?.defense ?? attributes.get('Def'),
    shelterDamageMultiplier: attributes.get('shelterDamageMultiplier'),
    breakingAttackDamageTakenMultiplier: base?.breakingAttackDamageTakenMultiplier ?? 1,
    resistances,
    ...modifierDetails,
  };
}

function includesValue<T>(filter: T | readonly T[], value: T): boolean {
  return Array.isArray(filter) ? filter.includes(value) : filter === value;
}

type DamageSnapshotContext =
  | CombatEffectContext
  | (Pick<CombatEffectContext, 'panel' | 'enemy'> & { readonly operatorId: string });

function resolveStaticDamageScales(
  context: DamageSnapshotContext,
  step: DamageStep,
  record: (
    modifier: ResolvedOperatorCombatModifier,
    attribute: string,
    slot: 'baseAddition' | 'addition',
  ) => void,
): Record<DamageScaleAttributeKey, number> {
  const result = { ...EMPTY_DAMAGE_SCALES };
  for (const modifier of context.panel?.combatModifiers ?? []) {
    if (modifier.kind === 'staticDamageIncrease') {
      result[STATIC_DAMAGE_INCREASE_ATTRIBUTE[modifier.target]] += modifier.value;
      record(modifier, STATIC_DAMAGE_INCREASE_ATTRIBUTE[modifier.target], 'addition');
      continue;
    }
    // 原生 damageScale 保留 BaseAddition/Addition 槽，已在属性集构造时安装；这里不能再加一次。
    if (modifier.kind === 'damageScale') {
      const attribute = EQUIPMENT_DAMAGE_SCALE_ATTRIBUTES[modifier.target];
      if (attribute !== undefined) record(modifier, attribute, modifier.slot);
      continue;
    }
    if (modifier.kind !== 'damageBonus') continue;
    if (!includesValue(modifier.damageTypes, step.parameters.damageType)) continue;
    if (
      modifier.skillTypes !== undefined &&
      (!('program' in context) || !includesValue(modifier.skillTypes, context.program.skillType))
    ) {
      continue;
    }
    const attribute = DAMAGE_INCREASE_ATTRIBUTE[step.parameters.damageType];
    if (attribute === undefined) {
      throw new Error(
        `static damage bonus for '${step.parameters.damageType}' has no recovered damage-scale attribute`,
      );
    }
    result[attribute] += modifier.value;
    record(modifier, attribute, 'addition');
  }
  return result;
}

/** 为一次标准玩家主动伤害冻结当前已闭环的静态攻防属性。 */
export function resolveStaticPlayerDamageSnapshots(
  context: DamageSnapshotContext,
  step: DamageStep,
  operatorAttributes: CombatAttributeSet<string>,
  enemyAttributes?: CombatAttributeSet<string>,
  /** 已解析的运行时来源明细；只补充记录，不再次施加数值。 */
  additionalModifierDetails?: {
    readonly attacker: readonly AppliedDamageModifier[];
    readonly defender: readonly AppliedDamageModifier[];
  },
  defenderOverride?: PlayerDamageAttributeSnapshots['defender'],
): PlayerDamageAttributeSnapshots {
  const panel = context.panel;
  if (panel === undefined) {
    throw new Error(
      `operator '${'program' in context ? context.program.operatorId : context.operatorId}' has no resolved panel`,
    );
  }
  const modifierDetails: AppliedDamageModifier[] = [];
  // Deck 的 Atk 槽位已按构筑面板合并；仅补回来源明细，不再次施加数值。
  for (const contribution of panel.receipt) {
    if (
      contribution.source.kind !== 'equipment' ||
      contribution.stat !== 'attack' ||
      contribution.value === 0
    )
      continue;
    const slot =
      contribution.operation === 'percent'
        ? 'baseMultiplier'
        : contribution.operation === 'flat'
          ? 'baseFinalAddition'
          : undefined;
    if (slot === undefined) continue;
    modifierDetails.push({
      kind: 'attribute',
      panelSource: contribution.source,
      sourceId: panel.operatorId,
      side: 'attacker',
      attribute: 'Atk',
      slot,
      value: contribution.value,
    });
  }
  const attackerDamageScales = resolveStaticDamageScales(
    context,
    step,
    (modifier, attribute, slot) => {
      if (modifier.source === undefined || !('value' in modifier) || modifier.value === 0) return;
      modifierDetails.push({
        kind: 'attribute',
        panelSource: modifier.source,
        sourceId: panel.operatorId,
        side: 'attacker',
        attribute,
        slot,
        value: modifier.value,
      });
    },
  );
  for (const key of DAMAGE_SCALE_ATTRIBUTE_KEYS)
    attackerDamageScales[key] += operatorAttributes.get(key);
  attackerDamageScales.damageToStaggeredEnemyIncrease +=
    ('program' in context
      ? context.program.statModifiers?.damageToStaggeredEnemyIncrease
      : undefined) ?? 0;
  const attack = resolveOperatorAttack(panel, operatorAttributes);
  if ('program' in context) {
    for (const attribute of ['criticalRate', 'damageToStaggeredEnemyIncrease'] as const) {
      const value = context.program.statModifiers?.[attribute];
      if (value === undefined || value === 0) continue;
      modifierDetails.push({
        kind: 'attribute',
        sourceId: context.program.operatorId,
        sourceActionId: context.program.skillId,
        side: 'attacker',
        attribute,
        slot: attribute === 'criticalRate' ? 'baseAddition' : 'addition',
        value,
      });
    }
  }
  if (additionalModifierDetails !== undefined)
    modifierDetails.push(...additionalModifierDetails.attacker);
  return {
    attacker: {
      modifierDetails,
      ...attackerDamageScales,
      attack: attack.value,
      attackDetail: captureAttackReceiptSnapshot(panel, operatorAttributes, attack),
      ...calculationAttribute(step, 'attacker', operatorAttributes),
      // 技能专属加成也在最终乘法之前求值；只读叠加，不污染其他技能或 Buff 命中。
      criticalRate: operatorAttributes.getWithAdditionalModifiers(
        'criticalRate',
        'program' in context && context.program.statModifiers?.criticalRate !== undefined
          ? [attributeModifierValues('baseAddition', context.program.statModifiers.criticalRate)]
          : [],
      ),
      criticalDamageIncrease: operatorAttributes.get('criticalDamageIncrease'),
      level: context.panel?.level,
      weaknessDamageMultiplier: operatorAttributes.get('weaknessDamageMultiplier'),
      igniteDamageMultiplier: operatorAttributes.get('IgniteDamageScalar'),
      physicalInflictionDamageMultiplier: operatorAttributes.get('PhysicalInflictionDamageScalar'),
    },
    defender:
      defenderOverride ??
      captureDamageDefender(
        step,
        context.enemy.defenderAttributes,
        enemyAttributes,
        additionalModifierDetails?.defender,
      ),
  };
}
