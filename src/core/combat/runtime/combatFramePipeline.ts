import type { EnemyBuffRuntime } from './combatRuntimeAssembly';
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
  readonly ownerId: string;
  readonly buffs: Pick<
    EnemyBuffRuntime,
    'advanceFrame' | 'advanceWithDeltas' | 'recycleFinishedBuffs'
  >;
  readonly control?: { advance(deltaSeconds: number): void } | null;
  readonly vitals?: GlobalFrameRuntime | null;
}

interface CombatFrameSystems {
  readonly primaryEnemyId: string;
  /** 切出仍存活；未出生或死亡后不推进生命和失衡恢复。 */
  readonly isEnemyAlive?: (ownerId: string) => boolean;
  readonly additionalEnemies?: readonly EnemyFrameRuntimes[];
  readonly enemyLifecycle?: FrameRuntime;
  readonly typhoeaArchery?: FrameRuntime;
  readonly frameEndEvents?: FrameRuntime;
  readonly timeDilation: TimeDilationRuntime | null;
  readonly control: FrameRuntime;
  readonly enemyControl?: { advance(deltaSeconds: number): void } | null;
  readonly resources: GlobalFrameRuntime;
  readonly globalBuffs: GlobalFrameRuntime;
  readonly abilityEntities: FrameRuntime;
  readonly projectiles: Pick<
    ProjectileLifecycleRuntime,
    'advanceFrame' | 'beginAbilityFrame' | 'advanceAbilityFrame'
  >;
  readonly enemyBuffs: EnemyFrameRuntimes['buffs'];
  readonly enemyVitals?: GlobalFrameRuntime | null;
  readonly comboWindows: GlobalFrameRuntime;
  /** PlayerController 的连续闪避窗口，每帧只推进一次。 */
  readonly playerMultiDash: FrameRuntime;
  readonly operatorCenters: readonly FrameRuntime[];
  readonly abilities: readonly FrameRuntime[];
}

/** 新建和恢复战斗走同一顺序。输入随帧传入，不能在恢复时沿用旧分支的入口。 */
export class CombatFramePipeline {
  readonly #systems: CombatFrameSystems;
  readonly #enemies: readonly EnemyFrameRuntimes[];

  constructor(
    readonly clock: CombatClock,
    systems: CombatFrameSystems,
  ) {
    this.#systems = systems;
    this.#enemies = [
      {
        ownerId: systems.primaryEnemyId,
        buffs: systems.enemyBuffs,
        control: systems.enemyControl,
        vitals: systems.enemyVitals,
      },
      ...(systems.additionalEnemies ?? []),
    ];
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
    for (const enemy of this.#enemies)
      enemy.control?.advance(
        COMBAT_FRAME_INTERVAL * (timeDilation?.getEntityScale(enemy.ownerId) ?? 1),
      );
    this.#advanceGlobal(systems.resources);
    this.#advanceGlobal(systems.globalBuffs);
    systems.abilityEntities.advanceFrame();
    projectiles.advanceFrame();
    projectiles.beginAbilityFrame();

    for (const enemy of this.#enemies) {
      if (timeDilation && enemy.buffs.advanceWithDeltas)
        enemy.buffs.advanceWithDeltas(
          timeDilation.getAbilityTickDeltas(enemy.ownerId, COMBAT_FRAME_INTERVAL),
        );
      else enemy.buffs.advanceFrame();
    }
    for (const enemy of this.#enemies) {
      if (enemy.vitals && systems.isEnemyAlive?.(enemy.ownerId) !== false)
        this.#advanceGlobal(enemy.vitals);
    }
    for (const enemy of this.#enemies) enemy.buffs.recycleFinishedBuffs?.();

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
