/** @import { ScenarioSimulationRun } from '../../../src/application/simulation/editorSimulation' */
/** @import { ScenarioBuildAttributes } from '../../../src/application/simulation/scenarioBuildAttributes' */
/** @import { CombatReceiptView } from '../../../src/core/combat/receipt/combatReceiptHistory' */
/** @import { StandardPlayerDamageScenarioResult } from '../../../src/application/simulation/simulationResult' */
import { BattleSession } from './session.mjs';
import { expand, receiptStream, project, projectCombatResult } from './publish.mjs';

/**
 * @typedef {object} SharedCheckpoint
 * @property {number} handle
 * @property {number} frame
 * @property {readonly Float64Array<SharedArrayBuffer>[]} batches
 * @property {ReturnType<import('./timeline.mjs').TimelineCompiler['replacement']>['casts'] | undefined} casts
 */

// 在 Worker 中可直接接收编译好的、可结构化克隆的 plan。会话不依赖项目、仓库或正式模拟器。
export class IndependentBattle {
  #runtime;
  #deferDetails;
  #stream;
  #casts;
  #cuts = new Map();
  #batches;
  #dirty = true;
  constructor(module, plan, { deferDetails = false } = {}) {
    this.#deferDetails = deferDetails;
    this.#runtime = new BattleSession(module);
    if (module instanceof WebAssembly.Instance) this.#batches = [];
    if (plan) this.load(plan);
  }
  get isReady() {
    return !this.#dirty;
  }
  get frame() {
    return this.#runtime.frame;
  }
  get bytes() {
    return this.#runtime.bytes;
  }
  get plan() {
    return this.#runtime.plan;
  }
  load(plan) {
    let loaded = false;
    try {
      this.#runtime.load(plan);
      loaded = true;
    } finally {
      // 传输前被拒绝的请求仍保留当前会话。进入解码后，旧会话和回执都已失效。
      if (loaded || !this.#runtime.plan) {
        this.#dirty = !loaded;
        this.#cuts.clear();
        if (this.#batches) this.#batches.length = 0;
        this.#casts = undefined;
        this.#stream = undefined;
      }
    }
  }
  reset() {
    this.#runtime.reset();
    if (this.#batches) this.#batches.length = 0;
    this.#casts = undefined;
    this.#stream = undefined;
    this.#dirty = false;
  }
  #check() {
    if (this.#dirty) throw Error('Load or restore a valid battle first');
  }
  get receiptCount() {
    this.#check();
    return this.#stream?.length ?? 0;
  }
  advance(frame = this.plan?.end) {
    this.#check();
    if (this.#stream && this.frame === frame) return;
    if (!Number.isSafeInteger(frame) || frame < this.frame || frame > this.plan.end)
      throw RangeError('Invalid stop frame');
    this.#dirty = true;
    this.#stream ??= receiptStream(this.plan, undefined, this.#deferDetails);
    if (this.#batches) {
      this.#runtime.advance(frame, trace => {
        // 每次推进的输出只封存一次。切面和两端延迟解码的详情都引用同一批只读数据。
        const batch = new Float64Array(new SharedArrayBuffer(trace.byteLength));
        batch.set(trace);
        this.#batches.push(batch);
        this.#stream.appendArchived(batch);
      });
    } else this.#runtime.advance(frame, this.#stream.append);
    this.#dirty = false;
  }
  /** @returns {ScenarioSimulationRun} */
  collect() {
    return this.#collect(project);
  }
  /**
   * @param {'scenario' | 'loadout'} mode
   * @returns {ScenarioBuildAttributes}
   */
  opening(mode = 'scenario') {
    this.#check();
    return this.#runtime.opening(mode, (events, opening) => {
      const { meta } = this.plan;
      const view = expand(this.plan, events);
      const values = entries =>
        Object.fromEntries(entries.map(a => [meta.strings[a.key], a.value]));
      const operators = new Map(),
        operatorModifiers = new Map();
      for (const [i, actor] of opening.operators.entries()) {
        const id = meta.actorIds[i];
        operators.set(id, {
          ...values(actor.attributes),
          attack: actor.attack,
          comboSkillCooldownMultiplier: actor.combo_cooldown,
        });
        operatorModifiers.set(
          id,
          actor.modifiers.map(m => {
            const { definition, sourceId, sourceActionId } = view.buff(m.buff);
            return {
              buffId: definition.id,
              sourceId,
              sourceActionId,
              attribute: meta.strings[m.key],
              slot: definition.attributeModifiers[m.index].slot,
              value: m.value,
            };
          }),
        );
      }
      const enemies = new Map(
        opening.enemies.map((fields, i) => [meta.enemies[i], values(fields)]),
      );
      return { operators, operatorModifiers, enemies };
    });
  }
  /** @returns {StandardPlayerDamageScenarioResult} */
  collectResult() {
    return this.#collect(projectCombatResult);
  }
  sampleCounts() {
    this.#check();
    const state = this.#runtime.read();
    return {
      critical: state.critical_draws,
      probability: state.probability_draws,
      range: state.range_draws,
    };
  }
  /** @returns {CombatReceiptView} */
  readHistory() {
    this.#check();
    if (!this.#stream) throw Error('Advance before collecting');
    return this.#stream.history();
  }
  #collect(projectResult) {
    const history = this.readHistory();
    return projectResult(this.plan, this.#runtime.read(), history);
  }
  run() {
    this.advance();
    return this.collect();
  }
  save() {
    this.#check();
    const token = this.#runtime.save();
    this.#cuts.set(token, {
      prefix: this.#stream?.save(),
      batches: this.#batches?.slice(),
      casts: this.#casts,
    });
    return token;
  }
  /** @returns {SharedCheckpoint} */
  exportCheckpoint(token) {
    if (!this.#batches) throw Error('Checkpoint handoff requires shared memory');
    const handle = this.#runtime.checkpointHandle(token);
    const { batches, casts } = this.#cuts.get(token);
    return { handle, frame: token.frame, batches, casts };
  }
  /** @param {readonly SharedCheckpoint[]} checkpoints */
  adoptCheckpoints(plan, checkpoints) {
    if (!this.#batches) throw Error('Checkpoint handoff requires shared memory');
    const tokens = this.#runtime.adoptCheckpoints(plan, checkpoints);
    const cuts = new Map();
    for (const [i, token] of tokens.entries()) {
      const { batches, casts } = checkpoints[i];
      cuts.set(token, { batches, casts, prefix: this.#cuts.get(token)?.prefix });
    }
    this.#cuts = cuts;
    this.#batches.length = 0;
    this.#casts = undefined;
    this.#stream = undefined;
    this.#dirty = true;
    return tokens;
  }
  // 首次恢复对方创建的切面时才投影已有事件。只复用同一次交接中批次引用相同的前缀，
  // 即使较早的切面已经释放，剩下的切面仍持有恢复所需的全部批次。
  #receiptPrefix(cut) {
    if (cut.prefix || !cut.batches?.length) return cut.prefix;
    let base;
    for (const previous of this.#cuts.values()) {
      if (previous === cut) break;
      if (previous.batches.every((batch, i) => batch === cut.batches[i])) base = previous;
    }
    const prefix = base && this.#receiptPrefix(base);
    const stream = receiptStream(this.plan, prefix, this.#deferDetails);
    for (let i = base?.batches.length ?? 0; i < cut.batches.length; i++)
      stream.appendArchived(cut.batches[i]);
    cut.prefix = stream.save();
    return cut.prefix;
  }
  restore(token) {
    this.#runtime.restore(token);
    this.#dirty = true;
    const cut = this.#cuts.get(token);
    const prefix = this.#receiptPrefix(cut);
    this.#batches = cut.batches?.slice();
    this.#casts = cut.casts;
    this.#stream = prefix ? receiptStream(this.plan, prefix, this.#deferDetails) : undefined;
    this.#dirty = false;
  }
  release(token) {
    this.#runtime.release(token);
    this.#cuts.delete(token);
  }
  replaceFuture({ data, casts }) {
    this.#check();
    this.#runtime.replaceFuture(data);
    this.#casts = casts;
  }
  retime(castId, frame) {
    this.#check();
    if (typeof castId !== 'string') throw RangeError('Unknown input');
    const index = (this.#casts ?? this.plan.meta.casts).findIndex(v => v?.anchor === castId);
    if (index < 1) throw RangeError('Unknown input');
    this.#runtime.retime(index - 1, frame);
  }
}
