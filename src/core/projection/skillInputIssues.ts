/** 玩家技能输入的诊断回执。递归放置在这些诊断上停止，普通手排仍保留原输入。 */
const inputIssues = [
  ['SkillInputBlockedByDashWindow', 'attackDuringDashWindow'],
  ['SkillInputBlockedByPresentation', 'skillInputDuringPresentation'],
  ['SkillInputBlockedByCommonTag', 'skillCommonTagUnavailable'],
  ['SkillInputBlockedByTypeTag', 'skillTypeTagUnavailable'],
  ['SkillInputResolvedToDifferentSkill', 'skillInputMismatch'],
  ['SkillInputResolutionUnknown', 'skillInputUnknown'],
  ['SkillInputCannotInterruptCurrentSkill', 'skillInterruptUnavailable'],
  ['SkillInputInterruptionUnknown', 'skillInterruptUnknown'],
] as const;
export type SkillInputIssue = (typeof inputIssues)[number][1];
export const skillInputIssues: ReadonlyMap<string, SkillInputIssue> = new Map(inputIssues);
