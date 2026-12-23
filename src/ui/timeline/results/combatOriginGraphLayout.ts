import * as dagre from '@dagrejs/dagre';
import type { CombatOriginGraph } from '../../../core/projection/combatOriginGraph';

/** 来源关系已在同一次模拟的历史上解析。这里仅决定节点与连线的位置。 */
export function layoutCombatOriginGraph({ nodes: objects, edges, limited }: CombatOriginGraph) {
  // Dagre 完成分层、交叉消减、坐标分配及跨层边路由。
  // 每条关系经独立布局点连接，避免 Dagre 3.1.1 在分支 DAG 的平行边上生成退化交点。
  // 布局点不作为业务节点输出；关系方向、历史身份和数量保持不变，也不用于掩盖因果环。
  const layout = new dagre.graphlib.Graph();
  layout.setGraph({
    rankdir: 'LR',
    ranker: 'network-simplex',
    nodesep: 48,
    edgesep: 24,
    // 一条关系现在跨两段，保持原有约 120px 的节点间距。
    ranksep: 60,
    marginx: 32,
    marginy: 32,
  });
  objects.forEach((_, index) => layout.setNode(String(index), { width: 240, height: 88 }));
  edges.forEach((edge, index) => {
    const waypoint = `relation:${index}`;
    layout.setNode(waypoint, { width: 1, height: 1 });
    layout.setEdge(String(edge.from), waypoint, {});
    layout.setEdge(waypoint, String(edge.to), {});
  });
  dagre.layout(layout);
  const nodes = objects.map((node, index) => {
    const position = layout.node(String(index));
    return {
      ...node,
      x: position.x - position.width / 2,
      y: position.y - position.height / 2,
    };
  });
  const routes = edges.map((edge, index) => {
    const waypoint = `relation:${index}`;
    const middle = layout.node(waypoint);
    const incoming = layout.edge(String(edge.from), waypoint).points;
    const outgoing = layout.edge(waypoint, String(edge.to)).points;
    // 两段在不可见布局点处接成一条路径；舍去该点的矩形边界，保留其中心作为控制点。
    const points = [...incoming.slice(0, -1), { x: middle.x, y: middle.y }, ...outgoing.slice(1)];
    return { path: curvedRoute(points), x: middle.x, y: middle.y - 7 };
  });
  return {
    nodes,
    edges,
    routes,
    limited,
    width: layout.graph().width!,
    height: layout.graph().height!,
  };
}

/** 沿布局库给出的路由点平滑连接，不重新决定绕行方向或覆盖其跨层路径。 */
function curvedRoute(points: readonly { x: number; y: number }[]): string {
  const first = points[0]!;
  let path = `M ${first.x} ${first.y}`;
  // 二次曲线以路径点为控制点、相邻中点为端点，不会发生插值曲线的外侧过冲。
  for (let index = 1; index < points.length - 1; index++) {
    const point = points[index]!;
    const next = points[index + 1]!;
    path += ` Q ${point.x} ${point.y} ${(point.x + next.x) / 2} ${(point.y + next.y) / 2}`;
  }
  const last = points[points.length - 1]!;
  path += ` Q ${last.x} ${last.y} ${last.x} ${last.y}`;
  return path;
}
