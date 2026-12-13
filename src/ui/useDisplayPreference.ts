import { ref, watch } from 'vue';
import { readJsonPreference, readPreference, writePreference } from '../data/browserPreferences';

/** 读取时按各面板的约束恢复，首次渲染不把默认值写回浏览器。 */
export function useDisplayPreference<T>(
  key: string,
  normalize: (value: unknown) => T,
  format: 'json' | 'text' = 'json',
) {
  const setting = ref(normalize(format === 'text' ? readPreference(key) : readJsonPreference(key)));
  watch(setting, value => writePreference(key, value), { deep: true, flush: 'post' });
  return setting;
}
