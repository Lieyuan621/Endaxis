export const PROJECTILE_CALLBACK_EVENTS = ['launch', 'hit', 'block', 'reach', 'finish'] as const;
export type ProjectileCallbackEvent = (typeof PROJECTILE_CALLBACK_EVENTS)[number];

/** 回调时间使用投射物逻辑时钟，单位为 30 FPS 帧，相对本次发射。 */
export interface ProjectileCallbackSchedule<Frame = number> {
  readonly event: ProjectileCallbackEvent;
  /** 碰撞时选取目标。collisionOrBlock 仅在未命中时执行后续阻挡回调。到达命中使用发射时的目标。 */
  readonly hitKind?: 'collision' | 'collisionOrBlock' | 'arrival';
  /** 严格递增的非负整数；空列表表示不独立调度此回调。 */
  readonly triggerFrames: readonly Frame[];
}

/** 每次发射使用的回调时间表。 */
export interface ProjectileLaunchSchedule<Frame = number> {
  readonly callbacks: readonly ProjectileCallbackSchedule<Frame>[];
  /** 结束活动阶段的时刻；不隐式调用 finish 回调。 */
  readonly endFrame: Frame;
}
