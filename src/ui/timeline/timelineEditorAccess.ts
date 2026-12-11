import { computed, inject, provide, type ComputedRef, type InjectionKey } from 'vue';

export interface TimelineEditorAccess {
  projectReadOnly: ComputedRef<boolean>;
  scenarioReadOnly: ComputedRef<boolean>;
}

const accessKey: InjectionKey<TimelineEditorAccess> = Symbol('timelineEditorAccess');
const editable = computed(() => false);
const defaultAccess: TimelineEditorAccess = {
  projectReadOnly: editable,
  scenarioReadOnly: editable,
};

export function provideTimelineEditorAccess(access: TimelineEditorAccess): void {
  provide(accessKey, access);
}

export function useTimelineEditorAccess(): TimelineEditorAccess {
  return inject(accessKey, defaultAccess);
}
