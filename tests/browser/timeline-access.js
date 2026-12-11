import { createApp } from 'vue';
import 'element-plus/dist/index.css';
import '../../src/design-system/styles/index.css';
import TimelineEditor from '../../src/ui/timeline/TimelineEditor.vue';
import { createEmptyProject, createEmptyScenario } from '../../src/core/project/createProject';
import { createProjectGameDataRepository } from '../../src/data/projectGameDataRepository';
import { i18n, setLocale } from '../../src/i18n';

const mode = new URL(location.href).searchParams.get('timelineAccess');
const project = createEmptyProject({ createdWith: 'test', scenarioName: '首个方案' });
project.scenarios.push(createEmptyScenario('second', '第二方案'));
await setLocale('zh-CN', []);
createApp(TimelineEditor, {
  initialProject: project,
  gameDataRepository: await createProjectGameDataRepository(project),
  browserPersistenceEnabled: true,
  readOnly: mode === 'share',
  readOnlyScenarioIds: mode === 'restricted' ? [project.activeScenarioId] : [],
})
  .use(i18n)
  .mount('#app');
