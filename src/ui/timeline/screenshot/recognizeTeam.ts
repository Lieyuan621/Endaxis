import type { ReviewCatalog } from './reviewCatalog';
import {
  absolute,
  locateCards,
  gearOrigin,
  slots,
  type Slot,
  type Card,
  type Rect,
} from './cardPixels';
import type { CardResult, GearResult, ScanRequest } from './readCards';
import { glyphs, type DigitTemplate } from './digits';
import calibratedDigits from './calibratedDigits.json';
import { atlasSize, frameBytes, unpackAtlas } from './artworkAtlas';
import RecognitionWorker from './recognizeTeam.worker?worker&inline';

export interface CardReading extends Omit<CardResult, 'gears'> {
  gears: Record<Slot, GearResult & { crop: string }>;
  portrait: string;
  weaponCrop: string;
}
function canvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');
  return ctx;
}

function digitTemplates(): DigitTemplate[] {
  const result = [...calibratedDigits];
  const ctx = canvas(64, 64);
  for (const weight of [400, 600])
    for (let digit = 0; digit < 10; digit++) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = '#fff';
      ctx.font = weight + ' 58px Arial, sans-serif';
      ctx.fillText(String(digit), 5, 54);
      for (const glyph of glyphs(ctx.getImageData(0, 0, 64, 64), [0, 0, 64, 64]))
        result.push({ digit, ...glyph });
    }
  return result;
}
async function loadImage(url: string, signal: AbortSignal) {
  const img = new Image();
  const stop = () => img.removeAttribute('src');
  signal.throwIfAborted();
  signal.addEventListener('abort', stop, { once: true });
  try {
    img.src = url;
    await img.decode();
  } finally {
    signal.removeEventListener('abort', stop);
  }
  signal.throwIfAborted();
  return img;
}

let cachedArtwork: { url: string; blob: Blob } | undefined;
let digits: DigitTemplate[] | undefined;

// Only public reference pixels are cached. No input file, crops, team or file
// metadata enter this cache. Browser storage can be unavailable in private mode.
async function loadArtwork(url: string, count: number, signal: AbortSignal) {
  if (cachedArtwork?.url === url) return cachedArtwork.blob;
  let cache: Cache | undefined;
  if (import.meta.env.PROD) {
    try {
      cache = await globalThis.caches?.open('endaxis-team-artwork-v1');
      const stored = await (await cache?.match(url))?.blob();
      if (stored?.size === count * frameBytes) {
        cachedArtwork = { url, blob: stored };
        return stored;
      }
    } catch {
      /* Storage is optional. */
    }
  }
  try {
    const img = await loadImage(url, signal);
    const { width, height } = atlasSize(count);
    if (img.naturalWidth !== width || img.naturalHeight !== height) return;
    const ctx = canvas(width, height);
    ctx.drawImage(img, 0, 0);
    const blob = new Blob([unpackAtlas(ctx.getImageData(0, 0, width, height).data, count)]);
    cachedArtwork = { url, blob };
    if (cache)
      void storeArtwork(cache, url, blob).catch(() => {
        /* Memory cache is sufficient. */
      });
    return blob;
  } catch {
    signal.throwIfAborted();
    return;
  }
}

async function storeArtwork(cache: Cache, url: string, blob: Blob) {
  const previous = await cache.keys();
  await cache.put(url, new Response(blob));
  for (const request of previous)
    if (request.url !== new URL(url, location.href).href) await cache.delete(request);
}

async function runWorker(request: ScanRequest, signal: AbortSignal) {
  const worker = new RecognitionWorker();
  let cancel!: () => void;
  try {
    return await new Promise<CardResult[]>((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      worker.onmessage = ({ data }: MessageEvent<CardResult[] | null>) =>
        data ? resolve(data) : reject();
      worker.onerror = event => {
        event.preventDefault();
        reject();
      };
      worker.onmessageerror = () => reject();
      worker.postMessage(request, [request.image.data.buffer as ArrayBuffer]);
    });
  } finally {
    signal.removeEventListener('abort', cancel);
    worker.terminate();
  }
}

async function scan(request: ScanRequest, ctx: CanvasRenderingContext2D, signal: AbortSignal) {
  signal.throwIfAborted();
  try {
    return await runWorker(request, signal);
  } catch {
    signal.throwIfAborted();
    // A blocked worker must not require a server upload or a different algorithm.
    const { readCards } = await import('./readCards');
    if (!request.image.data.byteLength)
      request.image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    return readCards(request, signal);
  }
}
function crop(ctx: CanvasRenderingContext2D, card: Card, rect: Rect, maxWidth: number) {
  const [x, y, w, h] = absolute(card, rect);
  const scale = Math.min(1, maxWidth / w);
  const out = canvas(Math.round(w * scale), Math.round(h * scale));
  out.drawImage(ctx.canvas, x, y, w, h, 0, 0, out.canvas.width, out.canvas.height);
  return out.canvas.toDataURL('image/png');
}

export async function recognizeTeam(
  file: File,
  data: ReviewCatalog,
  resources: { artworkUrl: string; keys: ScanRequest['keys'] },
  signal: AbortSignal,
): Promise<{ rows: CardReading[]; unavailable: boolean }> {
  const url = URL.createObjectURL(file);
  let ctx: CanvasRenderingContext2D;
  try {
    const img = await loadImage(url, signal);
    const scale = Math.min(1, 1600 / img.naturalHeight, 4096 / img.naturalWidth);
    ctx = canvas(Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale));
    ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height);
  } finally {
    URL.revokeObjectURL(url);
  }
  const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  const cards = locateCards(image);

  if (cards.length !== 4) return { rows: [], unavailable: false };
  const { artworkUrl, keys } = resources;
  const artwork = await loadArtwork(artworkUrl, keys.length, signal);
  const results = await scan(
    {
      image,
      cards,
      templates: (digits ??= digitTemplates()),
      keys,
      artwork,
      refs: data.getArtworkReferences(),
    },
    ctx,
    signal,
  );
  signal.throwIfAborted();
  const rows = results.map((row, index) => {
    const card = cards[index]!;
    const gears = {} as CardReading['gears'];
    for (const slot of slots) {
      const origin = gearOrigin(slot);
      gears[slot] = {
        ...row.gears[slot],
        crop: crop(ctx, card, [origin.x - 2, origin.y - 18, 111, 85], 111),
      };
    }
    return {
      ...row,
      gears,
      portrait: crop(ctx, card, [0, 83, 251, 681], 163),
      weaponCrop: crop(ctx, card, [-25, 788, 276, 163], 250),
    };
  });
  return { rows, unavailable: !artwork };
}
