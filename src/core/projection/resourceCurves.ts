import type { CombatResourceSnapshot } from '../combat/resources/combatResources';
import type { CombatReceiptSource } from '../combat/receipt/combatReceiptHistory';
import { isResourceChangePoint, type ResourceChangePoint } from './resourceChangePoints';

/** 曲线初始点没有回执序号；其余点保留产生该状态的事实序号。 */
export interface ResourceCurvePoint {
  readonly frame: number;
  readonly time: number;
  readonly sequence: number | null;
  readonly value: number;
  /** 每帧自动回复；展示时不再单独标点。 */
  readonly source?: 'autoRecovery';
}

/** 全队共享技力曲线。 */
export interface SharedSpCurve {
  readonly resource: 'sp';
  readonly maxValue: number;
  readonly points: readonly ResourceCurvePoint[];
}

/** 单个干员的终结技能量曲线。 */
export interface OperatorUltimateEnergyCurve {
  readonly resource: 'ultimateEnergy';
  readonly operatorId: string;
  readonly maxValue: number;
  readonly points: readonly ResourceCurvePoint[];
}

/** 一次战斗中共享技力与全队终结技能量的稀疏曲线集合。 */
export interface CombatResourceCurves {
  readonly sp: SharedSpCurve;
  readonly ultimateEnergy: readonly OperatorUltimateEnergyCurve[];
}

function appendPoint(
  points: ResourceCurvePoint[],
  change: ResourceChangePoint,
  currentValue: number,
  label: string,
): number {
  if (change.data.previousValue !== currentValue) {
    throw new Error(
      `resource curve '${label}' is discontinuous at receipt ${change.sequence}: expected previousValue ${currentValue}, received ${change.data.previousValue}`,
    );
  }
  points.push({
    frame: change.frame,
    time: change.time,
    sequence: change.sequence,
    value: change.data.currentValue,
    ...(change.event === 'SpChanged' && change.data.source !== undefined
      ? { source: change.data.source }
      : {}),
  });
  return change.data.currentValue;
}

/**
 * 按回执顺序将资源变化直接投影为稀疏曲线。
 * 即使终结技能量变化被规则阻止，变化点仍会保留，从而让 UI 能定位该次已记录事实。
 */
export function projectResourceCurvesFromReceipt(
  initial: CombatResourceSnapshot,
  entries: CombatReceiptSource,
  initialFrame = 0,
): CombatResourceCurves {
  const initialTime = initialFrame / 30;
  const spPoints: ResourceCurvePoint[] = [
    { frame: initialFrame, time: initialTime, sequence: null, value: initial.sp },
  ];
  let currentSp = initial.sp;

  const ultimateByOperator = new Map<
    string,
    { curve: OperatorUltimateEnergyCurve; points: ResourceCurvePoint[]; currentValue: number }
  >();
  for (const operator of initial.squad) {
    if (ultimateByOperator.has(operator.operatorId)) {
      throw new Error(`duplicate operator resource snapshot '${operator.operatorId}'`);
    }
    const points: ResourceCurvePoint[] = [
      { frame: initialFrame, time: initialTime, sequence: null, value: operator.ultimateEnergy },
    ];
    ultimateByOperator.set(operator.operatorId, {
      curve: {
        resource: 'ultimateEnergy',
        operatorId: operator.operatorId,
        maxValue: operator.maxUltimateEnergy,
        points,
      },
      points,
      currentValue: operator.ultimateEnergy,
    });
  }

  let previousSequence = -1;
  let previousFrame = initialFrame;
  entries.forEach(change => {
    if (!isResourceChangePoint(change)) return;
    if (change.sequence <= previousSequence) {
      throw new Error(`resource change sequence ${change.sequence} is not strictly increasing`);
    }
    if (change.frame < previousFrame) {
      throw new Error(`resource change frame ${change.frame} precedes frame ${previousFrame}`);
    }
    previousSequence = change.sequence;
    previousFrame = change.frame;
    if (change.event === 'SpChanged') {
      currentSp = appendPoint(spPoints, change, currentSp, 'sp');
      return;
    }
    // 终结技能量只属于已配置干员，接收者不能由事件来源替代。
    const operator = ultimateByOperator.get(change.targetId);
    if (operator === undefined) {
      throw new Error(
        `ultimate-energy change at receipt ${change.sequence} targets unknown operator '${change.targetId}'`,
      );
    }
    operator.currentValue = appendPoint(
      operator.points,
      change,
      operator.currentValue,
      `ultimateEnergy:${change.targetId}`,
    );
  });

  return {
    sp: { resource: 'sp', maxValue: initial.maxSp, points: spPoints },
    ultimateEnergy: [...ultimateByOperator.values()].map(value => value.curve),
  };
}
