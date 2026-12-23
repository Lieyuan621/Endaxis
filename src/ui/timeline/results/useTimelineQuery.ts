import { shallowRef, watchEffect } from 'vue';
import { ElMessage } from 'element-plus';

/** 只接收当前选择的结果。请求在 effect 内处理，避免 Vue 将已捕获的拒绝再次作为 getter 异常上报。 */
export function useTimelineQuery<T>(request: () => T | Promise<T> | undefined) {
  const result = shallowRef<T>();
  watchEffect(onCleanup => {
    const value = request();
    if (!(value instanceof Promise)) {
      result.value = value;
      return;
    }
    let current = true;
    onCleanup(() => {
      current = false;
    });
    result.value = undefined;
    value.then(
      data => {
        if (current) result.value = data;
      },
      error => {
        if (current) ElMessage.error(error instanceof Error ? error.message : String(error));
      },
    );
  });
  return result;
}
