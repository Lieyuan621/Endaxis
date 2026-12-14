/** 同一宿主的常驻被动。启用时执行入口，恢复时只接回原序列和订阅。 */
import type { CompiledOperatorPassiveProgram } from '../../compiler/combatProgram';
import {
  logicalAbilityEntityRuntimeId,
  type AbilityEntityTargetRef,
} from '../../game-data/logicalAbilityEntity';
import {
  failAfterAbilityHostCleanup,
  runAbilityHostCleanup,
} from '../abilities/abilityEventHostLifecycle';
import {
  PassiveAbilityEventRuntime,
  type RegisterPassiveAbilityEventAction,
} from '../abilities/passiveAbilityEventRuntime';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import type { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import type {
  CombatOperationExecutor,
  ProjectileRuntimeDependencies,
} from '../skills/skillRuntime';
import type { PassiveAbilityEventState } from '../state/abilityState';
import type { CombatSkillCastInfo } from '../state/foundationState';

type PassiveOwner =
  | { operatorId: string; projectileRuntime?: ProjectileRuntimeDependencies }
  | { entity: AbilityEntityTargetRef; skillCastInfo?: CombatSkillCastInfo | null };

export interface PassiveSkillBindings {
  owner: PassiveOwner;
  entityBlackboard: ActionBlackboard;
  programs: readonly CompiledOperatorPassiveProgram[];
  semanticEvents: CombatSemanticEventRuntime;
  createOperations: (sourceActionId: string) => CombatOperationExecutor;
  register?: (
    ownerId: string,
    ...args: Parameters<RegisterPassiveAbilityEventAction>
  ) => ReturnType<RegisterPassiveAbilityEventAction>;
}

export class PassiveSkills {
  readonly #hosts: PassiveAbilityEventRuntime[] = [];
  #disposed = false;

  constructor(readonly runtimeState = new Map<string, PassiveAbilityEventState>()) {}

  static restore(
    bindings: PassiveSkillBindings,
    states: Map<string, PassiveAbilityEventState>,
  ): PassiveSkills {
    const skills = new PassiveSkills(states);
    skills.#bind(bindings);
    return skills;
  }

  start(bindings: PassiveSkillBindings, enabled: (key: string) => void): void {
    if (this.runtimeState.size || this.#disposed)
      throw new Error('passive skills have already been installed or disposed');
    this.#bind(bindings, enabled);
  }

  #bind(
    {
      owner,
      entityBlackboard,
      programs,
      semanticEvents,
      createOperations,
      register,
    }: PassiveSkillBindings,
    enabled?: (key: string) => void,
  ): void {
    const ownerId =
      'entity' in owner ? logicalAbilityEntityRuntimeId(owner.entity.instanceId) : owner.operatorId;
    const sourcePrefix = 'entity' in owner ? `${ownerId}:passive:` : 'passive:';
    const skillCastInfo = 'entity' in owner ? owner.skillCastInfo : undefined;
    const ownerContext =
      'entity' in owner
        ? { actionOwnerAbilityEntity: owner.entity, currentTarget: owner.entity }
        : owner.projectileRuntime;
    const restoring = enabled === undefined;
    if (restoring && this.runtimeState.size !== programs.length)
      throw new Error(`restored passive count for '${ownerId}' does not match the program`);
    const restoredKeys = restoring && programs.length > 1 ? new Set<string>() : undefined;
    try {
      for (const program of programs) {
        const key = program.key;
        if (restoring ? restoredKeys?.has(key) : this.runtimeState.has(key))
          throw new Error(`duplicate passive key '${ownerId}:${key}'`);
        restoredKeys?.add(key);
        const saved = this.runtimeState.get(key);
        if (restoring && !saved?.enableSequence)
          throw new Error(`restored passive '${ownerId}:${key}' has no enable sequence`);
        if (saved && saved.blackboard.entity !== entityBlackboard.runtimeState)
          throw new Error(`restored passive '${ownerId}:${key}' uses another entity blackboard`);
        const blackboard = saved
          ? ActionBlackboard.bindRuntimeState(saved.blackboard)
          : new ActionBlackboard(program.initialBlackboard, entityBlackboard);
        const operations = createOperations(sourcePrefix + key);
        const context = {
          ...ownerContext,
          blackboard,
          actionOwnerId: ownerId,
          actionSourceId: ownerId,
        };
        // 实体的事件响应可携带创建时的施法信息，常驻启用入口只以实体自身为目标。
        const host = new PassiveAbilityEventRuntime(
          operations,
          skillCastInfo ? { ...context, skillCastInfo } : context,
          program.abilityEventResponses ?? [],
          (...args) => {
            if (!register)
              throw new Error(`passive '${ownerId}:${key}' requires ability event registration`);
            return register(ownerId, ...args);
          },
          saved,
          'operatorId' in owner ? ownerId : undefined,
        );
        // 后续序列绑定失败时，本次申请的订阅也必须撤销。
        this.#hosts.push(host);
        const sequence = new CombatActionSequenceRuntime(
          operations,
          {
            ...context,
            addAbilityChildBuff: child => host.addChildBuff(child),
          },
          {},
          semanticEvents,
          ownerId,
        ).createSequence(program.enableSequence, undefined, saved?.enableSequence ?? undefined);
        host.recordEnableSequence(sequence.runtimeState);
        host.onDisable(() => sequence.end());
        if (!enabled) continue;
        this.runtimeState.set(key, host.runtimeState);
        if (!sequence.tryExecute())
          throw new Error(`passive skill '${key}' enable sequence returned false`);
        if (this.#disposed) break;
        host.enable();
        enabled(key);
      }
    } catch (error) {
      failAfterAbilityHostCleanup(error, [() => this.dispose()]);
    }
  }

  bindRestoredChildren(
    resolve: Parameters<PassiveAbilityEventRuntime['bindRestoredChildren']>[0],
  ): void {
    for (const host of this.#hosts) host.bindRestoredChildren(resolve);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    runAbilityHostCleanup(this.#hosts.splice(0).map(host => () => host.dispose()));
  }
}
