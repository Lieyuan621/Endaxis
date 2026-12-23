import type { OperatorResourceSnapshot } from '../resources/combatResources';
import type { GameplayTag } from '../tags/gameplayTags';
import type { CombatResourceSnapshot } from './combatResources';

type ResourceBalances = Omit<CombatResourceSnapshot, 'squad'> & {
  readonly squad: readonly (Omit<OperatorResourceSnapshot, 'allowedUltimateEnergyRecoveryTags'> & {
    readonly allowedUltimateEnergyRecoveryTags: Iterable<GameplayTag> | null;
  })[];
};

/** 导出账本结算后的余额和聚合许可。暂停期限可能已被跨过，不能当作构筑输入再次校验。 */
export function projectCombatResources(
  balances: ResourceBalances,
): Required<CombatResourceSnapshot> {
  return {
    dashEnergy: {
      spent: balances.dashEnergy?.spent ?? 0,
      capacity: balances.dashEnergy?.capacity ?? null,
      inOverdraft: balances.dashEnergy?.inOverdraft ?? false,
    },
    sp: balances.sp,
    maxSp: balances.maxSp,
    returnedSp: balances.returnedSp,
    sharedSpGain: { ...balances.sharedSpGain },
    spRecovery: { ...balances.spRecovery },
    ultimateEnergySystemUnlocked: balances.ultimateEnergySystemUnlocked,
    squad: balances.squad.map(member => ({
      operatorId: member.operatorId,
      ultimateEnergy: member.ultimateEnergy,
      maxUltimateEnergy: member.maxUltimateEnergy,
      ultimateEnergyGainMultiplier: member.ultimateEnergyGainMultiplier,
      allowedUltimateEnergyRecoveryTags:
        member.allowedUltimateEnergyRecoveryTags === null
          ? null
          : new Set(member.allowedUltimateEnergyRecoveryTags),
    })),
    normalSkillUltimateEnergy: { ...balances.normalSkillUltimateEnergy },
  };
}

/** 初始曲线与战斗装配共享输入校验和单精度舍入，不创建运行时账本或恢复句柄。 */
export function projectInitialCombatResources(snapshot: CombatResourceSnapshot) {
  const dashEnergy = snapshot.dashEnergy ?? {
    spent: 0,
    capacity: null,
    inOverdraft: false,
  };
  requireNonNegativeFinite(dashEnergy.spent, 'dashEnergy.spent');
  if (dashEnergy.capacity !== null) {
    requireNonNegativeFinite(dashEnergy.capacity, 'dashEnergy.capacity');
    if (dashEnergy.spent > dashEnergy.capacity + 1)
      throw new RangeError('dashEnergy.spent exceeds the native overdraft boundary');
  }
  requireNonNegativeFinite(snapshot.sp, 'sp');
  requireNonNegativeFinite(snapshot.maxSp, 'maxSp');
  requireNonNegativeFinite(snapshot.returnedSp, 'returnedSp');
  requireNonNegativeFinite(snapshot.spRecovery.valuePerSecond, 'spRecovery.valuePerSecond');
  requireNonNegativeFinite(snapshot.spRecovery.pauseDuration, 'spRecovery.pauseDuration');
  requireNonNegativeFinite(snapshot.spRecovery.pauseRemaining, 'spRecovery.pauseRemaining');
  if (snapshot.sp > snapshot.maxSp + RESOURCE_EPSILON)
    throw new RangeError('sp exceeds its maximum');
  if (snapshot.returnedSp > snapshot.sp + RESOURCE_EPSILON)
    throw new RangeError('returnedSp exceeds current sp');
  requireFinite(
    snapshot.normalSkillUltimateEnergy.selfGainPerSp,
    'normalSkillUltimateEnergy.selfGainPerSp',
  );
  requireFinite(
    snapshot.normalSkillUltimateEnergy.otherGainPerSp,
    'normalSkillUltimateEnergy.otherGainPerSp',
  );
  if (!Number.isFinite(snapshot.sharedSpGain.baseGainEfficiency))
    throw new TypeError('base shared SP gain efficiency must be finite');

  const operators = new Set<string>();
  const squad = snapshot.squad.map((member, index) => {
    if (member.operatorId.length === 0)
      throw new Error(`squad[${index}].operatorId must not be empty`);
    requireNonNegativeFinite(member.ultimateEnergy, `squad[${index}].ultimateEnergy`);
    requireNonNegativeFinite(member.maxUltimateEnergy, `squad[${index}].maxUltimateEnergy`);
    requireFinite(
      member.ultimateEnergyGainMultiplier,
      `squad[${index}].ultimateEnergyGainMultiplier`,
    );
    if (member.ultimateEnergy > member.maxUltimateEnergy + ULTIMATE_ENERGY_EPSILON)
      throw new RangeError(`squad[${index}].ultimateEnergy exceeds its maximum`);
    if (operators.has(member.operatorId))
      throw new Error(`duplicate squad operator '${member.operatorId}'`);
    operators.add(member.operatorId);
    return { ...member, ultimateEnergy: Math.fround(member.ultimateEnergy) };
  });
  return projectCombatResources({ ...snapshot, dashEnergy, squad });
}

const RESOURCE_EPSILON = 0.0001;
const ULTIMATE_ENERGY_EPSILON = Math.fround(0.00001);

function requireNonNegativeFinite(value: number, path: string): void {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError(`${path} must be a non-negative finite number`);
}

function requireFinite(value: number, path: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${path} must be a finite number`);
}
