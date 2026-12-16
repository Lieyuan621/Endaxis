/**
 * 时间轴技能块连线的文档命令与端口类型。
 *
 * 这里只处理技能块间连线的持久化语义，不接触 DOM 和拖拽状态。
 */
import type { ConnectionDocument, ScenarioDocument } from '../../../core/project/schema';

export const connectionDirections = {
  right: { x: 1, y: 0 },
  left: { x: -1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  'top-right': { x: 1, y: -1 },
  'bottom-right': { x: 1, y: 1 },
  'top-left': { x: -1, y: -1 },
  'bottom-left': { x: -1, y: 1 },
} as const;
export type TimelineConnectionPort = keyof typeof connectionDirections;

export function isTimelineConnectionPort(value: unknown): value is TimelineConnectionPort {
  return typeof value === 'string' && Object.hasOwn(connectionDirections, value);
}

export const connectionPorts: readonly TimelineConnectionPort[] =
  Object.keys(connectionDirections).filter(isTimelineConnectionPort);

export function connectionPort(
  value: string | undefined,
  fallback: TimelineConnectionPort,
): TimelineConnectionPort {
  return isTimelineConnectionPort(value) ? value : fallback;
}

export function connectionPortI18nKey(port: TimelineConnectionPort): string {
  return `connection.portPosition.${port.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())}`;
}

export interface CreateSkillCastConnectionInput {
  readonly id: string;
  readonly fromSkillCastId: string;
  readonly fromPort: TimelineConnectionPort;
  readonly toSkillCastId: string;
  readonly toPort: TimelineConnectionPort;
  readonly consumption?: boolean;
}

export interface UpdateTimelineConnectionInput {
  readonly fromPort?: TimelineConnectionPort;
  readonly toPort?: TimelineConnectionPort;
  readonly consumption?: boolean;
}

/** 拖动预览和提交共用同一规则。同一方向不能重复连线，改接时排除原连线。 */
export function skillCastConnectionTargets(
  scenario: ScenarioDocument,
  from: string,
  existingConnectionId?: string,
): ReadonlySet<string> {
  const targets = new Set<string>();
  for (const track of scenario.tracks) {
    if (track) for (const cast of track.skillCasts) targets.add(cast.id);
  }
  if (!targets.delete(from)) return new Set();
  for (const { id, from: source, to } of scenario.connections) {
    if (id !== existingConnectionId && source.skillCastId === from) targets.delete(to.skillCastId);
  }
  return targets;
}

/** 拖动已选连线终点时保留连线身份和来源端口，只修改目标。 */
export function retargetSkillCastConnection(
  scenario: ScenarioDocument,
  connectionId: string,
  toSkillCastId: string,
  toPort: TimelineConnectionPort,
): ScenarioDocument {
  const index = scenario.connections.findIndex(connection => connection.id === connectionId);
  if (index < 0) return scenario;
  const connection = scenario.connections[index]!;
  if (
    !skillCastConnectionTargets(scenario, connection.from.skillCastId, connectionId).has(
      toSkillCastId,
    )
  )
    return scenario;
  if (connection.to.skillCastId === toSkillCastId && connection.to.port === toPort) return scenario;
  const connections = [...scenario.connections];
  connections[index] = {
    ...connection,
    to: { kind: 'skillCast', skillCastId: toSkillCastId, port: toPort },
  };
  return { ...scenario, connections };
}

/** 建立一条技能块到技能块的连接；非法、自连和重复连接不会产生历史记录。 */
export function createSkillCastConnection(
  scenario: ScenarioDocument,
  input: CreateSkillCastConnectionInput,
): ScenarioDocument {
  if (!skillCastConnectionTargets(scenario, input.fromSkillCastId).has(input.toSkillCastId)) {
    return scenario;
  }

  const connection: ConnectionDocument = {
    id: input.id,
    consumption: input.consumption ?? false,
    from: {
      kind: 'skillCast',
      skillCastId: input.fromSkillCastId,
      port: input.fromPort,
    },
    to: {
      kind: 'skillCast',
      skillCastId: input.toSkillCastId,
      port: input.toPort,
    },
  };
  return { ...scenario, connections: [...scenario.connections, connection] };
}

/** 删除指定连接；找不到连接时保持文档引用不变。 */
export function removeTimelineConnection(
  scenario: ScenarioDocument,
  connectionId: string,
): ScenarioDocument {
  if (!scenario.connections.some(connection => connection.id === connectionId)) return scenario;
  return {
    ...scenario,
    connections: scenario.connections.filter(connection => connection.id !== connectionId),
  };
}

/** 更新连线端口和实例属性。 */
export function updateTimelineConnection(
  scenario: ScenarioDocument,
  connectionId: string,
  input: UpdateTimelineConnectionInput,
): ScenarioDocument {
  const index = scenario.connections.findIndex(connection => connection.id === connectionId);
  if (index < 0) return scenario;
  const connection = scenario.connections[index]!;
  const from =
    input.fromPort === undefined ? connection.from : { ...connection.from, port: input.fromPort };
  const to = input.toPort === undefined ? connection.to : { ...connection.to, port: input.toPort };
  const consumption = input.consumption ?? connection.consumption;
  if (
    from.port === connection.from.port &&
    to.port === connection.to.port &&
    consumption === connection.consumption
  ) {
    return scenario;
  }
  const connections = [...scenario.connections];
  connections[index] = { ...connection, from, to, consumption };
  return { ...scenario, connections };
}
