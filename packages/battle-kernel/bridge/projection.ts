// 网页端把已发生的战斗事实展开为公共结果。
export { postSimulationResult } from '../../../src/application/simulation/scenarioSimulationWorkerProtocol';
export { collectScenarioResult } from '../../../src/application/simulation/simulationResult';
export { projectSkillDiagnostics } from '../../../src/core/projection/skillDiagnostics';
export { isLinkBuff } from '../../../src/core/projection/timelineReceipts';
export { CombatReceiptCollector } from '../../../src/core/combat/receipt/combatReceipt';
export {
  buffDamageSignature,
  createBuffReceiptProjection,
  projectBuffAttributes,
  projectBuffDamageEffect,
} from '../../../src/core/combat/receipt/buffReceiptProjection';
export { deriveHitId } from '../../../src/core/combat/timeline/deriveHitId';
export { projectCombatResources } from '../../../src/core/combat/resources/combatResourceProjection';
