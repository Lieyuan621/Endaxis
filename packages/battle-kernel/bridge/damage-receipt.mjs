import { deriveHitId } from './projection.ts';
import { enums } from './schema.mjs';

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
const slotKeys = slots.map(slot => 'attackDetailSlot:' + slot);
const attributeKeys = ['Strength', 'Agility', 'Intellect', 'Will'].map(label => ({
  value: 'attackDetail' + label,
  coefficient: 'attackDetail' + label + 'Coefficient',
}));
const zoneKeys = enums.Zone.map(zone => ({
  combined: 'damageScale:' + zone,
  attacker: 'damageScale:' + zone + ':attacker',
  defender: 'damageScale:' + zone + ':defender',
}));
export const burstTypes = [undefined, 'Fire', 'Pulse', 'Cryst', 'Natural'];

// 初始化、天赋和常驻动作按操作程序绑定施放编号。装备事件只绑定动作编号。
export function effectCastId(meta, cast, origin) {
  if (cast) return meta.casts[cast]?.id;
  const action = meta.origins[origin];
  return action?.kind === 'equipment' ? undefined : action?.action;
}

export function beginHit(view, r) {
  const { meta, host, producer, buffs, collector } = view;
  const {
    source,
    target,
    id,
    owner,
    origin,
    cast,
    cause,
    part,
    forced,
    eligible,
    breaks,
    stagger,
    burst,
    physical,
    category,
    execution,
  } = r;
  const spellBurstType = burstTypes[burst];
  const reaction = burst ? 'spellBurst' : physical ? 'physicalInfliction' : undefined;
  const site = meta.hits[id],
    buff = cause?.kind === 'buff' ? buffs.get(cause.id) : undefined;
  const action = meta.origins[origin],
    originId = action?.action;
  const skillType = enums.Category[category - 1];
  const equipment = action?.kind === 'equipment';
  const castId = effectCastId(meta, cast, site.catalog || site.aggregate ? 0 : origin);
  const sourceId = host(source),
    targetId = host(target);
  const producedBy =
    cause || originId !== undefined || cast ? producer(cause, cast, owner, originId) : undefined;
  const hitIdentity = collector.nextHitIdentity(producedBy, sourceId, targetId);
  const stepKey = site.key;
  const hitId =
    site.hitId ??
    (castId === undefined || stepKey === undefined ? undefined : deriveHitId(castId, stepKey));
  const sourceActionId = site.aggregate
    ? castId
    : site.catalog
      ? buff?.sourceActionId
      : equipment
        ? originId
        : undefined;
  const executionActionId = execution
    ? cause?.kind === 'abilityEntity'
      ? meta.skills[execution]?.id
      : (meta.casts[cast]?.id ?? meta.skills[execution]?.id)
    : sourceActionId;
  const data = {
    damageType: site.type,
    ...(part ? { transferredSourceId: host(part) } : {}),
    ...(buff && {
      buffId: buff.definition.id,
      buffOwnerId: buff.reference.ownerId,
      buffInstanceId: buff.instanceId,
    }),
    ...(sourceActionId === undefined ? {} : { sourceActionId }),
    ...(skillType && skillType !== 'auxiliary' && site.type !== 'lifeDrain' ? { skillType } : {}),
    ...(hitIdentity === undefined
      ? {}
      : {
          hitIdentity,
          hitCriticalOverride: forced === -1 ? null : !!forced,
          ...(eligible ? { canBreakWeakness: true, breaksWeakness: !!breaks } : {}),
          ...(breaks ? { weaknessBreakStagger: stagger } : {}),
        }),
    ...(spellBurstType === undefined ? {} : { spellBurstType }),
    ...(stepKey === undefined ? {} : { stepKey }),
    ...(castId === undefined ? {} : { castId }),
    ...(hitId === undefined ? {} : { hitId }),
  };
  return {
    source,
    site,
    data,
    reaction,
    mods: [],
    direct: {
      sourceId: host(owner),
      sourceActionId: executionActionId,
      ...(buff ? { buffId: buff.definition.id, buff: buff.reference } : {}),
    },
    entry: {
      event: 'DamageApplied',
      sourceId,
      targetId,
      ...(producedBy === undefined ? {} : { producedBy }),
      ...(site.tags.length ? { damageTags: site.tags } : {}),
    },
  };
}

function buffSource(buff) {
  return {
    sourceId: buff.sourceId,
    sourceActionId: buff.sourceActionId,
    buff: buff.reference,
    buffId: buff.definition.id,
  };
}

export function damageDetail(view, hit, name, r) {
  const { meta, buffs } = view;
  const { site, mods, data, source, direct } = hit;

  switch (name) {
    case 'Adjustment':
      mods.push({
        kind: 'damageScale',
        ...(r.buff ? buffSource(buffs.get(r.buff)) : direct),
        side: enums.Side[r.side - 1],
        zone: enums.Zone[r.zone - 1],
        addition: r.addition,
        ...(r.consumed ? { consumedStacks: 1 } : {}),
      });
      break;
    case 'Multiply':
      mods.push({
        kind: 'multiplyValue',
        ...buffSource(buffs.get(r.buff)),
        side: enums.Side[r.side - 1],
        multiplier: r.value,
      });
      break;
    case 'Modifier': {
      const zone = r.zone ? { zone: enums.Zone[r.zone - 1] } : {};
      if (!r.origin) {
        mods.push({ ...meta.damageSources[source][r.id - 1], ...zone });
        break;
      }
      const origin =
        r.origin === 1
          ? { sourceId: hit.entry.sourceId, sourceActionId: meta.skills[r.id]?.id }
          : r.origin === 2
            ? buffSource(buffs.get(r.id))
            : direct;
      mods.push({
        kind: 'attribute',
        ...origin,
        side: enums.Side[r.side - 1],
        attribute: meta.strings[r.attribute],
        slot: slots[r.slot],
        value: r.value,
        ...zone,
      });
      break;
    }
    case 'Panel': {
      data.attack = r.attack;
      const panel = meta.operatorPanels[source - 1];
      if (!panel.attackDetail) break;
      data.attackDetailRawBase = r.raw;
      data.attackDetailArmedBase = r.armed;
      data.attackDetailActualBase = r.actual_base;
      if (r.has_minimum) data.attackDetailMinimum = r.minimum;
      if (r.has_maximum) data.attackDetailMaximum = r.maximum;
      data.attackDetailOperatorBase = panel.attackDetail.operatorBaseAttack;
      data.attackDetailWeaponBase = panel.attackDetail.weaponBaseAttack;
      data.attackDetailMainAttribute = panel.mainAttribute;
      data.attackDetailSecondaryAttribute = panel.secondaryAttribute;
      data.attackDetailAttackPercent = r.slots[1];
      data.attackDetailFlatAttack = r.slots[2];
      for (let i = 0; i < slotKeys.length; i++) data[slotKeys[i]] = r.slots[i];
      for (let i = 0; i < attributeKeys.length; i++) {
        const keys = attributeKeys[i];
        data[keys.value] = r.attributes[i];
        data[keys.coefficient] = r.coefficients[i];
      }
      break;
    }
    case 'DamageZones':
      for (let i = 0; i < zoneKeys.length; i++) {
        const keys = zoneKeys[i];
        data[keys.combined] = r.combined[i];
        data[keys.attacker] = r.attacker[i];
        data[keys.defender] = r.defender[i];
      }
      break;
    case 'DamageFormula':
      data.baseDamage = r.base;
      data.finalAttackValue = r.final_attack;
      data.calculationMultiplier = r.calculation;
      data.directDamageMultiplier = r.direct;
      data.damageScaleMultiplier = r.scales;
      if (r.finisher !== 1) data.finisherMultiplier = r.finisher;
      if (r.transferred) data.damageTransferMultiplier = r.transfer;
      if (site.snapshot) {
        data.usesAttackSnapshot = true;
        data.currentAttack = r.current_attack;
      }
      data.canCritical = r.can_critical;
      data.criticalRate = r.chance;
      data.criticalDamageIncrease = r.increase;
      data.criticalExpectationMultiplier = r.average;
      data.enemyDefense = r.defense;
      data.enemyResistancePercent = r.percent;
      if (r.has_base_percent) data.enemyBaseResistancePercent = r.base_percent;
      data.damageTakenMultiplier = r.taken;
      data.weaknessDamageMultiplier = r.weakness;
      data.shelterDamageMultiplier = r.shelter;
      data.resistancePercentMultiplier = r.percent_factor;
      if (r.has_level) data.levelCoefficient = r.level_factor;
      data.standardCalculation = site.standard;
      data.sourceLevel = meta.operatorPanels[source - 1].level;
      if (site.standard) data.skillMultiplierPercent = r.scale_percent;
      if (r.matched && site.scale) data.skillMultiplierSourceKey = site.scale;
      if (r.split) {
        data.artsIntensityMultiplier = r.factor;
        if (site.aggregate) data.spellBurstEnhanceFactor = r.factor;
        else data.additionalScaleMultiplier = r.extra;
      }
      if (r.has_intensity) data.artsIntensity = r.intensity;
      if (hit.reaction) data.reactionDamageKind = hit.reaction;
      break;
  }
}

export function damageReceipt(hit, r, calculation) {
  const { entry, site, data, mods } = hit;
  // 命中已出栈，直接补齐本次独占的标量数据。收集器接管并冻结这份字典。
  data.value = r.value;
  data.damageBeforeAbsorption = r.before_absorption;
  data.actualDamage = r.actual;
  data.remainingHealth = r.remaining;
  data.isCritical = r.critical;
  data.criticalMultiplier = r.multiplier;
  data.defenseMultiplier = r.defense;
  data.resistanceMultiplier = r.resistance;
  data.weaknessShelterMultiplier = r.weakness_shelter;
  data.runtimeExtensionMultiplier = 1;
  data.igniteMultiplier = r.ignite;
  data.physicalInflictionMultiplier = r.physical;
  data.nonCriticalDamage = r.normal;
  data.criticalDamage = r.critical_damage;
  data.expectedDamage = r.expected;
  if (site.type === 'lifeDrain') {
    data.baseDamage = r.before_absorption;
    data.finalAttackValue = r.before_absorption;
    data.canCritical = false;
  }
  if (mods.length) entry.appliedDamageModifiers = mods;
  if (calculation) entry.skillMultiplierCalculation = calculation;
  entry.data = data;
  return entry;
}
