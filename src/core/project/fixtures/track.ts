import type { OperatorInstanceDocument, TrackDocument } from '../schema';

type TrackOptions = Partial<Omit<TrackDocument, 'id' | 'operator'>> & {
  operator?: Partial<Omit<OperatorInstanceDocument, 'operatorSlug'>>;
};

/** 测试基准为满级、零潜、技能专三。天赋档位与装备由用例指定，各轨道独立。 */
export function createTestTrack(
  id: string,
  operatorSlug: string,
  { operator, ...track }: TrackOptions = {},
): TrackDocument & { operator: OperatorInstanceDocument } {
  return {
    id,
    operator: {
      operatorSlug,
      level: 90,
      promoted: true,
      potential: 0,
      trustLevel: 4,
      skillLevels: { basicAttack: 12, battleSkill: 12, comboSkill: 12, ultimate: 12 },
      talentStates: {},
      ...operator,
    },
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy: 0 },
    skillCasts: [],
    ...track,
  };
}
