/** 动作、Buff 与技能宿主共用的等级数值解析。 */
import type { LevelValues } from '../game-data/operatorDefinition';
import type { CompiledValueInput } from './compiledGraphData';

type LevelSource = 'skill' | 'upgrade' | 'equipment';

export function resolveLevelValue(
  value: LevelValues,
  level: number,
  path: string,
  source: LevelSource = 'skill',
): number {
  if (source === 'skill' && level === 0 && typeof value !== 'number') {
    throw new TypeError(`${path} must not depend on a skill level inside an operator Buff`);
  }
  const resolved = typeof value === 'number' ? value : value[level - 1];
  if (resolved === undefined) {
    const label = source === 'equipment' ? 'level' : `${source} level`;
    throw new RangeError(`${path} has no value for ${label} ${level}`);
  }
  if (!Number.isFinite(resolved)) throw new TypeError(`${path} must resolve to a finite number`);
  return resolved;
}

export function resolveBlackboardValues(
  values: Readonly<Record<string, LevelValues>> | undefined,
  level: number,
  path: string,
  source: LevelSource = 'skill',
): Readonly<Record<string, number>> {
  return Object.fromEntries(
    Object.entries(values ?? {}).map(([key, value]) => [
      key,
      resolveLevelValue(value, level, `${path}.${key}`, source),
    ]),
  );
}

export function resolveLevelValueOrActionOperand(
  value: LevelValues | CompiledValueInput,
  skillLevel: number,
  path: string,
): number | CompiledValueInput {
  if (typeof value === 'object' && 'kind' in value) return value;
  return resolveLevelValue(value, skillLevel, path);
}
