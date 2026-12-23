/** Node 验收脚本与 Vite 内应用代码之间只交换定义、项目文本和回执摘要。 */
export type Catalog = Record<string, Readonly<Record<string, unknown>>>;

export interface HitLocation {
  detail: string[];
  overview: string[];
}

export interface AuditEvent {
  event: string;
  frame: number;
  source?: string;
  target?: string;
  data: Record<string, unknown>;
  display?: HitLocation;
}

export interface Replay {
  id: string;
  name: string;
  events: AuditEvent[];
  issues: string[];
  failure?: string;
}

export interface UpdateRuntime {
  catalog(): Catalog;
  skillProject(slug: string): string;
  replay(input: string): Promise<Replay[]>;
}
