import { createServer, type ViteDevServer } from 'vite';
import type { ScenarioSimulationService } from '../src/application/simulation/scenarioSimulationService.ts';
import type { EndaxisProjectDocument } from '../src/core/project/schema.ts';
import type { GameDataRepository } from '../src/core/game-data/gameDataRepository.ts';

/** 离线工具在同一个 Vite 模块环境中加载存档、内置数据和项目模板。 */
export async function withProjectSimulation(
  content: string,
  run: (
    project: EndaxisProjectDocument,
    service: ScenarioSimulationService,
    server: ViteDevServer,
  ) => Promise<void>,
): Promise<void> {
  await withSimulationServer(async server => {
    const { project, repository } = await loadSimulationProject(server, content);
    const { createEditorSimulationService } = await server.ssrLoadModule(
      '/src/application/simulation/editorSimulationService.ts',
    );
    const service: ScenarioSimulationService = createEditorSimulationService(repository);
    try {
      await run(project, service, server);
    } finally {
      service.clearCache();
    }
  });
}

export async function withSimulationServer(run: (server: ViteDevServer) => Promise<void>) {
  const server = await createServer({
    configFile: false,
    root: process.cwd(),
    logLevel: 'error',
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

export async function loadSimulationProject(
  server: ViteDevServer,
  content: string,
): Promise<{
  project: EndaxisProjectDocument;
  repository: GameDataRepository;
}> {
  const { parseProjectDocument } = await server.ssrLoadModule('/src/core/project/serialization.ts');
  const parsed = parseProjectDocument(content);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed));
  const project: EndaxisProjectDocument = parsed.value;
  const { createProjectGameDataRepository } = await server.ssrLoadModule(
    '/src/data/projectGameDataRepository.ts',
  );
  const { withProjectDefinitions, getProjectDefinitionLibrary } = await server.ssrLoadModule(
    '/src/core/project/projectDefinitionLibrary.ts',
  );
  const data = await createProjectGameDataRepository(project);
  const repository = withProjectDefinitions(data, getProjectDefinitionLibrary(project));
  return { project, repository };
}
