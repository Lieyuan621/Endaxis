import { tag } from './schema.mjs';
import { Unsupported } from './errors.mjs';
import { ABILITY_EVENT_ACTION_CONTEXT_BINDINGS } from './prepare.ts';

// 触发器在编译期绑定到原生发布事件。订阅对象、阶段、过滤结果和生命期由内核维护。
function subscription(b, trigger) {
  const ids = values => (Array.isArray(values) ? values : [values]).map(v => b.key(v));
  const rule = (name, kind, fields) => ({
    name,
    event: tag('Signal', name),
    predicate: { kind, ...fields },
  });
  switch (trigger.kind) {
    case 'abilityEvent':
      return rule(trigger.event, 'Any');
    case 'buffConsumed':
      return rule('buffConsumed', 'Buff', { ids: trigger.buffIds?.map(k => b.key(k)) });
    case 'elementalAttachmentConsumed':
      return rule('buffConsumed', 'Attachment', {
        tag: b.key('Skill/Character/Common/SpellInflict'),
      });
    case 'buffApplied':
      return rule('addedBuff', 'To');
    case 'buffOutput':
      return rule('outputBuff', 'From');
    case 'enemyDefeated':
      return rule('afterKillEntity', 'From');
    case 'operatorHealed':
      return trigger.role === 'source' ? rule('outputHeal', 'From') : rule('receiveHeal', 'To');
    case 'operatorHit':
      return rule('takeDamage', 'To');
    case 'skillHit':
      return rule('outputDamage', 'Skill', { key: b.key(trigger.skillKey) });
    case 'damageTagHit':
      return rule('outputDamage', 'DamageTag', { tag: b.key(trigger.tag) });
    case 'physicalInflictionApplied':
      return rule('afterOutputPhysicalInfliction', 'Physical', { kinds: ids(trigger.types) });
    case 'elementalInflictionApplied':
      return rule('afterOutputInfliction', 'Element', { kinds: ids(trigger.elements) });
    case 'knockDownOutput':
      return rule('afterOutputKnockDown', 'From');
    case 'spGained':
      return rule('skillSpGained', 'Sp', {
        source: trigger.source ? b.key(trigger.source) : 0,
        method: trigger.gainKind ? b.key(trigger.gainKind) : 0,
      });
    default:
      throw new Unsupported('semantic combat event ' + trigger.kind);
  }
}

export function semanticRule(b, response, body, guard, origin = 0, upgrade = false) {
  const trigger = response.abilityEvent
    ? { kind: 'abilityEvent', event: response.abilityEvent }
    : response.event;
  const { name, event, predicate } = subscription(b, trigger);
  const bound = ABILITY_EVENT_ACTION_CONTEXT_BINDINGS[name];
  const skill = !origin && response.phase !== 'dataAction';
  return b.semanticRules.push({
    event,
    predicate,
    team: trigger.scope === 'team',
    priority: skill ? 0 : (response.priority ?? 0),
    skill_phase: skill,
    target: !bound ? 0 : bound.inputTarget === 'eventSource' ? 1 : 2,
    trigger: !bound?.triggerTarget ? 0 : bound.triggerTarget === 'eventSource' ? 1 : 2,
    body,
    guard,
    origin,
    board: b.initialBoard(response.initialBlackboard),
    text: b.stringAssignments(response.initialBlackboard),
    layers: upgrade && name === 'buffConsumed' ? b.key('consumedLayer') : 0,
    infliction:
      upgrade && trigger.kind === 'elementalAttachmentConsumed' ? b.key('infliction_num') : 0,
  });
}
