import { computed, ref, watch, reactive } from 'vue';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import type { HitWeaknessBreak } from '../../../core/project/schema';
import type { EnemyWeaknessBreakOption } from '../../../../packages/game-data-contract/src/enemies';

export interface HitSelectionProps {
  criticalOverrides?: Readonly<Record<string, boolean>>;
  weaknessBreaks?: Readonly<Record<string, HitWeaknessBreak>>;
  weaknessBreakOptions?: (targetId: string) => readonly EnemyWeaknessBreakOption[];
  entries: readonly CombatReceiptEntry[];
  initialSequence?: number;
}

export interface HitDetailEvents {
  (event: 'close'): void;
  (event: 'setCriticalOverride', key: string, value: boolean | undefined): void;
  (event: 'setWeaknessBreak', key: string, value: boolean): void;
  (event: 'setWeaknessBreakStagger', key: string, stagger: number): void;
}

/** 页码指向当前回执组，跨次模拟只依据命中的稳定身份保留选择。 */
export function useHitDetailSelection(props: HitSelectionProps, emit: HitDetailEvents) {
  const damageIndex = ref(0);
  const damageEntries = computed(() =>
    props.entries.filter(entry => entry.event === 'DamageApplied'),
  );
  const selectedEntry = computed(() => damageEntries.value[damageIndex.value]);
  function editableHitKey(permission: 'canCritical' | 'canBreakWeakness'): string | undefined {
    const data = selectedEntry.value?.data;
    return data?.[permission] === true && typeof data.hitIdentity === 'string'
      ? data.hitIdentity
      : undefined;
  }
  const criticalKey = computed(() => editableHitKey('canCritical'));
  const weaknessKey = computed(() => editableHitKey('canBreakWeakness'));
  const weaknessMark = computed(() =>
    weaknessKey.value === undefined ? undefined : props.weaknessBreaks?.[weaknessKey.value],
  );
  const weaknessStagger = computed(() =>
    typeof weaknessMark.value === 'object' ? weaknessMark.value.stagger : 0,
  );
  const enemySkillOptions = computed(() => {
    const target = selectedEntry.value?.targetId;
    if (!weaknessMark.value || !target) return [];
    const options = props.weaknessBreakOptions?.(target) ?? [];
    const prefix = options[0]?.skillId.match(/^eny_\d+_[^_]+_/)?.[0];
    const sharedPrefixLength =
      prefix && options.every(option => option.skillId.startsWith(prefix)) ? prefix.length : 0;
    return options.map(option => ({
      ...option,
      label: `${option.skillId.slice(sharedPrefixLength)} · ${option.stagger}`,
    }));
  });
  const criticalSelection = computed(() => {
    return criticalKey.value === undefined
      ? null
      : (props.criticalOverrides?.[criticalKey.value] ?? null);
  });
  function setCriticalSelection(value: boolean | null) {
    if (criticalKey.value !== undefined)
      emit('setCriticalOverride', criticalKey.value, value ?? undefined);
  }
  function setWeaknessSelection(value: boolean) {
    if (weaknessKey.value !== undefined) emit('setWeaknessBreak', weaknessKey.value, value);
  }
  function setWeaknessStagger(value: number | null | undefined) {
    const stagger = value ?? 0;
    if (
      weaknessKey.value !== undefined &&
      weaknessMark.value &&
      Number.isFinite(stagger) &&
      stagger >= 0 &&
      stagger !== weaknessStagger.value
    )
      emit('setWeaknessBreakStagger', weaknessKey.value, stagger);
  }
  const expanded = reactive({
    attack: new Set<string | number>(),
    critical: new Set<string | number>(),
    multiplier: new Set<string | number>(),
  });
  function toggle(group: keyof typeof expanded, key: string | number) {
    const open = expanded[group];
    if (open.has(key)) open.delete(key);
    else open.add(key);
  }
  function collapse() {
    for (const group of Object.values(expanded)) group.clear();
  }
  // 回执序号只在本次结果内有效。重算后仅保留仍在组内的稳定命中身份。
  watch(
    [damageEntries, () => props.initialSequence],
    ([entries, initial], [previous, oldInitial]) => {
      const initialHit = entries.find(entry => entry.sequence === initial);
      const oldAnchor = previous?.find(entry => entry.sequence === oldInitial)?.data?.hitIdentity;
      const sameAnchor =
        initial === oldInitial ||
        (typeof oldAnchor === 'string' && initialHit?.data?.hitIdentity === oldAnchor);
      const previousKey = sameAnchor ? previous?.[damageIndex.value]?.data?.hitIdentity : undefined;
      const index =
        typeof previousKey === 'string'
          ? entries.findIndex(entry => entry.data?.hitIdentity === previousKey)
          : -1;
      damageIndex.value =
        index >= 0 ? index : Math.max(0, initialHit ? entries.indexOf(initialHit) : 0);
      const identities = new Set(entries.map(entry => entry.data?.hitIdentity));
      for (const group of Object.values(expanded)) {
        for (const key of group) {
          if (typeof key !== 'string' || !identities.has(key)) group.delete(key);
        }
      }
    },
    { immediate: true },
  );
  function onClose() {
    damageIndex.value = 0;
    collapse();
    emit('close');
  }
  return {
    damageEntries,
    damageIndex,
    selectedEntry,
    criticalKey,
    weaknessKey,
    weaknessMark,
    weaknessStagger,
    enemySkillOptions,
    criticalSelection,
    setCriticalSelection,
    setWeaknessSelection,
    setWeaknessStagger,
    expanded,
    toggle,
    onClose,
  };
}
