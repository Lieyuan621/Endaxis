import { expect, it } from 'vitest';
import { createI18n } from 'vue-i18n';
import { listSkillGroupLibraryPlacements } from '../../../application/editor/skillGroupPlacement';
import { getOperatorCombatSkillName } from '../../../data/gameText';
import { arcane } from '../../../data/operators/arcane.generated';
import { mifu } from '../../../data/operators/mifu.generated';
import { mimino } from '../../../data/operators/mimino.generated';
import { minghe } from '../../../data/operators/minghe.generated';
import { purrchena } from '../../../data/operators/purrchena.generated';
import { rossi } from '../../../data/operators/rossi.generated';
import { si } from '../../../data/operators/si.generated';
import en from '../../../i18n/locales/en/common.json';
import zh from '../../../i18n/locales/zh-CN/common.json';
import { skillSegmentName, skillVariantName } from './skillSegmentNames';

const zhText = createI18n({ legacy: false, locale: 'zh', messages: { zh } }).global;
const enText = createI18n({ legacy: false, locale: 'en', messages: { en } }).global;

for (const [operator, type, namesZh, namesEn] of [
  [arcane, 'ultimate', ['破晦阵', '破晦诀明'], ['Gloompurger Array', 'Gloompurge Arcana']],
  [
    mifu,
    'battleSkill',
    ['断云', '追形', '开天'],
    ['Cloudtrapper', 'Trail and Mangle', 'World Splitter'],
  ],
  [
    si,
    'battleSkill',
    ['河山共影', '起墨', '收笔'],
    ['Brushwork Realm', 'Initial Stroke', 'Final Stroke'],
  ],
  [minghe, 'battleSkill', ['镇影', '奔霆'], ['Darkness Cowed', 'Bolt Rush']],
  [
    purrchena,
    'battleSkill',
    ['我没有睡着！', '离我的朋友远点！'],
    ["I'M NOT SLEEPING!", 'LEAVE MY FRIENDS ALONE!'],
  ],
  [mimino, 'battleSkill', ['区域标记', '区域肃清'], ['Zone Marking', 'Zone Purging']],
  [rossi, 'comboSkill', [undefined, undefined], [undefined, undefined]],
] as const) {
  it(`按技能库实际放置顺序显示 ${operator.slug} 的中英文分段名称`, () => {
    const group = operator.skillGroups.find(entry => entry.operationType === type)!;
    const { skills } = listSkillGroupLibraryPlacements(group, operator)[0]!;
    const names = (t: (key: string) => string, locale: string) =>
      skills.map(skill =>
        skillSegmentName(skill.key, t, () =>
          getOperatorCombatSkillName(operator.slug, group.key, locale),
        ),
      );
    expect(names(zhText.t, 'zh-CN')).toEqual(namesZh);
    expect(names(enText.t, 'en')).toEqual(namesEn);
  });
}

it('有独立名称的变种在放置与执行时共用中英文招式名', () => {
  for (const key of ['chr_0033_camille_normal_skill_2', 'chr_0033_camille_combo_skill_2']) {
    expect(skillVariantName(key, zhText.t)).toBe('追猎');
    expect(skillVariantName(key, enText.t)).toBe('Hunter Pursuit');
  }
  expect(skillVariantName('chr_0035_liino_normal_skill_end', zhText.t)).toBe('姿态中止');
  expect(skillVariantName('chr_0035_liino_normal_skill_end', enText.t)).toBe('End Stance');
  expect(skillVariantName('chr_0033_camille_normal_skill', zhText.t)).toBeUndefined();
  expect(skillVariantName('chr_0033_camille_normal_skill_2', key => key)).toBeUndefined();
});

it('未提供组名、未知技能或缺少译文时留给调用方按段号显示', () => {
  expect(skillSegmentName('chr_0036_jsspsi_normal_skill', zhText.t)).toBeUndefined();
  expect(skillSegmentName('custom', zhText.t, () => '自定义')).toBeUndefined();
  expect(skillSegmentName('chr_0032_lizhiyan_ultimate_skill2', key => key)).toBeUndefined();
});
