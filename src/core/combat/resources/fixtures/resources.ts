import type { OperatorResourceSnapshot } from '../../state/environmentState';
import type { CombatResourceSnapshot } from '../combatResources';

type SquadMember = Pick<OperatorResourceSnapshot, 'operatorId'> & Partial<OperatorResourceSnapshot>;

/** 默认不自动回复技力，战技消耗不额外回能。用例只开启需要测试的资源规则。 */
export function createTestResources({
  squad = [],
  ...settings
}: Partial<Omit<CombatResourceSnapshot, 'squad'>> & {
  squad?: readonly SquadMember[];
} = {}): CombatResourceSnapshot {
  return {
    sp: 0,
    maxSp: 300,
    returnedSp: 0,
    sharedSpGain: { baseGainEfficiency: 1 },
    spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
    ultimateEnergySystemUnlocked: true,
    normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
    squad: squad.map(member => ({
      ultimateEnergy: 0,
      maxUltimateEnergy: 100,
      ultimateEnergyGainMultiplier: 1,
      allowedUltimateEnergyRecoveryTags: null,
      ...member,
    })),
    ...settings,
  };
}
