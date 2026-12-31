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

// 变种按具体招式取名，不能把所有替换战技都叫作「追猎」。放置和委托执行共用同一个名字。
const variantNameKeys = new Map([
  ['chr_0033_camille_normal_skill_2', 'skillSegmentNames.hunterPursuit'],
  ['chr_0033_camille_combo_skill_2', 'skillSegmentNames.hunterPursuit'],
  ['chr_0035_liino_normal_skill_end', 'skillNames.stanceTermination.name'],
]);

function translatedName(key: string | undefined, t: (key: string) => string) {
  if (key === undefined) return undefined;
  const name = t(key);
  return name && name !== key ? name : undefined;
}

export function skillVariantName(skillKey: string, t: (key: string) => string) {
  return translatedName(variantNameKeys.get(skillKey), t);
}

export function skillSegmentName(
  skillKey: string,
  t: (key: string) => string,
  getGroupName?: () => string,
): string | undefined {
  const key = segmentNameKeys.get(skillKey);
  return key === null ? getGroupName?.() : translatedName(key, t);
}
