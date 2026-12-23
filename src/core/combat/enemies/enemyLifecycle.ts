export interface EnemyPresenceChange {
  readonly frame: number;
  readonly present: boolean;
}

/** 时间均为方案帧，不受敌人局部时间缩放影响。 */
export interface EnemyLifecycleProgram {
  readonly spawnFrame: number;
  readonly presenceChanges: readonly EnemyPresenceChange[];
  /** 人为死亡时刻；与生命归零自动死亡同时生效，先发生者结束生命。 */
  readonly deathFrame: number | null;
}
