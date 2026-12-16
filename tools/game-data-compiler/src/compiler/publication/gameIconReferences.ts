import type { ImageRef } from '../../../../../packages/game-data-contract/src/primitives.ts';
import { GAME_IMAGE_DIRECTORIES } from '../../../../../src/core/game-data/imageCatalog.ts';

/** 当前导出布局；仅生成与资源闭包工具使用，浏览器查询生成目录。 */
function imagePathForExport(ref: ImageRef): string {
  if (!/^endaxis:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(ref))
    throw new Error(`Unknown image resource: ${ref}`);
  let relative = ref.slice('endaxis:'.length);
  relative = relative.replace(
    /^(operators\/[^/]+\/)(battle|combo|ultimate|talent)_(\d+)$/,
    '$1$2 $3',
  );
  return '/' + relative + '.webp';
}

// endaxis: 也用于浏览器存储等非图片标识，只有游戏图片目录下的引用才参与导出。
const imageRefLiteral = new RegExp(
  `['"](endaxis:(?:${GAME_IMAGE_DIRECTORIES.join('|')})/[a-zA-Z0-9_/-]+)['"]`,
  'g',
);

/** 提取 WebP 字面量及干员定义的图标名称；供导出和候选资源校验共用。 */
export function readGameIconReferences(source: string): readonly string[] {
  // JSON 文本中的 <image="..."> 引号会被转义，仍是必须导出的静态引用。
  source = source.replaceAll('\\"', '"');
  const references = new Set<string>();
  const slug =
    /\bassetSlug:\s*['"]([a-z0-9-]+)['"]/.exec(source)?.[1] ??
    /\bslug:\s*['"]([a-z0-9-]+)['"]/.exec(source)?.[1];
  if (slug) {
    // 发布的干员定义省略默认图标，候选校验仍须验证这些隐式依赖。
    const weaponType = /\bweaponType:\s*['"](sword|claym|lance|pistol|funnel)['"]/.exec(
      source,
    )?.[1];
    if (weaponType && /\bskillGroups\s*:/.test(source)) {
      for (const name of ['battle', 'combo', 'ultimate'])
        references.add(`/operators/${slug}/${name} 01.webp`);
      references.add(`/icons/icon_attack_${weaponType}.webp`);
    }
  }
  for (const match of source.matchAll(imageRefLiteral))
    references.add(imagePathForExport(match[1]!));
  for (const directory of GAME_IMAGE_DIRECTORIES) {
    const expression = new RegExp(`(['"])(` + `/${directory}/[^'"]*?\\.webp)\\1`, 'gu');
    for (const match of source.matchAll(expression)) {
      const publicPath = match[2]!;
      if (!publicPath.includes('${')) references.add(publicPath);
    }
  }
  return [...references].sort();
}
