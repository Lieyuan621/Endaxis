import { pruneHitOverrides } from '../../core/project/hitOverrides';
import type { EndaxisProjectDocument, ScenarioDocument } from '../../core/project/schema';
import {
  assertScenarioEditAllowed,
  assertScenarioPolicy,
  type ScenarioEditPolicy,
} from './scenarioEditConstraints';
import type {
  ScenarioCommand,
  ScenarioEditingSession,
  ScenarioEditorSnapshot,
  ScenarioEditorSubscriber,
} from './scenarioEditorSession';

export interface ProjectEditorSnapshot {
  readonly revision: number;
  readonly project: EndaxisProjectDocument;
  readonly lastCommand: string | null;
}

export type ProjectCommand = (project: EndaxisProjectDocument) => EndaxisProjectDocument;
export type ProjectEditorSubscriber = (snapshot: ProjectEditorSnapshot) => void;

interface ProjectHistoryEntry {
  readonly commandName: string;
  readonly before: EndaxisProjectDocument;
  readonly after: EndaxisProjectDocument;
  readonly replacedScenarioId?: string;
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

  constructor(
    initialProject: EndaxisProjectDocument,
    readonly historyLimit = 50,
    readonly editPolicy: (scenarioId: string) => ScenarioEditPolicy = () => ({}),
  ) {
    if (!Number.isInteger(historyLimit) || historyLimit < 1) {
      throw new RangeError('historyLimit must be a positive integer');
    }
    indexScenarios(initialProject);
    this.#snapshot = { revision: 0, project: initialProject, lastCommand: null };
  }

  get snapshot(): ProjectEditorSnapshot {
    return this.#snapshot;
  }

  get canUndo(): boolean {
    return this.#undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.#redoStack.length > 0;
  }

  commit(commandName: string, command: ProjectCommand): boolean {
    return this.#commit(commandName, command);
  }

  /** 整体重置活动方案时允许替换继承身份；同一事务内的其他方案仍受编辑约束。 */
  commitScenarioReplacement(commandName: string, command: ProjectCommand): boolean {
    return this.#commit(commandName, command, this.#snapshot.project.activeScenarioId);
  }

  #commit(commandName: string, command: ProjectCommand, replacedScenarioId?: string): boolean {
    if (commandName.length === 0) throw new Error('project command name must not be empty');
    const before = this.#snapshot.project;
    const after = command(before);
    if (after === before) return false;
    this.#checkScenarios(after, assertScenarioEditAllowed, replacedScenarioId);
    this.#undoStack.push({ commandName, before, after, replacedScenarioId });
    if (this.#undoStack.length > this.historyLimit) this.#undoStack.shift();
    this.#redoStack.length = 0;
    this.#publish(after, commandName);
    return true;
  }

  undo(): boolean {
    const entry = this.#undoStack.at(-1);
    if (entry === undefined) return false;
    this.#checkScenarios(entry.before, assertScenarioPolicy, entry.replacedScenarioId);
    this.#undoStack.pop();
    this.#redoStack.push(entry);
    this.#publish(entry.before, `undo:${entry.commandName}`);
    return true;
  }

  redo(): boolean {
    const entry = this.#redoStack.at(-1);
    if (entry === undefined) return false;
    this.#checkScenarios(entry.after, assertScenarioPolicy, entry.replacedScenarioId);
    this.#redoStack.pop();
    this.#undoStack.push(entry);
    this.#publish(entry.after, `redo:${entry.commandName}`);
    return true;
  }

  /** 删除整个方案属于文档管理；只有保留原身份的方案编辑需要检查。 */
  #checkScenarios(
    next: EndaxisProjectDocument,
    check: typeof assertScenarioPolicy,
    replacedScenarioId?: string,
  ): void {
    const current = this.#snapshot.project;
    if (current.scenarios === next.scenarios && current.activeScenarioId === next.activeScenarioId)
      return;
    const byId = indexScenarios(next);
    for (const previous of current.scenarios) {
      const target = byId.get(previous.id);
      if (target && target !== previous && previous.id !== replacedScenarioId)
        check(previous, target, this.editPolicy(previous.id));
    }
  }

  /** Replace the opened document and start a fresh history boundary. */
  replaceProject(project: EndaxisProjectDocument, commandName = 'openProject'): void {
    if (commandName.length === 0) throw new Error('project command name must not be empty');
    indexScenarios(project);
    this.#undoStack.length = 0;
    this.#redoStack.length = 0;
    this.#publish(project, commandName);
  }

  subscribe(subscriber: ProjectEditorSubscriber): () => void {
    this.#subscribers.add(subscriber);
    return () => this.#subscribers.delete(subscriber);
  }

  #publish(project: EndaxisProjectDocument, lastCommand: string): void {
    this.#snapshot = { revision: this.#snapshot.revision + 1, project, lastCommand };
    for (const subscriber of this.#subscribers) subscriber(this.#snapshot);
  }
}

function activeScenario(project: EndaxisProjectDocument): ScenarioDocument {
  const scenario = project.scenarios.find(value => value.id === project.activeScenarioId);
  if (scenario === undefined)
    throw new Error(`active scenario '${project.activeScenarioId}' does not exist`);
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
        scenario: activeScenario(snapshot.project),
        lastCommand: snapshot.lastCommand,
      };
      for (const subscriber of this.#subscribers) subscriber(projected);
    });
  }

  get snapshot(): ScenarioEditorSnapshot {
    const snapshot = this.projectSession.snapshot;
    return {
      revision: snapshot.revision,
      scenario: activeScenario(snapshot.project),
      lastCommand: snapshot.lastCommand,
    };
  }

  get canUndo(): boolean {
    return this.projectSession.canUndo;
  }

  get canRedo(): boolean {
    return this.projectSession.canRedo;
  }

  commit(commandName: string, command: ScenarioCommand): boolean {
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
