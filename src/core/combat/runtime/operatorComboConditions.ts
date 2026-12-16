/** 常驻连携条件使用注册时的来源和黑板，每次事件触发时再查当前槽位及冷却。 */
import type { CompiledComboSkillConditionProgram } from '../../compiler/combatProgram';
import { runAbilityHostCleanup } from '../abilities/abilityEventHostLifecycle';
import { ActionBlackboard } from '../actions/actionBlackboard';
import type { AbilityEventRegistration } from '../events/abilityEventDispatcher';
import type {
  ComboConditionRegistration,
  PendingComboCondition,
} from '../skills/comboSkillConditionRuntime';
import type { ComboWindowRuntime } from '../skills/comboWindowRuntime';
import {
  isSkillCooldownReady,
  type SkillCooldownReadiness,
} from '../skills/skillCooldownExecution';
import type { CombatOperationExecutor } from '../skills/skillRuntime';
import type { CombatOperatorProgram } from './combatRuntimeProgram';
import type { OperatorHost } from './operatorHost';

export interface ComboConditionEnvironment {
  /** 接入真实 AbilityEvent 的 combo 阶段；标准环境提供，不能用后置 semantic event 替代。 */
  readonly registerComboSkillCondition?: (
    registration: ComboConditionRegistration,
  ) => AbilityEventRegistration;
  /** 原生 markDie / InSilence 语义或显式场景投影；标准木桩环境提供存活/未沉默常量。 */
  readonly comboConditionEligibility?: {
    readonly isAlive: (operatorId: string) => boolean;
    readonly isSilenced: (operatorId: string) => boolean;
  };
  /** 可选审计观察者；候选直接写入连携窗口，不依赖外部接收方。 */
  readonly onPendingComboCondition?: (
    operatorId: string,
    program: CompiledComboSkillConditionProgram,
    pending: PendingComboCondition,
  ) => void;
}

interface ComboConditionBindings {
  readonly environment: ComboConditionEnvironment;
  readonly windows: ComboWindowRuntime;
  readonly operators: ReadonlyMap<string, OperatorHost>;
  readonly currentSkill: (operatorId: string, skillSlotKey: string) => string;
  readonly resolveTarget: ComboConditionRegistration['resolveTarget'];
  readonly createOperations: (
    operator: CombatOperatorProgram,
    sourceActionId: string,
  ) => CombatOperationExecutor;
}

export class OperatorComboConditions {
  readonly #registrations: AbilityEventRegistration[] = [];

  constructor(private readonly bindings: ComboConditionBindings) {}

  dispose(): void {
    runAbilityHostCleanup(
      this.#registrations.splice(0).map(registration => () => registration.dispose()),
    );
  }

  canTrigger(ownerId: string, skillKey: string): boolean {
    const eligibility = this.bindings.environment.comboConditionEligibility;
    if (eligibility === undefined)
      throw new Error('native combo pending requires InSilence eligibility');
    if (eligibility.isSilenced(ownerId)) return false;
    const readiness = this.#readiness(ownerId, skillKey);
    if (readiness === undefined)
      throw new Error(`native combo pending has no cooldown ledger for '${ownerId}:${skillKey}'`);
    if (readiness === null)
      throw new Error('native combo pending requires configured startCdFrame');
    return isSkillCooldownReady(readiness);
  }

  #readiness(ownerId: string, skillKey: string): SkillCooldownReadiness | null | undefined {
    const cooldown = this.bindings.operators.get(ownerId)?.cooldowns.get(skillKey)?.cooldown;
    if (!cooldown) return undefined;
    // 零冷却形态在定义中省略周期，已有账本始终就绪。
    return cooldown.snapshot.configured ? cooldown.castReadiness : { oneReady: true };
  }

  install(): void {
    const options = this.bindings.environment;
    const pending: {
      operator: OperatorHost;
      program: CompiledComboSkillConditionProgram;
    }[] = [];
    // 整批先校验依赖和身份，避免后一个角色出错时前一个角色已开始响应。
    for (const operator of this.bindings.operators.values()) {
      const keys = new Set<string>();
      for (const program of operator.comboConditionPrograms ?? []) {
        if (program.key.length === 0 || keys.has(program.key)) {
          throw new Error(
            `operator '${operator.operatorId}' has invalid or duplicate combo condition '${program.key}'`,
          );
        }
        keys.add(program.key);
        if (program.immediately) {
          throw new Error(
            `combo condition '${program.key}' requires target-aware immediate TryCastComboSkill support`,
          );
        }
        const group = operator.skillSlotGroups?.find(group => group.key === program.skillSlotKey);
        if (group === undefined)
          throw new Error(
            `combo condition '${program.key}' requires skill slot '${program.skillSlotKey}'`,
          );
        const binding = operator.cooldowns.get(program.skillKey);
        if (binding?.program.skillType !== 'comboSkill') {
          throw new Error(
            `combo condition '${program.key}' requires assembled combo skill '${program.skillKey}'`,
          );
        }
        if (binding.cooldown.castReadiness == null) {
          throw new Error(
            `combo condition '${program.key}' requires configured cooldown and startCdFrame for '${program.skillKey}'`,
          );
        }
        pending.push({ operator, program });
      }
    }
    if (pending.length === 0) return;
    const register = options.registerComboSkillCondition;
    const eligibility = options.comboConditionEligibility;
    const onPending = options.onPendingComboCondition;
    if (register === undefined || eligibility === undefined) {
      throw new Error(
        'native combo conditions require event registration and alive/InSilence eligibility',
      );
    }
    for (const { operator, program } of pending) {
      const { operatorId, entityBlackboard, comboConditions } = operator;
      const saved = comboConditions.get(program.key);
      const blackboard =
        saved === undefined
          ? new ActionBlackboard(program.initialValues ?? {}, entityBlackboard)
          : ActionBlackboard.bindRuntimeState(saved.blackboard);
      if (saved === undefined) {
        comboConditions.set(program.key, {
          blackboard: blackboard.runtimeState,
        });
      }
      this.#registrations.push(
        register({
          event: program.event,
          ownerId: operatorId,
          sourceId: operatorId,
          entityBlackboard,
          initialValues: program.initialValues,
          directBlackboard: blackboard,
          sequence: program.sequence,
          operations: this.bindings.createOperations(
            operator,
            `native-combo-condition:${program.key}`,
          ),
          isOwnerAlive: () => eligibility.isAlive(operatorId),
          isOwnerSilenced: () => eligibility.isSilenced(operatorId),
          currentComboCooldown: () => {
            const skillKey = this.bindings.currentSkill(operatorId, program.skillSlotKey);
            return this.#readiness(operatorId, skillKey) ?? null;
          },
          resolveTarget: this.bindings.resolveTarget,
          onPending: value => {
            this.bindings.windows.open(
              operatorId,
              program.skillKey,
              {},
              { ...value, skillSlotKey: program.skillSlotKey },
            );
            onPending?.(operatorId, program, value);
          },
        }),
      );
    }
  }
}
