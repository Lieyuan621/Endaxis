import { createApp } from 'vue';
import { createPinia } from 'pinia';
import './design-system/styles/elementPlus';
import './design-system/styles/index.css';
import './ui/timeline/interaction/timelineContextMenu.css';

import App from './App.vue';

import router from './router';
import { i18n } from './i18n';
import { bootstrapAppearance } from './ui/appearance/useAppearance';
import { showBootstrapFailure } from './bootstrapFailure';

async function bootstrap() {
  bootstrapAppearance();
  const app = createApp(App);
  const pinia = createPinia();
  app.use(pinia);
  app.use(router);
  app.use(i18n);
  // 首次导航会准备语言、项目和编辑器。失败时保留启动界面并提供重试。
  await router.isReady();
  app.mount('#app');
  // 启动遮罩由首个编辑器在完整模拟结果就绪后移除，避免露出半成品界面。
}

void bootstrap().catch(showBootstrapFailure);
