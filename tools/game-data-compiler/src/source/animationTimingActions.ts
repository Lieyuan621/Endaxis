import { defineActionParser } from './actionParser.ts';
import { parseTargetReferenceSource } from './target.ts';

import { parseScalarSource } from './scalar.ts';

/**
 * 动作存续期间持续覆盖角色动画组件的附加时间倍率，并在 OnEnd 时移除句柄。
 * 这不是世界/技能时间膨胀：来源层保留动态黑板引用，投影层再结合完整技能图
 * 判断它是否可能改变动画事件驱动的战斗回调时序。
 */
export type ContinuousAnimationTimeScaleActionSource = ReturnType<
  typeof parseContinuousAnimationTimeScaleActionSource
>;

export const parseContinuousAnimationTimeScaleActionSource = defineActionParser(
  'continuousAnimationTimeScale',
  { timeScale: parseScalarSource },
);

export type TargetAnimationTimeScaleActionSource = ReturnType<
  typeof parseTargetAnimationTimeScaleActionSource
>;

export const parseTargetAnimationTimeScaleActionSource = defineActionParser(
  'targetAnimationTimeScale',
  { target: parseTargetReferenceSource, timeScale: parseScalarSource },
);
