import { describe, expect, it } from 'vitest';
import { lightTrackColors } from '../../gameColors';
import { skillTypeColor } from '../results/timelineBlockDisplay';

function luminance(hex: string) {
  const channel = (i: number) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

describe('light timeline colors', () => {
  it.each([
    skillTypeColor('comboSkill'),
    skillTypeColor('battleSkill'),
    skillTypeColor('basicAttack'),
    '#e0e0e0',
    '#ff6fae',
    '#5ec5e5',
    '#0f0',
    '#101020',
  ])('keeps the edge and duration text legible on a light track for %s', color => {
    const { edge, ink, fill, attackFill } = lightTrackColors(color);
    const surface = luminance('#fafaf8') + 0.05;
    expect(surface / (luminance(edge) + 0.05)).toBeGreaterThanOrEqual(3);
    expect(surface / (luminance(ink) + 0.05)).toBeGreaterThanOrEqual(4.5);
    // 上下内沿以外是均匀底色，按实际文字区域检查对比度。
    for (const base of [fill, attackFill]) {
      expect((luminance(base) + 0.05) / (luminance('#282a2d') + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('tints custom colors without replacing their hue or darkening an already dark edge', () => {
    expect(lightTrackColors('#000080')).toMatchObject({
      fill: '#b8b8db',
      attackFill: '#d6d6eb',
      edge: '#000080',
    });
    expect(lightTrackColors('#800000').fill).toBe('#dbb8b8');
  });
});
