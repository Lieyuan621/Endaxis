import type { CombatReceiptEntry, ReceiptDataOwnership } from './combatReceipt';

/** 倍率链、来源和条件摘要都是纯数据。普通回执的标量字典无需递归。 */
function freezeDetail<T>(value: T, copy: boolean): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    if (copy) return Object.freeze(value.map(item => freezeDetail(item, true))) as T;
    for (const item of value) freezeDetail(item, false);
  } else {
    const target = copy ? { ...value } : value;
    for (const key in target) {
      const child = target[key];
      if (child !== null && typeof child === 'object' && Object.hasOwn(target, key)) {
        const frozen = freezeDetail(child, copy);
        if (copy) target[key] = frozen;
      }
    }
    return Object.freeze(target);
  }
  return Object.freeze(value);
}

/** 标量字段浅拷贝，嵌套计算和来源也必须与调用方隔离。 */
function snapshotReceipt(
  entry: Omit<CombatReceiptEntry, 'sequence'>,
  sequence: number,
  dataOwnership: ReceiptDataOwnership,
): CombatReceiptEntry {
  const record = { ...entry, sequence };
  if (entry.subject) record.subject = Object.freeze({ ...entry.subject });
  if (entry.producedBy) record.producedBy = Object.freeze({ ...entry.producedBy });
  if (entry.runtimeSource) record.runtimeSource = Object.freeze({ ...entry.runtimeSource });
  if (entry.damageTags) record.damageTags = Object.freeze([...entry.damageTags]);
  if (entry.data)
    record.data = Object.freeze(dataOwnership === 'take' ? entry.data : { ...entry.data });
  if (entry.buffDamageEffects)
    record.buffDamageEffects = freezeDetail(entry.buffDamageEffects, true);
  if (entry.buffAttributeEffects)
    record.buffAttributeEffects = freezeDetail(entry.buffAttributeEffects, true);
  if (entry.skillMultiplierCalculation)
    record.skillMultiplierCalculation = freezeDetail(entry.skillMultiplierCalculation, true);
  if (entry.appliedDamageModifiers)
    record.appliedDamageModifiers = freezeDetail(entry.appliedDamageModifiers, true);
  return Object.freeze(record);
}

interface Segment {
  readonly previous: Segment | null;
  readonly start: number;
  readonly entries: readonly CombatReceiptEntry[];
}
const cursorOwner = Symbol('receipt cursor');
const roots = new WeakMap<CombatReceiptView, { head: Segment | null; length: number }>();
function viewOf(head: Segment | null, length: number): CombatReceiptView {
  const view = new CombatReceiptView();
  roots.set(view, { head, length });
  return view;
}
export interface CombatReceiptCursor {
  readonly [cursorOwner]: object;
  readonly nextSequence: number;
}

/** 固定历史；段和记录均不可变，数组适配只在这个视图内物化一次。 */
export class CombatReceiptView {
  #array: readonly CombatReceiptEntry[] | undefined;
  #segments: readonly Segment[] | undefined;
  constructor() {
    roots.set(this, { head: null, length: 0 });
    Object.freeze(this);
  }
  get length(): number {
    return roots.get(this)!.length;
  }

  *entries(fromSequence = 0, toSequence = this.length): IterableIterator<CombatReceiptEntry> {
    validateRange(fromSequence, toSequence, this.length);
    const segments: Segment[] = [];
    for (
      let segment = roots.get(this)!.head;
      segment !== null && segment.start + segment.entries.length > fromSequence;
      segment = segment.previous
    ) {
      if (segment.start < toSequence) segments.push(segment);
    }
    for (let index = segments.length - 1; index >= 0; index -= 1) {
      const segment = segments[index]!;
      for (
        let position = Math.max(0, fromSequence - segment.start);
        position < Math.min(segment.entries.length, toSequence - segment.start);
        position += 1
      )
        yield segment.entries[position]!;
    }
  }

  get(sequence: number): CombatReceiptEntry | undefined {
    if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= this.length)
      return undefined;
    if (this.#array) return this.#array[sequence];
    if (this.#segments === undefined) {
      const segments: Segment[] = [];
      for (let segment = roots.get(this)!.head; segment !== null; segment = segment.previous)
        segments.push(segment);
      this.#segments = segments.reverse();
    }
    let low = 0,
      high = this.#segments.length - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1,
        segment = this.#segments[middle]!;
      if (sequence < segment.start) high = middle - 1;
      else if (sequence >= segment.start + segment.entries.length) low = middle + 1;
      else return segment.entries[sequence - segment.start];
    }
    return undefined;
  }

  toArray(): readonly CombatReceiptEntry[] {
    if (this.#array) return this.#array;
    const head = roots.get(this)!.head;
    if (head && !head.previous) return (this.#array = head.entries);
    const entries = new Array<CombatReceiptEntry>(this.length);
    for (let segment = head; segment !== null; segment = segment.previous) {
      const { start, entries: batch } = segment;
      for (let i = 0; i < batch.length; i++) entries[start + i] = batch[i]!;
    }
    return (this.#array = Object.freeze(entries));
  }

  /** 从固定视图创建独立写端；不会暴露内部段给调用方。 */
  fork(): CombatReceiptHistory {
    return new CombatReceiptHistory(this);
  }
}

function validateRange(from: number, to: number, length: number): void {
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to < from ||
    to > length
  )
    throw new RangeError('receipt range must be within this history');
}

/** 按封存段的身份识别同一条历史，弱引用不延长旧分支的寿命。 */
export function createReceiptPrefixLookup(history: CombatReceiptView) {
  const segments = new WeakSet<Segment>();
  for (let node = roots.get(history)!.head; node; node = node.previous) segments.add(node);
  return (next: CombatReceiptView): number => {
    for (let node = roots.get(next)!.head; node; node = node.previous) {
      if (segments.has(node)) return node.start + node.entries.length;
    }
    return 0;
  };
}

/** 已封存前缀共享，当前分支只拥有自己的追加尾部。 */
export class CombatReceiptHistory {
  #tail: CombatReceiptEntry[] = [];
  #view: CombatReceiptView | undefined;
  readonly #identity = {};
  readonly #cursors = new WeakMap<CombatReceiptCursor, number>();
  #head: Segment | null;
  #count: number;
  constructor(saved = new CombatReceiptView()) {
    const root = roots.get(saved);
    if (root === undefined) throw new Error('receipt history requires an owned snapshot');
    this.#head = root.head;
    this.#count = root.length;
    this.#view = saved;
  }

  get length(): number {
    return this.#count;
  }

  append(
    entry: Omit<CombatReceiptEntry, 'sequence'>,
    dataOwnership: ReceiptDataOwnership = 'copy',
  ): void {
    this.#tail.push(snapshotReceipt(entry, this.#count, dataOwnership));
    this.#count += 1;
    this.#view = undefined;
    if (this.#tail.length >= 256) this.#seal();
  }

  #seal(): void {
    if (this.#tail.length === 0) return;
    this.#head = Object.freeze({
      previous: this.#head,
      start: this.#count - this.#tail.length,
      entries: Object.freeze(this.#tail),
    });
    this.#tail = [];
  }

  snapshot(): CombatReceiptView {
    this.#seal();
    return (this.#view ??= viewOf(this.#head, this.#count));
  }

  cursor(fromSequence = 0): CombatReceiptCursor {
    validateRange(fromSequence, this.#count, this.#count);
    const cursor = Object.freeze({ [cursorOwner]: this.#identity, nextSequence: fromSequence });
    this.#cursors.set(cursor, fromSequence);
    return cursor;
  }

  readSince(
    cursor: CombatReceiptCursor,
    events?: ReadonlySet<string>,
  ): {
    readonly entries: readonly CombatReceiptEntry[];
    readonly cursor: CombatReceiptCursor;
  } {
    if (cursor[cursorOwner] !== this.#identity || this.#cursors.get(cursor) !== cursor.nextSequence)
      throw new Error('receipt cursor belongs to another history branch');
    const from = cursor.nextSequence;
    validateRange(from, this.#count, this.#count);
    // 读尾部不封存；批次只持有冻结记录，不暴露可变数组。
    const entries: CombatReceiptEntry[] = [];
    const sealedLength = this.#count - this.#tail.length;
    if (from < sealedLength) {
      for (const entry of viewOf(this.#head, sealedLength).entries(from))
        if (events === undefined || events.has(entry.event)) entries.push(entry);
    }
    for (let index = Math.max(0, from - sealedLength); index < this.#tail.length; index += 1) {
      const entry = this.#tail[index]!;
      if (events === undefined || events.has(entry.event)) entries.push(entry);
    }
    return { entries: Object.freeze(entries), cursor: this.cursorAtEnd() };
  }

  private cursorAtEnd(): CombatReceiptCursor {
    return this.cursor(this.#count);
  }
}

export interface CombatReceiptPrefix {
  readonly source: CombatReceiptView;
  readonly length: number;
}

/**
 * 从纯数据重建单段历史。Worker 收到的独占副本可直接接管，其他调用方保留原数据。
 * 增量消息从已经验证过的前缀接续，新的历史不保留上一分支的尾部。
 */
export function restoreCombatReceiptView(
  entries: readonly CombatReceiptEntry[],
  ownership: 'copy' | 'take' = 'copy',
  prefix?: CombatReceiptPrefix,
): CombatReceiptView {
  const start = prefix?.length ?? 0;
  if (prefix) validateRange(0, start, prefix.source.length);
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    const sequence = start + index;
    if (entry.sequence !== sequence) {
      throw new Error(`receipt history expected sequence ${sequence}, received ${entry.sequence}`);
    }
  }
  const tail = freezeDetail(entries, ownership === 'copy');
  const batch = prefix ? Object.freeze(prefix.source.toArray().slice(0, start).concat(tail)) : tail;
  const head = Object.freeze({ previous: null, start: 0, entries: batch });
  return viewOf(head, batch.length);
}
