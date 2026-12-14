/** 同一棵切面树共享不可变程序。切面只保存编号，按对象身份编号，不能按名称合并。 */
export class ProgramIndex<T extends object> {
  readonly #ids = new Map<T, number>();
  readonly #values: T[] = [];

  constructor(private readonly kind: string) {}

  register(value: T): number {
    const existing = this.#ids.get(value);
    if (existing !== undefined) return existing;
    const id = this.#values.length;
    this.#values.push(value);
    this.#ids.set(value, id);
    return id;
  }

  resolve(id: number): T {
    const value = this.#values[id];
    if (!Number.isSafeInteger(id) || value === undefined)
      throw new Error(`missing ${this.kind} ${id}`);
    return value;
  }

  get values(): readonly T[] {
    return this.#values;
  }
}
