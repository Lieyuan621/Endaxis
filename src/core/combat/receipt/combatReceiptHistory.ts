import type { CombatReceiptEntry, CombatReceiptFact, ReceiptDataOwnership } from './combatReceipt';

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
  frame: number,
  time: number,
  entry: CombatReceiptFact,
  sequence: number,
  dataOwnership: ReceiptDataOwnership,
): CombatReceiptEntry {
  const record: { -readonly [K in keyof CombatReceiptEntry]: CombatReceiptEntry[K] } = {
    frame,
    time,
    event: entry.event,
    sequence,
  };
  if ('sourceId' in entry) record.sourceId = entry.sourceId;
  if ('targetId' in entry) record.targetId = entry.targetId;
  if ('subject' in entry) record.subject = entry.subject && Object.freeze({ ...entry.subject });
  if ('producedBy' in entry)
    record.producedBy = entry.producedBy && Object.freeze({ ...entry.producedBy });
  if ('runtimeSource' in entry)
    record.runtimeSource = entry.runtimeSource && Object.freeze({ ...entry.runtimeSource });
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

/** 接管结构化克隆得到的回执。引用和 data 只含标量，仅计算明细需要递归冻结。 */
export function freezeReceivedReceipt(entry: CombatReceiptEntry) {
  if (entry.subject) Object.freeze(entry.subject);
  if (entry.producedBy) Object.freeze(entry.producedBy);
  if (entry.runtimeSource) Object.freeze(entry.runtimeSource);
  if (entry.damageTags) Object.freeze(entry.damageTags);
  if (entry.data) Object.freeze(entry.data);
  if (entry.buffDamageEffects) freezeDetail(entry.buffDamageEffects, false);
  if (entry.buffAttributeEffects) freezeDetail(entry.buffAttributeEffects, false);
  if (entry.skillMultiplierCalculation) freezeDetail(entry.skillMultiplierCalculation, false);
  if (entry.appliedDamageModifiers) freezeDetail(entry.appliedDamageModifiers, false);
  return Object.freeze(entry);
}

/** 摘要可以省略仅用于日志的记录。完整回执按原序号解码，多个切面共享同一份结果。 */
class DeferredReceipt {
  private value?: CombatReceiptEntry;

  constructor(
    private readonly frame: number,
    private readonly time: number,
    private readonly offset: number,
    private load: ((offset: number) => CombatReceiptFact) | undefined,
    readonly summary?: CombatReceiptEntry,
  ) {}

  read(sequence: number) {
    if (!this.value) {
      this.value = snapshotReceipt(
        this.frame,
        this.time,
        this.load!(this.offset),
        sequence,
        'take',
      );
      this.load = undefined;
    }
    return this.value;
  }
}

type ReceiptSlot = CombatReceiptEntry | DeferredReceipt;

interface Segment {
  readonly previous: Segment | null;
  readonly start: number;
  readonly entries: readonly ReceiptSlot[];
}
const roots = new WeakMap<CombatReceiptView, { head: Segment | null; length: number }>();
function viewOf(head: Segment | null, length: number): CombatReceiptView {
  const view = new CombatReceiptView();
  roots.set(view, { head, length });
  return view;
}

/** 投影只需要顺序访问，既可读取完整历史，也可读取已筛选的回执数组。 */
export interface CombatReceiptSource {
  forEach(visit: (entry: CombatReceiptEntry, index: number) => void): void;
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

  get #orderedSegments(): readonly Segment[] {
    if (!this.#segments) {
      const segments: Segment[] = [];
      for (let segment = roots.get(this)!.head; segment; segment = segment.previous)
        segments.push(segment);
      this.#segments = segments.reverse();
    }
    return this.#segments;
  }

  *[Symbol.iterator](): IterableIterator<CombatReceiptEntry> {
    for (const { start, entries } of this.#orderedSegments) {
      for (let i = 0; i < entries.length; i++) {
        const slot = entries[i]!;
        yield slot instanceof DeferredReceipt ? slot.read(start + i) : slot;
      }
    }
  }

  /** 时间轴、资源曲线和输入诊断只读摘要。回调的序号仍对应完整历史。 */
  get summary() {
    return {
      forEach: (visit: (entry: CombatReceiptEntry, index: number) => void, fromSequence = 0) =>
        this.#visit(visit, fromSequence, true),
    };
  }

  forEach(visit: (entry: CombatReceiptEntry, index: number) => void, fromSequence = 0): void {
    this.#visit(visit, fromSequence, false);
  }

  #visit(
    visit: (entry: CombatReceiptEntry, index: number) => void,
    fromSequence: number,
    summary: boolean,
  ) {
    validateRange(fromSequence, this.length, this.length);
    for (const { start, entries } of this.#orderedSegments) {
      for (let i = Math.max(0, fromSequence - start); i < entries.length; i++) {
        const slot = entries[i]!;
        const entry =
          slot instanceof DeferredReceipt ? (summary ? slot.summary : slot.read(start + i)) : slot;
        if (entry) visit(entry, start + i);
      }
    }
  }

  get(sequence: number): CombatReceiptEntry | undefined {
    if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= this.length)
      return undefined;
    if (this.#array) return this.#array[sequence];
    const segments = this.#orderedSegments;
    let low = 0,
      high = segments.length - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1,
        segment = segments[middle]!;
      if (sequence < segment.start) high = middle - 1;
      else if (sequence >= segment.start + segment.entries.length) low = middle + 1;
      else {
        const slot = segment.entries[sequence - segment.start]!;
        return slot instanceof DeferredReceipt ? slot.read(sequence) : slot;
      }
    }
    return undefined;
  }

  toArray(): readonly CombatReceiptEntry[] {
    if (this.#array) return this.#array;
    const head = roots.get(this)!.head;
    if (
      head &&
      !head.previous &&
      head.entries.every(
        (entry): entry is CombatReceiptEntry => !(entry instanceof DeferredReceipt),
      )
    )
      return (this.#array = head.entries);
    const entries = new Array<CombatReceiptEntry>(this.length);
    this.forEach((entry, index) => {
      entries[index] = entry;
    });
    return (this.#array = Object.freeze(entries));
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
  #tail: ReceiptSlot[] = [];
  #view: CombatReceiptView | undefined;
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
    frame: number,
    time: number,
    entry: CombatReceiptFact,
    dataOwnership: ReceiptDataOwnership = 'copy',
  ): void {
    this.#push(snapshotReceipt(frame, time, entry, this.#count, dataOwnership));
  }

  /** 直接封存本次独占的标量字段。序号与复合回执共用同一条历史。 */
  appendFields(
    frame: number,
    time: number,
    event: string,
    data: NonNullable<CombatReceiptEntry['data']>,
    sourceId?: string,
  ): void {
    const sequence = this.#count;
    Object.freeze(data);
    this.#push(
      Object.freeze(
        sourceId === undefined
          ? { frame, time, event, sequence, data }
          : { frame, time, event, sequence, sourceId, data },
      ),
    );
  }

  /** 同批回执可共享读取函数。偏移指向该批已封存的数据，读取时交出独占的字段。 */
  defer(
    frame: number,
    time: number,
    offset: number,
    load: (offset: number) => CombatReceiptFact,
    summary?: CombatReceiptFact,
  ) {
    const row =
      summary && freezeReceivedReceipt({ ...summary, frame, time, sequence: this.#count });
    this.#push(new DeferredReceipt(frame, time, offset, load, row));
  }

  #push(entry: ReceiptSlot): void {
    this.#tail.push(entry);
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
}

export interface CombatReceiptPrefix {
  readonly source: CombatReceiptView;
  readonly length: number;
}

/** 只截断横跨分界的那一段。完整段直接共享，旧分支的尾部不进入新历史。 */
function prefixHead({ source, length }: CombatReceiptPrefix): Segment | null {
  validateRange(0, length, source.length);
  let head = roots.get(source)!.head;
  while (head && head.start >= length) head = head.previous;
  if (!head || head.start + head.entries.length === length) return head;
  return Object.freeze({
    previous: head.previous,
    start: head.start,
    entries: Object.freeze(head.entries.slice(0, length - head.start)),
  });
}

/**
 * 从纯数据接续固定历史。每批独立校验和封存，直到读取数组时才合并各段。
 * Worker 收到的独占副本可直接接管，其他调用方保留原数据。
 */
export function restoreCombatReceiptView(
  entries: readonly CombatReceiptEntry[],
  ownership: 'copy' | 'take' = 'copy',
  prefix?: CombatReceiptPrefix,
): CombatReceiptView {
  const start = prefix?.length ?? 0;
  const previous = prefix ? prefixHead(prefix) : null;
  if (!entries.length) return viewOf(previous, start);
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    const sequence = start + index;
    if (entry.sequence !== sequence) {
      throw new Error(`receipt history expected sequence ${sequence}, received ${entry.sequence}`);
    }
  }
  if (ownership === 'take') {
    for (const entry of entries) freezeReceivedReceipt(entry);
  }
  const tail = ownership === 'copy' ? freezeDetail(entries, true) : Object.freeze(entries);
  const head = Object.freeze({ previous, start, entries: tail });
  return viewOf(head, start + tail.length);
}
