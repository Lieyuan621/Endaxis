import type { EnemyStageDefinition } from '../../../packages/game-data-contract/src/enemies';
import { levelEnemies } from '../../core/project/level';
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

function definitions<T>(
  ids: ReadonlySet<string>,
  kind: string,
  lookup: (id: string) => T | null | undefined,
): T[] {
  return Array.from(ids, id => {
    const value = lookup(id);
    if (value === null || value === undefined)
      throw new Error(`${kind} definition '${id}' does not exist`);
    return value;
  });
}

/** 按引用去重。拖动技能时只比较 key，定义集合改变后才查询仓库并发给 Worker。 */
export class ScenarioGameDataSelection {
  readonly #ids = {
    operator: new Set<string>(),
    weapon: new Set<string>(),
    gear: new Set<string>(),
    enemy: new Set<string>(),
    enemyStage: new Set<string>(),
    mechanic: new Set<string>(),
    globalEffect: new Set<string>(),
  };
  readonly key: string;

  constructor(scenario: ScenarioDocument) {
    const ids = this.#ids;
    for (const track of scenario.tracks) {
      if (!track) continue;
      if (track.operator) ids.operator.add(track.operator.operatorSlug);
      if (track.weapon) ids.weapon.add(track.weapon.weaponSlug);
      for (const gear of Object.values(track.gears ?? {})) {
        if (gear) ids.gear.add(gear.gearSlug);
      }
    }
    for (const { enemy } of levelEnemies(scenario.level)) {
      const sourceId = getEnemySourceDefinitionId(enemy.source);
      const runtimeId = getEnemyRuntimeDefinitionId(enemy);
      if (sourceId !== null) ids.enemy.add(sourceId);
      if (runtimeId) ids.enemy.add(runtimeId);
      if (enemy.source.kind === 'stage' && enemy.source.spawnId)
        ids.enemyStage.add(enemy.source.stageId);
    }
    for (const selection of scenario.mechanics.selections) ids.mechanic.add(selection.mechanicId);
    for (const effect of scenario.globalConfig.effects ?? []) ids.globalEffect.add(effect.effectId);
    const keys: string[] = [];
    for (const [kind, group] of Object.entries(ids)) {
      for (const id of group) keys.push(`${kind}:${id}`);
    }
    this.key = JSON.stringify(keys.sort());
  }

  capture(repository: GameDataRepository): ScenarioSimulationGameData {
    const ids = this.#ids;
    const operators = definitions(ids.operator, 'operator', id => repository.getOperator(id));
    const weapons = definitions(ids.weapon, 'weapon', id => repository.getWeapon(id));
    const gears = definitions(ids.gear, 'gear', id => repository.getGear(id));
    const sets = new Set<string>();
    for (const gear of gears) if (gear.gearSetSlug !== undefined) sets.add(gear.gearSetSlug);
    const common = repository.getCommonDefinitionSources?.();
    if (!common && operators.some(operator => 'actionGraph' in operator)) {
      throw new Error('graph scenario requires common definition sources');
    }
    return {
      revision: repository.revision,
      selectionKey: this.key,
      commonDefinitionSources: common ?? [
        {
          id: 'shared',
          buffDefinitions: repository.getCommonBuffDefinitions?.() ?? {},
          abilityEntityDefinitions: repository.getCommonAbilityEntityDefinitions?.() ?? {},
        },
      ],
      operators,
      weapons,
      gears,
      gearSets: definitions(sets, 'gear set', id => repository.getGearSet(id)),
      enemies: definitions(ids.enemy, 'enemy', id => repository.getEnemy(id)),
      enemyStages: definitions(ids.enemyStage, 'enemy stage', id => repository.getEnemyStage?.(id)),
      mechanics: definitions(ids.mechanic, 'mechanic', id => repository.getMechanic(id)),
      consumables: repository.getConsumables(),
      globalEffects: definitions(ids.globalEffect, 'global effect', id =>
        repository.getGlobalEffect(id),
      ),
    };
  }
}
