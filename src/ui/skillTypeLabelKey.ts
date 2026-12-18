const names = new Map([
  ['basicAttack', 'attack'],
  ['battleSkill', 'skill'],
  ['comboSkill', 'link'],
  ['finisher', 'execution'],
  ['plungingAttack', 'dive'],
]);

/** 技能库、构筑与资产编辑器共用操作名称。 */
export function skillTypeLabelKey(type: string): string {
  return `skillType.${names.get(type) ?? type}`;
}
