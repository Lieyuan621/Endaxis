// Opaque, lossless WebP. Store alpha separately so a second round trip through
// Canvas cannot quantize the RGB channels of translucent template pixels.
export const referenceSize = 48;
export const frameBytes = referenceSize * referenceSize * 4;
const columns = 16;

export function atlasSize(count: number) {
  const width = referenceSize * columns;
  const height = referenceSize * Math.ceil(count / columns);
  return { width, height: height + height / 3, alphaOffset: width * height };
}

export function packAtlas(frames: readonly Uint8ClampedArray[]) {
  const { width, height, alphaOffset } = atlasSize(frames.length);
  const data = new Uint8Array(width * height * 3);
  frames.forEach((frame, i) => {
    for (let y = 0; y < referenceSize; y++) {
      const row =
        (Math.floor(i / columns) * referenceSize + y) * width + (i % columns) * referenceSize;
      for (let x = 0; x < referenceSize; x++) {
        const p = 4 * (y * referenceSize + x),
          dst = row + x;
        data[dst * 3] = frame[p]!;
        data[dst * 3 + 1] = frame[p + 1]!;
        data[dst * 3 + 2] = frame[p + 2]!;
        data[alphaOffset * 3 + dst] = frame[p + 3]!;
      }
    }
  });
  return { data, width, height };
}

export function unpackAtlas(pixels: Uint8ClampedArray, count: number) {
  const { width, height, alphaOffset } = atlasSize(count);
  if (pixels.length !== width * height * 4) throw new Error('Unexpected template image size');
  const data = new Uint8Array(count * frameBytes);
  for (let i = 0; i < count; i++) {
    for (let y = 0; y < referenceSize; y++) {
      const row =
        (Math.floor(i / columns) * referenceSize + y) * width + (i % columns) * referenceSize;
      for (let x = 0; x < referenceSize; x++) {
        const p = i * frameBytes + 4 * (y * referenceSize + x),
          src = row + x;
        data[p] = pixels[src * 4]!;
        data[p + 1] = pixels[src * 4 + 1]!;
        data[p + 2] = pixels[src * 4 + 2]!;
        data[p + 3] = pixels[(alphaOffset + Math.floor(src / 3)) * 4 + (src % 3)]!;
      }
    }
  }
  return data;
}
