import type { ImageRef } from '../../../packages/game-data-contract/src/primitives.ts';

/** 导出、清理和目录校验的共同范围。 */
export const GAME_IMAGE_DIRECTORIES = [
  'icons',
  'operators',
  'weapons',
  'equipment',
  'consumables',
  'enemies',
  'contingency_contract',
] as const;

const gameImagePath = new RegExp(
  '^/(?:' + GAME_IMAGE_DIRECTORIES.join('|') + ')/[a-zA-Z0-9_ /-]+\\.webp$',
);

/** 从发布清单中的真实路径建立图片身份。同一个 ID 不足以反推出空格或下划线。 */
export function imageRefFromPath(path: string): ImageRef {
  if (!gameImagePath.test(path)) throw new Error('Unsupported game image path: ' + path);
  return 'endaxis:' + path.slice(1, -5).replaceAll(' ', '_');
}

export function indexGameImages(paths: readonly string[]): ReadonlyMap<ImageRef, string> {
  const images = new Map<ImageRef, string>();
  for (const path of paths) {
    const ref = imageRefFromPath(path);
    if (images.has(ref)) throw new Error('Duplicate image ID: ' + ref);
    images.set(ref, path);
  }
  return images;
}
