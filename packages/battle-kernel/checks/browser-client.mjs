import { IndependentBattle } from '../compiled/checks.mjs';
import { prepareBattle } from '../compiled/compiler.mjs';
import { BattleWorker } from '../compiled/client.mjs';
import { scenario, makeEdit } from './scenario.mjs';
import { verify } from './measure.mjs';

function expect(value, message) {
  if (!value) throw Error(message);
}
async function rejected(job, message) {
  try {
    await job;
  } catch (error) {
    expect(message.test(error.message), error.message);
    return;
  }
  throw Error('Expected rejection ' + message);
}

export async function exercise(inputs, count = 1) {
  const module = await WebAssembly.compileStreaming(fetch('/compiled/battle.wasm'));
  const battle = await BattleWorker.open();
  const rows = [];
  try {
    for (const input of inputs) {
      const test = await scenario(input),
        { scenario: source, end } = test;
      const plan = prepareBattle(test.repository, source, end);
      const edit = makeEdit(test, plan);
      const cut = edit?.cut ?? Math.floor((end + plan.initial) / 2);
      // 战前切面可以早于 0 帧。保留整轴的编译边界，单独推进正式会话到该切面。
      const reference = new IndependentBattle(module, plan);
      reference.advance(cut);
      const expectedCut = reference.collect();
      const official = reference.run();
      const expected = edit
        ? new IndependentBattle(module, prepareBattle(test.repository, edit.changed, end)).run()
        : official;
      const loadMs = performance.now();
      await battle.load(plan, { transfer: true });
      const loaded = performance.now() - loadMs;
      expect(!plan.data.byteLength, 'program was cloned');
      const cutResult = await battle.run(cut);
      verify(expectedCut, cutResult, 'prefix ' + input.i);
      const checkpoint = await battle.save();
      const { entries } = checkpoint;
      const full = await battle.run();
      const fullChunks = battle.receivedChunks;
      expect(battle.sharedEntries === entries, 'Worker did not reuse the expected receipt prefix');
      verify(official, full, 'full ' + input.i);
      const branch = async () => {
        // 不等上个命令返回，验证同一队列内的改轴顺序。
        const pending = [battle.restore(checkpoint)];
        if (edit) pending.push(battle.retime(edit.id, edit.frame));
        const [run] = await Promise.all([battle.run(), ...pending]);
        expect(battle.sharedEntries === entries, 'Wrong restored receipt prefix');
        return run;
      };
      verify(expected, await branch(), 'edited ' + input.i);
      const editedChunks = battle.receivedChunks;
      await rejected(battle.restore({ ...checkpoint }), /checkpoint/);
      await rejected(battle.run(end + 1), /frame/);
      const ms = [];
      for (let j = 0; j < count; j++) {
        const start = performance.now();
        const run = await branch();
        ms.push(performance.now() - start);
        expect(
          run.finalEnemyHealth === expected.finalEnemyHealth &&
            run.receiptHistory.length === expected.receiptHistory.length,
          'repeated branch',
        );
      }
      await battle.release(checkpoint);
      await rejected(battle.restore(checkpoint), /checkpoint/);
      await battle.reset();
      const reload = await battle.run();
      expect(battle.sharedEntries === 0, 'reset must not retain an old prefix');
      verify(official, reload, 'reset ' + input.i);
      rows.push({
        i: input.i,
        entries,
        full: full.receiptHistory.length,
        fullChunks,
        editedChunks,
        edited: expected.receiptHistory.length,
        cut,
        modified: !!edit,
        wasmBytes: battle.bytes,
        loaded,
        ms,
      });
    }
    return { rows };
  } finally {
    battle.close();
  }
}
