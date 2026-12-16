import { isDeepStrictEqual } from 'node:util';
import { prepareActionGraphIdentities } from '../../compiler/optimization/actionGraphProjection.ts';
import {
  raw,
  renderGraphDeclarations,
  renderValue,
  type GraphResource,
} from '../../compiler/optimization/actionGraphSourceRenderer.ts';
import { requireNonEmptyString, requireArray, requireRecord } from '../../source/primitives.ts';

type RecordValue = Readonly<Record<string, unknown>>;

const definitionModules = {
  SkillDefinition: 'skills',
  SkillBuffDefinition: 'buffs',
  OperatorUpgradeDefinition: 'operators',
  OperatorPassiveSkillDefinition: 'operators',
  ComboSkillConditionDefinition: 'operators',
} as const;
type ResourceType = keyof typeof definitionModules;

/** 干员负责声明资源目录。各资源独立持有动作图，主动技能同时提供具名导出。 */
export function renderOperatorDefinitionSource(input: { readonly operator: object }): string {
  const operator = { ...input.operator } as Record<string, unknown>;
  const slug = toIdentifier(requireNonEmptyString(operator.slug, 'operator.slug'));
  const resources: GraphResource[] = [];
  const used = new Set<ResourceType>();
  function register(name: string, type: ResourceType, value: RecordValue) {
    used.add(type);
    resources.push({
      name,
      graphName: name + 'ActionGraph',
      type,
      value,
      exported: type === 'SkillDefinition',
    });
    return raw(name);
  }
  function skillCollection(type: 'SkillDefinition' | 'OperatorPassiveSkillDefinition') {
    const seen = new Map<string, { name: string; skill: RecordValue }>();
    return (value: unknown, path: string) =>
      requireArray(value, path).map((entry, i) => {
        const skill = requireRecord(prepareActionGraphIdentities(entry), `${path}[${i}]`);
        const key = requireNonEmptyString(skill.key, `${path}[${i}].key`);
        const previous = seen.get(key);
        if (previous) {
          if (!isDeepStrictEqual(previous.skill, skill))
            throw new Error(`conflicting ${type} ${key}`);
          return raw(previous.name);
        }
        const name =
          type === 'SkillDefinition'
            ? slug + upperFirst(toIdentifier(key))
            : `${slug}Passive${seen.size + 1}`;
        seen.set(key, { name, skill });
        return register(name, type, skill);
      });
  }
  operator.skills = skillCollection('SkillDefinition')(operator.skills, 'operator.skills');
  const registerPassives = skillCollection('OperatorPassiveSkillDefinition');
  if (operator.passiveSkills !== undefined)
    operator.passiveSkills = registerPassives(operator.passiveSkills, 'operator.passiveSkills');
  for (const collection of ['talents', 'potentials'] as const) {
    if (!Array.isArray(operator[collection])) continue;
    operator[collection] = operator[collection].map((item, i) => {
      const path = `operator.${collection}[${i}]`;
      const upgrade = requireRecord(item, path);
      const prepared =
        upgrade.passiveSkills === undefined
          ? upgrade
          : {
              ...upgrade,
              passiveSkills: registerPassives(upgrade.passiveSkills, `${path}.passiveSkills`),
            };
      return upgrade.initializationSequence === undefined && upgrade.eventHandlers === undefined
        ? prepared
        : register(
            `${slug}${collection}${i + 1}`,
            'OperatorUpgradeDefinition',
            prepareActionGraphIdentities(prepared),
          );
    });
  }
  if (Array.isArray(operator.comboSkillConditions)) {
    operator.comboSkillConditions = operator.comboSkillConditions.map((value, i) =>
      register(
        `${slug}ComboCondition${i + 1}`,
        'ComboSkillConditionDefinition',
        requireRecord(prepareActionGraphIdentities(value), `operator.comboSkillConditions[${i}]`),
      ),
    );
  }
  if (operator.buffDefinitions !== undefined) {
    const definitions = requireRecord(operator.buffDefinitions, 'operator.buffDefinitions');
    operator.buffDefinitions = Object.fromEntries(
      Object.entries(definitions).map(([id, value], i) => {
        const buff = requireRecord(value, `operator.buffDefinitions.${id}`);
        return [
          id,
          buff.actionGraph === undefined
            ? buff
            : register(
                `${slug}Buff${i + 1}`,
                'SkillBuffDefinition',
                prepareActionGraphIdentities(buff),
              ),
        ];
      }),
    );
  }
  const imports = ['actionGraph', 'skills', 'buffs', 'operators']
    .map(module => {
      const types: string[] = [...used].filter(type => definitionModules[type] === module);
      if (module === 'actionGraph' && resources.length) types.push('ActionGraphResourceDefinition');
      if (module === 'operators') types.push('OperatorDefinition');
      return types.length
        ? `import type { ${types.join(', ')} } from '../../../packages/game-data-contract/src/${module}';`
        : '';
    })
    .filter(Boolean);
  return `/** 由 tools/game-data-compiler 整名生成；不要手工编辑。 */

${imports.join('\n')}
${renderGraphDeclarations(resources)}

export const ${slug}: OperatorDefinition = ${renderValue(prepareActionGraphIdentities(operator))} as const satisfies OperatorDefinition;

export default ${slug};
`;
}

/** 公共 Buff 是独立、不可编辑的全局资源；不得从任一干员生成文件反向聚合。 */
export function renderCommonBuffDefinitionsSource(
  definitions: RecordValue,
  exportName = 'commonBuffDefinitions',
): string {
  if (!/^[$A-Z_a-z][$\w]*$/.test(exportName)) throw new Error('invalid Buff export name');
  const declarations: string[] = [];
  const entries: string[] = [];
  const resources: GraphResource[] = [];
  for (const [id, value] of Object.entries(definitions).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    // Escape punctuation rather than dropping it, so distinct IDs retain distinct names.
    const name = `commonBuff_${id.replace(/[^A-Za-z0-9_]/gu, char => `$${char.codePointAt(0)!.toString(16)}$`)}`;
    const graphName = `${name}$actionGraph`;
    const definition = prepareActionGraphIdentities(
      requireRecord(value, `commonBuffDefinitions.${id}`),
    );
    if (definition.actionGraph === undefined) {
      declarations.push(
        `const ${name}: OperatorBuffDefinitions[string] = ${renderValue(definition)};`,
      );
    } else {
      resources.push({ name, graphName, value: definition, type: 'SkillBuffDefinition' });
    }
    entries.push(`${JSON.stringify(id)}: ${name}`);
  }
  return `/** 由 tools/game-data-compiler 公共 Buff 生成器生成；不要手工编辑。 */
import type { OperatorBuffDefinitions } from '../../../core/game-data/operatorDefinition';

import type { ActionGraphResourceDefinition } from '../../../../packages/game-data-contract/src/actionGraph';
import type { SkillBuffDefinition } from '../../../../packages/game-data-contract/src/buffs';
${[...declarations, renderGraphDeclarations(resources)].join('\n\n')}
export const ${exportName}: OperatorBuffDefinitions = Object.freeze({ ${entries.join(', ')} });
`;
}

function toIdentifier(value: string): string {
  const parts = value.split(/[^A-Za-z0-9_$]+/).filter(Boolean);
  const result = parts.map((part, index) => (index ? upperFirst(part) : part)).join('');
  if (!/^[$A-Z_a-z]/.test(result)) return `_${result}`;
  return result;
}

function upperFirst(value: string): string {
  return value ? value[0]!.toUpperCase() + value.slice(1) : value;
}
