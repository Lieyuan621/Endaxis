import type { CompiledAbilityEntityChildSkillProgram } from '../../compiler/combatProgram';
import {
  logicalAbilityEntityRuntimeId,
  singleTargetList,
  runtimeTargetEntityId,
  type AbilityEntityTargetRef,
  type RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';
import { ActionBlackboard } from '../actions/actionBlackboard';
import type { BuffApplicationHandle } from '../buffs/buffOperationExecutor';
import type {
  CombatOperationExecutor,
  ProjectileRuntimeDependencies,
} from '../skills/skillRuntime';
import type { CallbackSkillHostState } from '../state/abilityState';
import type { BuffReference } from '../state/foundationState';
import type { ProjectileCallbackState, ProjectileHitTargets } from '../state/instanceState';
import type { CallbackSkillHost } from './callbackSkillHost';
import type { CallbackSkillPrograms } from './callbackSkillPrograms';
import type { ProjectileHostPorts } from './projectileLifecycleRuntime';

export interface ProjectileHitQueries {
  readonly canHit?: (target: RuntimeTargetRef) => boolean;
  readonly resolveTargets?: () => readonly RuntimeTargetRef[];
  readonly matchesTags?: (
    target: RuntimeTargetRef,
    query: NonNullable<ProjectileHitTargets['hitTagFilter']>,
  ) => boolean;
}

/** 新建与恢复共用事件绑定；目标选择方式和过滤条件随投射物状态保存。 */
export function bindProjectileCallbackLifecycle(
  callbacks: readonly ProjectileCallbackRuntime[],
  resolveTickDeltaSeconds: () => number | null,
  hit?: ProjectileHitTargets,
  queries?: ProjectileHitQueries,
): ProjectileHostPorts {
  return {
    resolveTickDeltaSeconds,
    invokeScheduledCallback: index => {
      const callback = callbacks[index];
      if (!callback) throw new Error(`unknown projectile callback index ${index}`);
      // hit 只有通过筛选并实际调用后才记录输入目标，恢复切面也保留这次命中。
      if (
        callback.runtimeState.event === 'block' &&
        hit?.blockOnMiss &&
        callbacks.some(
          c => c.runtimeState.event === 'hit' && c.runtimeState.inputTarget !== undefined,
        )
      )
        return;
      if (callback.runtimeState.event !== 'hit') {
        callback.invoke();
        return;
      }
      if (!hit) throw new Error('scheduled hit requires target binding');
      const targets = hit.targets ?? queries?.resolveTargets?.();
      if (!targets) throw new Error('projectile collision requires target resolution');
      for (const target of targets) {
        if (target.kind !== 'spatialPoint' && queries?.canHit?.(target) === false) continue;
        if (hit.onlyHitTargets !== undefined) {
          const id = runtimeTargetEntityId(target);
          if (
            id === undefined ||
            !hit.onlyHitTargets.some(allowed => runtimeTargetEntityId(allowed) === id)
          )
            continue;
        }
        if (hit.hitTagFilter) {
          if (!queries?.matchesTags)
            throw new Error('projectile hit filtering requires target tags');
          if (!queries.matchesTags(target, hit.hitTagFilter)) continue;
        }
        callback.invoke(target);
      }
    },
    beforeReset: () => callbacks.forEach(callback => callback.beforeReset()),
    abilityRuntime: {
      advanceFrame: () => {
        const delta = resolveTickDeltaSeconds();
        if (delta !== null) callbacks.forEach(callback => callback.advance(delta));
      },
    },
  };
}

interface ProjectileCallbackBindings {
  readonly operations: CombatOperationExecutor;
  readonly projectiles: ProjectileRuntimeDependencies;
}

export type BindProjectileCallback = (state: ProjectileCallbackState) => ProjectileCallbackBindings;
type ResolveAttachedBuff = (reference: BuffReference) => BuffApplicationHandle | undefined;

/** 在实际创建回调宿主时取目标。恢复未命中的投射物时，命中目标还没有选定。 */
export function bindProjectileCallback(
  state: ProjectileCallbackState,
  program: CompiledAbilityEntityChildSkillProgram,
  { operations, projectiles }: ProjectileCallbackBindings,
  owner: {
    readonly target: AbilityEntityTargetRef | undefined;
    readonly sourceId?: string;
    readonly resolveAttachedBuff?: ResolveAttachedBuff;
  },
): ProjectileCallbackRuntime {
  return new ProjectileCallbackRuntime(state, saved => {
    const { target, sourceId, resolveAttachedBuff } = owner;
    if (!target) throw new Error('projectile callback started before launch');
    const ownerId = logicalAbilityEntityRuntimeId(target.instanceId);
    return projectiles.createCallbackSkillHost(
      program,
      {
        ...projectiles,
        actionInputTargets: singleTargetList(state.inputTarget),
        blackboard: ActionBlackboard.bindRuntimeState(state.blackboard),
        skillCastInfo: state.skillCastInfo ?? undefined,
        actionOwnerAbilityEntity: target,
        actionOwnerId: ownerId,
        actionSourceId: sourceId ?? ownerId,
      },
      operations,
      saved && resolveAttachedBuff ? { state: saved, resolveAttachedBuff } : undefined,
    );
  });
}

/** 用已保存的输入重建回调绑定。执行器与 Buff 查找必须来自恢复分支。 */
export function restoreProjectileCallback(
  state: ProjectileCallbackState,
  instanceId: number,
  programs: CallbackSkillPrograms,
  bind: BindProjectileCallback,
  resolveAttachedBuff: ResolveAttachedBuff,
  sourceId?: string,
): ProjectileCallbackRuntime {
  if (state.programId === null) throw new Error('projectile callback has no fixed program');
  if (state.definitionOperatorId.length === 0)
    throw new Error('projectile callback has no definition operator');
  const program = programs.resolve(state.programId, state.skillId);
  if (!Number.isSafeInteger(instanceId) || instanceId <= 0)
    throw new Error('invalid projectile identity');
  return bindProjectileCallback(state, program, bind(state), {
    target: { kind: 'abilityEntity', instanceId },
    sourceId,
    resolveAttachedBuff,
  });
}

export class ProjectileCallbackRuntime {
  #host: CallbackSkillHost | null;

  constructor(
    readonly runtimeState: ProjectileCallbackState,
    readonly createHost: (saved: CallbackSkillHostState | null) => CallbackSkillHost,
  ) {
    if (
      runtimeState.event !== 'hit' &&
      runtimeState.event !== 'launch' &&
      runtimeState.event !== 'reach' &&
      runtimeState.event !== 'finish' &&
      runtimeState.event !== 'block'
    )
      throw new Error('projectile callback requires a launch, hit, block, reach or finish event');
    this.#host = runtimeState.host === null ? null : createHost(runtimeState.host);
    if (this.#host !== null && this.#host.runtimeState !== runtimeState.host)
      throw new Error('restored projectile callback must bind the saved host data');
  }

  /** 时间表允许再次调用同一回调，复用原能力系统的重启语义。 */
  invoke(inputTarget = this.runtimeState.inputTarget): void {
    this.runtimeState.inputTarget = inputTarget;
    this.#host ??= this.createHost(null);
    this.runtimeState.host = this.#host.runtimeState;
    this.#host.start(inputTarget);
  }

  advance(deltaSeconds: number): void {
    this.#host?.advance(deltaSeconds);
  }

  beforeReset(): void {
    this.#host?.end();
  }
}
