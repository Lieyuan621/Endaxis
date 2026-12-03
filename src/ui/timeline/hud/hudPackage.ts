import type { Zippable } from 'fflate';
import { HUD_TEXT_LIMIT, type HudPlanDraft } from './hudPlan';

// 与 Endaxis.Hud.Core 的读取限制一致。
const MIB = 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * MIB;
const MAX_MANIFEST_BYTES = 2 * MIB;
const MAX_PACKAGE_BYTES = 32 * MIB;
const MAX_IMAGES = 511;
const MAX_ACTIONS = 20_000;

export class HudPackageSizeError extends Error {}
export class HudPackageIdentityError extends Error {}

function validIds(items: readonly { id: string }[]): boolean {
  const ids = new Set(items.map(item => item.id));
  return (
    ids.size === items.length &&
    [...ids].every(id => id.trim() && id.length <= HUD_TEXT_LIMIT && !/[\uD800-\uDFFF]/u.test(id))
  );
}

function imageExtension(bytes: Uint8Array): 'png' | 'webp' | undefined {
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (pngSignature.every((byte, index) => bytes[index] === byte)) return 'png';
  const text = new TextDecoder();
  if (text.decode(bytes.subarray(0, 4)) === 'RIFF' && text.decode(bytes.subarray(8, 12)) === 'WEBP')
    return 'webp';
  return undefined;
}

async function loadLocalImage(url: URL): Promise<Uint8Array<ArrayBuffer> | undefined> {
  try {
    const response = await fetch(url, { mode: 'same-origin', redirect: 'error' });
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES)
      return undefined;
    const blob = await response.blob();
    return blob.size <= MAX_IMAGE_BYTES ? new Uint8Array(await blob.arrayBuffer()) : undefined;
  } catch {
    // 可选图标读取失败时仍可导出，HUD 会显示名称。
    return undefined;
  }
}

export async function createHudPackage(plan: HudPlanDraft, documentUrl: string) {
  if (plan.actions.length > MAX_ACTIONS) throw new HudPackageSizeError();
  if (!validIds(plan.tracks) || !validIds(plan.actions)) throw new HudPackageIdentityError();
  const { zipSync } = await import('fflate');
  const files: Zippable = {};
  const references = new Map<string, string>();
  const base = new URL(documentUrl);
  const sources = new Set(
    [
      ...plan.tracks.map(track => track.avatar),
      ...plan.actions.flatMap(action => [
        action.icon,
        ...(action.statusEffects ?? []).flatMap(effect => [effect.icon, effect.fromIcon]),
      ]),
      ...(plan.resources.enemyBuffs ?? []).map(buff => buff.icon),
    ].filter((source): source is string => Boolean(source)),
  );
  const localSources = new Map<string, string[]>();
  for (const source of sources) {
    try {
      const url = new URL(source, base);
      if (url.origin !== base.origin) continue;
      url.hash = '';
      const aliases = localSources.get(url.href);
      if (aliases) aliases.push(source);
      else localSources.set(url.href, [source]);
    } catch {
      // 不可解析的可选图标使用文字回退。
    }
  }
  let imageBytes = 0;
  let imageCount = 0;
  for (const [url, aliases] of localSources) {
    const bytes = await loadLocalImage(new URL(url));
    const extension = bytes && imageExtension(bytes);
    if (!bytes || !extension) continue;
    imageBytes += bytes.length;
    if (imageCount >= MAX_IMAGES || imageBytes > MAX_PACKAGE_BYTES) throw new HudPackageSizeError();
    const path = `assets/${++imageCount}.${extension}`;
    files[path] = [bytes, { level: 0 }];
    for (const source of aliases) references.set(source, path);
  }

  const manifest = new TextEncoder().encode(
    JSON.stringify({
      ...plan,
      tracks: plan.tracks.map(track => ({ ...track, avatar: references.get(track.avatar ?? '') })),
      actions: plan.actions.map(action => ({
        ...action,
        icon: references.get(action.icon ?? ''),
        statusEffects: action.statusEffects?.map(effect => ({
          ...effect,
          icon: references.get(effect.icon ?? ''),
          fromIcon: references.get(effect.fromIcon ?? ''),
        })),
      })),
      resources: {
        ...plan.resources,
        enemyBuffs: plan.resources.enemyBuffs?.map(buff => ({
          ...buff,
          icon: references.get(buff.icon ?? ''),
        })),
      },
    }),
  );
  if (manifest.length > MAX_MANIFEST_BYTES || manifest.length + imageBytes > MAX_PACKAGE_BYTES)
    throw new HudPackageSizeError();
  files['plan.json'] = [manifest, { level: 3 }];
  const zip = zipSync(files);
  if (zip.length > MAX_PACKAGE_BYTES) throw new HudPackageSizeError();
  return {
    blob: new Blob([zip], { type: 'application/zip' }),
    missingImages: references.size !== sources.size,
  };
}

export function hudPackageFilename(filename: string): string {
  const base = filename.trim().replace(/\.(?:endaxis-hud|json|png|webp)$/i, '');
  return `${base || 'Endaxis_HUD'}.endaxis-hud`;
}
