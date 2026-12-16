export type RosterItem = { slug: string; name: string } & ({ level: number } | { rarity?: number });

/** 同星级保持图鉴顺序，同等级装备按名称排列。 */
export function rankedGroups<T>(
  items: readonly T[],
  rank: (item: T) => number,
  compare?: (a: T, b: T) => number,
) {
  const groups = new Map<number, T[]>();
  for (const item of items) {
    const key = rank(item);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  if (compare) for (const group of groups.values()) group.sort(compare);
  return [...groups].sort(([left], [right]) => right - left);
}

export function byName(a: { name: string }, b: { name: string }) {
  return a.name.localeCompare(b.name);
}

export function getRarityColor(
  rarity: number | undefined,
  usage: 'roster' | 'build' | 'potential' = 'roster',
): string {
  if (rarity === 6) return usage === 'potential' ? '#ff4500' : 'var(--ea-gold)';
  if (rarity === 5) return '#ffc400';
  if (rarity === 4) return '#d8b4fe';
  return usage === 'roster' ? '#a0a0a0' : '#888';
}

/** The repository owns native-character ID order; unlisted/custom entries retain their relative order. */
export function orderByOperatorDirectory<T>(
  items: readonly T[],
  slug: (item: T) => string,
  directory: readonly { slug: string }[],
): T[] {
  const positions = new Map(directory.map((operator, index) => [operator.slug, index]));
  const position = (item: T) => positions.get(slug(item)) ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort((left, right) => position(left) - position(right));
}
