import type {
  CompiledInitializationProgram,
  ResolvedActionSequence,
  ResolvedSkillBuffDefinition,
} from '../compiler/combatProgram';
import type {
  GameDataRepository,
  MechanicDefinitionRef,
  MechanicFamily,
} from '../game-data/gameDataRepository';
import { validateMechanicSelections } from '../game-data/mechanicValidation';
import type {
  MechanicParameterValue,
  MechanicSelectionDocument,
  ScenarioMechanicsDocument,
} from '../project/schema';

/** Adapter 编译一次用户机制选择时获得的完整只读输入。 */
export interface MechanicAdapterInput {
  readonly definition: MechanicDefinitionRef;
  readonly selectionId: string;
  readonly parameters: Readonly<Record<string, MechanicParameterValue>>;
}

/** 每个已启用的词条按顺序提供开场动作。后续事件由它施加的 Buff 监听。 */
export interface MechanicAdapter {
  readonly family: MechanicFamily;
  readonly revision: string;
  compile(input: MechanicAdapterInput): readonly ResolvedActionSequence[];
}

interface MechanicSource {
  readonly selectionId: string;
  readonly mechanicId: string;
  readonly definitionRevision: string;
  readonly adapterRevision: string;
}

/** 按方案中的选择顺序保留来源与初始化程序。 */
export interface CompiledMechanics {
  /** 机制初始化与后续行为使用的普通 Buff 资源。 */
  readonly buffDefinitions?: Readonly<Record<string, ResolvedSkillBuffDefinition>>;
  readonly sources: readonly MechanicSource[];
  readonly initializations: readonly CompiledInitializationProgram[];
}

type MechanicRepository = Pick<GameDataRepository, 'getMechanic'>;

/** 携带项目路径的机制编译错误，供 UI 精确定位非法选择。 */
export class MechanicCompilationError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(`${path}: ${message}`);
    this.name = 'MechanicCompilationError';
  }
}

function resolveParameters(
  selection: MechanicSelectionDocument,
  definition: MechanicDefinitionRef,
): Readonly<Record<string, MechanicParameterValue>> {
  const resolved: Record<string, MechanicParameterValue> = {};
  for (const parameter of definition.parameters) {
    const selected = selection.parameters[parameter.key];
    if (selected !== undefined) {
      resolved[parameter.key] = selected;
    } else if (parameter.defaultValue !== undefined) {
      resolved[parameter.key] = parameter.defaultValue;
    }
  }
  return resolved;
}

/** 初始化来源键也用于回执归属。同一词条的多条序列用序号区分。 */
export function mechanicInitialization(
  selectionId: string,
  index: number,
  sequence: ResolvedActionSequence,
): CompiledInitializationProgram {
  return { key: `mechanic:${selectionId}:${index}`, sequence };
}

function assertDataOnly(value: unknown, path: string, ancestors = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new MechanicCompilationError('initialization contains a non-finite number', path);
    }
    return;
  }
  if (typeof value !== 'object') {
    throw new MechanicCompilationError('initialization must contain data only', path);
  }
  if (ancestors.has(value)) {
    throw new MechanicCompilationError('initialization contains a circular reference', path);
  }
  ancestors.add(value);
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertDataOnly(entry, `${path}[${index}]`, ancestors));
  } else {
    for (const [key, entry] of Object.entries(value)) {
      assertDataOnly(entry, `${path}.${key}`, ancestors);
    }
  }
  ancestors.delete(value);
}

/** 按机制 family 装配唯一 Adapter；应用启动时注册，模拟期间保持稳定。 */
export class MechanicAdapterRegistry {
  readonly #adapters = new Map<MechanicFamily, MechanicAdapter>();

  constructor(adapters: readonly MechanicAdapter[] = []) {
    for (const adapter of adapters) this.register(adapter);
  }

  register(adapter: MechanicAdapter): void {
    if (this.#adapters.has(adapter.family)) {
      throw new Error(`mechanic adapter family '${adapter.family}' is already registered`);
    }
    this.#adapters.set(adapter.family, adapter);
  }

  get(family: MechanicFamily): MechanicAdapter | undefined {
    return this.#adapters.get(family);
  }
}

export function compileMechanics(
  mechanics: ScenarioMechanicsDocument,
  repository: MechanicRepository,
  registry: MechanicAdapterRegistry,
): CompiledMechanics {
  const issues = validateMechanicSelections(mechanics, repository);
  if (issues.length > 0) {
    const issue = issues[0]!;
    throw new MechanicCompilationError(issue.message, issue.path);
  }

  const sources: MechanicSource[] = [];
  const initializations: CompiledInitializationProgram[] = [];

  mechanics.selections.forEach((selection, selectionIndex) => {
    if (!selection.enabled) return;
    const definition = repository.getMechanic(selection.mechanicId)!;
    const adapter = registry.get(definition.family);
    if (adapter === undefined) {
      throw new MechanicCompilationError(
        `no adapter is registered for mechanic family '${definition.family}'`,
        `$.mechanics.selections[${selectionIndex}].mechanicId`,
      );
    }
    sources.push({
      selectionId: selection.id,
      mechanicId: selection.mechanicId,
      definitionRevision: definition.revision,
      adapterRevision: adapter.revision,
    });
    const compiled = adapter.compile({
      definition,
      selectionId: selection.id,
      parameters: resolveParameters(selection, definition),
    });
    compiled.forEach((sequence, index) => {
      assertDataOnly(
        sequence,
        `$.mechanics.selections[${selectionIndex}].initializations[${index}]`,
      );
      initializations.push(mechanicInitialization(selection.id, index, sequence));
    });
  });

  return { sources, initializations };
}
