import type { CombatObjectRef, CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import { CombatReceiptView } from '../combat/receipt/combatReceiptHistory';
import { combatObjectKey } from '../combat/receipt/combatObjectIdentity';
import { runtimeTargetFromEntityId } from '../game-data/logicalAbilityEntity';
import type { AppliedDamageModifier } from '../combat/receipt/combatFacts';

/** 图、明细与贡献共用的直接修正事实；索引对应原回执，不按定义名去重。 */
export interface CombatDirectModifier {
  readonly node: CombatObjectNode;
  readonly modifier: AppliedDamageModifier;
  readonly buff?: CombatObjectNode;
  readonly provider: CombatObjectNode;
}

export type CombatObjectRelation =
  | 'producedBy'
  | 'stackedBy'
  | 'previousState'
  | 'convertedBy'
  | 'runtimeSource'
  | 'ownedBy'
  | 'originCast'
  | 'modifiedBy'
  | 'providedBy'
  | 'buffEvent'
  | 'castEvent'
  | 'appliedBuff'
  | 'changedStacks'
  | 'attemptedStacking'
  | 'consumedBuff'
  | 'absorbedBuff'
  | 'endedBuff'
  | 'eventSource';

const productionRelations: ReadonlySet<CombatObjectRelation> = new Set(['producedBy']);

const buffEventRelations: Readonly<Record<string, CombatObjectRelation>> = {
  BuffApplied: 'appliedBuff',
  BuffStackChanged: 'changedStacks',
  BuffEnhanceAttempted: 'attemptedStacking',
  BuffConsumed: 'consumedBuff',
  BuffAbsorbed: 'absorbedBuff',
  BuffFinished: 'endedBuff',
  BuffReleased: 'endedBuff',
};

/** 仅解释已明确记录目标实例的事实；不按 Buff 定义 ID 或同帧相邻关系猜测。 */
export function eventBuff(entry: CombatReceiptEntry): CombatObjectRef | undefined {
  const id = entry.data?.instanceId;
  return buffEventRelations[entry.event] !== undefined &&
    entry.targetId !== undefined &&
    typeof id === 'number' &&
    Number.isSafeInteger(id) &&
    id > 0
    ? { kind: 'buff', ownerId: entry.targetId, instanceId: id }
    : undefined;
}

/** 查询会话签发的只读句柄，不能跨发布结果复用。 */
export interface CombatObjectNode {
  readonly ref: CombatObjectRef;
  readonly fact?: CombatReceiptEntry;
}

export interface CombatObjectLink {
  readonly relation: CombatObjectRelation;
  readonly target: CombatObjectNode;
  readonly sequence?: number;
}

export type CombatObjectTrace =
  | {
      readonly status: 'found';
      readonly node: CombatObjectNode;
      readonly path: readonly CombatObjectNode[];
    }
  | { readonly status: 'notFound' | 'missing' | 'cycle' | 'limit' };

/** 只有追溯叠层、转化和反向关系时，才需要展开逐次事件。 */
function indexObjectEvents(entries: Iterable<CombatReceiptEntry>) {
  const firstSeen = new Map<string, number>();
  const buffEvents = new Map<string, CombatReceiptEntry[]>();
  const castEvents = new Map<string, CombatReceiptEntry[]>();
  const conversions = new Map<string, CombatReceiptEntry[]>();
  const mention = (key: string, sequence: number) => {
    if ((firstSeen.get(key) ?? Infinity) > sequence) firstSeen.set(key, sequence);
  };
  const record = (
    index: Map<string, CombatReceiptEntry[]>,
    key: string,
    entry: CombatReceiptEntry,
  ) => {
    const events = index.get(key);
    if (events) events.push(entry);
    else index.set(key, [entry]);
  };
  for (const entry of entries) {
    if (entry.producedBy) mention(combatObjectKey(entry.producedBy), entry.sequence);
    if (entry.runtimeSource) mention(combatObjectKey(entry.runtimeSource), entry.sequence);
    const buff = eventBuff(entry);
    if (buff) {
      const key = combatObjectKey(buff);
      mention(key, entry.sequence);
      record(buffEvents, key, entry);
      // 施放回执可能排在事件之后，查询时再核对施放者。
      const castId = entry.data?.castId;
      if (typeof castId === 'string') record(castEvents, castId, entry);
    }
    if (
      entry.event === 'ElementalAttachmentConverted' &&
      entry.targetId !== undefined &&
      typeof entry.data?.outputInstanceId === 'number'
    ) {
      const key = combatObjectKey({
        kind: 'buff',
        ownerId: entry.targetId,
        instanceId: entry.data.outputInstanceId,
      });
      record(conversions, key, entry);
    }
  }
  return { firstSeen, buffEvents, castEvents, conversions };
}

/** 固定结果的可丢弃索引；不读取活动实例或当前编辑草稿，不重新执行战斗。 */
export class CombatObjectOrigins {
  readonly #facts = new Map<string, CombatReceiptEntry>();
  readonly #rows: readonly CombatReceiptEntry[];
  readonly #lookup?: Pick<CombatReceiptView, 'get'>;
  readonly #nodes = new Map<string, CombatObjectNode>();
  readonly #owned = new WeakSet<CombatObjectNode>();
  readonly #casts = new Map<string, { ref: CombatObjectRef; sequence: number }>();
  #history?: ReturnType<typeof indexObjectEvents>;

  constructor(entries: Iterable<CombatReceiptEntry>) {
    // 建立对象关系只需摘要。查询命中或修正节点时，按序号读取该次命中的完整字段。
    if (entries instanceof CombatReceiptView) {
      const rows: CombatReceiptEntry[] = [];
      entries.summary.forEach(entry => rows.push(entry));
      this.#rows = rows;
      this.#lookup = entries;
    } else {
      this.#rows = Array.isArray(entries) && Object.isFrozen(entries) ? entries : [...entries];
    }
    // 连续数组可直接寻址。只为缺少历史视图的稀疏行另建索引。
    const index =
      this.#lookup || this.#rows.every((entry, i) => entry.sequence === i)
        ? undefined
        : new Map<number, CombatReceiptEntry>();
    if (index) this.#lookup = index;
    for (const entry of this.#rows) {
      if (index) {
        if (index.has(entry.sequence)) throw new Error('duplicate receipt sequence');
        index.set(entry.sequence, entry);
      }
      if (
        entry.event === 'SkillStarted' &&
        typeof entry.data?.castId === 'string' &&
        entry.sourceId !== undefined &&
        (this.#casts.get(entry.data.castId)?.sequence ?? Infinity) > entry.sequence
      ) {
        this.#casts.set(entry.data.castId, {
          ref: { kind: 'action', ownerId: entry.sourceId, actionId: entry.data.castId },
          sequence: entry.sequence,
        });
      }
      if (entry.subject !== undefined) {
        const key = combatObjectKey(entry.subject);
        if (this.#facts.has(key)) throw new Error(`duplicate object birth ${key}`);
        this.#facts.set(key, entry);
      }
    }
  }
  #events() {
    return (this.#history ??= indexObjectEvents(this.#rows));
  }

  /** 只有枚举全图时才创建全部句柄。顺序按回执确定，与先前查询顺序无关。 */
  *objects(): IterableIterator<CombatObjectNode> {
    const nodes = new Set<CombatObjectNode>();
    for (const entry of this.#rows) {
      const buff = eventBuff(entry);
      if (buff) {
        nodes.add(this.get(buff));
        nodes.add(this.get({ kind: 'receipt', sequence: entry.sequence }));
      }
      if (entry.subject) nodes.add(this.get(entry.subject));
      if (entry.producedBy) nodes.add(this.get(entry.producedBy));
      if (entry.runtimeSource) nodes.add(this.get(entry.runtimeSource));
      if (entry.event === 'DamageApplied' || entry.event === 'SkillStarted') {
        nodes.add(this.get({ kind: 'receipt', sequence: entry.sequence }));
      }
      const fact = entry.event === 'DamageApplied' ? this.receipt(entry.sequence)! : entry;
      fact.appliedDamageModifiers?.forEach((_, index) =>
        nodes.add(this.get({ kind: 'modifier', sequence: entry.sequence, index })),
      );
    }
    for (const node of this.#nodes.values()) nodes.add(node);
    yield* nodes;
  }

  /** 遍历建索引时的回执，可能只含摘要。具体对象的完整字段通过 receipt 或 get 读取。 */
  receipts(): IterableIterator<CombatReceiptEntry> {
    return this.#rows.values();
  }

  receipt(sequence: number): CombatReceiptEntry | undefined {
    return this.#lookup ? this.#lookup.get(sequence) : this.#rows[sequence];
  }

  get(ref: CombatObjectRef): CombatObjectNode {
    const key = combatObjectKey(ref);
    const known = this.#nodes.get(key);
    if (known !== undefined) return known;
    const fact =
      ref.kind === 'receipt' || ref.kind === 'modifier'
        ? this.receipt(ref.sequence)
        : this.#facts.get(key);
    const node = Object.freeze({
      ref: Object.freeze({ ...ref }),
      ...(fact === undefined ? {} : { fact }),
    });
    this.#nodes.set(key, node);
    this.#owned.add(node);
    return node;
  }

  /** 内部初始化动作也有 action 身份，只有实际技能开始记录才能承接技能命中点。 */
  isSkillCast(node: CombatObjectNode, throughSequence = Infinity): boolean {
    this.#requireOwned(node);
    if (node.ref.kind !== 'action') return false;
    const cast = this.#casts.get(node.ref.actionId);
    return (
      cast !== undefined &&
      cast.sequence <= throughSequence &&
      combatObjectKey(cast.ref) === combatObjectKey(node.ref)
    );
  }

  #requireOwned(node: CombatObjectNode): void {
    if (!this.#owned.has(node)) throw new Error('object belongs to another origin query');
  }

  #entity(id: string | undefined): CombatObjectRef | undefined {
    if (id === undefined || id === 'battle') return undefined;
    return runtimeTargetFromEntityId(id);
  }

  /** 用已有回执寻址实例在某一时点的层数状态，不创建运行时历史镜像。 */
  buffState(buff: CombatObjectNode, throughSequence: number): CombatObjectNode {
    this.#requireOwned(buff);
    if (buff.ref.kind !== 'buff') return buff;
    let initial: CombatReceiptEntry | undefined;
    let change: CombatReceiptEntry | undefined;
    for (const entry of this.#events().buffEvents.get(combatObjectKey(buff.ref)) ?? []) {
      if (entry.sequence > throughSequence) continue;
      if (entry.event === 'BuffApplied' && entry.sequence < (initial?.sequence ?? Infinity))
        initial = entry;
      if (
        entry.event === 'BuffStackChanged' &&
        typeof entry.data?.delta === 'number' &&
        entry.data.delta !== 0 &&
        entry.sequence > (change?.sequence ?? -1)
      )
        change = entry;
    }
    const state = change && change.sequence > (initial?.sequence ?? -1) ? change : initial;
    return state ? this.get({ kind: 'receipt', sequence: state.sequence }) : buff;
  }

  /** 只接受本查询签发的命中对象，确保同序号的兄弟分支不会混用。 */
  directModifiers(hit: CombatObjectNode): readonly CombatDirectModifier[] {
    this.#requireOwned(hit);
    if (hit.ref.kind !== 'receipt' || hit.fact?.event !== 'DamageApplied') return [];
    const { fact } = hit;
    return (fact.appliedDamageModifiers ?? []).map((modifier, index) =>
      this.#directModifier(fact.sequence, index, modifier),
    );
  }

  #directModifier(
    sequence: number,
    index: number,
    modifier: AppliedDamageModifier,
  ): CombatDirectModifier {
    return {
      node: this.get({ kind: 'modifier', sequence, index }),
      modifier,
      ...(modifier.buff === undefined
        ? {}
        : { buff: this.get({ kind: 'buff', ...modifier.buff }) }),
      provider: this.get(
        modifier.sourceActionId === undefined
          ? runtimeTargetFromEntityId(modifier.sourceId)
          : { kind: 'action', ownerId: modifier.sourceId, actionId: modifier.sourceActionId },
      ),
    };
  }

  /** 只沿归属解析直接提供者；不沿产生者、增益或消费关系递归分配。 */
  providerOperator(provider: CombatObjectNode, throughSequence: number): string | undefined {
    this.#requireOwned(provider);
    if (provider.ref.kind === 'operator') return provider.ref.operatorId;
    const result = this.findAncestor(provider, node => node.ref.kind === 'operator', {
      relations: ['ownedBy'],
      throughSequence,
    });
    return result.status === 'found' && result.node.ref.kind === 'operator'
      ? result.node.ref.operatorId
      : undefined;
  }

  /** 边的类别由回执协议解释，不能从任意对象字段递归猜测。 */
  relations(node: CombatObjectNode, throughSequence = Infinity): readonly CombatObjectLink[] {
    this.#requireOwned(node);
    return this.#links(node, throughSequence);
  }

  #links(
    node: CombatObjectNode,
    throughSequence: number,
    accepted?: ReadonlySet<CombatObjectRelation>,
  ): CombatObjectLink[] {
    const links: CombatObjectLink[] = [];
    const fact = node.fact;
    if (fact !== undefined && fact.sequence > throughSequence) return links;
    const add = (
      relation: CombatObjectRelation,
      ref: CombatObjectRef | undefined,
      sequence = fact?.sequence,
    ) => {
      if (ref !== undefined && (!accepted || accepted.has(relation)))
        links.push({ relation, target: this.get(ref), sequence });
    };
    if (node.ref.kind === 'modifier') {
      const modifier = fact?.appliedDamageModifiers?.[node.ref.index];
      if (fact?.event === 'DamageApplied' && modifier !== undefined) {
        const direct = this.#directModifier(node.ref.sequence, node.ref.index, modifier);
        add('providedBy', direct.provider.ref);
        add('producedBy', direct.buff?.ref);
      }
      return links;
    }
    // 时间轴只沿产生关系查询时，无需展开整组修正器、叠层与事件。
    if (accepted?.size === 1 && accepted.has('producedBy')) {
      add('producedBy', fact?.producedBy);
      return links;
    }
    if (fact !== undefined) {
      if (
        fact.event === 'ElementalAttachmentConverted' &&
        fact.targetId !== undefined &&
        typeof fact.data?.consumedInstanceId === 'number'
      ) {
        add('consumedBuff', {
          kind: 'buff',
          ownerId: fact.targetId,
          instanceId: fact.data.consumedInstanceId,
        });
        add('eventSource', this.#entity(fact.sourceId));
      }
      if (node.ref.kind === 'receipt') {
        const buff = eventBuff(fact);
        if (buff !== undefined) {
          if (fact.event === 'BuffStackChanged') {
            const previous = this.buffState(this.get(buff), fact.sequence - 1);
            add('previousState', previous.ref);
          }
          add(buffEventRelations[fact.event]!, buff);
          add('eventSource', fact.producedBy ?? this.#entity(fact.sourceId));
        }
      }
      add('producedBy', fact.producedBy);
      add('runtimeSource', fact.runtimeSource);
      if (typeof fact.data?.castId === 'string') {
        const cast = this.#casts.get(fact.data.castId);
        if (cast !== undefined && cast.sequence <= throughSequence) add('originCast', cast.ref);
      }
      if (node.ref.kind === 'receipt')
        fact.appliedDamageModifiers?.forEach((_, index) =>
          add('modifiedBy', { kind: 'modifier', sequence: fact.sequence, index }),
        );
      if (node.ref.kind === 'abilityEntity' && fact.event === 'AbilityEntitySpawned') {
        add('ownedBy', this.#entity(fact.sourceId));
      }
    }
    if (node.ref.kind === 'buff' || node.ref.kind === 'action')
      add('ownedBy', this.#entity(node.ref.ownerId));
    const events =
      node.ref.kind === 'buff'
        ? this.#events().buffEvents.get(combatObjectKey(node.ref))
        : node.ref.kind === 'action' && this.isSkillCast(node)
          ? this.#events().castEvents.get(node.ref.actionId)
          : undefined;
    if (node.ref.kind === 'buff') {
      const state = this.buffState(node, throughSequence);
      if (state !== node) add('stackedBy', state.ref, state.fact?.sequence);
    }
    for (const { sequence } of events ?? []) {
      if (sequence <= throughSequence)
        add(
          node.ref.kind === 'buff' ? 'buffEvent' : 'castEvent',
          { kind: 'receipt', sequence },
          sequence,
        );
    }
    if (node.ref.kind === 'buff')
      for (const { sequence } of this.#events().conversions.get(combatObjectKey(node.ref)) ?? [])
        if (sequence <= throughSequence)
          add('convertedBy', { kind: 'receipt', sequence }, sequence);
    return links;
  }

  /** 默认只走产生关系；命中按自身回执截断，未来事实不能改变过去的解释。 */
  findAncestor(
    start: CombatObjectNode,
    matches: (node: CombatObjectNode) => boolean,
    options: {
      readonly relations?: readonly CombatObjectRelation[];
      readonly throughSequence?: number;
      readonly maxNodes?: number;
    } = {},
  ): CombatObjectTrace {
    this.#requireOwned(start);
    const accepted = options.relations ? new Set(options.relations) : productionRelations;
    const cutoff = options.throughSequence ?? start.fact?.sequence ?? Infinity;
    if (cutoff !== Infinity && (!Number.isSafeInteger(cutoff) || cutoff < -1)) {
      throw new RangeError('invalid origin history boundary');
    }
    const maximum = options.maxNodes ?? 256;
    if (!Number.isSafeInteger(maximum) || maximum < 1)
      throw new RangeError('invalid origin traversal limit');
    const queue: { node: CombatObjectNode; path: readonly CombatObjectNode[] }[] = [
      { node: start, path: [start] },
    ];
    const visited = new Set<CombatObjectNode>();
    let incomplete: 'missing' | 'cycle' | undefined;
    for (let offset = 0; offset < queue.length; offset++) {
      const { node, path } = queue[offset]!;
      if (visited.has(node)) continue;
      if (visited.size >= maximum) return { status: 'limit' };
      visited.add(node);
      if (
        cutoff !== Infinity &&
        !['action', 'operator', 'enemy', 'spatialPoint'].includes(node.ref.kind) &&
        (node.fact?.sequence ??
          this.#events().firstSeen.get(combatObjectKey(node.ref)) ??
          Infinity) > cutoff
      ) {
        incomplete = 'missing';
        continue;
      }
      if (node !== start && matches(node)) return { status: 'found', node, path };
      const links = this.#links(node, cutoff, accepted);
      if (
        links.length === 0 &&
        accepted.has('producedBy') &&
        !['action', 'operator', 'enemy', 'spatialPoint', 'modifier'].includes(node.ref.kind)
      )
        incomplete = 'missing';
      for (const link of links) {
        if (path.includes(link.target)) {
          incomplete = 'cycle';
          continue;
        }
        queue.push({ node: link.target, path: [...path, link.target] });
      }
    }
    return { status: incomplete ?? 'notFound' };
  }
}
