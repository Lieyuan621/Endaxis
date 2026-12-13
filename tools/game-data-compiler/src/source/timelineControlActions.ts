import { defineActionParser } from './actionParser.ts';
import { requireNonEmptyString } from './primitives.ts';
import { parseTargetReferenceSource } from './target.ts';

export type InterruptCurrentSkillActionSource = ReturnType<
  typeof parseInterruptCurrentSkillActionSource
>;

export type StoreCurrentSkillExecuteFrameActionSource = ReturnType<
  typeof parseStoreCurrentSkillExecuteFrameActionSource
>;

/** 读取原生动作指定的技能持有者。 */
export const parseInterruptCurrentSkillActionSource = defineActionParser('interruptCurrentSkill', {
  owner: ['skillOwner', parseTargetReferenceSource],
});

export const parseStoreCurrentSkillExecuteFrameActionSource = defineActionParser(
  'storeCurrentSkillExecuteFrame',
  { target: parseTargetReferenceSource, outputKey: ['blackboardKey', requireNonEmptyString] },
);
