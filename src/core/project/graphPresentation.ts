/** 节点图的排版数据。坐标使用画布单位，与技能逻辑、缩放和窗口大小无关。 */
export interface GraphPresentation {
  readonly dataPositions?: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
  readonly nodePositions: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
  readonly entryPositions: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
}

/** main 和每个宏各自保存一张完整图的排版，节点 ID 只在所属图内有意义。 */
export interface SkillGraphPresentation {
  readonly main?: GraphPresentation;
  readonly macros?: Readonly<Record<string, GraphPresentation>>;
}

/** 排版损坏不能阻止技能执行；导入或读取缓存时忽略无效坐标。 */
export function readGraphPresentation(value: unknown): SkillGraphPresentation {
  const record = (v: unknown): Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const positions = (v: unknown): GraphPresentation['nodePositions'] =>
    Object.fromEntries(
      Object.entries(record(v)).flatMap(([id, point]) => {
        const { x, y } = record(point);
        return typeof x === 'number' &&
          Number.isFinite(x) &&
          typeof y === 'number' &&
          Number.isFinite(y)
          ? [[id, { x, y }]]
          : [];
      }),
    );
  const graph = (v: unknown): GraphPresentation => {
    const data = record(v);
    return {
      dataPositions: positions(data.dataPositions),
      nodePositions: positions(data.nodePositions),
      entryPositions: positions(data.entryPositions),
    };
  };
  const data = record(value);
  return {
    ...(data.main ? { main: graph(data.main) } : {}),
    macros: Object.fromEntries(
      Object.entries(record(data.macros)).map(([id, v]) => [id, graph(v)]),
    ),
  };
}
