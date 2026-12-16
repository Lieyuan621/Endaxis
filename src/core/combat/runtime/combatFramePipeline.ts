import type { EnemyBuffRuntime } from './combatRuntimeEnvironment';
import type { TimeDilationRuntime } from '../time/timeDilationRuntime';
import type { ProjectileLifecycleRuntime } from '../abilities/projectileLifecycleRuntime';
import { COMBAT_FRAME_INTERVAL, type CombatClock } from '../time/combatClock';

/** 按战斗帧推进的运行时子系统。 */
export interface FrameRuntime {
  advanceFrame(): void;
}

/** 本次步进的外部输入入口；驱动器不保存入口，也不读取未来帧。 */
export interface CombatFrameInputs {
  readonly controlInputs?: () => void;
  readonly skillInputs: () => void;
  readonly externalEvents: () => void;
}

type GlobalFrameRuntime = FrameRuntime & { advance?(deltaSeconds: number): void };

export interface EnemyFrameRuntimes {
  readonly buffRuntime: Pick<
    EnemyBuffRuntime,
    'ownerId' | 'advanceFrame' | 'advanceWithDeltas' | 'recycleFinishedBuffs'
  >;
  /** 倒地时长按实体最终时间倍率推进。 */
  readonly knockDown?: { advance(deltaSeconds: number): void } | null;
  readonly vitalsRuntime?: GlobalFrameRuntime | null;
}

interface CombatFrameSystems {
  readonly enemies: readonly EnemyFrameRuntimes[];
  /** 切出仍存活；未出生或死亡后不推进生命和失衡恢复。 */
  readonly isEnemyAlive?: (ownerId: string) => boolean;
  readonly enemyLifecycle?: FrameRuntime;
  readonly typhoeaArchery?: FrameRuntime;
  readonly frameEndEvents?: FrameRuntime;
  readonly timeDilation: TimeDilationRuntime | null;
  readonly control: FrameRuntime;
  readonly resources: GlobalFrameRuntime;
  readonly globalBuffs: GlobalFrameRuntime;
  readonly abilityEntities: FrameRuntime;
  readonly projectiles: Pick<
    ProjectileLifecycleRuntime,
    'advanceFrame' | 'beginAbilityFrame' | 'advanceAbilityFrame'
  >;
  readonly comboWindows: GlobalFrameRuntime;
  /** PlayerController 的连续闪避窗口，每帧只推进一次。 */
  readonly playerMultiDash: FrameRuntime;
  readonly operatorCenters: readonly FrameRuntime[];
  readonly abilities: readonly FrameRuntime[];
}

/** 新建和恢复战斗走同一顺序。输入随帧传入，不能在恢复时沿用旧分支的入口。 */
export class CombatFramePipeline {
  readonly #systems: CombatFrameSystems;

  constructor(
    readonly clock: CombatClock,
    systems: CombatFrameSystems,
  ) {
    this.#systems = systems;
  }

  #advanceGlobal(runtime: GlobalFrameRuntime): void {
    if (runtime.advance === undefined) runtime.advanceFrame();
    else
      runtime.advance(
        COMBAT_FRAME_INTERVAL * (this.#systems.timeDilation?.currentGlobalScale ?? 1),
      );
  }

  advanceFrame(inputs: CombatFrameInputs): void {
    const systems = this.#systems;
    const { timeDilation, projectiles } = systems;
    this.clock.advanceFrame();
    systems.enemyLifecycle?.advanceFrame();
    systems.typhoeaArchery?.advanceFrame();
    timeDilation?.advanceFrame();
    if (inputs.controlInputs) inputs.controlInputs();
    else systems.control.advanceFrame();

    // 所有敌人的控制先于任何一名敌人的 Buff 更新。
    for (const enemy of systems.enemies)
      enemy.knockDown?.advance(
        COMBAT_FRAME_INTERVAL * (timeDilation?.getEntityScale(enemy.buffRuntime.ownerId) ?? 1),
      );
    this.#advanceGlobal(systems.resources);
    this.#advanceGlobal(systems.globalBuffs);
    systems.abilityEntities.advanceFrame();
    projectiles.advanceFrame();
    projectiles.beginAbilityFrame();

    for (const enemy of systems.enemies) {
      if (timeDilation && enemy.buffRuntime.advanceWithDeltas)
        enemy.buffRuntime.advanceWithDeltas(
          timeDilation.getAbilityTickDeltas(enemy.buffRuntime.ownerId, COMBAT_FRAME_INTERVAL),
        );
      else enemy.buffRuntime.advanceFrame();
    }
    for (const enemy of systems.enemies) {
      if (enemy.vitalsRuntime && systems.isEnemyAlive?.(enemy.buffRuntime.ownerId) !== false)
        this.#advanceGlobal(enemy.vitalsRuntime);
    }
    for (const enemy of systems.enemies) enemy.buffRuntime.recycleFinishedBuffs?.();

    // 本帧归零的连携窗口不能再被同帧输入消费。
    this.#advanceGlobal(systems.comboWindows);
    systems.playerMultiDash.advanceFrame();
    for (const center of systems.operatorCenters) center.advanceFrame();
    inputs.skillInputs();
    for (const ability of systems.abilities) ability.advanceFrame();
    projectiles.advanceAbilityFrame();

    // 技能刚创建的监听器可以收到同帧外部事件。
    inputs.externalEvents();
    systems.frameEndEvents?.advanceFrame();
  }

  advanceFrames(count: number, inputs: CombatFrameInputs): void {
    if (!Number.isSafeInteger(count) || count < 0)
      throw new RangeError('frame count must be a non-negative integer');
    for (let i = 0; i < count; i++) this.advanceFrame(inputs);
  }
}
