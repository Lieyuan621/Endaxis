import { runtimeTargetFromEntityId } from '../game-data/logicalAbilityEntity';
import { projectHitDamageContribution } from './damageContribution';
import { eventBuff } from './combatObjectOrigins';
import type { CombatObjectRef } from '../combat/receipt/combatReceipt';
import type {
  CombatObjectNode,
  CombatObjectOrigins,
  CombatObjectRelation,
  CombatDirectModifier,
} from './combatObjectOrigins';

export type OriginRelationFilter = CombatObjectRelation | 'all' | 'buffChanges';
const buffChangeRelations = new Set<CombatObjectRelation>([
  'producedBy',
  'stackedBy',
  'previousState',
  'convertedBy',
  'modifiedBy',
  'providedBy',
  'ownedBy',
  'originCast',
  'appliedBuff',
  'changedStacks',
  'attemptedStacking',
  'consumedBuff',
  'absorbedBuff',
  'endedBuff',
  'eventSource',
]);
export interface OriginGraphEdge {
  readonly from: number;
  readonly to: number;
  readonly relation: CombatObjectRelation;
}

/** 按本次选择的关系和截止序号展开上游对象。节点只保存一次，边用下标引用。 */
export function projectCombatOriginGraph(
  origins: CombatObjectOrigins,
  sequence: number,
  filter: OriginRelationFilter,
  root: CombatObjectRef = { kind: 'receipt', sequence },
  maximum = 128,
) {
  const rootObject = origins.get(root);
  const objects = [origins.buffState(rootObject, sequence)];
  const direct = origins.directModifiers(rootObject);
  const modifiersByObject = new Map<CombatObjectNode, CombatDirectModifier[]>();
  const buffByModifier = new Map<CombatObjectNode, CombatObjectNode>();
  for (const item of direct) {
    const object = item.buff ? origins.buffState(item.buff, sequence) : item.node;
    const items = modifiersByObject.get(object) ?? [];
    items.push(item);
    modifiersByObject.set(object, items);
    if (item.buff) buffByModifier.set(item.node, object);
  }
  const indices = new Map<CombatObjectNode, number>([[objects[0]!, 0]]);
  const edges: OriginGraphEdge[] = [];
  let limited = false;
  for (let from = 0; from < objects.length; from++) {
    const object = objects[from]!;
    // 只在展示层折叠修正节点；数值记录仍保留原命中索引和精确实例。
    const links = [...origins.relations(object, sequence)];
    const stateBuff =
      object.fact && ['BuffApplied', 'BuffStackChanged'].includes(object.fact.event)
        ? eventBuff(object.fact)
        : undefined;
    if (stateBuff && object.fact?.event === 'BuffApplied') {
      // 初始状态继承出生/转化来源；后续状态仅沿 previousState 回到它。
      links.push(
        ...origins
          .relations(origins.get(stateBuff), sequence)
          .filter(link => ['producedBy', 'convertedBy', 'ownedBy'].includes(link.relation)),
      );
    }
    if (object.ref.kind === 'buff' || stateBuff) {
      for (const item of modifiersByObject.get(object) ?? [])
        links.push({ relation: 'providedBy', target: item.provider, sequence });
    }
    for (const link of links) {
      // 图只追溯上游；实例/施法的过程索引属于向后展开，全部关系模式也不遍历。
      if (link.relation === 'buffEvent' || link.relation === 'castEvent') continue;
      // Buff 已在入图时定位到历史状态，出生节点不能再跳到该实例的最新状态。
      if (link.relation === 'stackedBy') continue;
      // 实际增层已作为上游事件展开，不再用“作用于自身”的边连回 Buff 形成展示环。
      if (stateBuff && ['changedStacks', 'appliedBuff'].includes(link.relation)) continue;
      const accepted =
        filter === 'all' ||
        (filter === 'buffChanges' && buffChangeRelations.has(link.relation)) ||
        (object.ref.kind === 'action' && link.relation === 'ownedBy') ||
        (filter === 'modifiedBy'
          ? link.relation === 'modifiedBy' || link.relation === 'providedBy'
          : link.relation === filter);
      if (!accepted) continue;
      const resolved = buffByModifier.get(link.target) ?? link.target;
      // 每条来源关系都使用它自身发生前的状态，而不是当前命中的全局截止时刻。
      // 例如 A 产生 B、B 后来增强 A：B 的来源是早期 A，不能跳到增强后的 A 形成环。
      // 初始状态继承的出生边沿用出生序号，比 BuffApplied 更早。
      const cutoff = Math.min(sequence, (link.sequence ?? sequence + 1) - 1);
      const target =
        link.relation === 'previousState' ? resolved : origins.buffState(resolved, cutoff);
      // 对象引用自身不提供额外来源信息；实际自增长由 previousState 指向较早状态。
      if (target === object) continue;
      let to = indices.get(target);
      if (to === undefined) {
        if (objects.length >= maximum) {
          limited = true;
          continue;
        }
        to = objects.length;
        objects.push(target);
        indices.set(target, to);
      }
      if (
        !edges.some(edge => edge.from === from && edge.to === to && edge.relation === link.relation)
      )
        edges.push({ from, to, relation: link.relation });
    }
  }

  const source =
    root.kind === 'receipt' && rootObject.fact?.event === 'DamageApplied'
      ? rootObject.fact.sourceId
      : undefined;
  const operator =
    source === undefined
      ? undefined
      : origins.providerOperator(origins.get(runtimeTargetFromEntityId(source)), sequence);
  return {
    nodes: objects.map(object => ({ object, modifiers: modifiersByObject.get(object) ?? [] })),
    edges,
    limited,
    external:
      operator === undefined
        ? []
        : projectHitDamageContribution(origins, rootObject, operator).external,
  };
}

export type CombatOriginGraph = ReturnType<typeof projectCombatOriginGraph>;
