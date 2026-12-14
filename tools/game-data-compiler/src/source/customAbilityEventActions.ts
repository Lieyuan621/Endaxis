import { defineActionParser } from './actionParser.ts';
import { readOptionalReferenceKey } from './primitives.ts';
import { parseScalarSource, parseStringScalarSource } from './scalar.ts';
import { parseTargetReferenceSource } from './target.ts';

export type TriggerCustomAbilityEventSource = ReturnType<
  typeof parseTriggerCustomAbilityEventSource
>;

export const parseTriggerCustomAbilityEventSource = defineActionParser(
  'triggerCustomAbilityEvent',
  {
    eventSource: parseTargetReferenceSource,
    targets: parseTargetReferenceSource,
    eventName: (value: unknown, path: string) => parseStringScalarSource(value, path),
    eventParam: parseScalarSource,
  },
);

export type CheckCustomAbilityEventSource = ReturnType<typeof parseCheckCustomAbilityEventSource>;

export const parseCheckCustomAbilityEventSource = defineActionParser('customAbilityEvent', {
  eventName: (value: unknown, path: string) => parseStringScalarSource(value, path),
  savedParamKey: readOptionalReferenceKey,
});
