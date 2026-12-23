import {
  CombatReceiptCollector,
  buffDamageSignature,
  createBuffReceiptProjection,
  projectBuffAttributes,
  projectBuffDamageEffect,
  projectCombatResources,
  collectScenarioResult,
  projectSkillDiagnostics,
} from './projection.ts';
import { visitEvents } from './session.mjs';
import { createSkillReceipts } from './skill-receipts.mjs';
import { enums, constants } from '../compiled/layout.mjs';
import {
  beginHit,
  burstTypes,
  damageDetail,
  damageReceipt,
  effectCastId,
} from './damage-receipt.mjs';

const { GOD, BATTLE, ENEMY, ADDITIONAL_ENEMIES, POINT } = constants.entity;
const isEnemy = n => n === ENEMY || (n >= ADDITIONAL_ENEMIES && n < POINT);

// 这里只展开已发生的事实。恢复切面时用同一帧的回执前缀和实例身份，绝不回放动作。
export function receiptStream(plan, prefix) {
  const meta = { ...plan.meta, casts: prefix ? prefix.casts.slice() : [null] },
    N = meta.actorIds.length;
  if (prefix?.recordedOrigins) meta.origins = prefix.recordedOrigins.slice();
  const collector = new CombatReceiptCollector(prefix?.collector),
    buffs = new Map(prefix?.buffs);
  const host = n => {
    if (n === BATTLE) return 'battle';
    if (n === GOD) return 'god-entity';
    if (isEnemy(n)) return meta.enemies[n === ENEMY ? 0 : n - ADDITIONAL_ENEMIES];
    if (n >= POINT) return undefined;
    return n > N ? 'ability-entity:' + (n - N) : meta.actorIds[n - 1];
  };
  const entity = n => ({ kind: 'abilityEntity', instanceId: n - N });
  const runtimeSource = n => {
    if (n === GOD) return { kind: 'godEntity' };
    if (isEnemy(n)) return { kind: 'enemy', enemyId: host(n) };
    return n > N ? entity(n) : { kind: 'operator', operatorId: host(n) };
  };
  const root = n => meta.skills[meta.casts[n].originSkill ?? meta.casts[n].skill];
  const placement = n =>
    meta.casts[n]?.generated
      ? meta.casts[n].placement
      : (meta.casts[n]?.placement ?? meta.casts[n]?.id);
  const castId = n => meta.casts[n]?.id;
  let recordedIds = prefix?.recordedIds && new Set(prefix.recordedIds);
  const producer = (source, cast, actor, actionId) =>
    source?.kind === 'abilityEntity'
      ? entity(source.id)
      : source?.kind === 'buff'
        ? { kind: 'buff', ...buffs.get(source.id).reference }
        : {
            kind: 'action',
            ownerId: host(actor ?? meta.casts[cast].actor),
            actionId: actionId ?? placement(cast) ?? meta.skills[meta.casts[cast]?.skill]?.id,
          };
  const objectProducer = (id, cast, owner, origin) => {
    const action = meta.origins[origin]?.action;
    if (!id && action === undefined && !cast) return undefined;
    return producer(id, cast, owner, action);
  };
  function buffProducer(r, buff) {
    if (r.independent || buff.environment) return undefined;
    if (r.global) return { kind: 'globalBuff', instanceId: r.global };
    return objectProducer(r.cause, r.action_cast, r.action_owner, r.origin);
  }
  const castFields = cast => {
    const castId = meta.casts[cast]?.id;
    return castId === undefined ? {} : { castId };
  };
  const view = { meta, host, root, producer, buffs, collector };
  let frame = 0;
  const add = (entry, at = frame) => collector.recordAt(at, at / 30, entry, 'take');
  const addFields = (event, data, sourceId) =>
    collector.recordFields(frame, frame / 30, event, data, sourceId);
  const castKeys = cast => ({
    skillId: meta.skills[meta.casts[cast].skill].id,
    ...(placement(cast) === undefined ? {} : { castId: placement(cast) }),
  });
  // 调用方交出本次事件的字段，补充技能与施放归属后直接封存。
  const command = (event, who, cast, skill, data = {}, producedBy) => {
    data.skillId = meta.skills[skill].id;
    const id = who <= N ? placement(cast) : undefined;
    if (id !== undefined) data.castId = id;
    const sourceId = host(who);
    if (producedBy === undefined) addFields(event, data, sourceId);
    else add({ event, sourceId, data, producedBy });
  };
  const input = (event, n, fields) =>
    command(event, meta.casts[n].actor, n, meta.casts[n].skill, fields);
  const buffReceipts = createBuffReceiptProjection(add);
  // 闪避由具体的 dash:<标记 ID> 触发，施加的 Buff 及其效果使用主控动作 ID。
  const sourceAction = origin => {
    const action = meta.origins[origin];
    return action?.kind === 'dash' ? 'center:dash' : action?.action;
  };
  const sourceSkill = (cast, origin, program) => {
    const running = meta.skills[program];
    if (running && running.category !== 'auxiliary') return running.id;
    return sourceAction(origin) ?? running?.id ?? (cast ? root(cast).id : undefined);
  };
  const skillReceipts = createSkillReceipts({
    meta,
    host,
    add,
    input,
    placement,
    producer,
    sourceSkill,
  });
  function append(trace, diagnostic) {
    const calculations = [],
      pendingHits = [];
    let changes = [],
      damageEffects = [];
    // 初次施加期间允许嵌套回调。每个实例独立保留刷新前的槽值，切面中的记录只读。
    const priorEffects = new Map();
    function buffEffects(id, layers, refresh) {
      const buff = buffs.get(id);
      const attributes = projectBuffAttributes(changes, layers);
      const damage = damageEffects;
      const signature = buffDamageSignature(damage);
      if (refresh) {
        const prior = priorEffects.get(id);
        const previous = buff.attributes ?? (prior ? projectBuffAttributes(prior) : attributes);
        buffReceipts.modifiersRefreshed(
          buff,
          previous,
          attributes,
          damage,
          buff.signature !== signature,
        );
      }
      buffs.set(id, { ...buff, attributes, signature });
      priorEffects.delete(id);
      changes = [];
      damageEffects = [];
      return { attributes, damage };
    }
    visitEvents(trace, (name, f, r) => {
      if (diagnostic) diagnostic.offsets.push(collector.history.length);
      frame = f;

      switch (name) {
        case 'PlayerCast': {
          const sourceId = host(r.actor);
          const action = enums.Category[r.action - 1];
          const base = `recorded/${f}/${r.press}/${sourceId}/${action}`;
          let castId = base;
          recordedIds ??= new Set();
          for (let i = 1; recordedIds.has(castId); i++) castId = base + '/' + i;
          // 动态来源只属于本次回放，不能写入后续试排共用的编译结果。
          if (meta.origins === plan.meta.origins) meta.origins = meta.origins.slice();
          meta.origins[r.origin] = { kind: 'cast', key: castId, action: castId };
          meta.casts[r.cast] = {
            actor: r.actor,
            skill: r.skill,
            id: castId,
            placement: castId,
            action,
            press: r.press,
          };
          break;
        }
        case 'PlayerSkill': {
          const cast = meta.casts[r.cast];
          const sourceId = host(cast.actor);
          recordedIds.add(cast.placement);
          add({
            event: 'PlayerSkillStarted',
            sourceId,
            data: {
              castId: cast.placement,
              skillId: meta.strings[r.skill],
              action: cast.action,
              pressIndex: cast.press,
              ...(r.jump >= 0 && { jumpFrame: r.jump }),
            },
          });
          break;
        }
        case 'PlayerSwitch':
          add({
            event: 'PlayerControlSwitchAccepted',
            sourceId: host(r.actor),
            data: { pressIndex: r.press },
          });
          break;
        case 'PlayerJump':
          add({
            event: 'PlayerJumpAccepted',
            sourceId: host(r.actor),
            data: { pressIndex: r.press },
          });
          break;
        case 'PassiveUi':
          add({
            event: 'CharacterPassiveUiValueChanged',
            sourceId: host(r.source),
            targetId: host(r.target),
            data: { value: r.value },
          });
          break;
        case 'ItemUsed':
          add({
            event: 'ConsumableUsed',
            sourceId: host(r.actor),
            targetId: host(r.actor),
            data: { useId: meta.strings[r.id], consumableId: meta.strings[r.item] },
          });
          break;
        case 'EnemyLife': {
          const phases = ['unspawned', 'present', 'absent', 'dead'];
          add(
            {
              event: 'EnemyLifecycleChanged',
              targetId: host(r.enemy),
              data: {
                transition:
                  r.phase === 3
                    ? 'death'
                    : r.phase === 2
                      ? 'leave'
                      : r.previous === 0
                        ? 'spawn'
                        : 'enter',
                previous: phases[r.previous],
                current: phases[r.phase],
              },
            },
            r.tick,
          );
          break;
        }
        case 'ClearHealth':
          add({
            event: 'EnemyHealthCleared',
            sourceId: host(r.owner),
            targetId: host(r.owner),
            data: { previousHealth: r.old, currentHealth: 0 },
          });
          break;
        case 'Initializer': {
          const { kind, key } = meta.origins[r.origin],
            passive = kind === 'passive';
          add({
            event: passive ? 'PassiveSkillEnabled' : 'OperatorUpgradeInitialized',
            sourceId: host(r.owner),
            data: passive
              ? {
                  passiveKey: key,
                  ...(r.definition ? { abilityEntityId: meta.summons[r.definition].id } : {}),
                }
              : { key },
          });
          break;
        }
        case 'ControlBlocked':
          add({
            event: 'ControlInputBlockedByPresentation',
            sourceId: host(r.actor),
            data: { switchKind: 'manual' },
          });
          break;
        case 'ControlTag':
          add({
            event: 'ControlSwitchBlockedByTag',
            sourceId: host(r.actor),
            targetId: host(r.blocked_actor),
            data: {
              blocker: r.actor === r.blocked_actor ? 'CantSwitchToCenter' : 'CantMainCharSwitched',
              switchKind: !r.cast ? 'manual' : r.by_skill ? 'skill' : 'automatic',
              ...(r.cast ? castKeys(r.cast) : {}),
            },
          });
          break;
        case 'Control':
          add({
            event: r.by_skill ? 'SkillControlSwitched' : 'AutomaticControlSwitched',
            sourceId: host(meta.casts[r.cast].actor),
            data: { castId: placement(r.cast) },
          });
          break;
        case 'SpRecovery':
        case 'SpGain':
        case 'SpCost': {
          const data = {
            recipient: 'team',
            baseValue: r.base,
            requestedValue: r.base,
            actualValue: r.current - r.previous,
            previousValue: r.previous,
            currentValue: r.current,
          };
          if (name === 'SpRecovery') {
            data.gainKind = 'gain';
            data.source = 'autoRecovery';
            addFields('SpChanged', data);
          } else if (name === 'SpGain')
            add({
              event: 'SpChanged',
              sourceId: host(r.source),
              producedBy: producer(r.cause, r.cast, r.source, meta.origins[r.origin]?.action),
              data: {
                skillId: sourceSkill(r.cast, r.origin, r.skill),
                ...data,
                requestedValue: r.requested,
                gainKind: meta.strings[r.method],
                spGainSource: meta.strings[r.origin_kind],
              },
            });
          else input('SpChanged', r.cast, data);
          break;
        }
        case 'Energy': {
          const data = {
            recipient: 'operator',
            baseValue: r.base,
            requestedValue: r.requested,
            applied: r.applied,
            actualValue: r.current - r.previous,
            previousValue: r.previous,
            currentValue: r.current,
          };
          add({
            event: 'UltimateEnergyChanged',
            sourceId: host(r.source),
            targetId: host(r.target),
            ...(r.payment || r.clamped
              ? {}
              : {
                  producedBy: producer(r.cause, r.cast, r.source, meta.origins[r.origin]?.action),
                }),
            data: {
              ...(r.clamped
                ? { operatorId: host(r.target) }
                : r.payment
                  ? castKeys(r.cast)
                  : { skillId: sourceSkill(r.cast, r.origin, r.skill) }),
              ...data,
            },
          });
          break;
        }
        case 'ComboMissing':
          input('ComboWindowUnavailableAtStart', r.cast, {
            reason: ['windowMissing', 'releaseOrderMismatch', 'skillStageMismatch', 'comboLocked'][
              r.reason
            ],
            ...(r.unmodeled ? { triggerNotModeled: true } : {}),
            expectedOperatorId: r.expected ? host(r.expected) : null,
            expectedSkillId: r.skill ? meta.strings[r.skill] : null,
          });
          break;
        case 'ComboOpened':
        case 'ComboExpired':
        case 'ComboConsumed':
          add({
            event: name.replace('Combo', 'ComboWindow'),
            sourceId: host(r.owner),
            data: {
              windowSequence: r.sequence,
              nextSkillKey: meta.strings[r.skill],
              ...(name === 'ComboOpened'
                ? { blackboardValueCount: 0, remainingFrames: r.frames }
                : {}),
            },
          });
          break;
        case 'CooldownSet':
          add({
            event: 'SkillCooldownAdjusted',
            sourceId: host(r.owner),
            data: {
              skillId: meta.strings[r.skill],
              operation: r.reduce ? 'reduce' : 'set',
              basis: r.ratio ? 'baseDurationRatio' : 'absoluteFrames',
              value: r.value,
              remainingFrames: r.frames,
              ready: r.ready,
            },
          });
          break;

        case 'Ready':
          add({
            event: 'SkillCooldownReady',
            sourceId: host(r.owner),
            data: { skillId: meta.strings[r.skill] },
          });
          break;
        case 'Cooldown':
          input(r.deferred ? 'SkillCooldownReserved' : 'SkillCooldownUnavailableAtStart', r.cast, {
            remainingFrames: r.frames,
          });
          break;
        case 'Presentation':
          add({
            event: 'UltimatePresentationChanged',
            sourceId: host(r.source),
            data: {
              sourceActionId: sourceSkill(r.cast, r.origin, r.skill),
              active: r.active,
              showUi: !r.active,
              ...(meta.casts[r.cast]?.id === undefined
                ? {}
                : { sourceCastId: meta.casts[r.cast].id }),
            },
          });
          break;
        case 'Start':
          command(
            'SkillStarted',
            r.owner,
            r.cast,
            r.skill,
            undefined,
            objectProducer(r.cause, r.action_cast, r.owner, r.action_origin),
          );
          break;
        case 'End':
          command('SkillEnded', r.owner, r.cast, r.skill);
          break;
        case 'Input': {
          // 实时输入只需避开已经提交的施放。连续组中尚未出手的成员不占用回放 ID。
          const id = castId(r.cast);
          if (id?.startsWith('recorded/')) (recordedIds ??= new Set()).add(id);
          input('SkillInputProcessed', r.cast, {
            accepted: r.accepted,
            scheduledActualFrame: r.scheduled,
          });
          break;
        }
        case 'SlotChanged':
          add({
            event: 'SkillSlotChanged',
            sourceId: host(r.owner),
            data: {
              skillSlotKey: meta.strings[r.key],
              targetSkillKey: meta.strings[r.target],
              previousSkillKey: meta.strings[r.previous],
              inheritOriginSkillCooldownProgress: r.inherit,
              ...(r.progress >= 0 ? { inheritedCooldownProgress: r.progress } : {}),
            },
          });
          break;
        case 'Mismatch':
          input('SkillInputResolvedToDifferentSkill', r.cast, {
            actualSkillId: meta.strings[r.skill],
          });
          break;
        case 'BlockedPresentation':
          input('SkillInputBlockedByPresentation', r.cast, {});
          break;
        case 'Blocked':
          input('SkillInputCannotInterruptCurrentSkill', r.cast, {
            assessedSkillId: meta.strings[r.assessed],
            ...(placement(r.current_cast) === undefined
              ? {}
              : { currentCastId: placement(r.current_cast) }),
            currentSkillId: meta.skills[meta.casts[r.current_cast].skill].id,
            currentSkillTimelineFrame: r.timeline_frame,
          });
          break;
        case 'Boundary':
          add({
            event: 'SkillOperableBoundaryReached',
            sourceId: host(meta.casts[r.cast].actor),
            data: { castId: placement(r.cast), durationFrames: r.duration },
          });
          break;
        case 'Interrupt':
          command('SkillInterrupted', r.owner, r.cast, r.skill, {
            reason: enums.InterruptKind[r.reason],
            ...(placement(r.successor) === undefined ? {} : { nextCastId: placement(r.successor) }),
          });
          break;
        case 'Jumped':
          command('SkillTimelineJumped', r.owner, r.cast, r.skill, {
            destinationFrame: r.destination,
          });
          break;
        case 'Opened':
        case 'Closed':
          command(
            name === 'Opened' ? 'TimelineActionStarted' : 'TimelineActionEnded',
            r.owner,
            r.cast,
            r.skill,
            {
              startFrame: r.start,
            },
          );
          break;
        case 'Cost':
          command('SkillCostApplied', r.owner, r.cast, r.skill, {
            nonReturnedSpCost: r.paid,
            ...(r.owner > N ? {} : { remainingSp: r.sp, remainingUltimateEnergy: r.energy }),
          });
          break;
        case 'CostMissing':
          input(
            r.rejected
              ? 'SkillCostRejected'
              : r.payment
                ? 'SkillCostUnavailableAtPayment'
                : 'SkillCostUnavailableAtStart',
            r.cast,
            {
              ...(r.missing_sp ? { spNeed: r.sp_cost, spCurrent: r.sp } : {}),
              ...(r.missing_energy
                ? { ultimateEnergyNeed: r.energy_cost, ultimateEnergyCurrent: r.energy }
                : {}),
            },
          );
          break;
        case 'Step':
          command('CombatStepReached', r.owner, r.cast, r.skill, {
            kind: meta.instructions[r.pc].name,
          });
          break;
        case 'Test':
          command('CombatConditionEvaluated', r.owner, r.cast, r.skill, {
            kind: meta.instructions[r.pc].checks?.[r.index] ?? meta.instructions[r.pc].check,
            passed: r.passed,
          });
          break;
        case 'Launch': {
          const who = r.source;
          add({
            event: 'ProjectileLaunched',
            sourceId: host(who),
            subject: entity(r.id),
            // 与 operationProducer(parent) 一致，投射物不以被动定义补造执行动作。
            producedBy: objectProducer(r.cause, r.cast, r.owner),
            runtimeSource: runtimeSource(who),
            data: { projectileId: meta.instructions[r.pc].projectile, ...castFields(r.cast) },
          });
          break;
        }
        case 'Spawn':
          add({
            event: 'AbilityEntitySpawned',
            subject: entity(r.id),
            producedBy: objectProducer(r.cause, r.action_cast, r.owner, r.origin),
            runtimeSource: runtimeSource(r.source),
            sourceId: host(r.actor),
            targetId: host(r.id),
            data: {
              abilityEntityId: meta.summons[r.definition].id,
              ...castFields(r.cast),
              childSkillId: r.skill ? meta.skills[r.skill].id : null,
              remainingDurationSeconds: r.life < 0 ? null : r.life,
            },
          });
          break;
        case 'ObjectCooldown':
          command(
            [
              'SkillCooldownReady',
              'SkillCooldownReserved',
              'SkillCooldownUnavailableAtStart',
              'SkillCooldownRefunded',
            ][r.phase],
            r.owner,
            0,
            r.skill,
            r.phase === 1 || r.phase === 2 ? { remainingFrames: r.remaining } : {},
          );
          break;
        case 'Pickup':
          add({
            event: ['PickupClosed', 'PickupOpened', 'PickupEntered'][r.phase],
            sourceId: host(r.phase === 2 ? r.visitor : r.source),
            targetId: host(r.owner),
            data: {
              ...(r.phase === 2 ? { owner: host(r.source) } : {}),
              group: meta.strings[r.group],
            },
          });
          break;
        case 'MarkerCreated':
        case 'MarkerFinished':
          add({
            event: name === 'MarkerFinished' ? 'TimedMarkerFinished' : 'TimedMarkerCreated',
            sourceId: host(r.owner),
            targetId: host(r.owner) + ':timed-marker:' + r.instance,
            data: {
              markerId: meta.strings[r.key],
              ...(name === 'MarkerFinished'
                ? { reason: ['', 'expired', 'removed', 'ownerFinished'][r.reason] }
                : { createdAt: r.start, expiresAt: r.expires }),
            },
          });
          break;
        case 'Child':
          add({
            event: 'AbilityEntityChildSkillRequested',
            sourceId: host(r.source),
            targetId: host(r.owner),
            data: {
              abilityEntityId: meta.summons[r.definition].id,
              childSkillId: meta.skills[r.skill].id,
            },
          });
          break;
        case 'Dispose':
          add({
            event: 'AbilityEntityFinished',
            sourceId: host(r.actor),
            targetId: host(r.id),
            data: {
              abilityEntityId: meta.summons[r.definition].id,
              reason: enums.Reason[r.reason - 1],
            },
          });
          break;
        case 'GlobalBuff':
          add({
            event: 'GlobalBuffCreated',
            subject: { kind: 'globalBuff', instanceId: r.id },
            producedBy: producer(r.cause, r.cast, r.actor, meta.origins[r.origin].action),
            sourceId: host(r.source),
            data: { buffId: meta.strings[r.key], sourceActionId: sourceAction(r.origin) },
          });
          break;
        case 'Buff': {
          const { catalogInfliction, damageInfo, def: definition } = meta.buffs[r.definition],
            ownerId = host(r.owner),
            sourceId = host(r.source),
            actionOwner = r.action_owner,
            actionCast = r.action_cast;
          const sourceActionId =
            meta.strings[r.physical] === 'knockDown'
              ? sourceId
              : r.origin
                ? (meta.origins[r.origin].kind === 'passive' &&
                  actionOwner > N &&
                  actionOwner < BATTLE
                    ? host(actionOwner) + ':'
                    : '') + sourceAction(r.origin)
                : r.from_infliction && catalogInfliction
                  ? definition.id
                  : r.from_infliction
                    ? (sourceSkill(r.cast, r.origin, r.skill) ?? definition.id)
                    : (placement(actionCast) ??
                      (actionOwner > 0 && actionOwner <= N
                        ? meta.skills[r.skill]?.id
                        : undefined) ??
                      castId(actionCast) ??
                      (actionCast ? sourceSkill(actionCast, r.origin, r.skill) : undefined) ??
                      (r.cause?.kind === 'buff'
                        ? buffs.get(r.cause.id)?.sourceActionId
                        : undefined) ??
                      meta.skills[r.skill]?.id ??
                      definition.id);
          const buff = {
            environment: meta.origins[r.origin]?.kind === 'environment',
            catalogInfliction,
            damageInfo,
            definition,
            sourceId,
            sourceActionId,
            instanceId: r.serial,
            reference: { ownerId, instanceId: r.serial },
          };
          buffs.set(r.id, buff);
          buffReceipts.created(buff, castId(r.cast), buffProducer(r, buff));
          break;
        }
        case 'Enable': {
          const buff = buffs.get(r.id);
          buffReceipts.enabledChanged(buff, r.enabled);
          break;
        }
        case 'Changed':
          buffEffects(r.id, r.layers, true);
          break;
        case 'Consumed': {
          const buff = buffs.get(r.buff);
          add({
            event: r.absorbed ? 'BuffAbsorbed' : 'BuffConsumed',
            sourceId: host(r.source),
            targetId: buff?.reference.ownerId ?? host(r.target),
            data: {
              buffId: buff?.definition.id ?? meta.buffs[r.definition].id,
              ...(buff ? { instanceId: buff.instanceId } : {}),
              layers: r.layers,
              ...castFields(r.cast),
            },
          });
          break;
        }
        case 'PriorEffect':
        case 'Effect': {
          const { slot } = buffs.get(r.id).definition.attributeModifiers[r.index];
          const change = { attribute: meta.strings[r.attribute], slot, value: r.value };
          if (name === 'Effect') changes.push(change);
          else {
            if (!priorEffects.has(r.id)) priorEffects.set(r.id, []);
            priorEffects.get(r.id).push(change);
          }
          break;
        }
        case 'DamageEffect': {
          if (!r.visible) break;
          const buff = buffs.get(r.id);
          const { processors, enabledSide } = buff.definition.damageModifiers[r.modifier];
          damageEffects.push(
            ...projectBuffDamageEffect(
              buff.damageInfo[r.modifier],
              enabledSide,
              processors[r.processor],
              r.value,
            ),
          );
          break;
        }
        case 'Apply': {
          const buff = buffs.get(r.id);
          const { attributes, damage } = buffEffects(r.id, r.layers, false);
          buffReceipts.applied(
            buff,
            {
              layers: r.layers,
              enabled: r.enabled,
              hasFiniteLifetime: r.finite,
              displayCount: r.display,
              sourceId: host(r.source),
              physicalInflictionType: r.physical ? meta.strings[r.physical] : undefined,
              castId: castId(r.cast),
              iconDurationSourceTargetId: r.marker
                ? `${host(r.icon)}:timed-marker:${r.marker}`
                : r.icon
                  ? host(r.icon)
                  : undefined,
              producedBy:
                r.from_infliction && buff.catalogInfliction ? undefined : buffProducer(r, buff),
            },
            attributes,
            damage,
          );
          break;
        }
        case 'Attempt':
          buffReceipts.enhanceAttempted(buffs.get(r.id), r.layers, r.increment, castId(r.cast));
          break;
        case 'Layer':
          buffReceipts.stackChanged(
            buffs.get(r.id),
            r.layers,
            r.previous,
            r.previous > r.layers ? undefined : host(r.source),
            castId(r.cast),
            buffProducer(r, buffs.get(r.id)),
          );
          break;
        case 'Remove':
          buffReceipts.removed(
            buffs.get(r.id),
            r.layers,
            enums.Reason[r.reason - 1],
            r.released ? 'BuffReleased' : 'BuffFinished',
          );
          break;
        case 'Converted': {
          const old = buffs.get(r.consumed),
            applied = buffs.get(r.granted),
            cast = effectCastId(meta, r.cast, r.origin);
          add({
            event: 'ElementalAttachmentConverted',
            sourceId: host(r.source),
            targetId: host(r.target),
            producedBy: objectProducer(r.cause, r.cast, r.owner, r.origin),
            data: {
              consumedBuffId: old.definition.id,
              consumedInstanceId: old.instanceId,
              outputBuffId: applied.definition.id,
              outputInstanceId: applied.instanceId,
              incomingElement: meta.strings[r.element],
              consumedLayers: r.layers,
              ...(cast === undefined ? {} : { castId: cast }),
            },
          });
          break;
        }
        case 'Inflict': {
          const compound = r.previous !== 0 && r.previous !== r.element;
          const cast = effectCastId(meta, r.cast, r.origin);
          add({
            event: 'ElementalInflictionApplied',
            sourceId: host(r.source),
            targetId: host(r.target),
            data: {
              skillId: sourceSkill(r.cast, r.origin, r.skill),
              ...(cast === undefined ? {} : { castId: cast }),
              requestedElement: meta.strings[r.element],
              isExtra: r.extra,
              previousElement: meta.strings[r.previous],
              previousLayers: r.layers,
              currentElement: meta.strings[r.current],
              currentLayers: r.count,
              outcomeKind: compound ? 'compoundStatus' : r.previous ? 'burst' : 'attachmentOnly',
              ...(compound
                ? { consumedElement: meta.strings[r.previous], consumedLayers: r.layers }
                : {}),
              operationKinds: compound
                ? 'consumeAttachment,createCompoundStatus'
                : r.previous
                  ? 'triggerBurst,addAttachment'
                  : 'addAttachment',
            },
          });
          break;
        }
        case 'BuffHit': {
          const buff = buffs.get(r.cause.id);
          add({
            event: 'BuffDamageApplied',
            sourceId: host(r.source),
            targetId: buff.reference.ownerId,
            data: {
              buffId: buff.definition.id,
              buffOwnerId: buff.reference.ownerId,
              buffInstanceId: buff.instanceId,
              sourceActionId: buff.sourceActionId,
              damageType: meta.hits[r.hit].type,
              attackScale: r.multiplier,
              value: r.value,
              actualDamage: r.actual,
              remainingHealth: r.remaining,
            },
          });
          break;
        }
        case 'Clock': {
          const def = meta.curves[r.curve];
          const action = sourceSkill(r.action_cast, r.origin, r.skill);
          const castId = meta.casts[r.cast]?.id;
          const cause =
            r.phase === 1 || r.phase === 2
              ? objectProducer(r.cause, r.cast, r.owner, r.origin)
              : undefined;
          add({
            event:
              r.phase === 2
                ? 'TimeDilationRejected'
                : r.phase === 1
                  ? 'TimeDilationStarted'
                  : 'TimeDilationEnded',
            sourceId: host(r.actor),
            ...(cause === undefined ? {} : { producedBy: cause }),
            ...(def.global ? {} : { targetId: host(r.target) }),
            data: {
              instanceId: r.id,
              kind: def.global ? 'global' : 'entity',
              durationSeconds: r.duration,
              slot: def.slot,
              priority: def.priority,
              currentScale: r.scale,
              ...(def.key ? { curveKey: def.key } : {}),
              ...(action === undefined ? {} : { sourceActionId: action }),
              ...(castId === undefined ? {} : { sourceCastId: castId }),
              ...(r.phase === 0 || r.phase >= 3
                ? { reason: r.phase === 3 ? 'replaced' : r.phase === 4 ? 'stopped' : 'natural' }
                : {}),
            },
          });
          break;
        }
        case 'BeginHit':
          pendingHits.push(beginHit(view, r));
          break;
        case 'Modifier':
        case 'Adjustment':
        case 'Multiply':
        case 'DamageZones':
        case 'DamageFormula':
        case 'Panel':
          damageDetail(view, pendingHits.at(-1), name, r);
          break;
        case 'InitialValue': {
          const skill = meta.skills[r.skill],
            key = meta.strings[r.key];
          calculations.push({
            operation: 'assign',
            left: 0,
            right: r.value,
            result: r.value,
            sourceKind: 'skillBlackboard',
            sourceSkillId: skill.id,
            ...(skill.level === undefined ? {} : { sourceSkillLevel: skill.level }),
            sourceKey: key,
          });
          break;
        }
        case 'BuffCountValue':
          calculations.push({
            operation: 'assign',
            left: 0,
            right: r.count,
            result: r.count,
            sourceKind: r.by_tag ? 'buffTagStackCount' : 'buffIdStackCount',
            rightKey: meta.strings[r.key],
          });
          break;
        case 'TableValue':
          calculations.push({
            operation: 'multiply',
            left: r.scale,
            right: r.arts,
            result: r.result,
            sourceKind: 'skillSetting',
            sourceColumn: r.column,
          });
          break;
        case 'Computed': {
          const { operation, leftKey, rightKey } = meta.instructions[r.pc];
          const rightCalculation = r.has_right ? calculations.pop() : undefined,
            leftCalculation = r.has_left ? calculations.pop() : undefined;
          calculations.push({
            operation,
            left: r.left,
            right: r.right,
            result: r.result,
            ...(leftKey ? { leftKey } : {}),
            ...(rightKey ? { rightKey } : {}),
            ...(leftCalculation ? { leftCalculation } : {}),
            ...(rightCalculation ? { rightCalculation } : {}),
          });
          break;
        }
        case 'Strike':
          if (calculations.length > 1) throw Error('Malformed damage calculation');
          add(damageReceipt(pendingHits.pop(), r, calculations.pop()));
          break;
        case 'SpellBurst':
          add({
            event: 'SpellBurstApplied',
            sourceId: host(r.source),
            targetId: host(r.target),
            data: {
              burstType: burstTypes[r.element],
              skillScale: r.scale,
              enhanceFactor: r.factor,
              value: r.value,
              actualDamage: r.actual,
              remainingHealth: r.remaining,
            },
          });
          break;
        case 'KnockDown':
          add({
            event: r.active ? 'PhysicalInflictionApplied' : 'PhysicalNoGuardApplied',
            sourceId: host(r.source),
            targetId: host(r.target),
            data: { type: meta.strings[r.kind] },
          });
          break;
        case 'ShieldUi':
          add({
            event: 'CountShieldUiChanged',
            targetId: host(r.owner),
            data: { maximum: r.maximum, current: r.current },
          });
          break;
        case 'Heal': {
          const { attribute, tags } = meta.instructions[r.pc];
          add({
            event: 'HealingApplied',
            sourceId: host(r.source),
            targetId: host(r.target),
            data: {
              attribute,
              attributeValue: r.attribute,
              multiplier: r.multiplier,
              addition: r.addition,
              tags: JSON.stringify(tags),
              requestedHealing: r.requested,
              actualHealing: r.actual,
              overhealing: r.excess,
              previousHealth: r.before,
              currentHealth: r.remaining,
            },
          });
          break;
        }
        case 'MaxHealth':
          add({
            event: 'MaxHealthChanged',
            sourceId: host(r.owner),
            targetId: host(r.owner),
            data: {
              previousHealth: r.previous,
              previousMaxHealth: r.before,
              currentHealth: r.current,
              maxHealth: r.maximum,
            },
          });
          break;
        case 'MaxPoise':
          add({
            event: 'MaxPoiseChanged',
            targetId: host(r.owner),
            data: {
              previousPoise: r.previous,
              previousMaxPoise: r.before,
              currentPoise: r.current,
              maxPoise: r.maximum,
            },
          });
          break;
        case 'Knot':
          add({
            event: 'PoiseKnotBroken',
            sourceId: host(r.source),
            targetId: host(r.target),
            data: { previousKnotCount: r.previous, currentKnotCount: r.current },
          });
          break;
        case 'Recovered':
          add({
            event: 'PoiseRecovered',
            targetId: host(r.target),
            data: { poise: r.poise, hasPoiseBrokenTag: r.broken },
          });
          break;
        case 'Poise':
          add({
            event: 'PoiseApplied',
            sourceId: host(r.source),
            targetId: host(r.target),
            data: {
              calculationValue: r.base,
              calculatedDamage: r.amount,
              requestedDelta: r.change,
              actualDelta: r.delta,
              previousPoise: r.previous,
              currentPoise: r.current,
              cancelled: false,
              cancelledByImmunity: false,
              poiseImmune: false,
              ignorePoiseImmune: r.ignore_immune,
              brokePoise: r.broke,
              inPoiseRecovery: r.recovering,
              hasPoiseBrokenTag: r.broken,
            },
          });
          break;
        default:
          if (!skillReceipts(name, r)) throw Error('Missing projection for ' + name);
      }
    });
    if (changes.length || damageEffects.length || calculations.length || pendingHits.length)
      throw Error('Incomplete receipt group');
    if (diagnostic) {
      diagnostic.offsets.push(collector.history.length);
      diagnostic.finish({ meta, buffs, objectProducer, castId });
    }
  }
  return {
    append,
    get length() {
      return collector.history.length;
    },
    history: () => collector.history.snapshot(),
    buff: id => buffs.get(id),
    save: () => ({
      collector: new CombatReceiptCollector(collector),
      buffs: new Map(buffs),
      casts: meta.casts.slice(),
      recordedIds: recordedIds && new Set(recordedIds),
      recordedOrigins: meta.origins === plan.meta.origins ? undefined : meta.origins.slice(),
    }),
  };
}
export function expand(plan, trace, prefix) {
  const view = receiptStream(plan, prefix);
  view.append(trace);
  return view;
}
export function publish(plan, state, raw, prefix) {
  const view = expand(plan, raw, prefix);
  return project(plan, state, view.history());
}
export function project(plan, state, history) {
  const result = projectCombatResult(plan, state, history);
  return Object.freeze({ ...result, ...projectSkillDiagnostics(result.receiptHistory) });
}

export function projectCombatResult(plan, state, receiptHistory) {
  const { resources: base, operatorPanels, enemyBaselines } = plan.meta;
  const finalResources = projectCombatResources({
    ...base,
    sp: state.sp,
    returnedSp: state.returned_sp,
    spRecovery: { ...base.spRecovery, pauseRemaining: state.recovery_pause },
    dashEnergy: { ...base.dashEnergy, spent: state.dash_spent, inOverdraft: state.dash_overdraft },
    squad: base.squad.map((member, i) => ({
      ...member,
      ultimateEnergy: state.members[i].energy,
      maxUltimateEnergy: state.members[i].max_energy,
      allowedUltimateEnergyRecoveryTags:
        state.members[i].allowed_energy === null
          ? null
          : state.members[i].allowed_energy.map(k => plan.meta.strings[k]),
    })),
  });
  const vitals = Object.fromEntries(
    plan.meta.enemies.map((id, index) => {
      const enemy = enemyBaselines[index];
      // 曲线从出生效果施加前开始。上限的每次变化都由对应回执推进。
      return [
        id,
        Object.freeze({
          initialHealth: enemy.health,
          maxHealth: enemy.health,
          initialPoise: enemy.poise,
          maxPoise: enemy.poise,
          finalPoise: state.enemies[index].poise,
        }),
      ];
    }),
  );
  const primary = state.enemies[0];
  return collectScenarioResult(
    {
      frame: state.frame,
      operatorPanels,
      receiptHistory,
      finalResources,
      finalEnemyHealth: primary.health,
      enemyVitalsById: Object.freeze(vitals),
      enemyVitals: Object.freeze({
        initialHealth: enemyBaselines[0].health,
        maxHealth: primary.max_health,
        initialPoise: primary.max_poise,
        maxPoise: primary.max_poise,
        finalPoise: primary.poise,
      }),
    },
    base,
    plan.initial,
  );
}
