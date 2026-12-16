import type { ResolvedCombatOperationStep } from '../../compiler/combatProgram';
import {
  STATELESS_ACTION_DATA,
  type SingleActionRegistration,
  type OperationStateByKind,
  type OperationStepData,
} from '../state/actionState';

/** 各持续动作只持有自己的登记、目标或快照。无状态动作不分配句柄列表。 */
export function createOperationData(step: ResolvedCombatOperationStep): OperationStepData {
  const { kind } = step;
  switch (kind) {
    case 'dealDamage':
      if (step.parameters.takeAttackSnapshot) return { kind };
      break;
    case 'addEntityTags':
      return { kind, references: [] };
    case 'boneAttach':
      return { kind, targetId: null };
    case 'overrideMultiDashLimit':
      return { kind, active: false };
    case 'disableNormalSkill':
    case 'limitMovementGait':
      return { kind, applications: 0 };
    case 'overrideBasicAttackMapping':
      return { kind, registrationIds: [] };
    case 'changePlayerActionMode':
    case 'skillAffix':
    case 'startTyphoeaArchery':
      return { kind, registrationId: null };
    case 'changeSkillSlot':
      if (step.parameters.lifetime !== undefined) return { kind, registrationId: null };
      break;
    case 'applyBuff':
      if (step.parameters.finishByAction) return { kind, active: false, references: [] };
      break;
    case 'inheritBuffById':
    case 'holdBuffsById':
      return { kind, active: false, references: [] };
    case 'setHealthFloor':
      return { kind, body: null };
    case 'overrideRawAttributes':
      return { kind, overrides: [] };
    case 'spawnAbilityEntity':
      if (step.parameters.finishByAction) return { kind, entities: [] };
      break;
    case 'restrictUltimateEnergyRecovery':
      return { kind, handles: [] };
    case 'inheritSkillCastInfoForBasicAttack':
      return { kind };
    case 'createTimedMarker':
      if (step.parameters.autoFinishByAction) return { kind, markers: [] };
      break;
    case 'startUltimateTimeDilation':
      return { kind, instanceIds: [] };
    case 'startTimeDilation':
      if (step.parameters.scope !== 'hitStop' && step.parameters.finishByAction)
        return { kind, instanceIds: [] };
      break;
    case 'setIgnoreGlobalTimeScale':
      if (step.parameters.revertOnEnd) return { kind, entityIds: [] };
      break;
    case 'createGlobalBuff':
      if (step.parameters.finishByAction) return { kind };
      break;
  }
  return STATELESS_ACTION_DATA;
}

/** 动作定义可共享。执行、复位和结束必须传入对应的节点实例数据。 */
export function requireOperationState<K extends keyof OperationStateByKind>(
  data: OperationStepData | undefined,
  kind: K,
): Extract<OperationStepData, { kind: K }> {
  if (data?.kind !== kind) throw new Error(`${kind} requires action state`);
  return data as Extract<OperationStepData, { kind: K }>;
}

/** 结束回调可能再次进入动作结束流程，调用前先解除本次登记。 */
export function releaseActionRegistration(
  state: SingleActionRegistration,
  finish: (id: number) => void,
): void {
  const id = state.registrationId;
  if (id === null) return;
  state.registrationId = null;
  finish(id);
}
