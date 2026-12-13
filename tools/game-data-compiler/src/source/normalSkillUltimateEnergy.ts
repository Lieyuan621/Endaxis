import { defineActionParser } from './actionParser.ts';

import { parseScalarSource } from './scalar.ts';
import { parseTargetReferenceSource } from './target.ts';

export type NormalSkillUltimateEnergyActionSource = ReturnType<
  typeof parseNormalSkillUltimateEnergyActionSource
>;

/** 严格读取普通战技实际非返还技力消耗转全队终结技能量的公共动作。 */
export const parseNormalSkillUltimateEnergyActionSource = defineActionParser(
  'normalSkillUltimateEnergy',
  { source: parseTargetReferenceSource, coefficient: parseScalarSource },
);
