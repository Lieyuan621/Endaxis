/** Rectangles are in the reference card's coordinate system, relative to its left edge. */
export type Rect = readonly [x: number, y: number, width: number, height: number];
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}
export interface Card {
  left: number;
  scale: number;
  top: number;
}
export const slots = ['armor', 'gloves', 'accessory1', 'accessory2'] as const;
export type Slot = (typeof slots)[number];
export const gearOrigin = (slot: Slot) => ({
  x: slot.startsWith('accessory') ? 129 : 14,
  y: slot === 'gloves' || slot === 'accessory2' ? 1092 : 994,
});
export const operatorLevelRect: Rect = [15, 692, 104, 65];
export const weaponLevelRect: Rect = [-17, 900, 52, 34];
export const weaponStar: Rect = [-22, 802, 56, 55];
export const operatorStar: Rect = [168, 95, 72, 72];
export const traitRect = (index: number): Rect => [215, 809 + index * 45.5, 29, 33];

export function pixel(image: Pixels, x: number, y: number) {
  return (
    4 *
    (Math.min(image.height - 1, Math.max(0, Math.round(y))) * image.width +
      Math.min(image.width - 1, Math.max(0, Math.round(x))))
  );
}
export function rgbAt(image: Pixels, offset: number): [number, number, number] {
  return [image.data[offset]!, image.data[offset + 1]!, image.data[offset + 2]!];
}
export function absolute(card: Card, [x, y, w, h]: Rect): Rect {
  return [card.left + x * card.scale, card.top + y * card.scale, w * card.scale, h * card.scale];
}

interface Span {
  x: number;
  width: number;
}

// 卡片坐标系中的单卡宽度、首尾卡片的中心间距和武器面板上沿。
const cardWidth = 251;
const teamSpan = 880;
const weaponTop = 790;

// 一段至少长 min 个像素，必然包含一个间距为 min 的探测点。命中后才向两侧找边，
// 保留原始像素边界，避免在高分辨率截图上逐像素扫描整行。
function rowSpans(
  width: number,
  y: number,
  first: number,
  min: number,
  max: number,
  matches: (offset: number) => boolean,
): Span[] {
  const spans: Span[] = [];
  const row = y * width;
  for (let x = first + min - 1; x < width; x += min) {
    if (!matches(4 * (row + x))) continue;
    let start = x;
    while (start > first && matches(4 * (row + start - 1))) start--;
    x++;
    while (x < width && matches(4 * (row + x))) x++;
    if (x - start >= min && x - start < max) spans.push({ x: start, width: x - start });
  }
  return spans;
}

function darkPixel(data: Pixels['data'], p: number, tolerance: number) {
  return (
    Math.abs(data[p]! - 18) <= tolerance &&
    Math.abs(data[p + 1]! - 18) <= tolerance &&
    Math.abs(data[p + 2]! - 18) <= tolerance
  );
}

function brightness(data: Pixels['data'], p: number) {
  return (data[p]! + data[p + 1]! + data[p + 2]!) / 3;
}

// 武器等级下的短线宽约 66，中心在 (19, 941)。用全部四个中心拟合等距排列，
// 减小单个边缘的取整误差。亮度只用于找线，不依赖武器颜色。
function fitWeaponBars(
  image: Pixels,
  bars: Span[],
  y: number,
  bright: (p: number) => boolean,
): Card[] | undefined {
  const { width, height } = image;
  const centres = bars.map(s => s.x + s.width / 2);
  const pitch = (3 * (centres[3]! - centres[0]!) + centres[2]! - centres[1]!) / 10;
  const scale = (3 * pitch) / teamSpan;
  if (cardWidth * scale <= height * 0.14 || cardWidth * scale >= height * 0.24) return;
  const centre = centres.reduce((sum, x) => sum + x, 0) / 4;
  const left = centre - 1.5 * pitch - 19 * scale;
  if (left < 0 || left + 3 * pitch + cardWidth * scale > width) return;
  const maxHeight = Math.ceil(10 * scale);
  let sumY = 0;
  for (const [j, x] of centres.entries()) {
    if (
      Math.abs(bars[j]!.width / scale - 66) > 16 ||
      Math.abs(x - centre - (j - 1.5) * pitch) > Math.max(2, 4 * scale)
    )
      return;
    let start = y,
      end = y + 1;
    while (start > y - maxHeight && bright(pixel(image, x, start - 1))) start--;
    while (end <= y + maxHeight && bright(pixel(image, x, end))) end++;
    if (end - start > maxHeight) return;
    sumY += (start + end) / 2;
  }
  const top = sumY / 4 - 941 * scale;
  if (top + 83 * scale < 0 || top + 1157 * scale > height) return;
  const cards = centres.map((_, j) => ({ left: left + pitch * j, top, scale }));
  if (cards.every(card => hasCardBorders(image, card))) return cards;
}

// 亮条只提供候选。四张卡片都须有上下两段黑边、下方外侧的反差和中间武器面板的亮边。
function hasCardBorders(image: Pixels, { left, top, scale }: Card) {
  const at = (x: number, y: number) => pixel(image, left + x * scale, top + y * scale);
  const strip = (y: number) => {
    let dark = 0;
    for (let i = 1; i < 16; i++) if (darkPixel(image.data, at((cardWidth * i) / 16, y), 12)) dark++;
    return dark >= 12;
  };
  if (!strip(775) || !(strip(965) || strip(960) || strip(970))) return false;
  if (darkPixel(image.data, at(-21, 965), 6) && darkPixel(image.data, at(cardWidth + 21, 965), 6))
    return false;
  for (let y = weaponTop - 3; y <= weaponTop + 5; y++)
    if (brightness(image.data, at(19, y)) > 40) return true;
  return false;
}

/** The black strips below the portraits and weapons span exactly one card width.
 * Find both across all four cards, so incidental dark regions don't qualify. */
export function locateCards(image: Pixels): Card[] {
  const { width, height, data } = image;
  if (width < height || height < 450) return [];
  const darkAt = (x: number, y: number, tolerance: number) =>
    darkPixel(data, pixel(image, x, y), tolerance);
  // JPEG ringing can fragment an otherwise intact lower strip. Require dark
  // interiors AND a contrasting outer edge on each of the four cards.
  const compressedStrip = (x: number, w: number, y: number) => {
    if (darkAt(x - w * 0.04, y, 7) && darkAt(x + w * 1.04, y, 7)) return false;
    let matches = 0;
    for (let i = 1; i < 40; i++) if (darkAt(x + (w * i) / 40, y, 8)) matches++;
    return matches >= 37;
  };
  let fallback: Card[] | undefined;
  const dark = (p: number) => darkPixel(data, p, 4);
  const first = Math.floor(width * 0.37);
  const min = Math.floor(height * 0.14) + 1;
  const runs = (y: number) => rowSpans(width, y, first, min, height * 0.24, dark);
  for (
    let y = Math.round(height * 0.4);
    y < height * 0.72;
    y += Math.max(1, Math.round(height / 600))
  ) {
    const spans = runs(y);
    for (let i = 0; i + 3 < spans.length; i++) {
      const four = spans.slice(i, i + 4);
      // HUD safe-area margins vary on wide displays. Fit the four card centres
      // instead of assuming the last card is close to the edge of the image.
      const centres = four.map(s => s.x + s.width / 2);
      const pitch = (centres[3]! - centres[0]!) / 3;
      const scale = pitch / (teamSpan / 3);
      if (
        four.some(
          (s, j) =>
            Math.abs(centres[j]! - centres[0]! - pitch * j) > 5 * scale ||
            Math.abs(s.width / scale - cardWidth) > 13,
        )
      )
        continue;
      // The lower edge of the portrait strip meets the projecting weapon panel at y=790.
      const seam = (left: number) => {
        const x = left + 8 * scale;
        for (let v = y + 1; v < y + 52 * scale; v++) {
          const p = pixel(image, x, v);
          if (Math.abs(data[p]! - 18) > 10 || Math.abs(data[p + 1]! - 18) > 10) return v;
        }
        return NaN;
      };
      const edges = four
        .map(s => seam(s.x))
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      if (edges.length < 3) continue;
      const medianEdge = edges[Math.floor(edges.length / 2)]!;
      if (edges.filter(edge => Math.abs(edge - medianEdge) <= 4 * scale).length < 3) continue;
      const top = medianEdge - weaponTop * scale;
      if (top + 83 * scale < 0 || top + 1157 * scale > height) continue;
      const row = Math.round(top + 965 * scale);
      const lower = runs(row);
      const exact = four.every(s =>
        lower.some(
          r => Math.abs(r.x - s.x) < 6 * scale && Math.abs(s.width - r.width) < 10 * scale,
        ),
      );
      const result = () =>
        centres.map(center => ({ left: center - (cardWidth * scale) / 2, top, scale }));
      if (exact) return result();
      if (
        !fallback &&
        edges.length === 4 &&
        [0, -2, 2, -4, 4].some(dy => four.every(s => compressedStrip(s.x, s.width, row + dy)))
      )
        fallback = result();
    }
  }
  // JPEG 压缩可能让四张卡的黑边全部断开。按最小卡宽与上下边界估算短线范围，
  // 独立搜索，再逐卡验证黑边。已有候选时，仅检查它是否把武器下沿错当成了上沿。
  const firstRow = Math.floor(height * 0.47);
  const lastRow = fallback
    ? Math.floor(fallback[0]!.top + weaponTop * fallback[0]!.scale)
    : Math.ceil(height * 0.89);
  // 缩小后下划线可能只剩一行灰色像素。先找亮线，找不到再放宽亮度，避免与背景粘连。
  for (const threshold of [90, 85]) {
    const bright = (p: number) => brightness(data, p) > threshold;
    for (let y = firstRow; y <= lastRow; y++) {
      const bars = rowSpans(
        width,
        y,
        Math.floor(width * 0.35),
        Math.ceil(height * 0.026),
        height * 0.07,
        bright,
      );
      for (let i = 0; i + 3 < bars.length; i++) {
        const cards = fitWeaponBars(image, bars.slice(i, i + 4), y, bright);
        if (cards) return cards;
      }
    }
  }
  return fallback ?? [];
}

export type Ring = 'base' | 'full' | 'partial' | 'unknown';
export function readRing(image: Pixels, card: Card, slot: Slot): Ring {
  const { x, y } = gearOrigin(slot);
  let blue = 0,
    gray = 0;
  // JPEG/WebP edges can move the fitted card by a few pixels. Recenter on the
  // dark hole and keep the annulus with the most observed badge pixels.
  for (const dx of [0, -2, 2, -4, 4])
    for (const dy of [0, -2, 2]) {
      const cx = card.left + (x + 20 + dx) * card.scale;
      const cy = card.top + (y + 17 + dy) * card.scale;
      const hole = Math.max(...rgbAt(image, pixel(image, cx, cy)));
      if (hole > 100) continue;
      let foundBlue = 0,
        foundGray = 0;
      for (let i = 0; i < 36; i++) {
        const angle = (2 * Math.PI * i) / 36;
        const radius = 8.3 * card.scale;
        const [r, g, b] = rgbAt(
          image,
          pixel(image, cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)),
        );
        if (b > 110 && g - r > 42 && b - r > 62) foundBlue++;
        else if (
          Math.max(r, g, b) - Math.min(r, g, b) < 24 &&
          r > Math.max(48, hole + 22) &&
          r < 235
        )
          foundGray++;
      }
      if (foundBlue + foundGray > blue + gray) {
        blue = foundBlue;
        gray = foundGray;
      }
    }
  if (blue + gray < 30) return 'unknown';
  if (blue >= 32 && gray <= 1) return 'full';
  if (gray >= 32 && blue <= 1) return 'base';
  if (blue >= 2 && gray >= 2) return 'partial';
  return 'unknown';
}

/** The newest stroke is yellow. Its direction distinguishes the calibrated ranks.
 * A completed star has a pale gold outline around white strokes instead. */
export function readPotential(image: Pixels, card: Card, rect: Rect): number | null {
  const [left, top, w, h] = absolute(card, rect);
  const strokes = [
    [0.35, 0.16],
    [0.18, 0.54],
    [0.47, 0.8],
    [0.71, 0.23],
    [0.76, 0.6],
  ] as const;
  const gaps = [
    [0.15, 0.17],
    [0.22, 0.76],
    [0.87, 0.79],
    [0.81, 0.39],
  ] as const;
  const sample = (x: number, y: number) => rgbAt(image, pixel(image, left + x * w, top + y * h));
  const background = gaps.map(([x, y]) => Math.min(...sample(x, y))).sort((a, b) => a - b);
  const strokeColors = strokes.map(([x, y]) => {
    let brightest: [number, number, number] = [0, 0, 0];
    for (const dx of [-0.035, 0, 0.035])
      for (const dy of [-0.035, 0, 0.035]) {
        const color = sample(x + dx, y + dy);
        if (Math.min(...color) > Math.min(...brightest)) brightest = color;
      }
    return brightest;
  });
  const points: [number, number][] = [];
  let gold = 0;
  for (let y = 1; y < 39; y++)
    for (let x = 1; x < 39; x++) {
      const p = pixel(image, left + (x * w) / 40, top + (y * h) / 40);
      const [r, g, b] = rgbAt(image, p);
      if (r > 195 && g > 155 && Math.min(r, g) - b > 80) points.push([x, y]);
      if (r > 165 && g > 110 && r - b > 42 && g > b + 12) gold++;
    }
  if (points.length >= 18) {
    const mx = points.reduce((s, p) => s + p[0], 0) / points.length;
    const my = points.reduce((s, p) => s + p[1], 0) / points.length;
    let xx = 0,
      yy = 0,
      xy = 0;
    for (const [x, y] of points) {
      xx += (x - mx) ** 2;
      yy += (y - my) ** 2;
      xy += (x - mx) * (y - my);
    }
    const length = Math.hypot(xx - yy, 2 * xy);
    if (length / (xx + yy) > 0.84 && length / points.length > 25) {
      const angle = (Math.atan2(2 * xy, xx - yy) * 90) / Math.PI;
      // A base-rank star has a descending yellow stroke and four unlit grey strokes.
      if (Math.abs(angle - 38) < 10 && mx < 23 && my < 21) {
        const grey = strokeColors.slice(1).filter(color => {
          const low = Math.min(...color),
            high = Math.max(...color);
          return high < 175 && high - low < 28 && low > background[1]! + 18;
        });
        if (grey.length >= 3) return 0;
      }
      for (const [rank, expected] of [
        [1, -36],
        [2, 72],
        [3, 0],
        [4, -72],
      ] as const)
        if (Math.abs(angle - expected) < 10) return rank;
    }
  }
  // Check the five actual white strokes before accepting the full-rank glow.
  if (
    background.filter(value => value < 185).length >= (gold >= 8 ? 2 : 3) &&
    strokeColors.every(color => Math.min(...color) > 223)
  )
    return 5;
  return null;
}
