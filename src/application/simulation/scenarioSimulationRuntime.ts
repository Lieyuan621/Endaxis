import { firstCombatEnemy } from '../../core/combat/runtime/combatRuntimeProgram';
/** 标准战斗模拟的不可变结果与展示曲线。 */
import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import type { CombatReceiptView } from '../../core/combat/receipt/combatReceiptHistory';
import {
  CombatResources,
  type CombatResourceSnapshot,
} from '../../core/combat/resources/combatResources';
import type {
  CombatEnemyProgram,
  CombatRuntimeProgram,
} from '../../core/combat/runtime/combatRuntimeProgram';
import type { snapshotStandardCombat } from '../../core/combat/runtime/combatRuntimeSession';
import {
  projectResourceCurvesFromReceipt,
  type CombatResourceCurves,
} from '../../core/projection/resourceCurves';
import type { ResolvedOperatorPanel } from '../../core/compiler/resolveOperatorPanel';

interface ScenarioSimulationResult {
  readonly frame: number;
  /** 本次模拟实际交给操作执行器的敌人静态输入。 */
  readonly enemy: CombatEnemyProgram;
  /** 与本次战斗输入完全一致的静态面板，不写回存档。 */
  readonly operatorPanels: readonly ResolvedOperatorPanel[];
  /** 模拟推进前的资源基线，供曲线、诊断和 UI 使用同一初始状态。 */
  readonly initialResources: CombatResourceSnapshot;
  /** 本次发布对应的固定回执历史；查询和详情应优先使用该视图。 */
  readonly receiptHistory: CombatReceiptView;
  /** 尚未迁移的数组消费者使用的缓存适配；新代码不要据此再建序号索引。 */
  readonly receiptEntries: readonly CombatReceiptEntry[];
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
  readonly enemyVitals: EnemyVitalsSimulationResult;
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
  snapshot: ReturnType<typeof snapshotStandardCombat>,
  compiled: Pick<
    CombatRuntimeProgram,
    'resources' | 'initialFrame' | 'enemyPrograms' | 'operators'
  >,
): StandardPlayerDamageScenarioResult {
  const {
    history,
    frame,
    finalResources,
    finalEnemyHealth,
    enemyVitalsById,
    maxHealth,
    maxPoise,
    finalPoise,
  } = snapshot;
  const [, enemy] = firstCombatEnemy(compiled.enemyPrograms);
  const operatorPanels = compiled.operators.flatMap(operator =>
    operator.panel === undefined ? [] : [operator.panel],
  );
  // 装配构造时会立即执行 initialFrame 上的输入。曲线基线必须取编译结果中的
  // 战斗初始资源，而不能取已经可能被准备期技能修改过的运行时快照。
  const initialResources = new CombatResources(compiled.resources).snapshot();
  const receiptEntries = history.toArray();

  return Object.freeze({
    frame,
    enemy,
    operatorPanels,
    initialResources,
    finalResources,
    receiptHistory: history,
    // 脱离收集器并冻结，避免调用方改写本次模拟已经发生的事实。
    receiptEntries,
    resourceCurves: freezeResourceCurves(
      projectResourceCurvesFromReceipt(
        initialResources,
        receiptEntries,
        compiled.initialFrame ?? 0,
      ),
    ),
    finalEnemyHealth,
    enemyVitalsById,
    enemyVitals: Object.freeze({
      initialHealth: enemy.health,
      maxHealth,
      initialPoise: maxPoise,
      maxPoise,
      finalPoise,
    }),
  });
}
