import type { CombatConditionExpression } from '../../../../packages/game-data-contract/src/conditions';
import type { SkillDefinition } from '../../../../packages/game-data-contract/src/skills.ts';
/**
 * 算出一个技能块上的命中点画在哪、对应哪个命中。
 *
 * 本模块只从定义收集稳定身份与无运行结果时的局部回退偏移；实际位置由页面消费
 * `DamageApplied(castId, hitId)` 回执。条件分支里的命中点会标记出来，由页面决定怎么显示。
 * 命中点来自调用方提供的 SkillDefinition（目录或自定义），投影层不再从存档快照读取。
 * 未显式命名的伤害按调用位置路径 + 编译图节点 ID 分配身份，与运行时
 * `deriveAnonymousDamageStepKey` 规则一致，模拟后可以直接用回执 hitId 匹配。
 */
import type {
  CombatCondition,
  OperatorDefinition,
} from '../../../core/game-data/operatorDefinition';
import type { SkillCastDocument } from '../../../core/project/schema';
import {
  abilityEntityChildPath,
  abilityEntityDefinitionPath,
  buffDefinitionPath,
  childCallSite,
  compiledNodeId,
  inlineEntityPath,
  deriveAnonymousDamageStepKey,
  deriveChildSkillCallSite,
  deriveHitId,
} from '../../../core/combat/timeline/deriveHitId';
import { compareCombatNumbers } from '../../../core/math/combatNumbers.ts';
import type {
  ActionGraphDefinition,
  ActionGraphDataNode,
  ActionGraphResourceDefinition,
  ActionGraphReference,
  ActionGraphStep,
} from '../../../../packages/game-data-contract/src/actionGraph';

/** 同一轨道上的同一技能定义共享预览，每次释放单独分配命中身份。 */
export interface TimelineHitPreview {
  readonly stepKey: string;
  /** 产生该候选命中的基础或运行时替换技能形态。 */
  readonly skillKey?: string;
  /** 相对技能块左边缘的帧偏移。 */
  readonly frameOffset: number;
  /** 在条件分支里，跑不跑取决于当时的条件。 */
  readonly conditional: boolean;
}

export interface TimelineHitMarker extends TimelineHitPreview {
  readonly hitId: string;
}

/** 页面算好像素位置后交给组件画出来的命中点。 */
export interface TimelineHitMarkerView {
  /** 由明确的伤害事件响应产生的追加命中；执行宿主类型不参与判定。 */
  readonly triggered?: boolean;
  /** 同帧命中的纵向位置；普通命中从 0 开始，追加触发排在它们下方。 */
  readonly stackIndex?: number;
  readonly executionFrame?: number;
  readonly stepKey: string;
  readonly hitId: string;
  /** 相对技能块左边缘的像素偏移。 */
  readonly leftPx: number;
  readonly title?: string;
  /** 该次命中实际获得了“连击”伤害 Buff；沿用 main 的蓝色命中点反馈。 */
  readonly linkBuffed?: boolean;
  /** 聚合命中中至少有一笔伤害带有用户设置。 */
  readonly hasOverride?: boolean;
}

/**
 * 命中可以由能力实体等延迟到主技能块结束之后，不能被技能块宽度截断。
 * 负偏移没有可展示的实际意义，仍收敛到技能起点。
 */
export function projectTimelineHitMarkerLeftPx(leftPx: number): number {
  return Math.max(0, leftPx);
}

function resolveStaticCondition(
  input: CombatCondition,
  graph: ActionGraphDefinition,
): boolean | null {
  let condition: CombatConditionExpression = input;
  const visited = new Set<string>();
  while (condition.kind === 'conditionNode') {
    if (visited.has(condition.nodeId)) return null;
    visited.add(condition.nodeId);
    const node: ActionGraphDataNode | undefined = graph.dataNodes?.[condition.nodeId];
    if (node?.type !== 'boolean') return null;
    condition = node.expression;
  }
  if (condition.kind === 'constant') return condition.value;
  if (
    condition.kind !== 'actionValueCompare' ||
    condition.left.kind !== 'constant' ||
    condition.right.kind !== 'constant'
  ) {
    return null;
  }
  return compareCombatNumbers(condition.left.value, condition.right.value, condition.operator);
}

/** 只读取图节点来生成模拟前预览；共享节点按每次入口访问，不展开或复制动作树。 */
export function projectCastGraphHitMarkers(
  cast: SkillCastDocument,
  definition: SkillDefinition,
  operator: OperatorDefinition,
  previews?: Map<SkillDefinition, readonly TimelineHitPreview[]>,
): readonly TimelineHitMarker[] {
  let preview = previews?.get(definition);
  if (!preview) {
    preview = projectSkillHitPreview(definition, operator);
    previews?.set(definition, preview);
  }
  return preview.map(marker => ({ ...marker, hitId: deriveHitId(cast.id, marker.stepKey) }));
}

function projectSkillHitPreview(definition: SkillDefinition, operator: OperatorDefinition) {
  const markers: TimelineHitPreview[] = [];
  let resource: ActionGraphResourceDefinition | undefined = definition.actionGraph;
  let graph: ActionGraphDefinition = definition.actionGraph.main;
  const activeNodes = new Map<ActionGraphDefinition, Set<string>>();
  const activeMacros = new Set<object>();

  // 每个宿主解析自己的节点和宏；返回后继续外层调用，不能把局部 ID 当全局 ID。
  const inGraph = (
    actionGraph: ActionGraphResourceDefinition | undefined,
    collectOwner: () => void,
  ): void => {
    const previousGraph = graph;
    const previousResource = resource;
    if (actionGraph !== undefined) {
      resource = actionGraph;
      graph = actionGraph.main;
    }
    try {
      collectOwner();
    } finally {
      graph = previousGraph;
      resource = previousResource;
    }
  };

  const visit = (
    entry: ActionGraphReference,
    callSite: string,
    ns: string | null,
    callback: (
      localId: string,
      action: ActionGraphStep,
      callSite: string,
      ns: string | null,
      identity: string,
      identities?: ReadonlyMap<string, string>,
    ) => void,
    identities?: ReadonlyMap<string, string>,
  ): void => {
    const entered: string[] = [];
    const currentGraph = graph;
    const currentNodes = activeNodes.get(currentGraph) ?? new Set<string>();
    activeNodes.set(currentGraph, currentNodes);
    let id = entry.$sequence;
    try {
      while (id !== null) {
        if (currentNodes.has(id)) throw new Error(`hit preview has recursive graph node '${id}'`);
        const node = currentGraph.nodes[id];
        if (node === undefined) throw new Error(`hit preview refers to missing graph node '${id}'`);
        currentNodes.add(id);
        entered.push(id);
        const identity = identities?.get(id) ?? compiledNodeId(ns, id);
        if (node.action.kind === 'callResource') {
          const target = node.action.resource;
          inGraph(target.actionGraph, () =>
            visit(target.entry, childCallSite(callSite, identity), null, callback),
          );
        } else if (node.action.kind === 'callMacro') {
          const macro = resource?.macros[node.action.macroId];
          if (macro === undefined)
            throw new Error(`hit preview refers to missing macro '${node.action.macroId}'`);
          if (activeMacros.has(macro))
            throw new Error(`hit preview has recursive macro '${node.action.macroId}'`);
          activeMacros.add(macro);
          try {
            graph = macro.graph;
            const bindings = node.action.nodeBindings;
            visit(
              macro.entry,
              bindings === undefined ? childCallSite(callSite, identity) : callSite,
              node.action.macroId,
              callback,
              bindings === undefined
                ? undefined
                : new Map(
                    Object.entries(bindings).map(([nodeId, original]) => [
                      nodeId,
                      identities?.get(original) ?? compiledNodeId(ns, original),
                    ]),
                  ),
            );
          } finally {
            graph = currentGraph;
            activeMacros.delete(macro);
          }
        } else {
          callback(id, node.action, callSite, ns, identity, identities);
        }
        id = node.next;
      }
    } finally {
      for (const nodeId of entered) currentNodes.delete(nodeId);
    }
  };

  const collect = (
    entry: ActionGraphReference,
    callSite: string,
    ns: string | null,
    frameOffset: number,
    conditional: boolean,
    activeBuffIds: ReadonlySet<string>,
    activeEntityIds: ReadonlySet<string>,
    identities?: ReadonlyMap<string, string>,
  ): void => {
    const collectStep: Parameters<typeof visit>[3] = (
      nodeId,
      step,
      nodeCallSite,
      nodeNs,
      identity,
      nodeIdentities,
    ) => {
      if (step.kind === 'dealDamage') {
        const stepKey = step.key ?? deriveAnonymousDamageStepKey(nodeCallSite, identity);
        markers.push({
          stepKey,
          frameOffset,
          conditional,
        });
        return;
      }
      const branch = (entry: ActionGraphReference, port = 0, uncertain = true) =>
        collect(
          entry,
          childCallSite(nodeCallSite, identity, port),
          nodeNs,
          frameOffset,
          conditional || uncertain,
          activeBuffIds,
          activeEntityIds,
          nodeIdentities,
        );
      switch (step.kind) {
        case 'switch':
          return step.options.forEach((option, index) => branch(option.sequence, index));
        case 'conditional':
        case 'ifElse': {
          const condition = step.kind === 'ifElse' ? step.condition : step.parameters.condition;
          const result = resolveStaticCondition(condition, graph);
          if (result !== false) branch(step.whenTrue, 0, result === null);
          if (result !== true && step.whenFalse) branch(step.whenFalse, 1, result === null);
          return;
        }
        case 'once':
        case 'repeatEachTick':
        case 'forEachContextTarget':
          return branch(step.body, 0, false);
        case 'listenForCombatEvents':
          return step.parameters.responses.forEach((response, index) =>
            branch(response.sequence, index),
          );
        case 'listenForTagQuery':
          return branch(step.parameters.sequence);
        case 'physicsCast':
          branch(step.whenHit);
          return branch(step.whenMiss, 1);
        case 'playAnimation':
          return branch(step.onEnd);
        case 'showComboRingQte':
          return branch(step.triggeredAction);
        case 'aura':
          branch(step.onEnter);
          branch(step.onExit);
          break;
      }
      if (step.kind === 'applyBuff' || step.kind === 'aura') {
        if (step.parameters.inheritSourceSkillCastInfo === false) return;
        for (const entry of step.parameters.buffs) {
          if (typeof entry.buffId !== 'string') continue;
          const buffId = entry.buffId;
          const buff = operator.buffDefinitions?.[buffId];
          if (buff === undefined || activeBuffIds.has(buffId)) continue;
          const nextBuffIds = new Set(activeBuffIds).add(buffId);
          const root = buffDefinitionPath(buffId);
          const visitBuff = (sequence: ActionGraphReference, path: string, offset = 0) =>
            collect(
              sequence,
              `${root}.${path}`,
              null,
              frameOffset + offset,
              true,
              nextBuffIds,
              activeEntityIds,
            );
          inGraph(buff.actionGraph, () => {
            buff.scheduledSequences?.forEach((item, index) =>
              visitBuff(item.sequence, `scheduledSequences[${index}].sequence`, item.startFrame),
            );
            for (const [key, sequences] of Object.entries({ ...buff.lifecycleSequences }))
              sequences?.forEach((sequence, index) =>
                visitBuff(sequence, `lifecycleSequences.${key}[${index}]`),
              );
            buff.abilityEventResponses?.forEach((item, index) =>
              visitBuff(item.sequence, `abilityEventResponses[${index}].sequence`),
            );
            buff.igniteEventResponses?.forEach((item, index) =>
              item.sequences.forEach((sequence, position) =>
                visitBuff(sequence, `igniteEventResponses[${index}].sequences[${position}]`),
              ),
            );
          });
        }
        return;
      }
      if (step.kind !== 'spawnAbilityEntity') return;
      const entityId = step.parameters.abilityEntityId;
      if (activeEntityIds.has(entityId)) return;
      const entity = step.parameters.definition ?? operator.abilityEntityDefinitions?.[entityId];
      if (!entity) return;
      // 未指定子技能时只施放默认项。即使只有一个具名子技能，也需要显式选择。
      const requested = step.parameters.childSkillId;
      const key = requested === entity.childSkill?.skillId ? undefined : requested;
      const childSkill = key === undefined ? entity.childSkill : entity.childSkills?.[key];
      if (!childSkill) return;
      const entityPath = step.parameters.definition
        ? inlineEntityPath(`graph.${compiledNodeId(nodeNs, nodeId)}`)
        : abilityEntityDefinitionPath(entityId);
      const childSite = deriveChildSkillCallSite(
        abilityEntityChildPath(entityPath, key),
        childSkill.skillId,
      );
      const nextEntityIds = new Set(activeEntityIds).add(entityId);
      inGraph(childSkill.actionGraph, () => {
        childSkill.scheduledSequences.forEach((scheduled, index) =>
          collect(
            scheduled.sequence,
            `${childSite}.scheduledSequences[${index}].sequence`,
            null,
            frameOffset + scheduled.startFrame,
            conditional,
            activeBuffIds,
            nextEntityIds,
          ),
        );
      });
    };
    visit(entry, callSite, ns, collectStep, identities);
  };

  definition.scheduledSequences.forEach((scheduled, index) =>
    collect(
      scheduled.sequence,
      `${definition.key}:scheduledSequences[${index}].sequence`,
      null,
      scheduled.startFrame,
      false,
      new Set(),
      new Set(),
    ),
  );
  return markers;
}
