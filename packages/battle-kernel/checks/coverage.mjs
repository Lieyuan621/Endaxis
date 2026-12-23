import { BattleSession, Builder, compileBattle, enums, publish } from '../compiled/checks.mjs';
import fs from 'node:fs';
import ts from 'typescript';
import { strict as assert } from 'node:assert';
import { corpusInput, fresh, module, exact } from './support.mjs';

const root = import.meta.dirname + '/..';
const read = name => JSON.parse(fs.readFileSync(root + '/' + name, 'utf8'));
const rows = read('analysis/real-results.json');
const audit = new WebAssembly.Module(fs.readFileSync(root + '/compiled/audit.wasm'));
const file = ts.createSourceFile(
  'commands.mjs',
  fs.readFileSync(root + '/bridge/commands.mjs', 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.JS,
);
// 用契约中的变体识别分派表。转换器改名不应影响覆盖统计。
const dispatches = file.statements
  .filter(ts.isFunctionDeclaration)
  .flatMap(fn => fn.body?.statements.filter(ts.isSwitchStatement) ?? [])
  .filter(sw => ts.isPropertyAccessExpression(sw.expression) && sw.expression.name.text === 'kind')
  .map(sw => new Set(sw.caseBlock.clauses.filter(ts.isCaseClause).map(n => n.expression.text)));
function dispatchFor(kinds) {
  const matches = dispatches.filter(cases => kinds.some(kind => cases.has(kind)));
  assert.equal(
    matches.length,
    1,
    `Expected one converter for ${kinds[0]}, found ${matches.length}`,
  );
  return matches[0];
}
function inventory(all, emitted, other = []) {
  return {
    declared: all.length,
    converter: all.filter(k => emitted.has(k)).sort(),
    missing: all.filter(k => !emitted.has(k)).sort(),
    outside: [...emitted].filter(k => !all.includes(k) && !other.includes(k)).sort(),
  };
}

const { actions: graph, catalogActions } = read('compiled/actions.json');
// 目录与动作图共用分派表，两份契约分别核对，条件由另一张表处理。
const graphActions = Object.keys(graph);
const actionCases = dispatchFor(graphActions);
const conditionKinds = read('compiled/conditions.json');
const actions = inventory(graphActions, actionCases, catalogActions);
const catalog = inventory(catalogActions, actionCases, graphActions);
const conditions = inventory(conditionKinds, dispatchFor(conditionKinds));
for (const group of [actions, catalog, conditions]) {
  assert.deepEqual(group.missing, [], 'Missing battle converter');
  assert.deepEqual(group.outside, [], 'Converter outside game-data-contract');
}
const signalSites = new Set(
  fs
    .readdirSync(root + '/rust')
    .filter(x => x.endsWith('.rs'))
    .flatMap(x =>
      [...fs.readFileSync(root + '/rust/' + x, 'utf8').matchAll(/Signal::(\w+)/g)].map(m => m[1]),
    ),
);
const workload = { events: {}, conditions: {}, actions: {} };
function observe(entries) {
  const seen = new Set();
  function count(table, name) {
    const row = (table[name] ??= { scenarios: 0, entries: 0 });
    if (!seen.has(row)) row.scenarios++;
    seen.add(row);
    row.entries++;
  }
  for (const { event, data } of entries) {
    count(workload.events, event);
    if (event === 'CombatStepReached') count(workload.actions, data.kind);
    if (event === 'CombatConditionEvaluated') count(workload.conditions, data.kind);
  }
}
const attempts = {},
  unmapped = {},
  samples = [];
// 先比较独立会话和编辑器的完整结果，再确认计数构建不改变回执字节。
for (const entry of rows.filter(x => x.status === 'exact' && x.inputs > 0)) {
  const { repository, scenario, end } = await corpusInput(+entry.name);
  const hooks = [];
  class AuditedBuilder extends Builder {
    hook(...args) {
      const hook = super.hook(...args);
      hooks.push(hook);
      return hook;
    }
  }
  const builder = new AuditedBuilder(compileBattle(repository, scenario, end));
  const plan = builder.build(scenario, end);
  const live = new BattleSession(module, plan);
  const raw = live.run();
  const reference = await fresh({ repository, scenario, end });
  exact(reference, publish(plan, live.read(), raw));
  assert.equal(reference.receiptHistory.length, entry.entries);
  observe(reference.receiptHistory);
  const m = new WebAssembly.Instance(audit).exports;
  assert.equal(m.abi() >>> 0, plan.abi);
  const ptr = m.reserve(plan.words) >>> 0;
  new Float64Array(m.memory.buffer, ptr, plan.words).set(plan.data);
  assert.equal(m.load(plan.initial, plan.end), 0);
  const length = m.advance(end);
  assert.equal(length, raw.length);
  assert.ok(
    Buffer.from(raw.buffer).equals(Buffer.from(m.memory.buffer, m.output(), length * 8)),
    'instrumentation changed events',
  );
  const counts = new Uint32Array(m.memory.buffer, m.visits(), builder.code.length);
  const seen = new Set();
  for (const [index, count] of counts.entries()) {
    const { name } = plan.meta.instructions[index + 1];
    if (!count) continue;
    seen.add(name);
    const row = (attempts[name] ??= { visits: 0, scenarios: 0 });
    row.visits += count;
  }
  for (const k of seen) attempts[k].scenarios++;
  for (const h of [...hooks, ...builder.combos]) {
    const name = enums.Signal[h.event - 1];
    if (!signalSites.has(name)) unmapped[name] = (unmapped[name] ?? 0) + 1;
  }
  samples.push({ i: +entry.name, kinds: seen.size, visits: counts.reduce((s, x) => s + x, 0) });
}
actions.visited = actions.converter.filter(v => attempts[v]);
actions.unobserved = actions.converter.filter(v => !attempts[v]);
catalog.visited = catalog.converter.filter(v => attempts[v]);
conditions.visited = conditions.converter.filter(v => workload.conditions[v]);
const summary = { actions, catalog, conditions, attempts, unmapped, samples, workload };
fs.writeFileSync(root + '/analysis/coverage.json', JSON.stringify(summary, null, 2) + '\n');
console.log(
  'exact inputs',
  samples.length,
  'action cases',
  actions.converter.length,
  'of',
  actions.declared,
  'visited',
  actions.visited.length,
  'predicates',
  conditions.converter.length,
  'of',
  conditions.declared,
);
console.log('catalog converters', catalog.converter, 'signals without static dispatch', unmapped);
console.log(
  'observed events',
  Object.keys(workload.events).length,
  'conditions reported in receipts',
  conditions.visited.length,
);
