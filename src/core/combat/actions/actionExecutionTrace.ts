import type { CompiledActionGraph } from '../../compiler/compileActionGraph';
import type { CombatObjectRef } from '../receipt/combatReceipt';

export type ExecutionTracePhase = 'execute' | 'tick' | 'reset' | 'end';
export interface ExecutionTraceRecord {
  readonly sequence: number;
  readonly parent: number | undefined;
  readonly frame: number;
  readonly program: CompiledActionGraph;
  readonly nodeId: string;
  readonly invocation: string;
  readonly executionHostId?: number;
  readonly callId?: number;
  readonly phase: ExecutionTracePhase;
  readonly producer: CombatObjectRef | undefined;
  readonly castId: string | undefined;
  readonly response?: { readonly id: number; readonly name: string };
  readonly buffId?: string;
  readonly observations: {
    kind: 'condition' | 'value' | 'blackboard';
    input: unknown;
    result: unknown;
  }[];
  readonly receiptStart: number;
  receiptEnd: number;
  result?: boolean;
  failed?: boolean;
  /** 调用方实际消费的完整入口返回值，不从末节点推断。 */
  callOutcome?: { purpose: string; result: boolean };
}

/** 一次诊断重跑独占的观察器；不进入业务回执、程序缓存或战斗切面。 */
export class ActionExecutionTrace {
  readonly records: ExecutionTraceRecord[] = [];
  truncated = false;
  constructor(
    readonly castId: string,
    readonly limit = 20000,
  ) {}
}
