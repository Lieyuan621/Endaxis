import { requireRule, Unsupported } from './errors.mjs';
import { encodeTimeline } from './codec.mjs';

export function symbolKey(keys, strings, text) {
  if (typeof text !== 'string') throw Error('Missing identifier ' + text);
  let i = keys.get(text);
  if (!i) {
    i = strings.push(text) - 1;
    keys.set(text, i);
  }
  return i;
}

// 施法、闪避的来源与字符键在一场战斗内只追加，不因改轴或恢复切面而重新分配编号。
export class TimelineCompiler {
  bindings = new Map();
  originIds = new Map();
  constructor({ actorIds, enemies, strings, origins }, keys, items) {
    this.meta = { actorIds, enemies, strings, origins };
    this.keys = keys;
    this.items = items;
  }
  // 跨线程只传重排所需的索引。字符串和来源必须与所加载程序的元数据共用。
  snapshot() {
    const { keys, items, bindings, originIds } = this;
    return { keys, items, bindings, originIds };
  }
  static restore(meta, { keys, items, bindings, originIds }) {
    const compiler = new TimelineCompiler(meta, keys, items);
    compiler.bindings = bindings;
    compiler.originIds = originIds;
    return compiler;
  }
  // 重新排程只会追加字符串与来源。保持两端的索引顺序与共享内存中已保存的编号一致。
  appendSymbols(strings, origins) {
    for (const text of strings) this.keys.set(text, this.meta.strings.push(text) - 1);
    for (const origin of origins) {
      this.originIds.set(origin.kind + ':' + origin.key, this.meta.origins.push(origin) - 1);
    }
  }
  key(text) {
    return symbolKey(this.keys, this.meta.strings, text);
  }
  origin(kind, key, action) {
    const name = kind + ':' + key;
    let id = this.originIds.get(name);
    if (id === undefined) {
      id = this.meta.origins.push({ kind, key, action }) - 1;
      this.originIds.set(name, id);
    }
    return id;
  }
  replacement(commands) {
    const { timeline, casts } = this.compile(commands);
    return { data: encodeTimeline(timeline), casts };
  }
  // 记录物理输入的变化，按住、取消、缓存和接续全部在战斗中逐帧判断。
  recording({ inputs, fromFrame, probe, fullReceipts = false }, actorId) {
    const frames = [];
    for (const input of inputs) {
      const { recordedControlSwitch: control, recordedDodge: dodge } = input;
      if (
        !control &&
        !dodge &&
        !input.recordedJump &&
        !input.skillButtonEvents &&
        !input.attackButtonChanges &&
        !input.consumedAttackPresses
      )
        continue;
      frames.push({
        frame: input.frame,
        control: control && {
          press: control.pressIndex,
          target:
            'rotation' in control
              ? { kind: 'Next', rotation: control.rotation.map(actorId) }
              : { kind: 'Actor', actor: actorId(control.operatorId) },
        },
        jump: input.recordedJump?.pressIndex,
        dodge: dodge && {
          press: dodge.pressIndex,
          id: this.key(dodge.dodgeId),
          origin: this.origin('dash', dodge.dodgeId, 'dash:' + dodge.dodgeId),
          moving: dodge.hasMovementInput,
        },
        buttons: (input.skillButtonEvents ?? []).map(e => ({
          press: e.pressIndex,
          time_us: e.timeUs,
          edge:
            e.kind === 'combo'
              ? { kind: 'Combo' }
              : {
                  kind: e.kind[0].toUpperCase() + e.kind.slice(1),
                  actor: actorId(e.operatorId),
                },
        })),
        attacks: (input.attackButtonChanges ?? []).map(e =>
          e.kind === 'press'
            ? { kind: 'Press', press: e.pressIndex }
            : { kind: e.kind === 'reset' ? 'Reset' : 'Release' },
        ),
        consumed: input.consumedAttackPresses ?? [],
      });
    }
    return {
      from: fromFrame,
      full_receipts: fullReceipts,
      frames,
      probe:
        probe &&
        Array.from(probe.values(), jump => ({
          frame: jump.frame,
          actor: actorId(jump.operatorId),
        })),
    };
  }
  // 递归段只预留身份。沿用首段的输入操作，实际程序及是否能接续由内核逐帧决定。
  reserveTrial(plan, inputs, casts) {
    const [first, ...rest] = plan.castIds;
    if (!rest.length || new Set(plan.castIds).size !== plan.castIds.length)
      throw Error('continuation plan requires at least two unique cast IDs');
    const seed = casts.findIndex(cast => cast?.id === first);
    if (seed < 1) throw Error(`continuation plan cast '${first}' must match exactly one input`);
    if (plan.mode !== 'recursive') return;
    const ids = new Set(casts.slice(1).map(cast => cast.id));
    for (const id of rest)
      if (ids.has(id)) throw Error(`recursive input '${id}' is already scheduled`);
    const template = inputs[seed - 1];
    inputs.splice(
      seed,
      0,
      ...rest.map(id => ({
        ...template,
        board: [],
        seed: undefined,
        seed_id: [],
        origin: this.origin('cast', id, id),
      })),
    );
    casts.splice(seed + 1, 0, ...rest.map(id => ({ ...casts[seed], id, anchor: null })));
  }
  placementTrial(plan, castIds, casts) {
    const members = plan.castIds.map(id => {
      const index = castIds.get(id);
      if (!index) throw Error(`continuation plan cast '${id}' must match exactly one input`);
      return index;
    });
    if (members.some(index => casts[index].actor !== casts[members[0]].actor))
      throw Error('continuation plan inputs must belong to the same operator');
    for (const index of members.slice(1)) casts[index].anchor = null;
    const mode =
      plan.mode === 'recursive'
        ? {
            kind: 'Recursive',
            terminal: this.key(plan.terminalSkillKey),
            allowed: plan.allowedSkillKeys.map(key => this.key(key)),
          }
        : { kind: plan.mode === 'compact' ? 'Compact' : 'Continuation' };
    return { casts: members, mode };
  }
  compile(c, initialBindings) {
    const actorId = id => {
      const actor = this.meta.actorIds.indexOf(id) + 1;
      requireRule(actor, 'unknown event target ' + id);
      return actor;
    };
    const order = (a, b) => a.frame - b.frame;
    const targetSwitches = c.enemyTargetSwitches
      .map(m => {
        const index = this.meta.enemies.indexOf(m.targetId);
        requireRule(index !== -1, 'unknown enemy in target switch');
        return { frame: m.frame, index };
      })
      .sort((a, b) => a.frame - b.frame);
    // 同帧手动切人使用最后一次标记。0 表示清空主控。
    const scheduled = new Map();
    for (const { frame, operatorId } of c.operatorControl.scheduledSwitches) {
      const actor = operatorId === null ? 0 : this.meta.actorIds.indexOf(operatorId) + 1;
      requireRule(operatorId === null || actor !== 0, 'unknown control target');
      if (frame >= c.initialFrame) scheduled.set(frame, actor);
    }
    const switches = [...scheduled]
      .sort((a, b) => a[0] - b[0])
      .map(([frame, actor]) => ({ frame, actor }));
    const casts = [null];
    const inputs = c.inputs.map((press, i) => {
      requireRule(
        Number.isInteger(press.frame) &&
          press.frame >= c.initialFrame &&
          (!i || press.frame >= c.inputs[i - 1].frame),
        'input ordering',
      );
      const key = press.bindingKey;
      const binding = initialBindings ? initialBindings[i] : this.bindings.get(key);
      requireRule(binding, 'unbound skill input ' + press.castId);
      if (initialBindings) this.bindings.set(key, binding);
      casts.push({
        actor: binding.actor,
        skill: binding.skill,
        id: press.castId,
        frame: press.frame,
        anchor: press.castId,
      });
      const seed = press.simulationInputs?.randomSeed;
      return {
        ...binding,
        allowed_forms: c.allowedForms?.get(press.castId)?.map(key => this.key(key)) ?? [],
        seed,
        seed_id:
          seed === undefined
            ? []
            : Array.from({ length: press.castId.length }, (_, j) => press.castId.charCodeAt(j)),
        order: press.declarationOrder,
        origin: this.origin('cast', press.castId, press.castId),
        frame: press.frame,
      };
    });
    if (c.trial) this.reserveTrial(c.trial, inputs, casts);
    const castIds = new Map(casts.slice(1).map((cast, i) => [cast.id, i + 1]));
    const trial = c.trial ? this.placementTrial(c.trial, castIds, casts) : undefined;
    const groups = c.skillInputGroups.map(g => {
      const members = g.castIds.map(id => castIds.get(id));
      // 禁用的组头仍控制整组时间，只有第一个启用成员拥有该锚点。
      for (const [i, cast] of members.entries()) {
        casts[cast].anchor = i === 0 ? g.anchorCastId : null;
        casts[cast].group = true;
      }
      return { anchor: this.key(g.anchorCastId), casts: members };
    });
    const dashes = c.dodgeInputs
      .map(d => ({
        actor: this.meta.actorIds.indexOf(d.operatorId) + 1,
        frame: d.frame,
        id: this.key(d.dodgeId),
        origin: this.origin('dash', d.dodgeId, 'dash:' + d.dodgeId),
        backward: d.direction === 'backward',
        success: d.kind === 'perfectDodgeSuccess',
      }))
      .sort((a, b) => a.frame - b.frame || Number(a.success) - Number(b.success));
    const external = c.externalEvents
      .flatMap(event => {
        switch (event.kind) {
          case 'pickup':
            return [];
          case 'operatorHit':
            return [
              { frame: event.frame, actor: actorId(event.operatorId), operation: { kind: 'Hit' } },
            ];
          case 'comboCooldownControl':
            return event.operatorIds.map(id => ({
              frame: event.frame,
              actor: actorId(id),
              operation: { kind: 'Cooldown', ready: event.mode === 'ready' },
            }));
          default:
            throw new Unsupported('external event ' + event.kind);
        }
      })
      .sort(order);

    const timeline = {
      inputs,
      groups,
      trial,
      recording: c.recording && this.recording(c.recording, actorId),
      items: this.items,
      external,
      dashes,
      switches,
      target_switches: targetSwitches,
      pickups: c.externalEvents
        .filter(e => e.kind === 'pickup')
        .map(e => {
          const actor = this.meta.actorIds.indexOf(e.operatorId) + 1;
          requireRule(actor && e.group, 'pickup requires an operator and group');
          return { frame: e.frame, actor, group: this.key(e.group) };
        })
        .sort((a, b) => a.frame - b.frame),
      origin_keys: this.meta.origins.map(o =>
        !o?.action || o.kind === 'environment' ? 0 : this.key(o.action),
      ),
    };
    return { timeline, casts };
  }
}
