/**
 * 将轨道内嵌的干员、武器与装备实例和只读定义解析为编译阶段共享的构筑视图。
 *
 * 本模块只确认身份、兼容性、装备槽位和三件套，不计算面板，也不补齐缺失配置。
 * 时间轴、资源、面板和战斗装配应复用这里的结果，避免各自解释同一份项目数据。
 */
import {
  TRACK_GEAR_SLOT_TYPES,
  TRACK_GEAR_SLOTS,
  activeGearSetCounts,
  type TrackGearSlot,
} from '../project/trackEquipment';
import type { GameDataRepository } from '../game-data/gameDataRepository';
import type {
  GearDefinition,
  GearSetDefinition,
  WeaponDefinition,
} from '../game-data/equipmentDefinition';
import type { OperatorDefinition } from '../game-data/operatorDefinition';

import type {
  GearInstanceDocument,
  OperatorInstanceDocument,
  ScenarioDocument,
  TrackDocument,
  TrackIndex,
  WeaponInstanceDocument,
} from '../project/schema';

export type ScenarioBuildIndex = Pick<
  GameDataRepository,
  'getOperator' | 'getWeapon' | 'getGear' | 'getGearSet'
>;

/** 单件装备的所属槽位、实例及其定义。 */
export interface ResolvedGearBuild {
  readonly slot: TrackGearSlot;
  readonly instance: GearInstanceDocument;
  readonly definition: GearDefinition;
}

/** 逐槽绑定项目实例与定义。此时还允许为空或不兼容，选择器需要显示它们供用户调整。 */
export interface TrackLoadout {
  readonly trackIndex: TrackIndex;
  readonly track: TrackDocument | null;
  readonly operator: OperatorDefinition | null;
  readonly weapon: {
    readonly instance: WeaponInstanceDocument;
    readonly definition: WeaponDefinition;
  } | null;
  readonly gears: readonly ResolvedGearBuild[];
}

/** 能参与编译的完整构筑，已确认身份、兼容性和套装。 */
export interface ResolvedScenarioBuild extends TrackLoadout {
  readonly track: TrackDocument;
  readonly operatorInstance: OperatorInstanceDocument;
  readonly operator: OperatorDefinition;
  readonly activeGearSets: readonly GearSetDefinition[];
}

function requireDefinition<T extends { readonly slug: string }>(
  value: T | null,
  kind: string,
  slug: string,
  path: string,
) {
  if (!value) throw new Error(`${kind} definition '${slug}' does not exist`);
  if (value.slug !== slug)
    throw new Error(
      `${path}: ${kind} definition '${slug}' resolved definition identity '${value.slug}'`,
    );
  return value;
}

export function resolveTrackLoadout(
  track: TrackDocument | null,
  trackIndex: TrackIndex,
  index: ScenarioBuildIndex,
): TrackLoadout {
  const path = `scenario.tracks[${trackIndex}]`;
  const instance = track?.operator;
  const weapon = track?.weapon;
  const operator = instance
    ? requireDefinition(
        index.getOperator(instance.operatorSlug),
        'operator',
        instance.operatorSlug,
        `${path}.operator`,
      )
    : null;
  const equipped = weapon
    ? {
        instance: weapon,
        definition: requireDefinition(
          index.getWeapon(weapon.weaponSlug),
          'weapon',
          weapon.weaponSlug,
          `${path}.weapon`,
        ),
      }
    : null;
  const gears: ResolvedGearBuild[] = [];
  for (const slot of TRACK_GEAR_SLOTS) {
    const instance = track?.gears[slot];
    if (!instance) continue;
    const definition = requireDefinition(
      index.getGear(instance.gearSlug),
      'gear',
      instance.gearSlug,
      `${path}.gears.${slot}`,
    );
    gears.push({ slot, instance, definition });
  }
  return { trackIndex, track, operator, weapon: equipped, gears };
}

/** 兼容性检查和套装激活只针对完整构筑。编译与配装详情复用同一组检查。 */
export function resolveLoadoutBuilds(
  loadouts: readonly TrackLoadout[],
  index: Pick<ScenarioBuildIndex, 'getGearSet'>,
): readonly ResolvedScenarioBuild[] {
  const resolved: ResolvedScenarioBuild[] = [];
  const seenTrackIds = new Set<string>();
  for (const { track, trackIndex, operator, weapon, gears } of loadouts) {
    if (!track) continue;
    const trackPath = `scenario.tracks[${trackIndex}]`;
    const operatorInstance = track.operator;
    if (!operator || !operatorInstance) {
      if (weapon || gears.length)
        throw new Error(`${trackPath} configures equipment without an operator instance`);
      if (track.skillCasts.length)
        throw new Error(`track ${trackIndex} has skill casts but no operator instance`);
      continue;
    }
    if (seenTrackIds.has(track.id)) throw new Error(`duplicate track identity '${track.id}'`);
    seenTrackIds.add(track.id);
    if (weapon && weapon.definition.weaponType !== operator.weaponType) {
      throw new Error(
        `${trackPath}.weapon weapon type '${weapon.definition.weaponType}' is incompatible with operator weapon type '${operator.weaponType}'`,
      );
    }
    for (const { slot, definition } of gears) {
      if (definition.slotType !== TRACK_GEAR_SLOT_TYPES[slot]) {
        throw new Error(
          `${trackPath}.gears.${slot} gear slot '${definition.slotType}' is incompatible with track slot '${slot}'`,
        );
      }
    }
    const activeGearSets = activeGearSetCounts(gears).map(([slug]) =>
      requireDefinition(index.getGearSet(slug), 'gear set', slug, `${trackPath}.gears`),
    );
    resolved.push({ trackIndex, track, operatorInstance, operator, weapon, gears, activeGearSets });
  }
  return resolved;
}

export function resolveScenarioBuilds(scenario: ScenarioDocument, index: ScenarioBuildIndex) {
  return resolveLoadoutBuilds(
    scenario.tracks.map((track, i) => resolveTrackLoadout(track, i as TrackIndex, index)),
    index,
  );
}
