/** 标准战斗模拟的不可变结果与展示曲线。 */
import type { CombatReceiptView } from '../../core/combat/receipt/combatReceiptHistory';
import type { CombatResourceSnapshot } from '../../core/combat/resources/combatResources';
import { projectInitialCombatResources } from '../../core/combat/resources/combatResourceProjection';
import {
  projectResourceCurvesFromReceipt,
  type CombatResourceCurves,
} from '../../core/projection/resourceCurves';
import type { ResolvedOperatorPanel } from '../../core/compiler/resolveOperatorPanel';

interface ScenarioSimulationResult {
  readonly frame: number;
  /** 与本次战斗输入完全一致的静态面板，不写回存档。 */
  readonly operatorPanels: readonly ResolvedOperatorPanel[];
  /** 模拟推进前的资源基线，供曲线、诊断和 UI 使用同一初始状态。 */
  readonly initialResources: CombatResourceSnapshot;
  /** 本次发布对应的固定回执历史。 */
  readonly receiptHistory: CombatReceiptView;
  /** 由正式回执投影端口生成的稀疏资源曲线，应用层不重复解释事件。 */
  readonly resourceCurves: CombatResourceCurves;
  readonly finalResources: CombatResourceSnapshot;
}

/** 本次模拟敌人生命账本的初始与最终快照；投影和结果收集读取同一实例。 */
export interface EnemyVitalsSimulationResult {
  readonly initialHealth: number;
  readonly maxHealth: number;
  readonly initialPoise: number;
  readonly maxPoise: number;
  readonly finalPoise: number;
}

export interface StandardPlayerDamageScenarioResult extends ScenarioSimulationResult {
  readonly finalEnemyHealth: number;
  /** 主敌人结算摘要，包含结算时的生命与失衡上限。 */
  readonly enemyVitals: EnemyVitalsSimulationResult;
  /** 各敌人曲线使用的初始上限与最终失衡值。 */
  readonly enemyVitalsById: Readonly<Record<string, EnemyVitalsSimulationResult>>;
}

/** 投影刚生成的曲线完全归本次结果所有，无需再复制各点。 */
function freezeResourceCurves(curves: CombatResourceCurves): CombatResourceCurves {
  for (const curve of [curves.sp, ...curves.ultimateEnergy]) {
    curve.points.forEach(Object.freeze);
    Object.freeze(curve.points);
    Object.freeze(curve);
  }
  Object.freeze(curves.ultimateEnergy);
  return Object.freeze(curves);
}

/** 重算和续算都只消费快照与不可变回执。 */
export function collectScenarioResult(
  snapshot: Omit<StandardPlayerDamageScenarioResult, 'initialResources' | 'resourceCurves'>,
  resources: CombatResourceSnapshot,
  initialFrame: number,
): StandardPlayerDamageScenarioResult {
  // 准备期输入也会改变资源，曲线起点取执行第一帧之前的数值。
  const initialResources = projectInitialCombatResources(resources);
  const curves = projectResourceCurvesFromReceipt(
    initialResources,
    snapshot.receiptHistory.summary,
    initialFrame,
  );
  return Object.freeze({
    ...snapshot,
    initialResources,
    resourceCurves: freezeResourceCurves(curves),
  });
}
