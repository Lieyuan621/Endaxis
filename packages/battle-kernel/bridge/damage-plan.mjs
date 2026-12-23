import { requireRule, Unsupported } from './errors.mjs';
import { pascal, expr } from './operands.mjs';
import { target } from './targets.mjs';
import { tag } from './schema.mjs';
import {
  DAMAGE_RESISTANCE_ATTRIBUTES,
  EQUIPMENT_DAMAGE_SCALE_ATTRIBUTES,
  deriveAnonymousDamageStepKey,
} from './prepare.ts';

const list = value => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
const slots = [
  'baseAddition',
  'baseMultiplier',
  'baseFinalAddition',
  'baseFinalMultiplier',
  'addition',
  'multiplier',
  'finalAddition',
  'finalMultiplier',
];

// 标识表在整份程序中只写一次；组合标签、倍率分区和触发规则由 Rust 解析。
export function damageTags(b) {
  const group = name => ({ tag: b.key(name), attribute: b.key(name + 'DamageIncrease') });
  return {
    normal: group('normalAttack'),
    skill: group('normalSkill'),
    combo: group('comboSkill'),
    ultimate: group('ultimateSkill'),
    fire_burst: group('fireBurst'),
    electric_burst: group('electricBurst'),
    cryo_burst: group('cryoBurst'),
    nature_burst: group('natureBurst'),
    fire_abnormal: group('fireAbnormal'),
    electric_abnormal: group('electricAbnormal'),
    cryo_abnormal: group('cryoAbnormal'),
    nature_abnormal: group('natureAbnormal'),
    broken: b.key('damageToStaggeredEnemyIncrease'),
    power: b.key('powerAttack'),
    plunge: b.key('plungingAttack'),
    dash: b.key('dashAttack'),
    fire_initial: b.key('fireAbnormalInitial'),
    shatter: b.key('shatter'),
    weakness: b.key('canBreakWeakness'),
    crush: b.key('crush'),
    airborne: b.key('airborne'),
    knock_down: b.key('knockDown'),
    fracture: b.key('fracture'),
  };
}

function instant(b, m, slot, operand) {
  return {
    attribute: b.key(m.attribute),
    side: tag('Side', m.targetSide),
    slot: { kind: pascal(slot) },
    value: b.value(operand),
  };
}
function adjustment(b, m) {
  return { side: tag('Side', m.side), zone: tag('Zone', m.zone), addition: b.value(m.addition) };
}
export function damageProcessor(b, p) {
  switch (p.kind) {
    case 'damageScale':
      return { kind: 'Zone', value: adjustment(b, p) };
    case 'multiplyValue':
      return {
        kind: 'Multiply',
        after: p.timing === 'afterCalculation',
        normal: p.targetHealthTypes.includes('normal'),
        factor: p.scale,
      };
    case 'instantAttribute':
      return {
        kind: 'Instant',
        values:
          'slot' in p.values
            ? [instant(b, p, p.values.slot, p.values.value)]
            : slots.map(k => instant(b, p, k, p.values[k])),
      };
    default:
      throw new Unsupported('damage processor ' + p.kind);
  }
}

// 静态来源独立于具体命中。元素和技能筛选留到选择实际攻击者后进行。
export function panelBonuses(b, o, who) {
  const records = (b.meta.damageSources[who] = []);
  const bonuses = [];
  function record(mod, attribute, slot, deck, element = 0, categories = []) {
    const { source, value } = mod;
    if (value === 0) return;
    const id = !source
      ? 0
      : records.push({
          kind: 'attribute',
          panelSource: source,
          sourceId: o.operatorId,
          side: 'attacker',
          attribute,
          slot,
          value,
        });
    bonuses.push({
      key: b.key(attribute),
      source: id,
      value,
      deck,
      addition: slot === 'addition',
      element,
      categories,
    });
  }
  for (const m of o.panel.receipt) {
    if (m.source.kind !== 'equipment' || m.stat !== 'attack') continue;
    if (m.operation === 'percent') record(m, 'Atk', 'baseMultiplier', true);
    if (m.operation === 'flat') record(m, 'Atk', 'baseFinalAddition', true);
  }
  for (const m of o.panel.combatModifiers ?? []) {
    if (m.kind === 'staticDamageIncrease') {
      const name = m.target === 'battleSkill' ? 'normalSkill' : m.target;
      record(m, name + 'DamageIncrease', 'addition', false);
    } else if (m.kind === 'damageScale') {
      const name = EQUIPMENT_DAMAGE_SCALE_ATTRIBUTES[m.target];
      if (name) record(m, name, m.slot, true);
    } else if (m.kind === 'damageBonus') {
      const categories = list(m.skillTypes).map(k => tag('Category', k));
      for (const type of new Set(list(m.damageTypes))) {
        requireRule(DAMAGE_RESISTANCE_ATTRIBUTES[type], 'static damage bonus for ' + type);
        record(m, type + 'DamageIncrease', 'addition', false, b.key(type), categories);
      }
    }
  }
  return bonuses;
}

function calculation(b, x, poise) {
  if (poise) return { kind: 'Poise' };
  switch (x.calculation) {
    case undefined:
    case 'standard':
      return { kind: 'Standard' };
    case 'breakingAttack':
      return { kind: 'Breaking', multiplier: x.calculationMultiplier ?? 1 };
    case 'attribute':
      return {
        kind: 'Attribute',
        target: x.attributeSource === 'target',
        key: b.key(x.calculationAttribute),
        addition: b.value(x.calculationAddition ?? 0),
      };
    case 'definite':
      return {
        kind: 'Definite',
        value: b.value(x.calculationValue),
        multiplier:
          x.calculationValueScale === undefined ? undefined : b.value(x.calculationValueScale),
      };
    default:
      throw new Unsupported('damage calculation ' + x.calculation);
  }
}

// 只保留动作声明的类型、属性编号和操作数。属性值和所有相乘、取整均在命中时求值。
export function compileHit(b, scope, step, callSite, node) {
  const x = step.parameters,
    catalog = step.kind === 'dealAttackScaledDamage',
    poise = step.kind === 'dealStagger',
    type = x.damageType,
    resistance = DAMAGE_RESISTANCE_ATTRIBUTES[type],
    tags = x.tags ?? [],
    scale = expr(x.attackScale),
    base = calculation(b, x, poise);
  const route = poise || resistance ? 'Normal' : pascal(type);
  if (route === 'LifeDrain')
    requireRule(
      !x.takeAttackSnapshot &&
        base.kind !== 'Breaking' &&
        x.stagger === undefined &&
        !x.instantAttributeModifiers?.length &&
        !x.instantDamageScaleModifiers?.length,
      'life-drain calculation or processors',
    );
  requireRule(!x.takeAttackSnapshot || base.kind === 'Standard', 'non-standard attack snapshot');
  const explicit = x.target === 'actionInputTarget' || typeof x.target === 'object';
  const query = catalog
    ? { kind: 'Owner' }
    : x.target === 'actionInputTarget'
      ? { kind: 'Input' }
      : explicit
        ? target(b, x.target)
        : { kind: 'Enemy' };
  const stagger = poise ? x.value : x.stagger;
  const factor = poise ? x.valueMultiplier : x.staggerMultiplier;
  const hit = b.hits.push({
    base,
    snapshot: !!x.takeAttackSnapshot,
    route: { kind: route },
    instant: (x.instantAttributeModifiers ?? []).map(m => instant(b, m, m.slot, m.value)),
    adjustments: (x.instantDamageScaleModifiers ?? []).map(m => adjustment(b, m)),
    default_actor: scope.who ?? 0,
    can_critical: !catalog || x.canCritical !== false,
    buff_damage: catalog,
    source: {
      kind:
        catalog || x.attacker === 'actionSource'
          ? 'Source'
          : x.attacker === 'actionOwner'
            ? 'Owner'
            : 'Caster',
    },
    element: poise ? 0 : b.key(type),
    tags: tags.map(t => b.key(t)),
    gameplay_tags: (x.gameplayTags ?? []).map(t => b.key(t)),
    before_poise: !!x.staggerBeforeDamage,
    controlled_poise: !!x.staggerOnlyWhenCasterControlled,
    scale: b.value(scale ?? 0),
    poise: stagger === undefined ? undefined : b.value(stagger),
    poise_multiplier: factor === undefined ? undefined : b.value(factor),
  });
  if (x.takeAttackSnapshot) scope.snapshots?.push(hit);
  const aggregate = step.kind === 'catalogBurst';
  const key =
    catalog || poise || aggregate
      ? undefined
      : (step.key ?? deriveAnonymousDamageStepKey(callSite, node));
  b.meta.hits.push({
    key,
    hitId: step.hitId,
    snapshot: !!x.takeAttackSnapshot,
    catalog,
    aggregate,
    scale: catalog ? undefined : (scale?.key ?? scale?.blackboardKey),
    tags,
    type,
    standard: base.kind === 'Standard',
  });
  return {
    kind: 'Damage',
    hit,
    target: query,
    explicit: explicit || route === 'LifeDrain',
    always: x.alwaysNext !== false,
  };
}
