import sharp from 'sharp';

/** Draw just the four card boundaries. No portraits, player data or screenshots are needed. */
export function syntheticTeamCards(width: number) {
  const cards = Array.from({ length: 4 }, (_, i) => {
    const x = Math.round(width / 2) + i * 236;
    return `<rect x="${x}" y="610" width="202" height="26"/>
            <rect x="${x}" y="766" width="202" height="20"/>`;
  });
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="1080">
    <rect width="100%" height="100%" fill="#555"/>
    <g fill="#121212">${cards.join('')}</g>
  </svg>`),
  );
}
