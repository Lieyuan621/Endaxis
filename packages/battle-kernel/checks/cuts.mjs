import {
  BattleSession,
  Builder,
  IndependentBattle,
  compileBattle,
  createProjectGameDataRepository,
  elements,
  visitEvents,
  expand,
  kayProjectileScenario,
  laevatainDeathScenario,
  mingheThunderScenario,
  publish,
} from '../compiled/checks.mjs';
import { strict as assert } from 'node:assert';
import { setup, compare, fresh, exact, module } from './support.mjs';
import { exampleInputs } from './examples.mjs';
import { scenario, makeEdit } from './scenario.mjs';

// 同一图的两个调用共享代码，但条件、即时回调和动态 Buff ID 都取自本次调用。
function checkInvocation({ repository, scenario, end }) {
  const ids = elements
    .filter(d => d.role.kind === 'elementalAttachment')
    .slice(0, 2)
    .map(d => d.id);
  const value = { kind: 'blackboard', key: 'visits' };
  const equals = right => ({ kind: 'actionValueCompare', left: value, operator: 'equal', right });
  const increment = {
    kind: 'modifyActionValue',
    parameters: { key: 'visits', operation: 'add', value: 1 },
  };
  const branch = choice => ({
    kind: 'switch',
    parameters: { choice },
    options: [{ value: 1, sequence: { $sequence: null } }],
  });
  const callback = {
    entry: 'add',
    callSite: 'after',
    graph: { nodes: new Map([['add', { action: increment, next: null }]]) },
  };
  const graph = {
    nodes: new Map([
      ['invert', { action: { kind: 'invertNextResult' }, next: 'miss' }],
      ['miss', { action: branch(0), next: 'hit' }],
      ['hit', { action: branch(1), next: 'guard' }],
      [
        'guard',
        {
          action: {
            kind: 'conditional',
            parameters: { condition: equals(0) },
            whenTrue: { $sequence: 'body' },
          },
          next: 'condition',
        },
      ],
      ['body', { action: increment, next: null }],
      [
        'condition',
        {
          action: {
            kind: 'conditional',
            parameters: { condition: equals(0) },
            whenTrue: { $sequence: null },
            whenFalse: { $sequence: 'body' },
          },
          next: 'floor',
        },
      ],
      [
        'floor',
        {
          action: { kind: 'setHealthFloor', parameters: { value: 1 }, afterSet: callback },
          next: 'expect',
        },
      ],
      [
        'expect',
        { action: { kind: 'checkCondition', parameters: { condition: equals(3) } }, next: 'apply' },
      ],
      [
        'apply',
        {
          action: {
            kind: 'applyBuff',
            parameters: {
              targets: { kind: 'battleMainTarget' },
              buffs: [{ buffId: { blackboardKey: 'effect' } }],
            },
          },
          next: null,
        },
      ],
    ]),
  };
  const origins = [];
  class Initializer extends Builder {
    actor(o, i) {
      const actor = super.actor(o, i);
      if (i !== 0) return actor;
      const enable = this.sequence({ graph, entry: 'invert', callSite: 'test' }, { who: 1 });
      actor.initializers.unshift(
        ...ids.map(id => {
          const origin = this.origin('passive', id, id);
          origins.push(origin);
          return {
            origin,
            action: { kind: 'Passive', enable },
            board: this.initialBoard({ visits: 0 }),
            text: this.stringAssignments({ effect: id }),
          };
        }),
      );
      return actor;
    }
  }
  const plan = new Initializer(compileBattle(repository, scenario, end)).build(scenario, end);
  const session = new BattleSession(module, plan);
  const results = [];
  visitEvents(session.run(plan.initial), (kind, _, r) => {
    if (kind === 'Buff' && origins.includes(r.origin))
      results.push(plan.meta.buffs[r.definition].id);
  });
  assert.equal(ids.length, 2);
  assert.deepEqual(results, ids);
}

// 注入明确失败的初始化动作，检验内核本身拒绝继续推进，切面恢复后仍能重复执行。
function checkFailedSession({ repository, scenario, end }) {
  class FailedInitializer extends Builder {
    actor(...args) {
      const actor = super.actor(...args);
      const enable = this.code.push({
        next: 0,
        op: { kind: 'CurrentLayers', key: this.key('layers') },
      });
      this.meta.instructions.push({ name: 'readBuffStackCount' });
      actor.initializers.unshift({
        origin: this.origin('passive', 'fault', 'fault'),
        action: { kind: 'Passive', enable },
        text: [],
        board: [],
      });
      return actor;
    }
  }
  const compiled = compileBattle(repository, scenario, end);
  const plan = new FailedInitializer(compiled).build(scenario, end);
  const session = new BattleSession(module, plan);
  const token = session.save();
  const start = session.read();
  assert.throws(() => session.run(), /layer read outside buff lifecycle/);
  assert.throws(() => session.read(), /Faulted/);
  session.restore(token);
  exact(session.read(), start, 'recovery after failure');
  session.release(token);

  // 合法编码中也可能存在越界引用。加载失败后不保留旧切面，仍能装入下一份程序。
  class InvalidEntry extends FailedInitializer {
    actor(...args) {
      const actor = super.actor(...args);
      actor.initializers[0].action.enable = 0xffff_ffff;
      return actor;
    }
  }
  const prior = session.save();
  const invalid = new InvalidEntry(compiled).build(scenario, end);
  assert.throws(() => session.load(invalid), /invalid action index/);
  assert.throws(() => session.read(), /No compiled battle/);
  assert.throws(() => session.restore(prior), /Unrelated or released checkpoint/);
  const data = plan.data.subarray(0, -1);
  assert.throws(
    () => session.load({ ...plan, words: data.length, data }),
    /Invalid compiled program/,
  );
  session.load(plan);
  exact(session.read(), start, 'reload after rejected input');

  const battle = new IndependentBattle(module, plan);
  const savedBeforeLoad = battle.save();
  assert.throws(() => battle.load({ ...plan, words: 0 }), /Invalid compiled program/);
  assert.equal(battle.receiptCount, 0);
  battle.restore(savedBeforeLoad);
  assert.throws(() => battle.load(invalid), /invalid action index/);
  assert.throws(() => battle.restore(savedBeforeLoad), /Unrelated or released checkpoint/);
  assert.throws(() => battle.receiptCount, /Load or restore/);
  battle.load(plan);
  assert.equal(battle.receiptCount, 0);

  const m = new WebAssembly.Instance(module).exports;
  const load = (data, initial = plan.initial) => {
    const ptr = m.reserve(data.length) >>> 0;
    new Float64Array(m.memory.buffer, ptr, data.length).set(data);
    return m.load(initial, plan.end);
  };
  assert.ok(load(plan.data.subarray(0, -1)) < 0);
  assert.ok(load(plan.data, plan.initial - 1) < 0);
  assert.equal(load(plan.data), 0);
  const cut = m.save();
  assert.ok(cut > 0);
  assert.equal(m.advance(end), -3);
  assert.equal(m.advance(end), -4);
  assert.equal(m.save(), -4);
  assert.equal(m.status(), -4);
  assert.equal(m.restore(cut), 0);
  assert.equal(m.advance(end), -3);
  assert.equal(m.reset(), 0);
  assert.ok(m.status() > 0);
  assert.equal(m.release(cut), 0);
  assert.ok(m.release(cut) < 0);
  const saved = m.save();
  assert.ok(m.restore(cut) < 0);
  assert.equal(load(plan.data), 0);
  assert.ok(m.save() > 0);
  assert.ok(m.restore(saved) < 0);
}

export async function verifyCuts(x, frames, edits = []) {
  const { plan, session } = setup(x);
  const reference = await fresh(x);
  const original = session.run(),
    endState = session.read();
  exact(reference, publish(plan, endState, original));
  session.reset();
  const other = new BattleSession(module, plan);
  const cuts = [];
  let prefix = null,
    consumed = 0;
  for (const f of frames) {
    const next = session.run(f);
    prefix = expand(plan, next, prefix).save();
    consumed += next.length;
    const token = session.save();
    cuts.push({ prefix, token, consumed, f, at: session.read() });
    assert.equal(session.run(f).length, 0);
  }
  for (const cut of cuts.toReversed()) {
    const { token, f, prefix, consumed, at } = cut;
    assert.throws(() => other.restore(token));
    session.restore(token);
    exact(at, session.read(), 'restored@' + f);
    const trace = session.run();
    assert.ok(
      Buffer.from(original.buffer, consumed * 8).equals(Buffer.from(trace.buffer)),
      'trace @' + f,
    );
    exact(endState, session.read(), 'state@' + f);
    exact(reference, publish(plan, endState, trace, prefix), 'result@' + f);
  }
  for (const [at, i, frame] of edits) {
    const { token, prefix } = cuts.find(c => c.f === at);
    session.restore(token);
    session.retime(i, frame);
    const { scenario } = x,
      changed = structuredClone(scenario);
    const cast = changed.tracks
      .flatMap(t => t?.skillCasts ?? [])
      .find(t => t.id === plan.meta.casts[i + 1].anchor);
    cast.placement.startFrame = frame;
    const result = await fresh(x, changed);
    const raw = session.run();
    exact(result, publish(plan, session.read(), raw, prefix), 'edit@' + at + '→' + frame);
  }
  for (const { token } of cuts) {
    session.release(token);
    assert.throws(() => session.restore(token));
  }
  session.reset();
  assert.ok(Buffer.from(original.buffer).equals(Buffer.from(session.run().buffer)));
  return {
    name: x.name,
    cuts: cuts.length,
    edits: edits.length,
    hits: endState.hits,
    entries: reference.receiptHistory.length,
  };
}

// 依实际事件定位切面，避免把某次导出的方案序号和发射帧写入工具。
const boundaries = new Set([
  'ProjectileLaunched',
  'AbilityEntitySpawned',
  'ComboWindowOpened',
  'SkillSlotChanged',
  'TimeDilationStarted',
  'UltimatePresentationChanged',
]);
async function checkExample(x) {
  const { plan } = setup(x);
  const result = await fresh(x);
  const frames = new Set([plan.initial, 0, x.end]);
  const remaining = new Set(boundaries);
  for (const entry of result.receiptHistory) {
    if (!remaining.delete(entry.event)) continue;
    for (const offset of [-1, 0, 1]) frames.add(entry.frame + offset);
  }
  const edits = [];
  const edit = makeEdit(x, plan);
  if (edit) {
    frames.add(edit.cut);
    edits.push([edit.cut, edit.index, edit.frame]);
  }
  const points = [...frames].filter(f => f >= plan.initial && f <= x.end).sort((a, b) => a - b);
  console.log(await verifyCuts(x, points, edits));
}

// 复用正式集成测试的输入，在回调的前后恢复切面。普通技能遍历不保证触发这些机制。
async function checkCombatCallbacks() {
  const repository = await createProjectGameDataRepository(
    ['minghe', 'kay', 'laevatain'].map(operatorSlug => ({ operatorSlug })),
  );
  const check = async (scenario, end, frames) =>
    verifyCuts({ name: scenario.id, repository, scenario, end }, frames);
  const thunder = mingheThunderScenario(repository);
  const ref = await fresh({ repository, scenario: thunder, end: 900 });
  const finish = ref.receiptHistory
    .toArray()
    .find(
      e => e.event === 'BuffFinished' && e.data?.buffId === 'buff_chr_0037_minghe_thundertrigger',
    );
  const hit = ref.receiptHistory
    .toArray()
    .find(
      e =>
        e.event === 'DamageApplied' &&
        e.data?.stepKey?.includes('minghe_specialfracture_thunderskill'),
    );
  assert.ok(finish && hit && hit.frame > finish.frame, 'Missing delayed thunder explosion');
  await check(thunder, 900, [400, finish.frame - 1, finish.frame, hit.frame]);
  await check(kayProjectileScenario(), 70, [5, 14, 15]);
  for (const spawn of [0, 10])
    for (const automatic of [false, true])
      await check(laevatainDeathScenario(spawn, automatic), 60, [5, 29, 30, 40]);
}

await checkCombatCallbacks();
const samples = exampleInputs();
for (const input of samples) await checkExample(await scenario(input));
const first = await scenario(samples[0]);
checkInvocation(first);
checkFailedSession(first);
let total = 0;
for (const seed of [undefined, 0, 123, 4294967295])
  for (const level of [1, 9, 12]) {
    const changed = structuredClone(first.scenario);
    const track = changed.tracks.find(t => t?.skillCasts.length);
    track.operator.skillLevels.battleSkill = level;
    if (seed !== undefined) changed.battle.random = { mode: 'sampled', globalSeed: seed };
    const sample = { ...first, scenario: changed };
    await compare(sample);
    if (seed === 123) await checkExample(sample);
    total++;
  }
console.log(total, 'variations');
