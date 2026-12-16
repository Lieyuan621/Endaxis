import fs from 'node:fs/promises';
import path from 'node:path';
import type { OperatorDefinition } from '../../../packages/game-data-contract/src/operators.ts';
import { createCandidateRuntimeServer } from '../src/compiler/publication/candidateRuntimeServer.ts';
import { requireRecord, requireNonNegativeInteger } from '../src/source/primitives.ts';
import { OPERATOR_DEFINITION_OUTPUTS } from './operatorDefinitionOutputs.ts';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../../..');
const SHARED_PATHS = [
  ...OPERATOR_DEFINITION_OUTPUTS,
  'src/data/buffs/generated',
  'src/data/combat/gameplayTagCatalog.generated.ts',
  'src/data/combat/gameplayTagPredefine.generated.ts',
  'src/data/combat/hitStopCurveCatalog.generated.ts',
  'src/data/combat/timeDilationCatalog.generated.ts',
  'src/data/combat/skillSettings.generated.ts',
] as const;

const EQUIPMENT_PATHS = [
  'src/data/equipment/generated-weapons',
  'src/data/equipment/generated',
  'src/data/equipment/generated-gear-sets',
] as const;

export interface AuditOptions {
  readonly candidateRoot: string;
  readonly endFrame: number;
}
export interface SkillAuditOptions extends AuditOptions {
  readonly potential: number;
  readonly maxOperatorSourceBytes?: number;
}

/** 只有 Vite 覆盖视图加载应用代码。编译进程处理文件边界，模拟过程直接使用候选对象，保留 Infinity 和对象引用。 */
export async function runCandidateAudit(
  ...[kind, options]: ['operatorSkills', SkillAuditOptions] | ['equipment', AuditOptions]
) {
  const candidateRoot = await fs.realpath(path.resolve(options.candidateRoot));
  if (!OPERATOR_DEFINITION_OUTPUTS.length)
    throw new Error('candidate contains no generated operators');
  const equipment = kind === 'equipment' ? EQUIPMENT_PATHS : [];
  // 整个目录缺失时，覆盖层允许回退。必审的产物需要先确认来自候选目录。
  await Promise.all(
    [
      'src/data/buffs/generated/commonBuffDefinitions.generated.ts',
      ...equipment.map(dir => dir + '/index.generated.ts'),
    ].map(file => fs.stat(path.join(candidateRoot, file))),
  );
  const server = await createCandidateRuntimeServer({
    projectRoot: PROJECT_ROOT,
    candidateRoot,
    replacementPaths: [...SHARED_PATHS, ...equipment],
  });
  try {
    const operators: OperatorDefinition[] = [];
    for (const file of OPERATOR_DEFINITION_OUTPUTS.toSorted()) {
      const module = await server.ssrLoadModule(
        `/@fs/${path.join(candidateRoot, file).replaceAll('\\', '/')}`,
      );
      // default 与具名导出允许指向同一个对象。
      const definitions = [...new Set(Object.values(module).filter(isOperatorDefinition))];
      if (definitions.length !== 1)
        throw new Error(`${file} exports ${definitions.length} operator definitions`);
      const operator = definitions[0]!;
      if (kind === 'operatorSkills') assertNoGeneratedIdentityPlaceholders(operator, file);
      operators.push(operator);
    }
    const { audit } = await server.ssrLoadModule(`/tools/game-data-compiler/audit/${kind}.ts`);
    if (typeof audit !== 'function') throw new Error(`candidate ${kind} audit entry is missing`);
    const results = requireRecord(await audit(operators, options), kind);
    return Object.fromEntries(
      Object.entries(results).map(([k, value]) => [
        k,
        requireNonNegativeInteger(value, `${kind}.${k}`),
      ]),
    );
  } finally {
    await server.close();
  }
}

function isOperatorDefinition(value: unknown): value is OperatorDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { slug?: unknown }).slug === 'string' &&
    typeof (value as { weaponType?: unknown }).weaponType === 'string' &&
    Array.isArray((value as { skillGroups?: unknown }).skillGroups)
  );
}

function assertNoGeneratedIdentityPlaceholders(value: unknown, path: string): void {
  if (typeof value === 'string') {
    if (value.startsWith('\u0000endaxis-generated-identity:')) {
      throw new Error(`${path}: unresolved generated identity placeholder`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((child, index) =>
      assertNoGeneratedIdentityPlaceholders(child, `${path}[${index}]`),
    );
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    assertNoGeneratedIdentityPlaceholders(child, `${path}.${key}`);
  }
}
