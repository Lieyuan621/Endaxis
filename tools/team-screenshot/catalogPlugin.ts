import { join } from 'node:path';
import { runnerImport, type Plugin } from 'vite';
import { packAtlas, referenceSize } from '../../src/ui/timeline/screenshot/artworkAtlas';

const id = 'virtual:team-screenshot-catalog';
const devPath = '/__team-screenshot/artwork.webp';

// WebP decoding premultiplies the channels before Canvas reads them back.
// Use the same single-precision conversion and Uint8ClampedArray rounding once.
const canvasChannel = new Uint8ClampedArray(256 * 256);
const f = Math.fround;
for (let a = 1; a <= 255; a++) {
  const inverse = f(1 / f(a * f(1 / 255)));
  for (let v = 0; v <= 255; v++) {
    const premultiplied = Math.floor((v * a) / 255);
    canvasChannel[(a << 8) + v] = f(f(inverse * f(premultiplied * f(1 / 255))) * 255);
  }
}

// Same nearest-neighbour 192 × 192 grid and alpha-weighted 4 × 4 averages as
// the browser matcher. Avoid lossy re-encoding and platform-specific minification.
export function sampleArtwork(pixels: Uint8Array, width: number, height: number) {
  const size = referenceSize;
  const samples = 4;
  const result = new Uint8ClampedArray(size * size * 4);
  // At an exact texel boundary Canvas picks the lower coordinate. One third
  // of samples hit such a boundary on a 128px icon enlarged to 192px.
  const coord = (i: number, length: number) =>
    Math.ceil(((i + 0.5) * length) / (size * samples)) - 1;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let r = 0,
        g = 0,
        b = 0,
        alpha = 0;
      for (let dy = 0; dy < samples; dy++) {
        const sy = coord(y * samples + dy, height);
        for (let dx = 0; dx < samples; dx++) {
          const p = (sy * width + coord(x * samples + dx, width)) * 4;
          const a = pixels[p + 3]!;
          r += canvasChannel[(a << 8) + pixels[p]!]! * a;
          g += canvasChannel[(a << 8) + pixels[p + 1]!]! * a;
          b += canvasChannel[(a << 8) + pixels[p + 2]!]! * a;
          alpha += a;
        }
      }
      if (!alpha) continue;
      const offset = 4 * (y * size + x);
      result[offset] = r / alpha;
      result[offset + 1] = g / alpha;
      result[offset + 2] = b / alpha;
      result[offset + 3] = alpha / (samples * samples);
    }
  return result;
}

export function teamScreenshotCatalog(): Plugin {
  let root: string;
  let dev = false;
  let packed: Buffer | undefined;
  return {
    name: 'endaxis-team-screenshot',
    configResolved(config) {
      root = config.root;
      dev = config.command === 'serve';
    },
    configureServer(server) {
      server.middlewares.use(devPath, (_req, res, next) => {
        if (!packed) return next();
        res.setHeader('Content-Type', 'image/webp');
        res.setHeader('Cache-Control', 'no-store');
        res.end(packed);
      });
    },
    resolveId(source) {
      if (source === id) return '\0' + id;
    },
    async load(source) {
      if (source !== '\0' + id) return;
      const entry = join(root, 'tools/team-screenshot/entries.ts');
      const [
        { default: sharp },
        {
          module: { entries, images },
          dependencies,
        },
      ] = await Promise.all([
        import('sharp'),
        runnerImport<typeof import('./entries')>(entry, { root, configFile: false }),
      ]);
      this.addWatchFile(entry);
      for (const file of dependencies) this.addWatchFile(file);
      const keys: string[][] = [];
      const groups = new Map<string, string[]>();
      const frames: Uint8ClampedArray[] = [];
      for (const { ref: key, path: asset } of images) {
        const path = join(root, 'public', asset);
        this.addWatchFile(path);
        const { data, info } = await sharp(path)
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const frame = sampleArtwork(data, info.width, info.height);
        // Identical artwork can have distinct item IDs. Score once and retain
        // every ID for the reviewer's choice.
        const pixels = Buffer.from(frame.buffer).toString('base64');
        const existing = groups.get(pixels);
        if (existing) existing.push(key);
        else {
          const names = [key];
          groups.set(pixels, names);
          keys.push(names);
          frames.push(frame);
        }
      }
      const atlas = packAtlas(frames);
      const bytes = await sharp(atlas.data, {
        raw: { width: atlas.width, height: atlas.height, channels: 3 },
      })
        .webp({ lossless: true, effort: 5 })
        .toBuffer();
      let url: string;
      if (dev) {
        packed = bytes;
        url = JSON.stringify(devPath);
      } else {
        const ref = this.emitFile({ type: 'asset', name: 'team-artwork.webp', source: bytes });
        url = 'import.meta.ROLLUP_FILE_URL_' + ref;
      }
      return (
        'export const entries=' +
        JSON.stringify(entries) +
        ';export const keys=' +
        JSON.stringify(keys) +
        ';export const artworkUrl=' +
        url +
        ';'
      );
    },
  };
}
