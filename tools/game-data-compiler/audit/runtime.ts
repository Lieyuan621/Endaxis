/**
 * 候选模拟在同一 Vite 视图里加载公共状态和资源设置，使用产品的放置命令及模拟服务。
 * 审计固定初始资源与目标血量，便于观察技能与装备引起的变化。
 */
import type { OperatorDefinition } from '../../../src/core/game-data/operatorDefinition';
import type { TrackDocument } from '../../../src/core/project/schema';
import { createEmptyScenario } from '../../../src/core/project/createProject';
import { createScenarioSimulationService } from '../../../src/application/simulation/createScenarioSimulationService';
import {
  createGameDataRepository,
  type GameDataRepositoryInput,
} from '../../../src/data/createGameDataRepository';
import { commonBuffDefinitions } from '../../../src/data/buffs/generated/commonBuffDefinitions.generated';
import { generatedEnemyDefinitions } from '../../../src/data/enemies/generated/index.generated';

export function auditSimulation(data: GameDataRepositoryInput) {
  return createScenarioSimulationService(
    createGameDataRepository({
      commonDefinitionSources: [{ id: 'common-buffs', buffDefinitions: commonBuffDefinitions }],
      enemies: generatedEnemyDefinitions,
      ...data,
    }),
  );
}

export function auditScenario(identity: string, name: string, endFrame: number) {
  const scenario = createEmptyScenario(`audit:${identity}`, name);
  scenario.battle.durationFrames = endFrame;
  if (scenario.level.kind !== 'singleEnemy')
    throw new Error('candidate audit requires a single enemy level');
  scenario.level.enemy.enemy.editable.hp = 1_000_000_000;
  scenario.battle.resourceRules = {
    maxSp: 1000,
    initialSp: 1000,
    spRecoveryPerSecond: 100,
  };
  return scenario;
}

export function auditTrack(
  operator: OperatorDefinition,
  id: string,
  potential = 0,
  ultimateEnergy = 1000,
  skillGroups = operator.skillGroups.map(group => group.key),
): TrackDocument {
  return {
    id,
    operator: {
      operatorSlug: operator.slug,
      level: 90,
      promoted: true,
      potential,
      trustLevel: 4,
      skillLevels: Object.fromEntries(skillGroups.map(key => [key, 12])),
      talentStates: Object.fromEntries(operator.talents.map((_, index) => [index, 0])),
    },
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy, maxUltimateEnergyOverride: 1000 },
    skillCasts: [],
  };
}

export function auditIds(scope: string) {
  let next = 0;
  return { allocate: (kind: string) => `${kind}:${scope}:${next++}` };
}

/** 整批运行后一次报告各条失败输入。 */
export class AuditFailures {
  readonly #failures: string[] = [];

  add(identity: string, error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error && error.stack ? `\n${error.stack}` : '';
    this.#failures.push(`${identity}: ${message}${stack}`);
  }

  async check(identity: string, run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      this.add(identity, error);
    }
  }

  assertPassed(description: string, suffix = ' case(s)') {
    if (this.#failures.length)
      throw new Error(
        `candidate ${description} failed for ${this.#failures.length}${suffix}:\n${this.#failures.slice(0, 30).join('\n')}`,
      );
  }
}
