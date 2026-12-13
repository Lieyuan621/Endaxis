import { defineActionParser } from './actionParser.ts';
import {
  requireArray,
  requireBoolean,
  requireActionRecord,
  requireExactFields,
  requireInteger,
  requireNonEmptyString,
  requireRecord,
} from './primitives.ts';
import { parseTargetReferenceSource, type TargetReferenceSource } from './target.ts';

export type SwitchModeActionSource = ReturnType<typeof parseSwitchModeActionSource>;

export interface RefrainUltimateEnergyRecoveryActionSource {
  readonly kind: 'refrainUltimateEnergyRecovery';
  readonly target: TargetReferenceSource;
  readonly allowedRecoveryTagIds: readonly number[];
  readonly clearUltimateEnergyOnEnd: boolean;
}

export const parseSwitchModeActionSource = defineActionParser('switchMode', {
  modeId: requireNonEmptyString,
  resetOnEnd: requireBoolean,
  interruptCurrentSkillWhenStart: ['interruptCurSkillWhenStart', requireBoolean],
  interruptCurrentSkillWhenEnd: ['interruptCurSkillWhenEnd', requireBoolean],
});

export function parseRefrainUltimateEnergyRecoveryActionSource(
  value: unknown,
  path: string,
): RefrainUltimateEnergyRecoveryActionSource {
  const action = requireActionRecord(
    value,
    ['targetSettings', 'refrainObtainUspTags', 'clearUspOnEnd'],
    path,
  );
  const tagsPath = `${path}.refrainObtainUspTags`;
  const tags = requireRecord(action.refrainObtainUspTags, tagsPath);
  requireExactFields(tags, new Set(['predefinedTag']), tagsPath);
  return {
    kind: 'refrainUltimateEnergyRecovery',
    target: parseTargetReferenceSource(action.targetSettings, `${path}.targetSettings`),
    allowedRecoveryTagIds: requireArray(tags.predefinedTag, `${tagsPath}.predefinedTag`).map(
      (value, index) => {
        const tagPath = `${tagsPath}.predefinedTag[${index}]`;
        const tag = requireRecord(value, tagPath);
        requireExactFields(tag, new Set(['tagId']), tagPath);
        return requireInteger(tag.tagId, `${tagPath}.tagId`);
      },
    ),
    clearUltimateEnergyOnEnd: requireBoolean(action.clearUspOnEnd, `${path}.clearUspOnEnd`),
  };
}
