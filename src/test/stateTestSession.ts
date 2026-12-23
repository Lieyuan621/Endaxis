export interface StateTestContext<State> {
  readonly state: State;
}

export interface StateTestSession<State, Input, Result> {
  read(): State;
  step(input: Input): Result;
  save(): State;
  restore(saved: State): void;
}

/** 仅用于纯数据函数。整场切面的保存和恢复由正式战斗内核验证。 */
export function createStateTestSession<State, Input, Result>(
  initial: State,
  execute: (context: StateTestContext<State>, input: Input) => Result,
): StateTestSession<State, Input, Result> {
  let state = structuredClone(initial);
  return {
    read: () => structuredClone(state),
    step: input => structuredClone(execute({ state }, structuredClone(input))),
    save: () => structuredClone(state),
    restore: saved => {
      state = structuredClone(saved);
    },
  };
}
