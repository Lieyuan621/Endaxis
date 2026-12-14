import type { BuffReference } from '../state/foundationState';
import type { BuffApplicationHandle } from './combatBuffs';
import { buffReferenceKey } from './buffReference';

interface ChildBinding {
  readonly reference: BuffReference;
  readonly child: BuffApplicationHandle;
  finished?: { dispose(): void };
}

/** 切面只持有按挂接顺序排列的有效引用。结束通知和子实例都属于当前战斗分支。 */
export class BuffChildren {
  readonly #members = new Map<string, ChildBinding>();

  constructor(private readonly references: BuffReference[]) {}

  attach(child: BuffApplicationHandle): void {
    if (child.isFinished || child.isRecycled) return;
    const reference = child.reference;
    const key = buffReferenceKey(reference);
    if (this.#members.has(key)) return;
    this.references.push(reference);
    const binding = { reference, child };
    this.#members.set(key, binding);
    this.#watch(key, binding);
  }

  /** 先核对整批关系，再订阅子实例，避免后一个引用出错时遗留半批监听。 */
  static prepareRestore(
    references: BuffReference[],
    resolve: (reference: BuffReference) => BuffApplicationHandle | undefined,
  ): () => BuffChildren {
    const children = new BuffChildren(references);
    for (const reference of references) {
      const key = buffReferenceKey(reference);
      const child = resolve(reference);
      if (!child || child.isRecycled || child.isFinished)
        throw new Error(`restored child Buff '${key}' is missing`);
      if (buffReferenceKey(child.reference) !== key || children.#members.has(key))
        throw new Error(`restored child Buff '${key}' has invalid identity`);
      children.#members.set(key, { reference, child });
    }
    return () => {
      for (const [key, binding] of children.#members) children.#watch(key, binding);
      return children;
    };
  }

  static restore(
    references: BuffReference[],
    resolve: (reference: BuffReference) => BuffApplicationHandle | undefined,
  ): BuffChildren {
    const bind = BuffChildren.prepareRestore(references, resolve);
    return bind();
  }

  #watch(key: string, binding: ChildBinding): void {
    binding.finished = binding.child.bindFinishedCallback?.(() => {
      if (this.#members.get(key) !== binding) return;
      this.#members.delete(key);
      this.references.splice(this.references.indexOf(binding.reference), 1);
    });
  }

  /** 结束回调可以移除其他成员，也可以挂入新成员。本轮需要继续处理新成员。 */
  values() {
    return this.#members.values();
  }

  finish(): void {
    for (const { child } of this.#members.values()) child.finish('other', null);
    this.release();
  }

  release(): void {
    for (const { finished } of this.#members.values()) finished?.dispose();
    this.#members.clear();
    this.references.length = 0;
  }
}
