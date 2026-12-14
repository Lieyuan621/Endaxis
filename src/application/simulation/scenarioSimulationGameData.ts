import type { EnemyStageDefinition } from '../../../packages/game-data-contract/src/enemies';
import { levelEnemies } from '../../core/project/level';
/**
 * 后台模拟当前场景所需的最小游戏数据包。
 *
 * 主线程已经为了编辑器选择器加载了完整游戏数据。本文件从中选出当前场景实际引用的定义，
 * Worker 收到后恢复为只读查询仓库，避免在第二个 JavaScript 运行环境中再次加载全部生成数据。
 */
import {
  getEnemySourceDefinitionId,
  getEnemyRuntimeDefinitionId,
} from '../../core/game-data/enemyDefinition';
import type {
  CommonDefinitionSource,
  GameDataRepository,
  MechanicDefinitionRef,
} from '../../core/game-data/gameDataRepository';
import type {
  GearDefinition,
  GearSetDefinition,
  WeaponDefinition,
} from '../../core/game-data/equipmentDefinition';
import type { EnemyDefinition } from '../../core/game-data/enemyDefinition';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';
import type { ScenarioDocument } from '../../core/project/schema';
import type { ConsumableDefinition } from '../../core/game-data/consumableDefinition';
import type { GlobalEffectDefinition } from '../../core/game-data/globalEffectDefinition';
import { createGameDataRepository } from '../../data/createGameDataRepository';

/** 可通过 Worker 消息传输、足以编译一个场景的纯数据。 */
export interface ScenarioSimulationGameData {
  readonly revision: string;
  readonly selectionKey: string;
  readonly commonDefinitionSources: readonly CommonDefinitionSource[];
  readonly operators: readonly OperatorDefinition[];
  readonly weapons: readonly WeaponDefinition[];
  readonly gears: readonly GearDefinition[];
  readonly gearSets: readonly GearSetDefinition[];
  readonly enemyStages?: readonly EnemyStageDefinition[];
  readonly enemies: readonly EnemyDefinition[];
  readonly mechanics: readonly MechanicDefinitionRef[];
  readonly consumables: readonly ConsumableDefinition[];
  /** 方案引用的全部全局效果（含禁用但保存的引用），保证解析与保存一致。 */
  readonly globalEffects: readonly GlobalEffectDefinition[];
}

function requireDefinition<T>(value: T | null, kind: string, id: string): T {
  if (value === null) throw new Error(`${kind} definition '${id}' does not exist`);
  return value;
}

function addDefinition<T>(target: Map<string, T>, id: string, definition: T): void {
  if (!target.has(id)) target.set(id, definition);
}

/**
 * 只读取场景身份得到数据选择键，不查询或组装定义。
 * 拖动技能块不会改变此键，因此高频模拟请求无需反复创建定义数组。
 */
export function scenarioSimulationGameDataSelectionKey(scenario: ScenarioDocument): string {
  const identities = new Set<string>();
  for (const track of scenario.tracks) {
    if (track?.operator !== null && track?.operator !== undefined)
      identities.add(`operator:${track.operator.operatorSlug}`);
    if (track?.weapon !== null && track?.weapon !== undefined)
      identities.add(`weapon:${track.weapon.weaponSlug}`);
    for (const instance of Object.values(track?.gears ?? {})) {
      if (instance !== null) identities.add(`gear:${instance.gearSlug}`);
    }
  }
  for (const enemyId of referencedEnemyDefinitionIds(scenario)) identities.add(`enemy:${enemyId}`);
  for (const id of referencedStageIds(scenario)) identities.add(`enemyStage:${id}`);
  for (const selection of scenario.mechanics.selections)
    identities.add(`mechanic:${selection.mechanicId}`);
  for (const effect of scenario.globalConfig.effects ?? [])
    identities.add(`globalEffect:${effect.effectId}`);
  return JSON.stringify([...identities].sort());
}

/** 从完整编辑器仓库捕获当前场景引用的定义，不复制定义对象。 */
export function captureScenarioSimulationGameData(
  scenario: ScenarioDocument,
  repository: GameDataRepository,
): ScenarioSimulationGameData {
  const operators = new Map<string, OperatorDefinition>();
  const weapons = new Map<string, WeaponDefinition>();
  const gears = new Map<string, GearDefinition>();
  const gearSets = new Map<string, GearSetDefinition>();
  const enemies = new Map<string, EnemyDefinition>();
  const mechanics = new Map<string, MechanicDefinitionRef>();
  const globalEffects = new Map<string, GlobalEffectDefinition>();

  for (const track of scenario.tracks) {
    if (track?.operator !== null && track?.operator !== undefined) {
      const id = track.operator.operatorSlug;
      addDefinition(operators, id, requireDefinition(repository.getOperator(id), 'operator', id));
    }
    if (track?.weapon !== null && track?.weapon !== undefined) {
      const id = track.weapon.weaponSlug;
      addDefinition(weapons, id, requireDefinition(repository.getWeapon(id), 'weapon', id));
    }
    for (const instance of Object.values(track?.gears ?? {})) {
      if (instance === null) continue;
      const id = instance.gearSlug;
      const definition = requireDefinition(repository.getGear(id), 'gear', id);
      addDefinition(gears, id, definition);
      if (definition.gearSetSlug !== undefined) {
        const setId = definition.gearSetSlug;
        addDefinition(
          gearSets,
          setId,
          requireDefinition(repository.getGearSet(setId), 'gear set', setId),
        );
      }
    }
  }

  for (const id of referencedEnemyDefinitionIds(scenario)) {
    addDefinition(enemies, id, requireDefinition(repository.getEnemy(id), 'enemy', id));
  }
  for (const selection of scenario.mechanics.selections) {
    const id = selection.mechanicId;
    addDefinition(mechanics, id, requireDefinition(repository.getMechanic(id), 'mechanic', id));
  }
  for (const reference of scenario.globalConfig.effects ?? []) {
    const id = reference.effectId;
    addDefinition(
      globalEffects,
      id,
      requireDefinition(repository.getGlobalEffect(id), 'global effect', id),
    );
  }

  const commonDefinitionSources = repository.getCommonDefinitionSources?.();
  if (
    commonDefinitionSources === undefined &&
    [...operators.values()].some(operator => 'actionGraph' in operator)
  ) {
    throw new Error('graph scenario requires common definition sources');
  }

  return {
    revision: repository.revision,
    selectionKey: scenarioSimulationGameDataSelectionKey(scenario),
    commonDefinitionSources: commonDefinitionSources ?? [
      {
        id: 'shared',
        buffDefinitions: repository.getCommonBuffDefinitions?.() ?? {},
        abilityEntityDefinitions: repository.getCommonAbilityEntityDefinitions?.() ?? {},
      },
    ],
    operators: [...operators.values()],
    weapons: [...weapons.values()],
    gears: [...gears.values()],
    gearSets: [...gearSets.values()],
    enemies: [...enemies.values()],
    enemyStages: [...referencedStageIds(scenario)].map(id =>
      requireDefinition(repository.getEnemyStage?.(id) ?? null, 'enemy stage', id),
    ),
    mechanics: [...mechanics.values()],
    consumables: repository.getConsumables(),
    globalEffects: [...globalEffects.values()],
  };
}

function referencedEnemyDefinitionIds(scenario: ScenarioDocument): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const enemy of levelEnemies(scenario.level).map(item => item.enemy)) {
    const id = getEnemySourceDefinitionId(enemy.source);
    if (id !== null) ids.add(id);
    const runtimeId = getEnemyRuntimeDefinitionId(enemy);
    if (runtimeId) ids.add(runtimeId);
  }
  return ids;
}

/** 在 Worker 内把纯数据包恢复成编译器使用的查询端口。 */
export function restoreScenarioSimulationGameData(
  data: ScenarioSimulationGameData,
): GameDataRepository {
  return createGameDataRepository({
    revision: data.revision,
    commonDefinitionSources: data.commonDefinitionSources,
    operators: data.operators,
    weapons: data.weapons,
    gears: data.gears,
    gearSets: data.gearSets,
    enemies: data.enemies,
    enemyStages: data.enemyStages,
    mechanics: data.mechanics,
    consumables: data.consumables,
    globalEffects: data.globalEffects,
  });
}

function referencedStageIds(scenario: ScenarioDocument): ReadonlySet<string> {
  return new Set(
    levelEnemies(scenario.level).flatMap(({ enemy }) =>
      enemy.source.kind === 'stage' && enemy.source.spawnId ? [enemy.source.stageId] : [],
    ),
  );
}
