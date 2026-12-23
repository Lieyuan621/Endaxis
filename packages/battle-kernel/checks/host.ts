// 仅供对照检查使用，不参与战斗程序编译或 Worker 构建。
export { fromSimulationWorkerResult } from '../../../src/application/simulation/scenarioSimulationWorkerProtocol';
export { restoreCombatReceiptView } from '../../../src/core/combat/receipt/combatReceiptHistory';
export {
  serializeProjectDocument,
  parseProjectDocument,
} from '../../../src/core/project/serialization';
export { createEmptyProject, createEmptyScenario } from '../../../src/core/project/createProject';
export { createTestTrack } from '../../../src/core/project/fixtures/track';
export { firstScenarioEnemy } from '../../../src/core/project/level';
export { placeSkillGroup } from '../../../src/application/editor/skillGroupPlacement';
export { createProjectGameDataRepository } from '../../../src/data/projectGameDataRepository';
export {
  getProjectDefinitionLibrary,
  withProjectDefinitions,
} from '../../../src/core/project/projectDefinitionLibrary';
export { EditorSimulation } from '../../../src/application/simulation/editorSimulation';
export { compileBattle } from '../bridge/prepare';
export { IndependentBattle } from '../bridge/battle.mjs';
export { Builder, prepareBattle } from '../bridge/plan.mjs';
export { expand, publish } from '../bridge/publish.mjs';
export { BattleSession, visitEvents } from '../bridge/session.mjs';
export { enums } from '../bridge/schema.mjs';
export { elements } from '../bridge/operands.mjs';
export { Unsupported } from '../bridge/errors.mjs';
export {
  mingheThunderScenario,
  kayProjectileScenario,
  laevatainDeathScenario,
} from '../../../src/application/simulation/testSupport/combatCallbackScenarios';
