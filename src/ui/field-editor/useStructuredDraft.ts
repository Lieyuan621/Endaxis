import { nextTick, ref } from 'vue';
import { sameStructuredValue } from './structuredValue';

/** 整值草稿只在宿主接受后关闭；取消或重开会使旧的异步确认失效。 */
export function useStructuredDraft<T>(
  props: { readonly value: unknown; readonly editable: boolean },
  emit: { (event: 'change', value: T): void; (event: 'discard'): void },
  field: {
    begin: () => void;
    clear: () => void;
    proposal: () => T;
    rejected?: string;
    equals?: (left: unknown, right: unknown) => boolean;
  },
) {
  const rejected = field.rejected ?? 'rejected';
  const equals = field.equals ?? sameStructuredValue;
  const editing = ref(false);
  const error = ref('');
  const awaitingAcceptance = ref(false);
  const session = ref(0);

  function reset() {
    session.value++;
    editing.value = false;
    field.clear();
    error.value = '';
    awaitingAcceptance.value = false;
  }
  function begin() {
    if (!props.editable || editing.value) return;
    try {
      field.begin();
      session.value++;
      editing.value = true;
      error.value = '';
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
    }
  }
  function discard() {
    reset();
    emit('discard');
  }
  function revise() {
    if (!props.editable || !editing.value || awaitingAcceptance.value) return false;
    // 上次被拒绝的提案可能还留在父级，修改草稿时一并撤回。
    if (error.value === rejected) emit('discard');
    error.value = '';
    return true;
  }
  async function apply() {
    if (!props.editable || !editing.value || awaitingAcceptance.value) return;
    let next: T;
    try {
      next = field.proposal();
      if (equals(props.value, next)) {
        reset();
        return;
      }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
      return;
    }
    const applying = session.value;
    awaitingAcceptance.value = true;
    emit('change', next);
    await nextTick();
    if (!editing.value || applying !== session.value) return;
    if (equals(props.value, next)) reset();
    else {
      awaitingAcceptance.value = false;
      error.value = rejected;
    }
  }
  return { editing, error, awaitingAcceptance, session, reset, begin, discard, revise, apply };
}
