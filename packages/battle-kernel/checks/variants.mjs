import { IndependentBattle, Unsupported, prepareBattle } from '../compiled/checks.mjs';
import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { corpusInput, fresh, module, exact } from './support.mjs';
import { editCases, editedScenario, makeEdit } from './scenario.mjs';

const dir = import.meta.dirname + '/../analysis';
const which = process.argv.slice(2);
const extensive = which[0] === '--edits';
if (extensive) which.shift();
const candidates =
  workerData ??
  JSON.parse(fs.readFileSync(dir + '/real-results.json', 'utf8')).filter(
    x => x.status === 'exact' && x.inputs > 0 && (!which.length || which.includes(x.name)),
  );
const modes = [
  { mode: 'expected', globalSeed: 0 },
  { mode: 'sampled', globalSeed: 0x73a92d8e },
];
async function verify(entries) {
  const rows = [];
  for (const entry of entries) {
    const original = await corpusInput(+entry.name);
    for (const random of modes) {
      const row = { name: entry.name, mode: random.mode, stage: 'prepare' };
      rows.push(row);
      try {
        const scenario = structuredClone(original.scenario);
        scenario.battle.random = random;
        const { end } = original;
        const ref = await fresh(original, scenario);
        const plan = prepareBattle(original.repository, scenario, end);
        const battle = new IndependentBattle(module, plan);
        const edit = makeEdit({ scenario }, plan);
        const cut = edit?.cut ?? Math.floor((plan.initial + end) / 2);
        row.stage = 'steps';
        battle.advance(plan.initial);
        battle.advance(cut);
        const checkpoint = battle.save();
        battle.advance(Math.floor((cut + end) / 2));
        exact(ref, battle.run(), 'steps');
        row.stage = 'restore';
        battle.restore(checkpoint);
        exact(ref, battle.run(), 'restored');
        row.restored = true;
        if (edit) {
          row.stage = 'edit';
          const changed = await fresh(original, edit.changed);
          battle.restore(checkpoint);
          battle.retime(edit.id, edit.frame);
          exact(changed, battle.run(), 'edited');
          row.edited = true;
        }
        battle.release(checkpoint);
        row.stage = 'reset';
        battle.reset();
        exact(ref, battle.run(), 'reset');
        if (extensive) {
          row.moves = { total: 0, group: 0, same: 0, crossed: 0 };
          battle.reset();
          for (const move of editCases(plan)) {
            row.stage = 'retime ' + move.id + ' ' + move.start + ' -> ' + move.frame;
            battle.advance(move.cut);
            const source = battle.save();
            battle.retime(move.id, move.frame);
            const expected = await fresh(original, editedScenario(scenario, move));
            exact(expected, battle.run(), 'retimed');
            battle.restore(source);
            battle.release(source);
            row.moves.total++;
            for (const flag of ['group', 'same', 'crossed']) if (move[flag]) row.moves[flag]++;
          }
        }
        row.stage = 'done';
      } catch (err) {
        row.error = err.message;
        row.rejected = err instanceof Unsupported;
        console.error(row.name, row.mode, row.stage, row.error.slice(0, 206));
      }
    }
  }
  return rows;
}

// 每次改轴都需要完整的参照模拟。各线程按方案分工，使用独立的模拟会话。
function checkPartition(entries) {
  return new Promise((resolve, reject) => {
    const job = new Worker(new URL(import.meta.url), { workerData: entries, argv: ['--edits'] });
    job.once('message', resolve);
    job.once('error', reject);
    job.once('exit', code => reject(Error('Missing variant result, exit ' + code)));
  });
}

if (!isMainThread) {
  parentPort.postMessage(await verify(candidates));
} else {
  const count = extensive
    ? Math.min(4, Math.floor(availableParallelism() / 2), candidates.length)
    : 1;
  const rows =
    count <= 1
      ? await verify(candidates)
      : (
          await Promise.all(
            Array.from({ length: count }, (_, i) =>
              checkPartition(candidates.filter((_, index) => index % count === i)),
            ),
          )
        )
          .flat()
          .sort((a, b) => Number(a.name) - Number(b.name));
  if (rows.some(r => r.error)) process.exitCode = 1;
  if (extensive)
    console.log(
      'moves',
      Object.fromEntries(
        ['total', 'group', 'same', 'crossed'].map(flag => [
          flag,
          rows.reduce((total, row) => total + (row.moves?.[flag] ?? 0), 0),
        ]),
      ),
    );
  if (!which.length)
    fs.writeFileSync(dir + '/variants.json', JSON.stringify({ modes, rows }, null, 2) + '\n');
  if (!rows.length) throw Error('No matching reference cases');
  console.log(
    'automated checks',
    rows.length,
    'restored',
    rows.filter(r => r.restored).length,
    'edited',
    rows.filter(r => r.edited).length,
    'all stages',
    rows.filter(r => !r.error).length,
  );
}
