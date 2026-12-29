export type EnemyBuffSample = { kind: 'lastHit' | 'seek' | 'outside'; frame: number } | null;

interface BuffPhase {
  readonly buffId: string;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly startSequence?: number;
  readonly endReason?: string;
  readonly layers: number;
}

function visibleBuffs<T extends BuffPhase>(byId: Map<string, T>, limit: number) {
  const unique = [...byId.values()].sort((a, b) => a.buffId.localeCompare(b.buffId));
  return { buffs: unique.slice(0, limit), overflow: Math.max(0, unique.length - limit) };
}

/** 回看和辅助线读取同一帧的有效状态，到期帧不再显示。 */
export function summarizeActiveEnemyBuffs<T extends BuffPhase>(
  buffs: readonly T[],
  frame: number,
  limit = 8,
) {
  const byId = new Map<string, T>();
  for (const buff of buffs) {
    if (buff.startFrame > frame || buff.endFrame <= frame) continue;
    const previous = byId.get(buff.buffId);
    if (!previous || previous.layers < buff.layers) byId.set(buff.buffId, buff);
  }
  return visibleBuffs(byId, limit);
}

/** 最后命中读数优先使用取样时刻的新阶段；只有没有后继时才保留生命周期末端。
 * 启停、叠层和改值切段不是生命周期末端，不能让旧层数覆盖当前状态。
 * 输入已经按生效成员聚合；本处只选择阶段，不重新推测层数。
 */
export function summarizeLastHitBuffs<T extends BuffPhase>(buffs: readonly T[], frame: number) {
  const byId = new Map<string, T>();
  for (const buff of buffs) {
    if (buff.endFrame <= buff.startFrame || buff.startFrame > frame || buff.endFrame < frame)
      continue;
    if (
      buff.endFrame === frame &&
      (buff.endReason === 'enabledChanged' ||
        buff.endReason === 'stackChanged' ||
        buff.endReason === 'modifierChanged' ||
        buff.endReason === 'reapplied')
    )
      continue;
    const previous = byId.get(buff.buffId);
    const currentIsOpen = buff.endFrame > frame;
    const previousIsOpen = previous !== undefined && previous.endFrame > frame;
    if (
      previous === undefined ||
      (currentIsOpen && !previousIsOpen) ||
      (currentIsOpen === previousIsOpen &&
        (buff.startFrame > previous.startFrame ||
          (buff.startFrame === previous.startFrame &&
            (buff.startSequence ?? -1) > (previous.startSequence ?? -1))))
    )
      byId.set(buff.buffId, buff);
  }
  return visibleBuffs(byId, 8);
}
