import { openProject } from '../../../../src/application/openProject';
import { createNodeSimulation } from '../../../../src/application/simulation/nodeSimulation';
import { createEmptyProject } from '../../../../src/core/project/createProject';
import {
  getProjectDefinitionLibrary,
  withProjectDefinitions,
} from '../../../../src/core/project/projectDefinitionLibrary';
import { gameDataRepository } from '../../../../src/data/gameDataRepository';
import { capturePublishedEquipment } from '../../../../src/ui/timeline/results/publishedBuffSource';
import { compositeSkillScenario } from '../operatorSkills';
import { inspectDisplay } from './display';
import { projectEvents } from './events';
import { catalog } from './catalog';
import type { Replay, UpdateRuntime } from '../../scripts/updateAudit/contract';

/** 以旧版技能卡片建立输入，避免两侧自行排轴后把输入变化误判为结算变化。 */
function skillProject(slug: string) {
  const op = gameDataRepository.getOperator(slug);
  const teammate = gameDataRepository.getOperator('perlica');
  if (!op || !teammate) throw new Error(`无法构造技能库组合 ${slug}`);
  const scenario = compositeSkillScenario(op, teammate, 0, 3600);
  if (scenario.level.kind !== 'singleEnemy') throw new Error('技能库组合应从单敌人方案构造');
  const enemy = scenario.level.enemy;
  const multi = {
    ...scenario,
    id: scenario.id + '/multi',
    name: scenario.name + ' · 双目标',
    level: { kind: 'multiEnemies', enemies: [enemy, { ...enemy, id: 'enemy:second' }] },
  };
  return JSON.stringify({
    ...createEmptyProject({ createdWith: 'Endaxis', createdAt: '2000-01-01T00:00:00.000Z' }),
    activeScenarioId: scenario.id,
    scenarios: [scenario, multi],
  });
}

async function replay(input: string) {
  const result = openProject(input, { gameDataRepository });
  if (!result.ok) {
    const problem = result.kind === 'parse-failed' ? result.cause : result;
    throw new Error(
      'issues' in problem
        ? problem.issues.map(i => `${i.path} ${i.message}`).join('；')
        : problem.kind,
    );
  }
  const project = result.project;
  const repository = withProjectDefinitions(
    gameDataRepository,
    getProjectDefinitionLibrary(project),
  );
  const equipment = capturePublishedEquipment(repository);
  const service = createNodeSimulation(repository);
  const results: Replay[] = [];
  for (const scenario of project.scenarios) {
    const row: Replay = { id: scenario.id, name: scenario.name, events: [], issues: [] };
    results.push(row);
    try {
      const run = await service.simulate(
        scenario,
        scenario.battle.simulationRange?.endFrame ?? scenario.battle.durationFrames,
      );
      const layout = inspectDisplay({ scenario, run }, repository, equipment);
      row.issues.push(...layout.missingIcons.map(icon => `缺失图标 ${icon}`));
      row.events = projectEvents(run.receiptHistory.toArray(), layout, row.issues);
    } catch (error) {
      row.failure = error instanceof Error ? error.message : String(error);
    } finally {
      service.clearCache();
    }
  }
  return results;
}

export const runtime = { catalog, skillProject, replay } satisfies UpdateRuntime;
