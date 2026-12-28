import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { mingheThunderScenario } from '../../../src/application/simulation/testSupport/combatCallbackScenarios';
import { createProjectGameDataRepository } from '../../../src/data/projectGameDataRepository';
import { prepareEditableBattle } from '../bridge/plan.mjs';
import { compileSharedBattleModule } from '../bridge/sharedModule.mjs';
import type { entrypoints } from '../compiled/layout.mjs';

it('主线程与后台的实例轮流推进同一场战斗，跨实例保存、恢复和释放切面', async () => {
  const bytes = readFileSync(new URL('../compiled/battle.wasm', import.meta.url));
  const { module, initial, maximum } = await compileSharedBattleModule(bytes);
  const memory = new WebAssembly.Memory({ initial, maximum, shared: true });
  function open(env: { memory: WebAssembly.Memory }) {
    return new WebAssembly.Instance(module, { env }).exports as Record<
      keyof typeof entrypoints,
      (...args: number[]) => number
    >;
  }
  const main = open({ memory });
  const peer = open(structuredClone({ memory }));
  const repo = await createProjectGameDataRepository([{ operatorSlug: 'minghe' }]);
  const { plan } = prepareEditableBattle(repo, mingheThunderScenario(repo));
  const address = main.reserve(plan.words) >>> 0;
  new Float64Array(memory.buffer, address, plan.words).set(plan.data);
  expect(main.load(plan.initial, plan.end)).toBe(0);
  expect(peer.advance(300)).toBeGreaterThan(0);
  const cut = peer.save();
  expect(cut).toBeGreaterThan(0);
  expect(main.current_frame()).toBe(300);
  const remaining = main.advance(plan.end);
  expect(remaining).toBeGreaterThan(0);
  const reference = new Float64Array(memory.buffer, main.output() >>> 0, remaining).slice();
  expect(main.restore(cut)).toBe(0);
  expect(peer.current_frame()).toBe(300);
  expect(peer.advance(plan.end)).toBe(remaining);
  expect(new Float64Array(memory.buffer, peer.output() >>> 0, remaining)).toEqual(reference);
  expect(main.release(cut)).toBe(0);
  expect(peer.restore(cut)).toBeLessThan(0);
});
