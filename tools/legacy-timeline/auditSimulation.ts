import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { withProjectSimulation } from '../withProjectSimulation.ts';

if (process.argv.length !== 3) {
  throw new Error(
    '用法：node --experimental-strip-types tools/legacy-timeline/auditSimulation.ts <project.json>',
  );
}
const content = await readFile(resolve(process.argv[2]!), 'utf8');
await withProjectSimulation(content, async (project, service, server) => {
  const { auditScenarioSimulation } = await server.ssrLoadModule(
    '/tools/legacy-timeline/simulationAudit.ts',
  );
  const scenarios = [];
  for (const scenario of project.scenarios)
    scenarios.push(await auditScenarioSimulation(service, scenario));
  console.log(
    JSON.stringify(
      {
        projectSha256: createHash('sha256').update(content).digest('hex'),
        fps: project.fps,
        metric:
          'All DamageApplied.expectedDamage emitted by each run; no castId or display-range filtering',
        scenarios,
      },
      null,
      2,
    ),
  );
});
