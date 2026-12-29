import { referenceSize } from './artworkAtlas';
import { pixel, type Card, type Pixels, type Rect } from './cardPixels';
export type ArtKind = 'operator' | 'weapon' | 'gear';
export interface Artwork {
  slug: string;
  image: Pixels;
}
interface Sample {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
}
export interface ArtMatch {
  selected: string | null;
  candidates: string[];
}
const settings = {
  // 结算卡只显示头像中间的窄条。围绕面部中心搜索，避免把局部放大的一缕头发当成整张脸。
  operator: {
    rect: [15, 235, 224, 398],
    sizes: [480, 550, 630],
    cx: 126,
    cy: 450,
    dx: 24,
    dy: 22,
    steps: 2,
  },
  // 武器和装备按卡片内的图标中心和边长匹配。粗搜只移动中心，
  // 细搜再调整 ±5% 的尺寸，补偿截图缩放与采样取整造成的偏差。
  weapon: {
    rect: [33, 812, 145, 118],
    sizes: [270],
    cx: 101,
    cy: 882,
    dx: 6,
    dy: 6,
    steps: 1,
  },
  gear: {
    rect: [36, -14, 70, 77],
    sizes: [110],
    cx: 72,
    cy: 32,
    dx: 4,
    dy: 4,
    steps: 1,
  },
} as const;

function samples(image: Pixels, card: Card, [x, y, w, h]: Rect): Sample[] {
  const result: Sample[] = [];
  for (let row = 0; row < 10; row++)
    for (let col = 0; col < 8; col++) {
      const sx = x + (w * (col + 0.5)) / 8,
        sy = y + (h * (row + 0.5)) / 10;
      let r = 0,
        g = 0,
        b = 0;
      for (const ox of [-0.2, 0.2])
        for (const oy of [-0.2, 0.2]) {
          const p = pixel(
            image,
            card.left + (sx + (ox * w) / 8) * card.scale,
            card.top + (sy + (oy * h) / 10) * card.scale,
          );
          r += image.data[p]!;
          g += image.data[p + 1]!;
          b += image.data[p + 2]!;
        }
      result.push({ x: sx, y: sy, r: r / 4, g: g / 4, b: b / 4 });
    }
  return result;
}

// 空卡、遮挡和纯色渐变也可能接近某个头像的底色。要求同一行内有足够的局部反差。
function hasPortraitDetail(points: Sample[]) {
  let edges = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    if (b.x > a.x && Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) > 3 * 16)
      edges++;
  }
  return edges >= points.length / 8;
}

// Coordinates depend on the search grid, never on the screenshot or the icon.
// Calculate them once per transform, preserving the original rounding at edges.
interface Transform {
  x: number;
  y: number;
  size: number;
  mirrored: boolean;
  offsets: Int16Array;
  finer?: Transform[];
}
// One grid per card region. Cache only integer offsets, never sampled colors.
const searchGrids = new Map<string, Transform[]>();
function makeTransform(
  points: Sample[],
  x: number,
  y: number,
  size: number,
  mirrored = false,
): Transform {
  const offsets = new Int16Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const q = points[i]!;
    const u = (q.x - x) / size + 0.5,
      v = (q.y - y) / size + 0.5;
    if (u < 0 || v < 0 || u >= 1 || v >= 1) {
      offsets[i] = -1;
      continue;
    }
    // 立绘和头像可能朝向相反。只翻转采样列，两种朝向共用同一张头像。
    const col = Math.floor(u * referenceSize);
    const row = Math.floor(v * referenceSize);
    offsets[i] = 4 * (row * referenceSize + (mirrored ? referenceSize - 1 - col : col));
  }
  return { x, y, size, offsets, mirrored };
}

function score(points: Sample[], icon: Pixels, offsets: Int16Array, kind: ArtKind, best: number) {
  let error = 0,
    weight = 0;
  const operator = kind === 'operator',
    gear = kind === 'gear';
  const data = icon.data;
  for (let i = 0; i < points.length; i++) {
    const p = offsets[i]!,
      q = points[i]!;
    const a = p < 0 ? 0 : data[p + 3]! / 255;
    if (operator && a < 0.85) {
      error += 66;
      weight++;
    } else {
      const importance = 0.45 + 0.55 * a;
      const r = (p < 0 ? 0 : data[p]! * a) + (gear ? 23 : 32) * (1 - a) - q.r;
      const g = (p < 0 ? 0 : data[p + 1]! * a) + (gear ? 48 : 32) * (1 - a) - q.g;
      const b = (p < 0 ? 0 : data[p + 2]! * a) + (gear ? 57 : 32) * (1 - a) - q.b;
      let distance = Math.abs(r) + Math.abs(g) + Math.abs(b);
      if (operator) {
        // 扣除三个通道共同的明暗偏差后，额外比较发色和服饰的色差。
        const mean = (r + g + b) / 3;
        distance += Math.abs(r - mean) + Math.abs(g - mean) + Math.abs(b - mean);
      }
      error += (importance * distance) / 3;
      weight += importance;
    }
    // Every remaining term costs at least zero and weighs at most one.
    if ((i & 15) === 15 && error > best * (weight + points.length - i)) return Infinity;
  }
  return error / weight;
}
export function rankArtwork(
  image: Pixels,
  card: Card,
  kind: ArtKind,
  refs: readonly Artwork[],
  origin = { x: 0, y: 0 },
) {
  if (!refs.length) return [];
  const { rect, sizes, cx, cy, dx, dy, steps } = settings[kind];
  const points = samples(image, card, [rect[0] + origin.x, rect[1] + origin.y, rect[2], rect[3]]);
  if (kind === 'operator' && !hasPortraitDetail(points)) return [];
  for (const q of points) {
    q.x -= origin.x;
    q.y -= origin.y;
  }
  const key = kind + '/' + origin.x + '/' + origin.y;
  let grid = searchGrids.get(key);
  if (!grid) {
    grid = [];
    for (const size of sizes)
      for (let i = -steps; i <= steps; i++)
        for (let j = -steps; j <= steps; j++) {
          const x = cx + i * dx,
            y = cy + j * dy;
          grid.push(makeTransform(points, x, y, size));
          if (kind === 'operator') grid.push(makeTransform(points, x, y, size, true));
        }
    searchGrids.set(key, grid);
  }
  const scores = new Map<Pixels, number>();
  return refs
    .map(ref => {
      let best = scores.get(ref.image);
      if (best === undefined) {
        let min = Infinity,
          nearest = grid[0]!;
        for (const transform of grid) {
          const s = score(points, ref.image, transform.offsets, kind, min);
          if (s < min) {
            min = s;
            nearest = transform;
          }
        }
        if (!nearest.finer) {
          const { x, y, size: s0, mirrored } = nearest;
          nearest.finer = [];
          for (const size of [s0 * 0.95, s0, s0 * 1.05])
            for (let i = -1; i <= 1; i++)
              for (let j = -1; j <= 1; j++)
                nearest.finer.push(
                  makeTransform(points, x + (i * dx) / 2, y + (j * dy) / 2, size, mirrored),
                );
        }
        for (const transform of nearest.finer)
          min = Math.min(min, score(points, ref.image, transform.offsets, kind, min));
        best = min;
        scores.set(ref.image, best);
      }
      return { slug: ref.slug, score: best };
    })
    .sort((a, b) => a.score - b.score);
}
export function chooseArtwork(ranked: ReturnType<typeof rankArtwork>, kind: ArtKind): ArtMatch {
  const first = ranked[0];
  if (!first) return { selected: null, candidates: [] };
  const gap = kind === 'operator' ? 6 : kind === 'gear' ? 5 : 4;
  const threshold = kind === 'operator' ? 42 : 30;
  const close = ranked.filter(r => r.score <= first.score + gap);
  return {
    selected: first.score < threshold && close.length === 1 ? first.slug : null,
    candidates: (close.length > 1 ? close : ranked.slice(0, 3)).map(r => r.slug),
  };
}
