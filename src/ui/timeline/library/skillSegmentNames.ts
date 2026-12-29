// 按技能定义的 key 绑定招式名。null 表示首段沿用技能组名，未登记的分段保留段号。
const segmentNameKeys = new Map<string, string | null>([
  ['chr_0031_mifu_normalskill_1', 'skillSegmentNames.cloudtrapper'],
  ['chr_0031_mifu_normalskill_2', 'skillSegmentNames.trailAndMangle'],
  ['chr_0031_mifu_normalskill_3', 'skillSegmentNames.worldSplitter'],
  ['chr_0032_lizhiyan_ultimate_skill', 'effects.name.gloompurgerArray'],
  ['chr_0032_lizhiyan_ultimate_skill2', 'effects.name.gloompurgeArcana'],
  ['chr_0036_jsspsi_normal_skill', null],
  ['chr_0036_jsspsi_normal_skill_1', 'skillSegmentNames.initialStroke'],
  ['chr_0036_jsspsi_normal_skill_2', 'skillSegmentNames.finalStroke'],
  ['chr_0037_minghe_normalskill_1', null],
  ['chr_0037_minghe_normalskill_2', 'skillSegmentNames.boltRush'],
  ['chr_0038_purrche_normal_skill', null],
  ['chr_0038_purrche_normal_skill_counter', 'skillSegmentNames.leaveMyFriendsAlone'],
  ['chr_0039_mimino_normal_skill', 'skillSegmentNames.zoneMarking'],
  ['chr_0039_mimino_normal_skillcombo', 'effects.name.zonePurging'],
]);

export function skillSegmentName(
  skillKey: string,
  t: (key: string) => string,
  getGroupName?: () => string,
): string | undefined {
  const key = segmentNameKeys.get(skillKey);
  if (key === null) return getGroupName?.();
  if (key === undefined) return undefined;
  const name = t(key);
  return name && name !== key ? name : undefined;
}
