import { absolute, pixel, type Card, type Pixels, type Rect } from './cardPixels';
export interface Glyph {
  shape: string;
  aspect: number;
}
export interface DigitTemplate extends Glyph {
  digit: number;
}
export function glyphs(image: Pixels, rect: Rect, yellow = false): Glyph[] {
  const [left, top, rw, rh] = rect;
  const w = Math.round(rw),
    h = Math.round(rh);
  // 小图的白字笔画常被缩放成灰色。浅灰像素只用来连接白色笔画，不能单独构成数字。
  const small = !yellow && h <= 34;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = pixel(image, left + x, top + y);
      const r = image.data[p]!,
        g = image.data[p + 1]!,
        b = image.data[p + 2]!;
      if (yellow) {
        mask[y * w + x] = Number(r > 160 && g > 155 && Math.min(r, g) - b > 45);
      } else {
        const low = Math.min(r, g, b);
        const spread = Math.max(r, g, b) - low;
        if (low > 232 && spread < 17) mask[y * w + x] = 1;
        else if (small && low > 160 && spread < 32) mask[y * w + x] = 2;
      }
    }
  let discarded = 0,
    accepted = 0;
  const parts: { left: number; glyph: Glyph }[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const queue = [i];
    let bright = Number(mask[i] === 1);
    mask[i] = 0;
    let x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0;
    for (let j = 0; j < queue.length; j++) {
      const n = queue[j]!,
        x = n % w,
        y = Math.floor(n / w);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const k of [x > 0 ? n - 1 : -1, x < w - 1 ? n + 1 : -1, n - w, n + w]) {
        if (mask[k]) {
          if (mask[k] === 1) bright++;
          mask[k] = 0;
          queue.push(k);
        }
      }
    }
    const dw = x1 - x0 + 1,
      dh = y1 - y0 + 1;
    if (
      bright < queue.length / 4 ||
      dh / h < 0.54 ||
      dw / dh < 0.12 ||
      dw / dh > 1.3 ||
      queue.length < dw * dh * 0.15
    ) {
      discarded += bright;
      continue;
    }
    accepted += bright;
    const component = new Uint8Array(w * h);
    for (const k of queue) component[k] = 1;
    let shape = '';
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 12; x++) {
        shape +=
          component[
            (y0 + Math.floor(((y + 0.5) * dh) / 16)) * w + x0 + Math.floor(((x + 0.5) * dw) / 12)
          ];
      }
    parts.push({ left: x0, glyph: { shape, aspect: dw / dh } });
  }
  // 双位等级若只剩一位完整，避免把另一位的断笔当成背景后误填个位数。
  if (!yellow && parts.length === 1 && discarded > accepted / 3) return [];
  return parts.sort((a, b) => a.left - b.left).map(p => p.glyph);
}
export function readNumber(
  image: Pixels,
  card: Card,
  rect: Rect,
  templates: readonly DigitTemplate[],
  yellow = false,
): number | null {
  const shapes = glyphs(image, absolute(card, rect), yellow);
  if (!shapes.length || shapes.length > (yellow ? 1 : 2)) return null;
  let value = 0;
  for (const glyph of shapes) {
    const scores = Array<number>(10).fill(Infinity);
    for (const ref of templates) {
      let mismatches = 0;
      for (let j = 0; j < glyph.shape.length; j++)
        if (glyph.shape[j] !== ref.shape[j]) mismatches++;
      const d =
        mismatches / glyph.shape.length + 0.12 * Math.abs(Math.log(glyph.aspect / ref.aspect));
      scores[ref.digit] = Math.min(scores[ref.digit]!, d);
    }
    const [first, second] = scores
      .map((score, digit) => ({ score, digit }))
      .sort((a, b) => a.score - b.score);
    if (!first || !second || first.score > 0.25 || second.score - first.score < 0.032) return null;
    value = value * 10 + first.digit;
  }
  return value >= 1 && value <= (yellow ? 9 : 90) ? value : null;
}
