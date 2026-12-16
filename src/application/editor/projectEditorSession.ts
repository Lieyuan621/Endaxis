import { pruneHitOverrides } from '../../core/project/hitOverrides';
import type { EndaxisProjectDocument, ScenarioDocument } from '../../core/project/schema';
import { assertScenarioEditAllowed } from './scenarioEditConstraints';
import type {
  ScenarioCommand,
  ScenarioEditingSession,
  ScenarioEditorSnapshot,
  ScenarioEditorSubscriber,
} from './scenarioEditorSession';

export interface ProjectEditorSnapshot {
  readonly revision: number;
  readonly project: EndaxisProjectDocument;
  /** 预览中切换页签时，只改变正在查看的方案。 */
  readonly activeScenarioId: string;
  readonly lastCommand: string | null;
}

export interface ProjectEditorAccess {
  readonly readOnly?: boolean;
  readonly readOnlyScenarioIds?: readonly string[];
}

export function isScenarioReadOnly(access: ProjectEditorAccess, id: string): boolean {
  return access.readOnly === true || access.readOnlyScenarioIds?.includes(id) === true;
}

export type ProjectCommand = (project: EndaxisProjectDocument) => EndaxisProjectDocument;
export type ProjectEditorSubscriber = (snapshot: ProjectEditorSnapshot) => void;

interface ProjectHistoryEntry {
  readonly commandName: string;
  readonly before: EndaxisProjectDocument;
  readonly after: EndaxisProjectDocument;
}

/** 发布前确认活动方案存在且唯一，避免订阅者取不到方案时历史已经被修改。 */
function indexScenarios(project: EndaxisProjectDocument) {
  const byId = new Map(project.scenarios.map(scenario => [scenario.id, scenario]));
  if (byId.size !== project.scenarios.length) throw new Error('Duplicate scenario ID');
  if (!byId.has(project.activeScenarioId))
    throw new Error(`active scenario '${project.activeScenarioId}' does not exist`);
  return byId;
}

export class ProjectEditorSession {
  #snapshot: ProjectEditorSnapshot;
  readonly #subscribers = new Set<ProjectEditorSubscriber>();
  readonly #undoStack: ProjectHistoryEntry[] = [];
  readonly #redoStack: ProjectHistoryEntry[] = [];

  readonly historyLimit: number;
  private readonly access: ProjectEditorAccess;

  constructor(
    initialProject: EndaxisProjectDocument,
    {
      historyLimit = 50,
      access = {},
    }: { historyLimit?: number; access?: ProjectEditorAccess } = {},
  ) {
    if (!Number.isInteger(historyLimit) || historyLimit < 1) {
      throw new RangeError('historyLimit must be a positive integer');
    }
    indexScenarios(initialProject);
    this.historyLimit = historyLimit;
    this.access = access;
    this.#snapshot = {
      revision: 0,
      project: initialProject,
      activeScenarioId: initialProject.activeScenarioId,
      lastCommand: null,
    };
  }

  get snapshot(): ProjectEditorSnapshot {
    return this.#snapshot;
  }

  /** 导出或复制当前视图时，以正在查看的页签作为活动方案。 */
  get viewedProject(): EndaxisProjectDocument {
    const { project, activeScenarioId } = this.#snapshot;
    return project.activeScenarioId === activeScenarioId
      ? project
      : { ...project, activeScenarioId };
  }

  get readOnly(): boolean {
    return this.access.readOnly === true;
  }

  isScenarioReadOnly(id: string): boolean {
    return isScenarioReadOnly(this.access, id);
  }

  selectScenario(id: string): boolean {
    const { project, activeScenarioId } = this.#snapshot;
    if (id === activeScenarioId || !project.scenarios.some(scenario => scenario.id === id))
      return false;
    if (!this.readOnly)
      return this.commit('switchScenario', current => ({ ...current, activeScenarioId: id }));
    this.#publish(project, 'switchScenario', id);
    return true;
  }

  #canReplaceScenarios(before: EndaxisProjectDocument, after: EndaxisProjectDocument): boolean {
    const ids = this.access.readOnlyScenarioIds;
    if (!ids?.length || before.scenarios === after.scenarios) return true;
    const locked = new Set(ids);
    const retained = new Set(before.scenarios.filter(scenario => locked.has(scenario.id)));
    for (const scenario of after.scenarios) {
      if (locked.has(scenario.id) && !retained.delete(scenario)) return false;
    }
    return retained.size === 0;
  }

  get canUndo(): boolean {
    const entry = this.#undoStack.at(-1);
    return (
      !this.readOnly && !!entry && this.#canReplaceScenarios(this.#snapshot.project, entry.before)
    );
  }

  get canRedo(): boolean {
    const entry = this.#redoStack.at(-1);
    return (
      !this.readOnly && !!entry && this.#canReplaceScenarios(this.#snapshot.project, entry.after)
    );
  }

  commit(commandName: string, command: ProjectCommand): boolean {
    return this.#commit(commandName, command);
  }

  /** 整体替换活动方案时允许移除已锁定的技能块。 */
  commitScenarioReplacement(commandName: string, command: ProjectCommand): boolean {
    if (this.isScenarioReadOnly(this.#snapshot.activeScenarioId)) return false;
    return this.#commit(commandName, command, this.#snapshot.activeScenarioId);
  }

  #commit(commandName: string, command: ProjectCommand, replacedScenarioId?: string): boolean {
    if (commandName.length === 0) throw new Error('project command name must not be empty');
    if (this.readOnly) return false;
    // 从只读预览恢复编辑后，撤销应回到本次编辑所在的页签。
    const before = this.viewedProject;
    const after = command(before);
    if (after === before || !this.#canReplaceScenarios(before, after)) return false;
    this.#checkScenarios(after, replacedScenarioId);
    this.#undoStack.push({ commandName, before, after });
    if (this.#undoStack.length > this.historyLimit) this.#undoStack.shift();
    this.#redoStack.length = 0;
    this.#publish(after, commandName);
    return true;
  }

  undo(): boolean {
    if (!this.canUndo) return false;
    const entry = this.#undoStack.pop()!;
    this.#redoStack.push(entry);
    this.#publish(entry.before, `undo:${entry.commandName}`);
    return true;
  }

  redo(): boolean {
    if (!this.canRedo) return false;
    const entry = this.#redoStack.pop()!;
    this.#undoStack.push(entry);
    this.#publish(entry.after, `redo:${entry.commandName}`);
    return true;
  }

  /** 删除整个方案属于文档管理；只有保留原身份的方案编辑需要检查。 */
  #checkScenarios(next: EndaxisProjectDocument, replacedScenarioId?: string): void {
    const current = this.#snapshot.project;
    if (current.scenarios === next.scenarios && current.activeScenarioId === next.activeScenarioId)
      return;
    const byId = indexScenarios(next);
    for (const previous of current.scenarios) {
      const target = byId.get(previous.id);
      if (target && target !== previous && previous.id !== replacedScenarioId)
        assertScenarioEditAllowed(previous, target);
    }
  }

  /** Replace the opened document and start a fresh history boundary. */
  replaceProject(project: EndaxisProjectDocument, commandName = 'openProject'): boolean {
    if (commandName.length === 0) throw new Error('project command name must not be empty');
    if (this.readOnly || !this.#canReplaceScenarios(this.#snapshot.project, project)) return false;
    indexScenarios(project);
    this.#undoStack.length = 0;
    this.#redoStack.length = 0;
    this.#publish(project, commandName);
    return true;
  }

  subscribe(subscriber: ProjectEditorSubscriber): () => void {
    this.#subscribers.add(subscriber);
    return () => this.#subscribers.delete(subscriber);
  }

  #publish(
    project: EndaxisProjectDocument,
    lastCommand: string,
    activeScenarioId = project.activeScenarioId,
  ): void {
    this.#snapshot = {
      revision: this.#snapshot.revision + 1,
      project,
      activeScenarioId,
      lastCommand,
    };
    for (const subscriber of this.#subscribers) subscriber(this.#snapshot);
  }
}

export function activeScenario(
  project: EndaxisProjectDocument,
  id = project.activeScenarioId,
): ScenarioDocument {
  const scenario = project.scenarios.find(value => value.id === id);
  if (scenario === undefined) throw new Error(`active scenario '${id}' does not exist`);
  return scenario;
}

/** 让现有场景命令在项目级历史中运行；模板库和场景切换因此共享同一撤销顺序。 */
export class ActiveScenarioEditorSession implements ScenarioEditingSession {
  readonly #subscribers = new Set<ScenarioEditorSubscriber>();
  readonly #unsubscribe: () => void;

  constructor(readonly projectSession: ProjectEditorSession) {
    this.#unsubscribe = projectSession.subscribe(snapshot => {
      const projected: ScenarioEditorSnapshot = {
        revision: snapshot.revision,
        scenario: activeScenario(snapshot.project, snapshot.activeScenarioId),
        lastCommand: snapshot.lastCommand,
      };
      for (const subscriber of this.#subscribers) subscriber(projected);
    });
  }

  get snapshot(): ScenarioEditorSnapshot {
    const snapshot = this.projectSession.snapshot;
    return {
      revision: snapshot.revision,
      scenario: activeScenario(snapshot.project, snapshot.activeScenarioId),
      lastCommand: snapshot.lastCommand,
    };
  }

  get canUndo(): boolean {
    return this.projectSession.canUndo;
  }

  get readOnly(): boolean {
    return this.projectSession.isScenarioReadOnly(this.projectSession.snapshot.activeScenarioId);
  }

  get canRedo(): boolean {
    return this.projectSession.canRedo;
  }

  commit(commandName: string, command: ScenarioCommand): boolean {
    if (this.readOnly) return false;
    return this.projectSession.commit(commandName, project => {
      const current = activeScenario(project);
      const next = pruneHitOverrides(current, command(current));
      if (next === current) return project;
      return {
        ...project,
        scenarios: project.scenarios.map(value => (value.id === current.id ? next : value)),
      };
    });
  }

  undo(): boolean {
    return this.projectSession.undo();
  }

  redo(): boolean {
    return this.projectSession.redo();
  }

  subscribe(subscriber: ScenarioEditorSubscriber): () => void {
    this.#subscribers.add(subscriber);
    return () => this.#subscribers.delete(subscriber);
  }

  dispose(): void {
    this.#unsubscribe();
    this.#subscribers.clear();
  }
}
