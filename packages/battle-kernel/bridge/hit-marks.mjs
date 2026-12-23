import { tag } from './schema.mjs';

// 编辑器持久化的是创建链。只把有用户标记的路径及其前缀编为编号，
// 不要求 Wasm 保存或解析 JSON，也不依赖当场分配的实体流水号。
export function compileHitMarks(b, battle) {
  const nodes = [],
    known = new Map();
  function owner(id) {
    if (id.startsWith('[[')) return { kind: 'Instance', path: chain(id) };
    if (id === 'god-entity') return { kind: 'God' };
    const actor = b.meta.actorIds.indexOf(id);
    if (actor >= 0) return { kind: 'Operator', slot: actor + 1 };
    const enemy = b.meta.enemies.indexOf(id);
    return enemy >= 0 ? { kind: 'Enemy', index: enemy } : { kind: 'Unavailable' };
  }
  function chain(encoded) {
    const steps = JSON.parse(encoded);
    let parent = 0;
    for (const [i, [kind, left, right, occurrence = 0]] of steps.entries()) {
      const prefix = JSON.stringify(steps.slice(0, i + 1));
      if (known.has(prefix)) {
        parent = known.get(prefix);
        continue;
      }
      const root = i === 0,
        hit = kind === 'hit';
      const subject = kind === 'battle' ? 'god-entity' : hit || root ? left : right;
      const key = root ? (kind === 'action' ? right : undefined) : hit ? undefined : left;
      const node = {
        parent,
        step: tag('MarkStep', kind),
        key: key === undefined ? 0 : b.key(key),
        owner: owner(subject),
        target: hit ? owner(right) : undefined,
        occurrence,
      };
      parent = nodes.push(node);
      known.set(prefix, parent);
    }
    return parent;
  }
  for (const [key, value] of Object.entries(battle.hitCriticalOverrides ?? {}))
    nodes[chain(key) - 1].critical = value;
  for (const [key, value] of Object.entries(battle.hitWeaknessBreaks ?? {}))
    nodes[chain(key) - 1].weakness = value === true ? 0 : value.stagger;
  return nodes;
}
