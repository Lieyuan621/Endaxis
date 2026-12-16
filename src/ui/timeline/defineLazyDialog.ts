import { defineAsyncComponent, type Component } from 'vue';
import TimelineAsyncDialogLoading from './components/TimelineAsyncDialogLoading.vue';

export function defineLazyDialog<T extends Component>(load: () => Promise<{ default: T }>) {
  return defineAsyncComponent<T>({
    loader: load,
    loadingComponent: TimelineAsyncDialogLoading,
    delay: 150,
  });
}
