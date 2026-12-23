import { Unsupported } from './errors.mjs';
import { pascal } from './operands.mjs';
import { tag } from './schema.mjs';

const filter = (b, ref) => ({
  mode: { kind: pascal(ref.tagQueryType) },
  tags: (ref.tags ?? ref.buffTags).map(k => b.key(k)),
});

export function buffLookup(b, q) {
  return q.kind === 'id'
    ? { kind: 'Id', ids: q.buffIds.map(k => b.key(k)) }
    : { kind: 'Tag', query: filter(b, q) };
}

// 只编译选择条件。实例、阵营和标签在动作运行时读取。
export function target(b, t) {
  if (!t) return { kind: 'Owner' };
  if (typeof t === 'string') {
    const kind = {
      caster: 'Caster',
      eventSource: 'EventSource',
      eventTarget: 'EventTarget',
      enemy: 'Enemy',
      buffOwner: 'Owner',
      buffSource: 'Source',
      controlledOperator: 'Controlled',
      currentTarget: 'Current',
      actionInputTarget: 'Input',
      actionOwner: 'Owner',
      actionSource: 'Source',
      currentAbilityEntity: 'Owner',
      party: 'Party',
      mainCharacter: 'Controlled',
    }[t];
    if (!kind) throw new Unsupported('target ' + t);
    return { kind };
  }
  const into = q => target(b, q);
  switch (t.kind) {
    case 'owner':
    case 'source':
      return { kind: pascal(t.kind) };
    case 'godEntity':
      return { kind: 'Global' };
    case 'unfinishedProjectiles':
      return { kind: 'Flying' };
    case 'typhoeaArcherySelected':
      return { kind: 'Archery' };
    case 'inputTarget':
      return { kind: 'Input' };
    case 'context':
      return { kind: 'Group', key: b.key(t.key) };
    case 'fixed':
      return { kind: t.target === 'caster' ? 'Caster' : 'Enemy' };
    case 'battleMainTarget':
      return { kind: 'Enemy' };
    case 'mainTarget':
      return { kind: 'Main', owner: into(t.owner) };
    case 'mainCharacter':
      return { kind: 'Controlled' };
    case 'abilitySystemSource':
      return { kind: 'ImmediateSource', owner: into(t.owner) };
    case 'ownerSoul':
      return { kind: 'Soul', owner: into(t.owner) };
    case 'abilityEntityTarget':
      return { kind: 'Entity', owner: into(t.owner) };
    case 'partBuffSource':
      return { kind: 'Parts', base: into(t.targets) };
    case 'limit':
      return { kind: 'Limit', base: into(t.targets), max: t.count };
    case 'exclude':
      return { kind: 'Except', include: into(t.targets), exclude: into(t.excludeTargets) };
    case 'intersection':
      return { kind: 'Intersect', base: into(t.targets), parents: into(t.parentTargets) };
    case 'distanceFilter':
      return {
        kind: 'Distance',
        base: into(t.targets),
        center: into(t.center),
        op: { kind: pascal(t.operator) },
        threshold: b.value(t.threshold),
      };
    case 'tagFilter':
      return { kind: 'Filtered', base: into(t.targets), query: filter(b, t) };
    case 'buffFilter':
      return {
        kind: 'ByBuff',
        base: into(t.targets),
        query: buffLookup(b, t.query),
        present: t.requireBuff,
      };
    case 'factionHitBox':
      return {
        kind: 'ByFaction',
        owner: into(t.owner),
        explicit: t.targetFactions?.map(f => tag('Faction', f)),
        ally: t.factionTarget === 'ally',
        alive: t.checkAlive,
        unmarkable: t.containsUnmarkable,
        replace: t.replacePartsWithMainBodies,
      };
    case 'enemyByTags':
      return {
        kind: 'EnemyTagged',
        query: filter(b, t),
        global: t.scope === 'global',
        reverse: !!t.reverse,
      };
    case 'characterTeam':
      return { kind: 'Team', exclude: t.excludeOwner ? into(t.owner) : undefined };
    case 'smartTargetByTag':
      return { kind: 'SmartTag', owner: into(t.owner), query: filter(b, t) };
    case 'smartTargetByBuff':
      return { kind: 'SmartBuff', owner: into(t.owner), ids: t.buffIds.map(k => b.key(k)) };
    case 'ownerSpawned':
      return {
        kind: 'Owned',
        owner: into(t.owner),
        same: t.sameSourceSkillCast,
        projectiles: t.objectType === 'all',
      };
    case 'fixedPoint':
      return {
        kind: 'Point',
        owner: into(t.owner),
        direction: into(t.directionTarget),
        center: into(t.center),
      };
    default:
      throw new Unsupported('target ' + t.kind);
  }
}
