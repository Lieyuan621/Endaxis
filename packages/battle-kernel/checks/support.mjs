import { BattleSession, prepareBattle, publish } from '../compiled/checks.mjs';
import fs from 'node:fs';
import { exact } from './difference.mjs';
import { scenario, simulateFresh } from './scenario.mjs';
import { getFixtures } from '../inputs.mjs';
export { exact, difference, Difference } from './difference.mjs';

export const module = new WebAssembly.Module(
  fs.readFileSync(new URL('../compiled/battle.wasm', import.meta.url)),
);
export async function corpusInput(i) {
  return scenario(getFixtures([i])[0]);
}
export function setup({ scenario, repository, end }) {
  const plan = prepareBattle(repository, scenario, end);
  return { plan, session: new BattleSession(module, plan) };
}
export function fresh(test, input) {
  return simulateFresh(module, test, input);
}
export async function compare(x, checkResult) {
  const { session, plan } = setup(x);
  const raw = session.run();
  const state = session.read();
  const candidate = publish(plan, state, raw);
  const ref = await fresh(x);
  checkResult?.(candidate);
  exact(ref, candidate);
  return {
    name: x.name,
    frames: x.end - plan.initial,
    inputs: plan.meta.casts.length - 1,
    damage: state.damage,
    hits: state.hits,
    entries: ref.receiptHistory.length,
    bytes: session.bytes,
  };
}
