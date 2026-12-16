/**
 * 将指定轨道的养成实例与版本化游戏数据解析为配装 UI 可直接读取的稳定模型。
 * 本模块只负责身份解析和用户输入快照，不翻译、不计算面板，也不修复损坏引用；调用方应在渲染前处理抛出的数据错误。
 */
import { type TrackGearSlot, mapGearSlots } from '../../../core/project/trackEquipment';
import type { TrackLoadout } from '../../../core/compiler/resolveScenarioBuilds';
import type { GearDefinition, WeaponDefinition } from '../../../core/game-data/equipmentDefinition';
import type { OperatorDefinition } from '../../../core/game-data/operatorDefinition';
import type {
  GearInstanceDocument,
  OperatorInstanceDocument,
  TrackIndex,
  WeaponInstanceDocument,
} from '../../../core/project/schema';

// 实例只有一层可编辑集合。只读视图保留原有字段，并附上已解析的定义。
type InstanceView<T, D> = { readonly [K in keyof T]: Readonly<T[K]> } & {
  readonly definition: Readonly<D>;
};
export type OperatorInstanceViewModel = InstanceView<OperatorInstanceDocument, OperatorDefinition>;
export type WeaponInstanceViewModel = InstanceView<WeaponInstanceDocument, WeaponDefinition>;
export type GearInstanceViewModel = InstanceView<GearInstanceDocument, GearDefinition> & {
  readonly slot: TrackGearSlot;
};

/** 四个装备槽的固定形状；未装备的槽位明确表示为 `null`。 */
export type GearSlotsViewModel = Readonly<Record<TrackGearSlot, GearInstanceViewModel | null>>;

/** 一条轨道的完整只读配装投影；空轨道同样返回固定形状。 */
export interface TrackLoadoutInstanceViewModel {
  readonly trackIndex: TrackIndex;
  readonly operator: OperatorInstanceViewModel | null;
  readonly weapon: WeaponInstanceViewModel | null;
  readonly gears: GearSlotsViewModel;
}

/** 快照隔离可编辑的集合；定义只读，直接沿用解析时的对象。 */
export function projectTrackLoadoutBuilds({
  trackIndex,
  track,
  operator,
  weapon,
  gears,
}: TrackLoadout): TrackLoadoutInstanceViewModel {
  const slots = mapGearSlots<GearInstanceViewModel | null>(() => null);
  for (const { slot, instance, definition } of gears) {
    slots[slot] = {
      slot,
      ...instance,
      artificingLevels: [...instance.artificingLevels],
      definition,
    };
  }
  const instance = track?.operator;
  return {
    trackIndex,
    operator:
      operator && instance
        ? {
            ...instance,
            skillLevels: { ...instance.skillLevels },
            talentStates: { ...instance.talentStates },
            ...(instance.baseStatOverrides === undefined
              ? {}
              : { baseStatOverrides: { ...instance.baseStatOverrides } }),
            definition: operator,
          }
        : null,
    weapon: weapon
      ? {
          ...weapon.instance,
          traitLevels: [...weapon.instance.traitLevels],
          definition: weapon.definition,
        }
      : null,
    gears: slots,
  };
}
