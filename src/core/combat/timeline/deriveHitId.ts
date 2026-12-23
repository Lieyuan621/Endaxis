/**
 * 根据技能块 ID 和伤害步骤 key 生成全局唯一的 hitId。
 * 运行时回执、命中标记和连线端点都使用同一结果。
 */
export function deriveHitId(castId: string, stepKey: string): string {
  return JSON.stringify([castId, stepKey]);
}

/** 主图的命名空间为 null，宏的命名空间为宏名。 */
export function compiledNodeId(scope: string | null, id: string): string {
  return JSON.stringify([scope, id]);
}

/** 同一子图可以从不同节点或出口进入，各自的伤害标记需要分开。 */
export function childCallSite(site: string, node: string, port = 0): string {
  return `${site}/${encodeURIComponent(node)}:${port}`;
}

export function buffDefinitionPath(id: string): string {
  return `buffDefinitions.${JSON.stringify(id)}`;
}

export function abilityEntityDefinitionPath(id: string): string {
  return `abilityEntityDefinitions.${JSON.stringify(id)}`;
}

export function inlineEntityPath(nodePath: string): string {
  return `${nodePath}.parameters.definition`;
}

export function abilityEntityChildPath(path: string, key?: string): string {
  return key === undefined ? `${path}.childSkill` : `${path}.childSkills.${JSON.stringify(key)}`;
}

/** 未指定伤害名称时，编译和预览都用调用位置与节点 ID 区分命中。 */
export function deriveAnonymousDamageStepKey(callSite: string, nodeId: string): string {
  return JSON.stringify([callSite, nodeId]);
}

/** 子技能图的节点编号只在本资源内有效；同名调用位置不能混淆不同子技能。 */
export function deriveChildSkillCallSite(path: string, skillId: string): string {
  return JSON.stringify([path, skillId]);
}
