import { indexGameImages } from '../core/game-data/imageCatalog';
import { imagePaths } from '../imageCatalog.generated';
import { publicAssetUrl } from '../utils/publicAssetUrl';

const paths = indexGameImages(imagePaths);

export function resolveImage(ref: unknown): string | undefined {
  const path = typeof ref === 'string' ? paths.get(ref) : undefined;
  return path && publicAssetUrl(path);
}

/** 图片选择器打开时才需要展示分类和全部 URL。 */
export function imageChoices() {
  return Array.from(paths, ([ref, path]) => ({
    ref,
    category: path.split('/')[1]!,
    path: publicAssetUrl(path),
  }));
}
