import { computed, type ComputedRef } from 'vue';

/**
 * 同一名称会被多次命中、状态和技能块引用。每个键只解析一次，语言等依赖变化时重新计算。
 * 枚举名称可在编辑器内复用，实例名称的查询表随发布结果一起替换。
 */
export function createTimelineLabelLookup<T extends string | undefined>(
  resolve: (key: string) => T,
) {
  const labels = new Map<string, ComputedRef<T>>();
  return (key: string) => {
    let label = labels.get(key);
    if (!label) {
      label = computed(() => resolve(key));
      labels.set(key, label);
    }
    return label.value;
  };
}
