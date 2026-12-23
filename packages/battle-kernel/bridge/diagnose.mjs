/** @import { StandardPlayerDamageScenarioResult } from '../../../src/application/simulation/simulationResult' */
import { BattleSession } from './session.mjs';
import { prepareDiagnosticBattle } from './plan.mjs';
import { projectCombatResult, receiptStream } from './publish.mjs';
import { enums } from '../compiled/layout.mjs';

const phases = ['execute', 'tick', 'reset', 'end'];

function observations(action, reads, strings) {
  let operand = 0;
  const params = action.parameters;
  return reads.map(read => {
    if (read.variable !== null) {
      return {
        kind: 'blackboard',
        input: strings[read.variable],
        result: read.text === null ? (read.number ?? undefined) : strings[read.text],
      };
    }
    if (read.condition !== null) {
      let input = action.conditions?.[read.condition] ?? action.condition ?? params?.condition;
      while (input?.kind === 'conditionNode') input = input.node.expression;
      return { kind: 'condition', input, result: read.passed };
    }
    const index = operand++;
    const input = action.options
      ? index
        ? action.options[index - 1]?.value
        : params.choice
      : index
        ? params?.activeDurationSeconds
        : params?.earlyDurationSeconds;
    return { kind: 'value', input, result: read.number };
  });
}

// 编译器为内建规则生成的指令没有编辑器节点。其子调用保留最近的可见父调用。
function publishTrace(trace, nodes, report, offsets, { meta, buffs, objectProducer, castId }) {
  const parents = [];
  const hosts = new Map();
  trace.truncated = report.truncated;
  for (const step of report.nodes) {
    const parent = step.parent === null ? undefined : parents[step.parent];
    const location = nodes[step.pc];
    if (!location) {
      parents.push(parent);
      continue;
    }
    const { program, nodeId, invocation, action } = location;
    const sequence = trace.records.length;
    parents.push(sequence);
    const buff = step.buff === null ? undefined : buffs?.get(step.buff);
    const cause = buff
      ? { kind: 'buff', id: step.buff }
      : step.entity === null
        ? null
        : { kind: 'abilityEntity', id: step.entity };
    const key = [step.owner, step.cast, step.origin, step.buff, step.entity, step.listener].join(
      '/',
    );
    if (!hosts.has(key)) hosts.set(key, hosts.size + 1);
    trace.records.push({
      sequence,
      parent,
      frame: step.frame,
      program,
      nodeId,
      invocation,
      executionHostId: hosts.get(key),
      phase: phases[step.phase],
      castId: castId?.(step.cast) ?? meta.origins[step.origin]?.action,
      producer: objectProducer?.(cause, step.cast, step.owner, step.origin),
      ...(buff && { buffId: buff.definition.id }),
      ...(step.signal && { response: { id: step.response, name: enums.Signal[step.signal - 1] } }),
      ...(step.call !== null && { callId: step.call }),
      ...(step.outcome !== null && {
        callOutcome: { purpose: 'comboCandidate', result: step.outcome },
      }),
      observations: observations(action, step.reads, meta.strings),
      receiptStart: offsets[step.start],
      receiptEnd: offsets[step.end],
      ...(step.passed !== null && { result: step.passed }),
      ...(step.failed && { failed: true }),
    });
  }
}

/** @returns {StandardPlayerDamageScenarioResult} */
export function diagnoseExecution(module, repository, scenario, end, trace) {
  const { plan, nodes, origin } = prepareDiagnosticBattle(repository, scenario, end, trace.castId);
  const session = new BattleSession(module, plan);
  const stream = receiptStream(plan);
  const offsets = [];
  session.advance(
    end,
    (events, report) => {
      stream.append(events, {
        offsets,
        finish: view => publishTrace(trace, nodes, report, offsets, view),
      });
    },
    {
      origin,
      limit: trace.limit,
      failed: report => publishTrace(trace, nodes, report, [0], { meta: plan.meta }),
    },
  );
  return projectCombatResult(plan, session.read(), stream.history());
}
