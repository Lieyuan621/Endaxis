import { compileSetting } from './infliction.mjs';
import { compileHit } from './damage-plan.mjs';
import { Unsupported, requireRule } from './errors.mjs';
import { expr, pascal, elemental } from './operands.mjs';
import { tag } from './schema.mjs';
import { semanticRule } from './semantic.mjs';
import {
  FORCED_SPELL_STATUS_BUFFS,
  CHARACTER_INFLICTION_BUFFS,
  ELEMENTAL_ATTACHMENT_TAGS,
  NATIVE_ELEMENT_VALUES,
  globalTimeDilationSlots,
  curves,
  PHYSICAL_NO_GUARD_BUFF,
  PHYSICAL_INFLICTION_BUFFS,
  PHYSICAL_INFLICTION_TAGS,
} from './prepare.ts';

import { target, buffLookup } from './targets.mjs';
const entityFilters = (b, filters = []) =>
  filters.map(f => ({
    mode: { kind: pascal(f.queryType ?? f.tagQueryType) },
    tags: f.tags.map(t => b.key(t)),
  }));
function clockObjects(b, queries = []) {
  return queries.map(q => {
    if (q.kind === 'current') return { kind: 'Current' };
    if (q.kind === 'context') return { kind: 'Context', key: b.key(q.contextKey) };
    requireRule(q.kind === 'ownerSpawned', 'unknown time dilation object selection');
    return { kind: 'Children', filters: entityFilters(b, q.tagFilters) };
  });
}
function textArg(b, operand) {
  operand = expr(operand);
  if (typeof operand === 'string') return { kind: 'Constant', value: b.key(operand) };
  requireRule(operand?.blackboardKey, 'string operand must reference a variable');
  return { kind: 'Variable', key: b.key(operand.blackboardKey) };
}
export function predicate(b, node, scope, visit, consumer) {
  const c = expr(node);
  const into = t => target(b, t);
  const op = () => ({ kind: pascal(c.operator) });
  const mode = () => ({ kind: pascal(c.tagQueryType ?? c.match ?? 'hasAny') });
  const tags = () => {
    requireRule(c.tags ?? c.buffTags, 'tag parameters ' + c.kind);
    return (c.tags ?? c.buffTags).map(t => b.key(t));
  };
  const save = key => (key ? b.key(key) : 0);
  const nested = operand => predicate(b, operand, scope, visit, consumer);
  switch (c.kind) {
    case 'not':
      return { kind: 'Not', inner: nested(c.condition) };
    case 'all':
    case 'any':
      return { kind: pascal(c.kind), checks: c.conditions.map(nested) };
    case 'probability':
      return { kind: 'Probability', value: b.value(c.probability) };
    case 'combatActive':
      return { kind: 'Constant', value: true };
    case 'characterTypeIn':
      return {
        kind: 'Character',
        target: into(c.target),
        elements: c.characterTypes.map(t => b.key(t)),
      };
    case 'globalBuffCountCompare':
      return { kind: 'GlobalCount', key: b.key(c.globalBuffId), op: op(), value: b.value(c.value) };
    case 'stringEquals':
      return { kind: 'Text', left: textArg(b, c.left), right: textArg(b, c.right) };
    case 'buffBlackboardValueCompare':
      return {
        kind: 'BuffValue',
        target: into(c.target),
        query: buffLookup(b, c.query),
        key: b.key(c.desiredKey),
        save: b.key(c.outputKey),
        op: op(),
        value: b.value(c.value),
      };
    case 'comboSkillPending':
      return { kind: 'Pending', target: into(c.target) };
    case 'eventDamageSkillCastRecorded':
      return { kind: 'Recorded' };
    case 'eventBuffFinishReasonIn':
    case 'eventBuffEndedEarly':
      return {
        kind: 'Finished',
        reasons: (c.reasons ?? ['early', 'ignite']).map(t => tag('Reason', t)),
      };
    case 'eventCustomAbilityNameMatch':
      return { kind: 'Custom', name: b.key(c.eventName), save: save(c.outputKey) };
    case 'eventAbilityEntityFinishReasonIn':
      return { kind: 'EntityReason', reasons: c.reasons.map(k => tag('Reason', k)) };
    case 'eventProjectilePerfectDodgeCooldownEquals':
      return { kind: 'ProjectileDodge', value: c.value };
    case 'eventProjectileIgnoreImmuneLevelCompare':
      return { kind: 'ProjectileImmunity', value: c.value, op: op() };
    case 'eventTransferredPartTagsMatch':
      return {
        kind: 'TransferredPart',
        query: entityFilters(b, [c])[0],
        save: c.saveToContextKey === undefined ? 0 : b.key(c.saveToContextKey),
      };
    case 'ownerSpawnedAbilityEntityPresent':
      return { kind: 'EntityPresent', actor: scope.who, same: !!c.sameSourceSkillCast };
    case 'abilityEntityRemainingDurationCompare':
      return {
        kind: 'EntityRemaining',
        target: into(c.target),
        op: op(),
        value: b.value(c.value),
        save: c.outputKey === undefined ? 0 : b.key(c.outputKey),
      };
    case 'operatorRoleIn':
    case 'operatorWeaponTypeIn':
      return {
        kind: 'Role',
        target: into(c.target),
        weapon: c.kind === 'operatorWeaponTypeIn',
        items: (c.roles ?? c.weaponTypes).map(k => b.key(k)),
      };
    case 'deckAttributeCompare': {
      const side = v =>
        typeof v === 'string'
          ? { kind: 'Attribute', id: b.key(v) }
          : { kind: 'Operand', value: b.value(v) };
      return {
        kind: 'Attribute',
        target: into(c.target),
        op: op(),
        left: side(c.left),
        right: side(c.right),
      };
    }
    case 'skillHasHit':
      return { kind: 'Hit' };
    case 'poiseCompare':
      return {
        kind: 'Poise',
        target: into(c.target),
        missing: !!c.returnValueIfMissing,
        op: op(),
        value: b.value(c.value),
      };
    case 'targetStaggered':
      return { kind: 'Staggered', target: into({ kind: 'fixed', target: c.target }) };
    case 'enemySuperArmorCompare':
      return { kind: 'Armor', target: into(c.target), op: op(), value: b.value(c.value) };
    case 'enemyRankIn':
      return { kind: 'Rank', target: into(c.target), ranks: c.ranks.map(k => b.key(k)) };
    case 'targetDistance':
      // 固定木桩的技能范围检查与正式 TargetContext 相同，双方近似重合。
      return {
        kind: 'Range',
        source: into(c.source),
        target: into(c.target),
        within: c.lessThan ? 0 <= Math.fround(c.distance) : 0 > Math.fround(c.distance),
      };
    case 'globalCooldownPresent':
    case 'timedMarkerPresent':
      return {
        kind: 'Marker',
        cooldown: c.kind === 'globalCooldownPresent',
        target: into(c.target),
        id: textArg(b, c.markerId),
        absent: !!c.returnTrueIfNotExists,
      };
    case 'targetObjectTypeMatch': {
      const has = name => c.objectTypes === 'all' || c.objectTypes.includes(name);
      return {
        kind: 'ObjectKind',
        target: into(c.target),
        actor: has('character') || has('operator'),
        enemy: has('enemy'),
        entity: has('abilityEntity'),
        projectile: has('projectile'),
        global: has('godEntity'),
      };
    }
    case 'targetContains':
      return { kind: 'Same', first: into(c.parent), second: into(c.child), subset: true };
    case 'targetsEqual':
      return { kind: 'Same', first: into(c.first), second: into(c.second), subset: false };
    case 'eventSkillIdIn':
      return { kind: 'SkillId', ids: c.skillIds.map(k => b.key(k)) };
    case 'eventSkillCastMatchesBuffSource':
      return { kind: 'SameCast' };
    case 'currentBuffStackCompare':
      return { kind: 'Layers', op: op(), value: b.value(c.value) };
    case 'constant':
      return { kind: 'Constant', value: c.value };
    case 'healthCompare':
      requireRule(['ratio', 'current'].includes(c.valueType), 'health value');
      return {
        kind: 'Health',
        target: into(c.target),
        ratio: c.valueType === 'ratio',
        op: op(),
        value: b.value(c.value),
      };
    case 'eventSpGainMatch':
      return {
        kind: 'SpGain',
        sources: (c.sources ?? []).map(k => b.key(k)),
        methods: (c.gainKinds ?? []).map(k => b.key(k)),
      };
    case 'eventDamageTypeIn':
      return { kind: 'Element', elements: c.damageTypes.map(t => b.key(t)) };
    case 'checkMainCharacter':
      return { kind: 'Main', target: into(c.target) };
    case 'entityCountCompare':
      return {
        kind: 'Count',
        target: into(c.target),
        op: op(),
        value: c.value,
        alive: !!c.excludeDeadEntity,
        save: c.outputKey ? b.key(c.outputKey) : 0,
      };
    case 'entityTagMatch':
      return {
        kind: 'Tagged',
        target: c.checkPartTags ? into(c.target) : { kind: 'Parts', base: into(c.target) },
        tags: tags(),
        mode: mode(),
      };
    case 'checkActionResult':
      return {
        kind: 'Action',
        entry: visit(c.action.$sequence, 0, JSON.stringify([consumer, 'condition', node.nodeId])),
      };
    case 'actionValueCompare':
      return { kind: 'Compare', left: b.value(c.left), op: op(), right: b.value(c.right) };
    case 'skillDamageTypeIn':
      return { kind: 'SkillDamage', elements: c.damageTypes.map(t => b.key(t)) };
    case 'eventSkillTagsMatch':
      return { kind: 'SkillTags', tags: tags(), mode: mode() };
    case 'skillInterruptReasonIn':
      return { kind: 'SkillInterrupted', reasons: c.reasons.map(r => tag('InterruptKind', r)) };
    case 'currentSkillTypeIn':
    case 'eventSkillTypeIn':
    case 'originSkillTypeIn': {
      const types = c.skillTypes.map(t => tag('Category', t));
      const additional =
        c.normalSkillSubType === undefined
          ? undefined
          : c.normalSkillSubType === 'additionalNormalSkill';
      return c.kind === 'currentSkillTypeIn'
        ? { kind: 'CurrentSkillType', target: into(c.target), types, additional }
        : { kind: 'SkillType', origin: c.kind === 'originSkillTypeIn', types, additional };
    }
    case 'eventInflictionElementIn':
    case 'eventPhysicalInflictionTypeIn': {
      const physical = c.kind === 'eventPhysicalInflictionTypeIn';
      const codes = physical
        ? { airborne: 0, knockDown: 1, fracture: 2, crush: 3 }
        : NATIVE_ELEMENT_VALUES;
      const types = physical ? c.types : c.elements;
      return {
        kind: 'Infliction',
        physical,
        types: types.map(k => b.key(k)),
        codes: types.map(k => codes[k]),
        save: c.outputKey ? b.key(c.outputKey) : 0,
      };
    }
    case 'eventBuffEnhanceLayerCompare':
    case 'eventConsumedBuffLayerCompare':
      return {
        kind: 'Consumed',
        enhanced: c.kind === 'eventBuffEnhanceLayerCompare',
        op: op(),
        value: b.value(c.value),
        save: c.outputKey ? b.key(c.outputKey) : 0,
      };
    case 'eventBuffIdMatch':
      return {
        kind: 'EventBuff',
        save: save(c.buffIdOutputKey),
        ids: c.buffIds.map(id => b.key(id)),
      };
    case 'eventBuffTagsMatch':
      return { kind: 'EventTags', save: save(c.buffIdOutputKey), tags: tags(), mode: mode() };
    case 'eventDamageTagsMatch':
    case 'eventDamageGameplayTagsMatch':
    case 'eventHealTagsMatch':
      return {
        kind:
          c.kind === 'eventHealTagsMatch'
            ? 'HealTags'
            : c.kind === 'eventDamageTagsMatch'
              ? 'DamageTags'
              : 'DamageGameplayTags',
        tags: tags(),
        exact: c.match === 'exact',
        mode: c.match === 'exact' ? { kind: 'HasAll' } : mode(),
      };
    case 'eventOverheal':
      return {
        kind: 'Overheal',
        requested: c.finalHealKey ? b.key(c.finalHealKey) : 0,
        actual: c.realHealKey ? b.key(c.realHealKey) : 0,
        excess: c.overHealKey ? b.key(c.overHealKey) : 0,
      };
    case 'buffTagIdCountCompare':
    case 'buffStackCompare':
    case 'buffIdStackCompare':
      return {
        kind: 'HasBuff',
        target: { kind: 'Parts', base: into(c.target) },
        effects: (c.buffIds ?? []).map(k => b.key(k)),
        tags: c.buffTags ? tags() : [],
        mode: mode(),
        same: !!c.sameSourceSkillCast,
        distinct: c.kind === 'buffTagIdCountCompare',
        missing: !!c.compareZeroWhenTargetMissing,
        op: op(),
        value: b.value(c.value),
      };
    default:
      throw new Unsupported('condition ' + c.kind);
  }
}

function grant(b, scope, g) {
  const effect = b.effectReference(g.buffId, scope);
  const assign = b.assignments(g.blackboardAssignments);
  for (const [dest, src] of Object.entries(g.copiedBlackboardAssignments ?? {}))
    assign.push({ key: b.key(dest), value: b.value({ kind: 'blackboard', key: src }) });
  const enhancements = (g.keywordEnhancements ?? []).map(rule => ({
    triggers: rule.triggerBuffIds.map(id => b.key(id)),
    key: b.key('rate'),
    op: { kind: pascal(rule.operation) },
    value: b.value(rule.value),
  }));
  return { effect, assign, text: b.stringAssignments(g.stringBlackboardAssignments), enhancements };
}
export function compileCommand(b, n, scope, { callSite, node, meta, visit }) {
  const x = n.parameters,
    tgt = ref => target(b, ref);
  function test(operand) {
    meta.check = expr(operand).kind;
    return predicate(b, operand, scope, visit, node);
  }
  const buff = action => ({ kind: 'BuffAction', action });
  function buffReadTarget(ref) {
    if (typeof ref !== 'string') return { kind: 'Parts', base: tgt(ref) };
    if (ref === 'currentAbilityEntity') return { kind: 'Current' };
    return tgt(ref);
  }
  switch (n.kind) {
    case 'triggerBuffConsumeEvent':
      return buff({
        kind: 'TriggerConsumption',
        source: tgt(x.source),
        owner: tgt(x.owner),
        effect: b.effect(x.buffId, scope),
        layers: b.value(x.layers),
      });
    case 'triggerCustomAbilityEvent':
      return buff({
        kind: 'Custom',
        receivers: tgt(x.target),
        source: tgt(x.source ?? 'caster'),
        name: b.key(x.eventName),
        value: b.value(x.eventParam),
      });
    case 'finishGlobalBuffsById':
      return buff({ kind: 'StopGlobal', ids: x.globalBuffIds.map(t => b.key(t)) });
    case 'terminateAddingBuff':
      return buff({ kind: 'Terminate' });
    case 'storeCollectedBuffValue':
      return buff({ kind: 'ReadCollected', key: b.key(x.key), save: b.key(x.outputKey) });
    case 'modifyCollectedBuffValue':
      return buff({
        kind: 'ModifyCollected',
        key: b.key(x.key),
        direct: x.useDirectValue ? b.value(x.directValue) : undefined,
        multiplier: b.value(x.multiplier),
        add: b.value(x.addition),
      });
    case 'readEventBuffBlackboard':
      return buff({ kind: 'ReadEvent', key: b.key(x.desiredKey), save: b.key(x.outputKey) });
    case 'readBuffRemainingDuration':
      return buff({
        kind: 'Remaining',
        target: tgt(x.target),
        query: x.query.kind === 'environment' ? undefined : buffLookup(b, x.query),
        save: b.key(x.outputKey),
      });
    case 'setCurrentBuffRemainingDuration':
    case 'setBuffRemainingDuration':
      return buff({
        kind: 'ChangeTime',
        target: x.target ? tgt(x.target) : undefined,
        query: x.query ? buffLookup(b, x.query) : undefined,
        op: { kind: pascal(x.operation) },
        value: b.value(x.value),
      });
    case 'finishCurrentBuff':
      return buff({
        kind: 'Finish',
        source: x.finishSource === 'none' ? undefined : tgt(x.finishSource),
        reason: tag('Reason', x.reason),
      });
    case 'setCurrentBuffTimePaused':
      return buff({ kind: 'Pause', paused: x.paused });
    case 'dispelBuffs':
      return buff({
        kind: 'Dispel',
        source: tgt(x.source),
        target: tgt(x.targets),
        level: x.level,
        query: x.query
          ? {
              mode: { kind: pascal(x.query.tagQueryType) },
              tags: x.query.buffTags.map(t => b.key(t)),
            }
          : undefined,
      });
    case 'holdBuffsById':
      return buff({ kind: 'Hold', ids: x.buffIds.map(t => b.key(t)) });
    case 'inheritBuffById':
      return buff({
        kind: 'Inherit',
        id: b.key(x.buffId),
        successors: x.inheritToNextSkillIds.map(t => b.key(t)),
        linked: x.finishByAction,
        attach: x.finishWithNextSkillIfNotInherited,
      });
    case 'storeCharacterTypeBySquadSlot':
      return {
        kind: 'SlotElement',
        slot: b.value(x.slotIndex),
        fallback: x.defaultValue,
        key: b.key(x.outputKey),
      };
    case 'storeSquadSlot':
    case 'storeProfession':
    case 'storeCharacterTypeCode':
    case 'storeCharacterTypeId':
      return {
        kind: 'StoreField',
        target: tgt(x.target),
        key: b.key(x.outputKey),
        field: {
          kind: {
            storeSquadSlot: 'Slot',
            storeProfession: 'Profession',
            storeCharacterTypeCode: 'Code',
            storeCharacterTypeId: 'Character',
          }[n.kind],
        },
      };
    case 'storeCurrentTimelineFrame':
      return { kind: 'TimelineFrame', key: b.key(x.outputKey) };
    case 'storeRandomInteger':
      return {
        kind: 'Integer',
        key: b.key(x.key),
        low: b.value(x.minimum),
        high: b.value(x.maximum),
      };
    case 'saveDamageSkillCastId':
      return { kind: 'RecordCast' };
    case 'boneAttach':
      return {
        kind: 'AddTags',
        target: tgt(x.target),
        anchor: tgt(x.anchor),
        paths: [{ keys: b.gameplayTags(['Status/Immobilized/BeCaught']) }],
      };
    case 'changeOriginSkillToEventContextSkill':
      return { kind: 'AdoptEventSkill' };
    case 'disableNormalSkill':
      return {
        kind: 'AddTags',
        target: { kind: 'Owner' },
        paths: [
          {
            keys: b.gameplayTags([
              x.normalOnly
                ? 'Status/DisableNormalSkillExceptForAdditional/WithUI'
                : 'Status/DisableNormalSkill/WithUI',
            ]),
          },
        ],
      };
    case 'addEntityTags':
      requireRule(scope.skill || scope.phase === 'duringEnable', 'temporary tag lifetime');
      return {
        kind: 'AddTags',
        target: tgt(x.targets),
        paths: x.tags.map(k => ({ keys: b.gameplayTags([k]) })),
      };
    case 'listenForCombatEvents':
      return {
        kind: 'Listen',
        handlers: x.responses.map((response, index) =>
          semanticRule(
            b,
            response,
            visit(response.sequence.$sequence, index),
            response.condition && predicate(b, response.condition, scope, visit, node),
          ),
        ),
      };
    case 'listenForTagQuery':
      return {
        kind: 'WatchTags',
        when: x.executeOnMatch,
        query: { mode: { kind: pascal(x.tagQueryType) }, tags: x.tags.map(k => b.key(k)) },
        body: visit(x.sequence.$sequence),
      };
    case 'switch':
      return {
        kind: 'Switch',
        key: b.value(x.choice),
        choices: n.options.map((opt, i) => ({
          value: b.value(opt.value),
          entry: visit(opt.sequence.$sequence, i),
        })),
        always: !!x.alwaysNext,
      };
    case 'invertNextResult':
      return { kind: 'Invert' };
    case 'readBuffStackCount': {
      const key = b.key(x.outputKey);
      // 环境查询只读取当前生命周期实例，不求值目标，也不产生查询来源。
      if (x.query.kind === 'environment') return { kind: 'CurrentLayers', key };
      return {
        kind: 'CountBuff',
        target: buffReadTarget(x.target),
        query: buffLookup(b, x.query),
        key,
        instances: x.countType === 'instance',
        same: !!x.sameSourceSkillCast,
      };
    }
    case 'readBuffBlackboard': {
      requireRule(
        x.query.kind === 'id' || x.query.kind === 'tag',
        'blackboard read requires a Buff ID or tag',
      );
      return {
        kind: 'ReadBuff',
        target: buffReadTarget(x.target),
        query: buffLookup(b, x.query),
        read: b.key(x.desiredKey),
        key: b.key(x.outputKey),
      };
    }
    case 'igniteBuffs':
      return {
        kind: 'Ignite',
        target: tgt(x.target),
        source: tgt(x.source === 'currentBuffSource' ? { kind: 'source' } : x.source),
        signal: b.key(x.igniteType),
        key: x.successTargetContextKey ? b.key(x.successTargetContextKey) : 0,
      };
    case 'setGlobalCooldown':
    case 'createTimedMarker':
      return {
        kind: 'Mark',
        cooldown: n.kind === 'setGlobalCooldown',
        target: tgt(x.targets ?? x.target),
        id: textArg(b, x.markerId),
        finish: !!x.autoFinishByAction,
        duration: b.value(x.durationSeconds),
        global: n.kind === 'setGlobalCooldown' || x.timeDomain === 'globalScaled',
      };
    case 'skillAffix':
      return { kind: 'Affix' };
    case 'finishParentGlobalBuff':
      return { kind: 'FinishParent' };
    case 'createGlobalBuff': {
      const d = x.definition;
      return {
        kind: 'GrantGlobal',
        source: x.source === 'battle' ? undefined : tgt(x.source ?? 'caster'),
        modifiers: b.spModifiers(d.sharedSpModifiers),
        count: b.value(x.count ?? 1),
        linked: !!x.finishByAction,
        id: b.key(x.globalBuffId),
        cap: d.maxStackCount ?? 0,
        duration: b.value(d.durationSeconds ?? -1),
        board: b.initialBoard(d.blackboard),
        bind: b.assignments(x.blackboardAssignments),
        grants: d.children.map(g => grant(b, scope, g)),
      };
    }
    case 'exitControlledState':
      return { kind: 'ExitControl' };
    case 'applyPhysicalInfliction': {
      const down = x.type === 'knockDown',
        airborne = x.type === 'airborne';
      const skip = (airborne || down) && x.targetFilter === 'skipAll';
      return {
        kind: 'Physical',
        multiplier: b.value(x.damageMultiplier ?? 1),
        multiplier_key: x.type === 'crush' ? b.key('dmg_multiplier') : 0,
        ignore_key: x.type === 'crush' && x.ignoreHitEffect ? b.key('ignore_hit_effect') : 0,
        target: tgt(x.target),
        source: tgt(x.source),
        type_id: b.key(x.type),
        knock_down: down ? b.value(x.duration) : undefined,
        airborne,
        extra: !!x.isExtra,
        immune: b.tagImmunity(PHYSICAL_INFLICTION_TAGS[x.type]),
        result: { kind: pascal(x.returnWhen ?? 'always') },
        no_guard: b.effect(PHYSICAL_NO_GUARD_BUFF, scope),
        reaction: skip ? 0 : b.effect(PHYSICAL_INFLICTION_BUFFS[x.type], scope),
        skip,
        force: (down || airborne) && !!x.force,
      };
    }
    case 'anyCondition':
      meta.checks = n.conditions.map(q => expr(q).kind);
      return {
        kind: 'Any',
        conditions: n.conditions.map((q, i) => predicate(b, q, scope, visit, node + '/' + i)),
      };
    case 'conditional': {
      const condition = test(x.condition);
      const yes = visit(n.whenTrue.$sequence);
      if (!n.whenFalse && !x.alwaysNext)
        return yes ? { kind: 'Guard', condition, body: yes } : { kind: 'Test', condition };
      return {
        kind: 'Branch',
        condition,
        yes,
        no: visit(n.whenFalse?.$sequence, 1),
        always: !!x.alwaysNext,
        probe: false,
      };
    }
    case 'checkCondition':
      return { kind: 'Test', condition: test(x.condition) };
    case 'ifElse':
      return {
        kind: 'Branch',
        condition: test(n.condition),
        probe: true,
        yes: visit(n.whenTrue.$sequence),
        no: visit(n.whenFalse.$sequence, 1),
        always: !!x.alwaysNext,
      };
    case 'pull':
      return {
        kind: 'Pull',
        targets: tgt(x.targets),
        destination: tgt(x.destination),
        enemy: x.targetType === 'Enemy',
        always: !!x.alwaysNext,
      };
    case 'mergeContextTargets':
      return { kind: 'Merge', sources: x.sources.map(tgt), key: b.key(x.saveToContextKey) };
    case 'createSpatialPointTargets':
      return {
        kind: 'Points',
        key: b.key(x.saveToContextKey),
        origin: x.origin && tgt(x.origin),
        count: b.value(x.count),
      };
    case 'physicsCast':
      return {
        kind: 'Ground',
        source: tgt(x.source),
        key: b.key(x.saveToContextKey),
        offset: x.startHeightOffset,
        max: x.maxDistance,
        hit: visit(n.whenHit.$sequence),
        miss: visit(n.whenMiss.$sequence, 1),
      };
    case 'blowOffEnemy':
    case 'pushBack':
      return {
        kind: 'Push',
        source: tgt(x.source),
        targets: tgt(x.targets),
        point: x.sourcePoint && tgt(x.sourcePoint),
      };
    case 'pickContextTarget':
      return {
        kind: 'Pick',
        source: b.key(x.sourceContextKey),
        key: b.key(x.saveToContextKey),
        index: b.value(x.index),
      };
    case 'saveTransferredSource':
      return {
        kind: 'Transferred',
        source: tgt(x.source),
        key: x.saveToContextKey ? b.key(x.saveToContextKey) : 0,
      };
    case 'findNextAliveCharacterBySquadSlot':
    case 'findCharacterBySquadSlot':
      return {
        kind: 'Member',
        start: b.value(x.slotIndex),
        key: b.key(x.saveToContextKey),
        next: n.kind === 'findNextAliveCharacterBySquadSlot',
      };
    case 'findCharacterTeamTargets': {
      const q = x.selection;
      return {
        kind: 'Find',
        key: b.key(x.saveToContextKey),
        target:
          q.kind === 'allOperators'
            ? { kind: 'Party' }
            : q.kind === 'controlledOperator'
              ? { kind: 'Controlled' }
              : {
                  kind: 'Lowest',
                  caster: !!q.excludeCaster,
                  current: !!q.excludeCurrentTarget,
                  group: q.excludedContextKey ? b.key(q.excludedContextKey) : 0,
                },
      };
    }
    case 'findTargets':
      return {
        kind: 'Find',
        key: b.key(x.saveToContextKey),
        target: tgt(x.query),
        owner: tgt(x.owner),
        center: x.center && tgt(x.center),
        interval: x.continuousIntervalSeconds,
      };
    case 'copyContextTargets':
      return {
        kind: 'Copy',
        key: b.key(x.saveToContextKey),
        target: x.excludeTargets
          ? { kind: 'Except', include: tgt(x.source), exclude: tgt(x.excludeTargets) }
          : tgt(x.source),
        main: !!x.replacePartsWithMainBodies,
        points: !!x.convertEntitiesToPositions,
      };
    case 'once':
      return {
        kind: 'Once',
        body: visit(n.body.$sequence),
        key: x.delayedTriggerInputKey ? b.key(x.delayedTriggerInputKey) : 0,
      };
    case 'repeatEachTick': {
      const channel = x.nativeChanneling;
      if (!channel) {
        const tick = x.nativeTickIntervalV2 ?? x.nativeTickInterval ?? x.nativeExecuteInterval;
        return {
          kind: 'Repeat',
          body: visit(n.body.$sequence),
          mode: {
            kind: x.nativeTickIntervalV2
              ? 'Counted'
              : x.nativeTickInterval
                ? 'Interval'
                : x.nativeExecuteInterval
                  ? 'Execute'
                  : 'Frame',
          },
          each: !!tick?.executeEachFrame,
          gap: tick?.intervalSeconds ?? 0,
          limit: Math.max(0, tick?.totalTickCount ?? 0),
          duration: tick?.totalDurationSeconds ?? 0,
        };
      }
      return {
        kind: 'Channel',
        target: tgt(channel.target),
        body: visit(n.body.$sequence),
        each: channel.executeEachFrame,
        gap: channel.triggerIntervalSeconds,
        max: channel.maxCountPerTarget,
        per_target: channel.targetTriggerIntervalSeconds,
        catch_up: channel.catchUpMissedTicks,
      };
    }
    case 'forEachContextTarget':
      return { kind: 'Each', target: tgt(x.targets), body: visit(n.body.$sequence) };
    case 'hideUi':
      requireRule(!x.onlyBlockInput, 'input-only restriction');
      return { kind: 'Presentation' };
    case 'startTyphoeaArchery':
      return {
        kind: 'Archery',
        count: b.value(x.targetCount),
        effect: b.effect(x.markBuffId, scope),
        priority: {
          mode: { kind: pascal(x.priorityTagQueryType) },
          tags: x.priorityTags.map(t => b.key(t)),
        },
      };
    case 'aura':
    case 'applyBuff': {
      const aura =
        n.kind === 'aura'
          ? {
              pickup: scope.pickup?.parameters === x ? b.key(scope.pickup.group) : 0,
              maximum: x.maxInfluenceCountPerTarget,
              enter: n.onEnter ? visit(n.onEnter.$sequence) : 0,
              exit: n.onExit ? visit(n.onExit.$sequence) : 0,
            }
          : undefined;
      const grants = x.buffs.map(g => grant(b, scope, g));
      return {
        kind: 'Apply',
        aura,
        marker:
          x.iconDurationSource?.kind === 'actionOwnerTimedMarker'
            ? b.key(x.iconDurationSource.markerId)
            : 0,
        successors: (x.inheritToNextSkillIds ?? []).map(key => b.key(key)),
        count: b.value(x.count ?? 1),
        lifetime_cast: x.lifetimeOwner === 'currentCastSkill',
        target: tgt(x.targets),
        source: tgt(x.source ?? { kind: 'source' }),
        grants,
        linked: n.kind === 'aura' || !!x.finishByAction,
        child: !!x.asChildBuff,
        pass_groups: !!x.passTargetGroupsToBuff,
        delayed_input: x.delayedTriggerInputKey === undefined ? 0 : b.key(x.delayedTriggerInputKey),
        extra: !!x.isExtra,
        inherit: !!x.inheritSourceSkillCastInfo,
        icon: !!x.iconDurationSource,
      };
    }
    case 'setCharacterPassiveUiValue':
      return { kind: 'PassiveUi', target: tgt(x.target), value: b.value(x.value) };
    case 'finishBuffsByTag':
    case 'finishBuffsById':
      return {
        kind: 'Remove',
        count: b.value(x.count ?? 0),
        limited: x.count !== undefined,
        target:
          n.kind === 'finishBuffsByTag' ? { kind: 'Parts', base: tgt(x.targets) } : tgt(x.targets),
        source: tgt(x.finishSource),
        specific: !!x.buffSource,
        filter: tgt(x.buffSource),
        reason: tag('Reason', x.reason),
        ids: (x.buffIds ?? []).map(k => b.key(k)),
        tags: (x.buffTags ?? []).map(k => b.key(k)),
        mode: { kind: pascal(x.tagQueryType ?? 'hasAny') },
      };
    case 'adjustSkillCooldown': {
      const by_type = x.skill.kind === 'type';
      const skill = by_type
        ? {
            basicAttack: 'attack',
            battleSkill: 'normalSkill',
            comboSkill: 'comboSkill',
            ultimate: 'ultimateSkill',
            finisher: 'breakingAttack',
            dodge: 'dodge',
          }[x.skill.skillType]
        : x.skill.skillId;
      requireRule(
        skill &&
          ['reduce', 'set'].includes(x.operation) &&
          ['absoluteSeconds', 'baseDurationRatio'].includes(x.basis),
        'cooldown adjustment',
      );
      return {
        kind: 'AdjustCooldown',
        target: x.target === 'caster' ? { kind: 'Source' } : tgt(x.target),
        skill: by_type ? tag('Native', skill) : b.key(skill),
        by_type,
        value: b.value(x.value),
        reduce: x.operation === 'reduce',
        ratio: x.basis === 'baseDurationRatio',
      };
    }
    case 'changeNativeSkillType':
      return {
        kind: 'SkillType',
        skill: b.key(x.targetSkillKey),
        category: tag('Native', x.nativeSkillType),
      };
    case 'setIgnoreGlobalTimeScale':
      return {
        kind: 'IgnoreGlobal',
        target: x.targets && tgt(x.targets),
        objects: clockObjects(b, x.abilityEntityTargets),
        actor: scope.who,
        ignore: !!x.ignore,
        revert: !!x.revertOnEnd,
      };
    case 'interruptCurrentSkill':
      return { kind: 'Interrupt', target: tgt(x.targets) };
    case 'markCurrentSkillCanInterrupt':
      return { kind: 'Interruptible' };
    case 'findOwnerSpawnedAbilityEntities': {
      const order = x.circularOrder;
      return {
        kind: 'FindChildren',
        key: b.key(x.saveToContextKey),
        owner: tgt(x.owner),
        same: !!x.sameSourceSkillCast,
        empty: x.objectType === 'none',
        filters: entityFilters(b, x.tagFilters),
        max: x.maxTargets,
        order: order && {
          index: b.key(order.indexBlackboardKey),
          count: order.desiredCount,
          ascending: order.reverseFlag < 0,
        },
      };
    }
    case 'setAbilityEntityTarget':
      return { kind: 'SetEntityTargets', target: tgt(x.targets) };
    case 'startCurrentAbilityEntityChildSkillById':
      return { kind: 'StartEntitySkill', key: b.key(x.childSkillId) };
    case 'finishOwner':
      return { kind: 'FinishOwner', target: tgt(x.targets) };
    case 'storeEventSpGainAmount':
      return {
        kind: 'ReadSp',
        requested: x.outputKey ? b.key(x.outputKey) : 0,
        actual: x.realDeltaOutputKey ? b.key(x.realDeltaOutputKey) : 0,
      };
    case 'saveTargetDistance':
      return {
        kind: 'Distance',
        source: tgt(x.source),
        target: tgt(x.target),
        key: b.key(x.outputKey),
      };
    case 'heal':
    case 'recoverPoise': {
      meta.attribute = x.attribute ?? 'definite';
      meta.tags = x.tags ?? [];
      return {
        kind: 'Recover',
        formula: {
          target: tgt(x.target),
          healer: x.healer.kind === 'currentTarget' ? undefined : tgt(x.healer),
          always: !!x.alwaysNext,
          poise: n.kind === 'recoverPoise',
          attribute:
            x.amount === undefined ? b.key(x.attribute === 'maxHealth' ? 'MaxHp' : x.attribute) : 0,
          target_attribute: x.attributeSource === 'target',
          multiplier: b.value(x.multiplier ?? 0),
          addition: b.value(x.amount ?? x.addition),
          tags: meta.tags.map(t => b.key(t)),
        },
      };
    }
    case 'storeEventHealValues':
      return {
        kind: 'ReadHeal',
        requested: x.finalHealOutputKey ? b.key(x.finalHealOutputKey) : 0,
        actual: x.realHealOutputKey ? b.key(x.realHealOutputKey) : 0,
      };
    case 'storeEventDamageValue':
      return { kind: 'ReadDamage', key: b.key(x.outputKey), overflow: x.value === 'overflow' };
    case 'storeShieldValue':
      return {
        kind: 'ReadShield',
        key: b.key(x.outputKey),
        target: tgt(x.target),
        gained: x.value === 'gained',
      };
    case 'setCountShieldUi':
      return {
        kind: 'ShieldUi',
        target: tgt(x.target),
        maximum: b.value(x.maximum),
        current: b.value(x.current),
        remove: x.remove,
      };
    case 'setHealthFloor':
      return {
        kind: 'HealthFloor',
        value: b.value(x.value),
        ratio: x.mode === 'maxHealthRatio',
        after: b.sequence(n.afterSet, scope),
      };
    case 'overrideRawAttributes':
      return {
        kind: 'OverrideRaw',
        target: tgt(x.targets),
        entries: x.attributes.map(a => ({ key: b.key(a.attribute), value: b.value(a.value) })),
      };
    case 'storeAttributeValue':
    case 'storeEntityPropertyValue':
    case 'storeSourceAttributeValue': {
      const key = x.attribute?.key;
      const name =
        key === 'maxHealth'
          ? 'MaxHp'
          : key === 'level'
            ? 'Level'
            : key === 'maxUltimateEnergy'
              ? 'MaxUltimateSp'
              : key;
      const target =
        typeof x.target === 'string'
          ? { kind: x.target === 'actionOwner' ? 'owner' : x.target }
          : (x.target ?? { kind: 'source' });
      return {
        kind: 'Attribute',
        read: {
          key: b.key(x.targetKey),
          target: tgt(target),
          base: b.value(x.base),
          divisor: b.value(x.divisor),
          multiplier: b.value(x.multiplier),
          floor: !!x.useFloor,
          field:
            n.kind === 'storeEntityPropertyValue'
              ? { kind: pascal(x.property) }
              : {
                  kind: 'Attribute',
                  catalog: n.kind === 'storeAttributeValue',
                  selector:
                    x.attribute.kind === 'specific'
                      ? { kind: 'Specific', key: b.key(name) }
                      : { kind: pascal(x.attribute.kind) },
                  armed: x.stage === 'armedNonConverted',
                },
        },
      };
    }
    case 'calculateActionValue':
    case 'modifyActionValue': {
      const calculate = n.kind === 'calculateActionValue';
      meta.operation = x.operation;
      meta.leftKey = calculate ? expr(x.left)?.key : x.key;
      meta.rightKey = expr(calculate ? x.right : x.value)?.key;
      // 修改动作允许首次写入。显式输入仍须有来源值或定义中的缺省值。
      const left = calculate ? b.value(x.left) : b.value({ kind: 'blackboard', key: x.key }, 0);
      return {
        kind: 'Write',
        key: b.key(x.key),
        op: { kind: pascal(x.operation) },
        left,
        right: b.value(calculate ? x.right : x.value),
        calculate,
      };
    }
    case 'launchProjectile': {
      const selection =
        x.hit?.target === undefined
          ? 'Dynamic'
          : {
              currentTarget: 'Current',
              allOperators: 'Party',
              controlledOperator: 'Controlled',
            }[x.hit.target];
      requireRule(selection, 'unknown projectile hit selection');
      requireRule(x.schedule.callbacks.length === n.callbacks.length, 'projectile callback count');
      requireRule(
        [x.emitters, x.targets].every(t => !t || t.kind === 'context'),
        'projectile launch groups',
      );
      const schedule = {
        end_frame: b.value(x.schedule.endFrame),
        callbacks: x.schedule.callbacks.map((t, i) => {
          requireRule(t.event === n.callbacks[i]?.event, 'projectile callback order');
          return {
            event: { kind: pascal(t.event) },
            hit_kind: t.hitKind ? { kind: pascal(t.hitKind) } : undefined,
            trigger_frames: t.triggerFrames.map(v => b.value(v)),
          };
        }),
      };
      meta.projectile = x.projectileId;
      return {
        kind: 'Launch',
        projectile_id: b.key(x.projectileId),
        actor: scope.who,
        faction: x.faction === undefined ? 0 : tag('Faction', x.faction),
        source_owner: x.source === 'actionOwner',
        sync_time: !!x.syncTimeScale,
        has_entity_board: x.entityInitialValues !== undefined || x.entityAssignments !== undefined,
        only_hit: x.onlyHitTargets && tgt(x.onlyHitTargets),
        hit_filter: x.hit?.hitTagFilter && entityFilters(b, [x.hit.hitTagFilter])[0],
        selection: { kind: selection },
        hit: x.hit !== undefined,
        schedule,
        children: n.callbacks.map(cb => b.childSkill(cb.skill, scope.who)),
        targets: x.targets ? b.key(x.targets.contextKey) : 0,
        emitters: x.emitters ? b.key(x.emitters.contextKey) : 0,
        initial: b.initialBoard(x.entityInitialValues),
        assign: b.assignments(x.entityAssignments),
        recycle: x.recycleDelaySeconds ?? 0,
        inherit: !!x.inheritActionBlackboard,
      };
    }
    case 'setAbilityEntityRemainingDuration':
      return { kind: 'SetRemaining', target: tgt(x.target), value: b.value(x.value) };
    case 'spawnAbilityEntity': {
      const definition = b.summon(x.abilityEntityId, scope, x.definition);
      const target =
        typeof x.target === 'object'
          ? tgt(x.target)
          : x.target === 'enemy'
            ? tgt({ kind: 'battleMainTarget' })
            : x.target === 'actionInputTarget'
              ? tgt({ kind: 'inputTarget' })
              : { kind: 'Empty' };
      return {
        kind: 'Spawn',
        definition,
        duration:
          x.overrideDurationSeconds === undefined ? [] : [b.value(x.overrideDurationSeconds)],
        child: x.childSkillId === undefined ? 0 : b.key(x.childSkillId),
        at: tgt(x.bornAt),
        source: typeof x.source === 'object' ? tgt(x.source) : undefined,
        current_source: x.source === 'currentAbilityEntity',
        current_target: x.target === 'currentAbilityEntity',
        actor_target: x.target === 'caster',
        target,
        key: x.saveToContextKey ? b.key(x.saveToContextKey) : 0,
        inherit: !!x.inheritActionBlackboard,
        inherit_cast: x.inheritSourceSkillCastInfo !== false,
        multi: !!x.allowMultiInputTarget,
        source_death: !!x.dieWhenSourceDies,
        target_death: !!x.dieWhenTargetDies,
        finish: !!x.finishByAction,
        text: b.stringAssignments(x.stringBlackboardAssignments),
        assign: b.assignments(x.blackboardAssignments),
      };
    }
    case 'dealStagger':
    case 'dealAttackScaledDamage':
    case 'dealDamage':
      return compileHit(b, scope, n, callSite, node);
    case 'startUltimateTimeDilation':
    case 'startTimeDilation': {
      const ult = n.kind === 'startUltimateTimeDilation',
        entity = x.scope === 'entity',
        global = ult || x.scope === 'global';
      const hit =
        x.scope === 'hitStop' && ['Both', 'OnlyTarget', 'OnlyAttacker'].includes(x.affectType);
      const spec = ult ? [] : x.curve.kind === 'inline' ? x.curve.keys : curves[x.curve.key];
      requireRule(
        (hit || entity || global) && spec && (ult || spec.length > 0),
        'dilation ' + x.scope,
      );
      const slot = ult ? 'ultimate' : (x.slot ?? 'TimeDilation/Layer/Entity/HitStop');
      const scaled = globalTimeDilationSlots.has(slot);
      const keys = spec.map(k => ({
        time: k.time,
        value: k.value,
        incoming: k.weightedMode & 1 ? k.inWeight : 1 / 3,
        outgoing: k.weightedMode & 2 ? k.outWeight : 1 / 3,
        slope_in: Number.isFinite(k.inTangent) ? k.inTangent : 0,
        slope_out: Number.isFinite(k.outTangent) ? k.outTangent : 0,
        step_in: !Number.isFinite(k.inTangent),
        step_out: !Number.isFinite(k.outTangent),
      }));
      const curve = b.curves.push({
        global,
        actor: scope.who,
        scaled: !global && scaled,
        bypass: entity && !!x.ignoreSlotCheck,
        slot: b.key(slot),
        seconds: b.value(ult ? Number.MAX_VALUE : x.durationSeconds),
        constant: b.value(ult ? x.targetScale : 1),
        influence: b.value(x.influenceSkillCooldownSeconds ?? -1),
        keys,
        priority: x.priority,
      });
      b.meta.curves.push({ key: x.curve?.key, global, priority: x.priority, slot });
      const targets = global ? x.ignoredTargets : entity ? x.targets : [x.targets];
      return {
        kind: 'Clock',
        ultimate: ult,
        link: ult || (!hit && !!x.finishByAction),
        curve,
        attacker: hit ? tgt(x.attacker) : undefined,
        include_attacker: ['Both', 'OnlyAttacker'].includes(x.affectType),
        include_target: x.affectType !== 'OnlyAttacker',
        targets: targets.map(t =>
          typeof t === 'string' ? { kind: pascal(t) } : { kind: 'Query', target: tgt(t) },
        ),
        objects: clockObjects(b, global ? x.ignoredAbilityEntityTargets : x.abilityEntityTargets),
      };
    }
    case 'triggerCharacterInflictionEvent':
      return {
        kind: 'CharacterSignal',
        event: tag('Signal', x.event),
        element: b.key(x.element),
        source: x.eventSource === 'eventSource' ? undefined : tgt(x.eventSource),
      };
    case 'applyCharacterInfliction': {
      const native = { heat: 'Fire', electric: 'Pulse', cryo: 'Cryst', nature: 'Natural' }[
        x.element
      ];
      const [normal, triggered] = CHARACTER_INFLICTION_BUFFS[native];
      return {
        kind: 'CharacterInflict',
        target: tgt(x.target),
        source: tgt(x.source),
        count: b.value(x.count),
        direct: !!x.directToTriggered,
        ignore_cooldown: !!x.ignoreAddingCooldown,
        weak: x.ignoreWeakImmune
          ? 0
          : b.key('Immune/SpellInflictOnChar/' + native + 'InflictOnChar/Weak'),
        key: b.key(normal),
        effect: b.effect(x.directToTriggered ? triggered : normal, scope),
        element: b.key(x.element),
      };
    }
    case 'forceSpellStatus': {
      return {
        kind: 'ForceStatus',
        extra: !!x.isExtra,
        source: tgt(x.source ?? { kind: 'source' }),
        target: x.target === 'enemy' ? { kind: 'Enemy' } : tgt(x.target),
        tag: b.key(ELEMENTAL_ATTACHMENT_TAGS[x.consumedElement]),
        native: NATIVE_ELEMENT_VALUES[x.consumedElement],
        layers: b.value(x.consumedLayers),
        count: b.value(x.count),
        effect: b.effect(FORCED_SPELL_STATUS_BUFFS[x.element], scope),
      };
    }
    case 'applyElementalInfliction': {
      const attachment = elemental(x.element, 'elementalAttachment'),
        burst = elemental(x.element, 'elementalBurst');
      requireRule(attachment && burst, 'element');
      const inverse = !!x.inverseReaction;
      b.inflictions.set([scope.who, x.element, inverse].join('/'), {
        who: scope.who,
        element: x.element,
        inverse,
      });
      const target =
        x.target === 'buffOwner'
          ? { kind: 'Owner' }
          : typeof x.target === 'object'
            ? tgt(x.target)
            : { kind: 'Enemy' };
      return {
        kind: 'Inflict',
        source: x.source && tgt(x.source),
        target,
        rule: {
          who: scope.who,
          inverse,
          element: b.key(x.element),
          extra: !!x.isExtra,
          attachment: b.effect(attachment.id, scope),
          burst: b.effect(burst.id, scope),
        },
      };
    }
    case 'triggerSpellBurst':
      return {
        kind: 'Burst',
        element: b.key(
          { Fire: 'heat', Pulse: 'electric', Cryst: 'cryo', Natural: 'nature' }[x.burstType],
        ),
      };
    case 'jumpTimeline':
      requireRule(scope.skill, 'no timeline host');
      return { kind: 'Jump', destination: x.destinationFrame, condition: test(n.condition) };
    case 'refreshCurrentBuffAttributeModifiers':
      return { kind: 'Refresh' };
    case 'readSkillSettingData': {
      return { kind: 'Setting', items: x.items.map(item => compileSetting(b, item)) };
    }
    case 'gainSquadUltimateEnergyFromSkillCost':
      return { kind: 'TeamEnergy', coefficient: x.coefficient };
    case 'gainFinisherSp':
      return {
        kind: 'FinisherSp',
        from: tgt(x.source),
        target: tgt(x.target),
        coef: b.value(x.factor),
        source: b.key('powerAttack'),
        method: b.key('gain'),
      };
    case 'changeResource':
      if (x.resource === 'ultimateEnergy')
        return {
          kind: 'EnergyGain',
          from: tgt(x.source),
          target: tgt(x.targets),
          value: b.value(x.amount),
          coef: b.value(x.coefficient ?? 1),
          percent: !!x.isPercentValue,
          ignore: !!x.ignoreUltimateEnergyGainMultiplier,
          tag: x.ultimateRecoveryTag ? b.key(x.ultimateRecoveryTag) : 0,
        };
      requireRule(x.resource === 'sp', 'resource ' + x.resource);
      return {
        kind: 'Sp',
        from: tgt(x.source),
        target: tgt(x.targets),
        main: !!x.onlyMainOperator,
        source: b.key(x.spGainSource ?? 'default'),
        method: b.key(x.spGainKind ?? 'gain'),
        refund: x.spGainKind === 'refund',
        value: b.value(x.amount),
        coef: b.value(x.coefficient ?? 1),
      };
    case 'restrictUltimateEnergyRecovery':
      return {
        kind: 'RestrictEnergy',
        target: tgt(x.target),
        tags: x.allowedRecoveryTags.map(k => b.key(k)),
        clear: x.clearUltimateEnergyOnEnd,
      };
    case 'recoverDashEnergy':
      return {
        kind: 'RecoverDash',
        amount: b.value(x.amount),
        overdraft: !!x.canRecoverWhenOverdraft,
      };
    case 'recordPerfectDodge':
      return { kind: 'PerfectDodge' };
    case 'markCurrentSkillCanDash':
      return { kind: 'Dashable' };
    case 'limitMovementGait':
      return { kind: 'Gait', sprint: x.max === 'Sprint' };
    case 'overrideMultiDashLimit':
      return { kind: 'MultiDash', count: b.value(x.dashCount) };
    case 'changePlayerActionMode':
      return { kind: 'ActionMode', mode: b.key(x.modeId) };
    case 'changeSkillSlot':
      return {
        kind: 'ChangeSlot',
        change: b.replacement(x),
        scoped: x.lifetime !== undefined,
        linked: x.lifetime === 'finishByAction',
        duration: x.lifetime === 'specificTime' ? b.value(x.durationSeconds) : undefined,
      };
    case 'inheritSkillCastInfoForBasicAttack':
      return { kind: 'InheritAttack' };
    case 'castSkillDuringAction': {
      const skill = expr(x.skillId);
      const variable = skill?.blackboardKey ?? skill?.key;
      const id = typeof skill === 'string' ? skill : skill?.value;
      requireRule(id || variable, 'deferred cast identity');
      const input =
        typeof x.target === 'object'
          ? tgt(x.target)
          : x.target === 'actionInputTarget'
            ? { kind: 'Input' }
            : x.target === 'enemy'
              ? { kind: 'Enemy' }
              : x.target === 'context'
                ? { kind: 'Group', key: b.key(x.targetContextKey) }
                : { kind: 'Source' };
      return {
        kind: 'PostSkill',
        caster: x.caster && tgt(x.caster),
        input,
        skill: id ? b.key(id) : 0,
        variable: variable ? b.key(variable) : 0,
        inherit: !!x.inheritSourceSkillCastInfo,
        skip: !!x.skipApplyCost,
        check: !!x.interruptCurrentSkillOnlyWhenTargetCastable,
      };
    }
    case 'openComboWindow':
      return {
        kind: 'ComboWindow',
        skill: x.nextSkillKey ? b.key(x.nextSkillKey) : 0,
        owner: x.owner && tgt(x.owner),
        context: x.ownerContextKey ? b.key(x.ownerContextKey) : 0,
        input: x.target && tgt(x.target),
        trigger: x.trigger && tgt(x.trigger),
      };
    case 'queueComboLock':
      return { kind: 'ComboLock', duration: b.value(x.durationSeconds) };
    case 'playAnimation':
      return {
        kind: 'Animation',
        duration: x.durationSeconds,
        blend: x.blendOutSeconds,
        normal: !!x.executeOnNormalEndOnly,
        body: visit(n.onEnd.$sequence),
      };
    case 'showComboRingQte':
      return {
        kind: 'ComboRing',
        early: b.value(x.earlyDurationSeconds),
        active: b.value(x.activeDurationSeconds),
        body: visit(n.triggeredAction.$sequence),
      };
    case 'overrideBasicAttackMapping':
      return {
        kind: 'Basic',
        skills: x.skillIds.map(k => b.key(k)),
        cache: x.cacheTimeSeconds === undefined ? undefined : b.value(x.cacheTimeSeconds),
        expire: x.cacheEndByAction !== false,
        local: x.priority === 'skill',
        clear: !!x.clearOffsetTargetSkillIdOnEnd,
      };
    case 'reachSkillOperableBoundary':
      return { kind: 'Operable', skills: x.skillIds.map(id => b.key(id)) };
    default:
      throw new Unsupported(n.kind);
  }
}
