import { encodeBattle } from './codec.mjs';
import { TimelineCompiler, symbolKey } from './timeline.mjs';
import { compileCatalogBurst, compileReactions } from './infliction.mjs';
import { compileCommand, predicate } from './commands.mjs';
import { semanticRule } from './semantic.mjs';
import { damageProcessor, damageTags, panelBonuses } from './damage-plan.mjs';
import { compileHitMarks } from './hit-marks.mjs';
import { ABI, tag, values } from './schema.mjs';
import {
  childCallSite,
  compileBattle,
  bindMacroParameters,
  DAMAGE_RESISTANCE_ATTRIBUTES,
  compileCatalogBuff,
  POISE_BREAK_BUFF_ID,
  FINISHER_ELIGIBILITY_BUFF_ID,
  OPERATOR_ATTRIBUTES,
  ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE,
  summarizeModifierCondition,
  ABILITY_EVENT_ACTION_CONTEXT_BINDINGS,
  standardGameplayTags,
} from './prepare.ts';

import { Unsupported, requireRule } from './errors.mjs';
import { literal, expr, pascal, elements } from './operands.mjs';
export { Unsupported };
const elementById = new Map(
  elements.map(element => [element.id, { ...element, program: compileCatalogBuff(element) }]),
);

// 编号在程序内唯一，0 留给缺省值。动态实体、Buff 和施放另有各自的运行时身份。
export class Builder {
  constructor(compiled, traceNodes) {
    this.compiled = compiled;
    this.traceNodes = traceNodes;
    this.enemy = compiled.enemyPrograms.values().next().value;
    this.code = [];
    this.skills = [];
    this.skillOrders = [null];
    this.summons = [];
    this.effects = [];
    this.hits = [];
    this.curves = [];
    this.meta = {
      actorIds: compiled.operators.map(o => o.operatorId),
      enemies: [...compiled.enemyPrograms.keys()],
      strings: [null],
      origins: [null],
      instructions: [null],
      skills: [null],
      summons: [null],
      buffs: [null],
      curves: [null],
      hits: [null],
      damageSources: [undefined],
    };
    this.keys = new Map();
    this.byId = new Map();

    this.combos = [];
    this.semanticRules = [];
    this.skillCache = new Map();
    this.childCache = new WeakMap();
    this.entityCache = new Map();
    this.buffScopes = new Map();
    this.buffCatalogs = [];
    this.textValues = new Set();
    this.inflictions = new Map();
  }
  key(text) {
    return symbolKey(this.keys, this.meta.strings, text);
  }
  gameplayTags(items = []) {
    const tags = new Set();
    for (const item of items) {
      const path = item.split('/');
      while (path.length) {
        tags.add(this.key(path.join('/')));
        path.pop();
      }
    }
    return [...tags];
  }
  tagFilter(query) {
    return { mode: { kind: pascal(query.queryType) }, tags: query.tags.map(t => this.key(t)) };
  }
  tagQuery(name) {
    return this.tagFilter(standardGameplayTags.getQuery(name));
  }
  tagImmunity(tag) {
    const query = standardGameplayTags.getImmunity(tag);
    return query && this.tagFilter(query);
  }
  origin(kind, key, action) {
    return this.meta.origins.push({ kind, key, action }) - 1;
  }
  value(node, fallback) {
    const x = expr(node);
    if (Number.isFinite(x)) return literal(x);
    if (x?.kind === 'constant') return literal(x.value);
    if (x?.kind === 'blackboard' || x?.blackboardKey !== undefined)
      return {
        kind: 'Variable',
        key: this.key(x.key ?? x.blackboardKey),
        fallback: x.fallback ?? fallback,
        negate: !!x.negate,
      };
    throw new Unsupported('numeric operand ' + (x?.kind ?? JSON.stringify(x)));
  }
  stringAssignments(values = {}) {
    return Object.entries(values)
      .filter(([, value]) => typeof value === 'string')
      .map(([key, value]) => {
        this.textValues.add(value);
        return { key: this.key(key), value: this.key(value) };
      });
  }
  initialBoard(values = {}) {
    return Object.entries(values)
      .filter(([, v]) => typeof v !== 'string')
      .map(([key, value]) => {
        requireRule(Number.isFinite(value), 'invalid initial blackboard value: ' + key);
        return { key: this.key(key), value };
      });
  }
  assignments(values = {}) {
    return Object.entries(values)
      .filter(([, v]) => typeof v !== 'string')
      .map(([k, v]) => ({
        key: this.key(k),
        value: this.value(v),
      }));
  }
  binding(name) {
    const binding = ABILITY_EVENT_ACTION_CONTEXT_BINDINGS[name];
    return {
      input_source: binding?.inputTarget === 'eventSource',
      trigger: !binding?.triggerTarget ? 0 : binding.triggerTarget === 'eventSource' ? 1 : 2,
    };
  }
  hook(handler, scope, origin, board) {
    const name = handler.event ?? handler.abilityEvent;
    return {
      ...this.binding(name),
      event: tag('Signal', name),
      priority: handler.priority ?? 0,
      origin,
      pc: this.sequence(handler.sequence, scope),
      board,
    };
  }
  passive(def, scope, initializers, hooks) {
    const origin = this.origin('passive', def.key, 'passive:' + def.key);
    const board = this.initialBoard(def.initialBlackboard);
    initializers.push({
      origin,
      text: this.stringAssignments(def.initialBlackboard),
      action: { kind: 'Passive', enable: this.sequence(def.enableSequence, scope) },
      board,
    });
    for (const h of def.abilityEventResponses ?? []) hooks.push(this.hook(h, scope, origin, board));
  }
  replacement(slot) {
    return {
      slot: this.key(slot.skillSlotKey),
      target: this.key(slot.targetSkillKey),
      revert: slot.revertedSkillKey ? this.key(slot.revertedSkillKey) : 0,
      inherit: !!slot.inheritOriginSkillCooldownProgress,
      cache: slot.cacheTimeSeconds,
    };
  }
  spModifiers(items = []) {
    return items.map(m => ({
      attribute: tag('SpAttribute', m.attribute),
      multiply: m.operation === 'multiplier',
      refund: !!m.applyToReturnSpGain,
      value: this.value(m.value),
    }));
  }
  // 每个干员、敌人和场景各有自己的 Buff 名字空间。变量引用与直接引用共用同一张表。
  buffScope({ who, enemy }) {
    const owner = enemy ?? who;
    let scope = this.buffScopes.get(owner);
    if (!scope) {
      scope = { who, enemy, effects: new Map(), catalog: 0 };
      this.buffScopes.set(owner, scope);
    }
    return scope;
  }
  effectReference(operand, scope) {
    const id = expr(operand);
    if (typeof id === 'string') {
      const index = this.findEffect(id, scope);
      return index ? { kind: 'Defined', index } : { kind: 'Missing', id: this.key(id) };
    }
    requireRule(id?.blackboardKey, 'missing Buff variable');
    const local = this.buffScope(scope);
    if (!local.catalog) local.catalog = this.buffCatalogs.push({ scope: local, entries: [] });
    return {
      kind: 'Variable',
      key: this.key(id.blackboardKey),
      catalog: local.catalog,
    };
  }
  linkBuffCatalogs() {
    // 变量里的 Buff ID 来自字符串赋值，或来自事件中实际出现的 Buff。
    // 引入的定义还可能带来新字符串和新作用域，直到引用闭合。
    let count;
    do {
      count = this.textValues.size;
      for (const catalog of this.buffCatalogs) {
        catalog.entries.length = 0;
        for (const name of this.textValues) {
          const index = this.findEffect(name, catalog.scope);
          if (index) catalog.entries.push(index);
        }
      }
    } while (count !== this.textValues.size);
    return this.buffCatalogs.map(({ entries }) => ({ entries }));
  }
  effect(id, scope) {
    const index = this.findEffect(id, scope);
    requireRule(index, 'missing definition ' + id);
    return index;
  }
  findEffect(id, scope) {
    const { effects } = this.buffScope(scope);
    const known = effects.get(id);
    if (known) return known;
    const actor = this.compiled.operators[scope.who - 1];
    const roleDef = elementById.get(id);
    const generated =
      scope.enemy?.birthBuffs?.definitions[id] ??
      actor?.buffDefinitions[id] ??
      this.compiled.sceneInitialization?.buffDefinitions[id];
    // 有正式动作图的法术爆发使用技能定义。其余公共附着、异常使用内置目录。
    const catalog = roleDef?.role.kind === 'elementalBurst' && generated ? undefined : roleDef;
    const def = catalog ? catalog.program : generated;
    if (!def) return;
    const idx = this.effects.push(null);
    effects.set(id, idx);
    this.textValues.add(id);
    const {
      presentation,
      childPresentations,
      maxStackCount,
      stackingType,
      attributeModifiers,
      damageModifiers,
    } = def;
    this.meta.buffs.push({
      id,
      role: roleDef?.role.kind,
      catalogInfliction: !!catalog,
      def: {
        id,
        presentation,
        childPresentations,
        maxStackCount,
        stackingType,
        attributeModifiers,
        damageModifiers: damageModifiers?.map(({ processors, enabledSide }) => ({
          processors,
          enabledSide,
        })),
      },
    });
    const inner = {
      who: scope.who,
      enemy: scope.enemy,
      buff: id,
      snapshots: [],
    };
    const lifecycle = def.lifecycleSequences ?? {};
    const programs = name => {
      const calls = catalog?.actions?.[name];
      if (calls) {
        requireRule(!def.lifecycleSequences, 'mixed Buff lifecycle ' + id);
        const sequence = [];
        for (const action of calls) {
          let op;
          if (action.kind === 'triggerSpellBurst') {
            requireRule(
              catalog.spellBurst?.burstType === action.burstType,
              'invalid spell burst ' + id,
            );
            op = compileCatalogBurst(this, catalog, inner);
          } else {
            op = compileCommand(this, { kind: action.kind, parameters: action }, inner, {
              callSite: id,
              node: name,
              meta: {},
            });
          }
          this.meta.instructions.push({ name: action.kind });
          sequence.push(this.code.push({ op, next: 0 }));
        }
        return sequence;
      }
      return (lifecycle[name] ?? []).map(seq => this.sequence(seq, { ...inner, phase: name }));
    };
    const effect = {
      immunity: def.ignoreTagImmune
        ? []
        : (def.applyTags ?? []).map(t => this.tagImmunity(t)).filter(Boolean),
      adding_cooldown:
        def.addingCooldownSeconds === undefined ? undefined : this.value(def.addingCooldownSeconds),
      ignore_cooldown: !!def.ignoreAddingCooldown,
      clock: { kind: def.timeClock === 'self' ? 'Local' : pascal(def.timeClock ?? 'default') },
      text: this.stringAssignments(def.blackboard),
      snapshots: inner.snapshots,
      timeline: [],
      replacements: (def.skillSlotReplacements ?? []).map(s => this.replacement(s)),
      shared_sp: this.spModifiers(def.sharedSpGainModifiers),
      id: this.key(id),
      group: this.key(def.stackingKey ?? id),
      shields: [],
      ignite: [],
      stack: { kind: pascal(def.stackingType) },
      max: this.value(def.maxStackCount ?? 0),
      priority: this.value(def.priority ?? 0),
      duration: this.value(def.durationSeconds ?? -1),
      interval: this.value(def.triggerIntervalSeconds ?? -1),
      wait: !!def.waitFirstTriggerInterval,
      count: this.value(def.maxTriggerCount ?? 0),
      initial: this.initialBoard(def.blackboard),
      modifiers: [],
      damage: [],
      healing: [],
      poise: [],
      tags: this.gameplayTags(def.applyTags),
      exact_tags: (def.applyTags ?? []).map(t => this.key(t)),
      start: [],
      enable: [],
      on_enable: [],
      on_disable: [],
      release: [],
      before_enhance: [],
      dispelled: [],
      dispel_level: def.dispelLevel,
      enhanced: [],
      after: [],
      trigger: [],
      finish: [],
      hooks: [],
      attachment: roleDef?.role.kind === 'elementalAttachment' ? this.key(roleDef.role.element) : 0,
    };
    this.effects[idx - 1] = effect;
    for (const m of def.healModifiers ?? []) {
      effect.healing.push({
        healer: m.enabledSide === 'healer',
        condition: this.sequence(m.condition, inner),
        processors: m.processors.map(proc => {
          if (proc.kind === 'modifyHealingIncrease')
            return {
              kind: 'Increase',
              healer: proc.side === 'healer',
              addition: this.value(proc.addition),
            };
          requireRule(proc.kind === 'modifyCalculationResult', 'heal processor ' + proc.kind);
          return {
            kind: 'Scale',
            multiplier: this.value(proc.baseMultiplier),
            count: this.value(proc.multiplierCount),
          };
        }),
      });
    }
    for (const m of def.poiseModifiers ?? []) {
      effect.poise.push({
        side: tag('Side', m.enabledSide),
        condition: this.sequence(m.condition, inner),
        processors: m.processors.map(proc => {
          requireRule(proc.kind === 'modifyPoiseScalar', 'poise processor ' + proc.kind);
          return {
            side: tag('Side', proc.side),
            slot: { kind: pascal(proc.values.slot) },
            value: this.value(proc.values.value),
          };
        }),
      });
    }
    effect.timeline = this.timeline(def.scheduledSequences ?? [], inner);
    for (const shield of def.shields ?? []) {
      const { value } = shield;
      effect.shields.push({
        source: value.attributeSource === 'buffSource',
        attribute: value.attribute ? this.key(value.attribute) : 0,
        multiplier: this.value(value.multiplier ?? 0),
        addition: this.value(value.addition ?? value),
        count: this.value(shield.absorbCount),
        infinite: shield.infinityValue,
        absorb_all: shield.absorbAllDamageWhenConsumed,
        remove_buff: shield.removeBuffWhenConsumed,
        priority: shield.priority === 'prioritizeConsume',
        absorptions: shield.damageAbsorptions.map(a => ({
          element: this.key(a.damageType),
          ratio: this.value(a.ratio),
          scale: this.value(a.scale),
        })),
      });
    }
    const damageInfo = [];
    this.meta.buffs[idx].damageInfo = damageInfo;
    for (const mod of def.damageModifiers ?? []) {
      const condition = mod.condition;
      const pc = this.sequence(condition, inner);
      const check = condition?.entry ? condition.graph.nodes.get(condition.entry) : null;
      const next = check?.next ? condition.graph.nodes.get(check.next) : null;
      const cmp =
        next?.action.kind === 'checkCondition' && !next.next
          ? expr(next.action.parameters.condition)
          : null;
      const guard =
        check?.action.kind === 'checkCondition' &&
        cmp?.kind === 'actionValueCompare' &&
        expr(cmp.left)?.kind === 'blackboard' &&
        expr(cmp.right)?.kind === 'constant';
      const leaf =
        check?.action.kind === 'checkCondition' ||
        (check?.action.kind === 'conditional' &&
          !check.action.whenFalse &&
          !check.action.parameters.alwaysNext &&
          check.action.whenTrue.$sequence === null);
      const gate = leaf && (!check.next || guard) ? expr(check.action.parameters.condition) : null;
      damageInfo.push(
        condition
          ? {
              summary: summarizeModifierCondition(condition),
              damageTypes: gate?.kind === 'eventDamageTypeIn' ? gate.damageTypes : undefined,
            }
          : undefined,
      );
      effect.damage.push({
        gate: guard && gate?.kind === 'eventDamageTypeIn' ? this.code[pc - 1].next : 0,
        side: tag('Side', mod.enabledSide),
        condition: pc,
        processors: mod.processors.map(proc => damageProcessor(this, proc)),
      });
    }
    for (const k of Object.keys(lifecycle))
      requireRule(
        [
          'start',
          'enable',
          'duringEnable',
          'disable',
          'release',
          'trigger',
          'finish',
          'beforeEnhance',
          'afterEnhance',
          'enhanceChanged',
          'dispelled',
        ].includes(k),
        'lifecycle ' + k,
      );
    for (const mod of def.attributeModifiers ?? []) {
      effect.modifiers.push({
        selector:
          typeof mod.attribute === 'string'
            ? { kind: 'Specific', key: this.key(mod.attribute) }
            : { kind: pascal(mod.attribute.kind) },
        converted: mod.source === 'converted',
        slot: { kind: pascal(mod.slot) },
        value: this.value(mod.value),
      });
    }
    effect.ignite = (def.igniteEventResponses ?? []).map(r => ({
      signal: this.key(r.igniteType),
      end: !!r.finishAfterIgnited,
      entries: r.sequences.map(seq => this.sequence(seq, inner)),
    }));
    effect.start = programs('start');
    effect.enable = programs('duringEnable');
    effect.on_enable = programs('enable');
    effect.on_disable = programs('disable');
    effect.release = programs('release');
    effect.before_enhance = programs('beforeEnhance');
    effect.dispelled = programs('dispelled');
    effect.enhanced = programs('enhanceChanged');
    effect.after = programs('afterEnhance');
    effect.trigger = programs('trigger');
    effect.finish = programs('finish');
    effect.hooks = (def.abilityEventResponses ?? []).map(h => this.hook(h, inner, 0, []));
    return idx;
  }
  summon(id, scope, def) {
    const owner = this.compiled.operators[scope.who - 1];
    requireRule(def, 'unknown summon ' + id);
    const cache = scope.who + ':' + id;
    let variants = this.entityCache.get(def);
    if (!variants) this.entityCache.set(def, (variants = new Map()));
    if (variants.has(cache)) return variants.get(cache);
    const part = def.soul;
    requireRule(
      !part || (!part.useMainBodyHp && part.damageTransferType === 'sharedDamage'),
      'Soul requires independent SharedDamage HP',
    );
    requireRule(['infinite', 'limited'].includes(def.lifetime.kind), 'summon lifetime');
    const idx = this.summons.push(null);
    variants.set(cache, idx);
    this.meta.summons.push({ id });
    const inner = { who: scope.who, entity: id },
      initializers = [],
      hooks = [];
    for (const ps of def.passiveSkills ?? []) this.passive(ps, inner, initializers, hooks);
    const programs = Object.values(def.childSkills ?? {});
    if (def.childSkill) programs.unshift(def.childSkill);
    const children = programs
      .filter((p, i) => programs.findIndex(q => q.skillId === p.skillId) === i)
      .map(p => this.childSkill(p, scope.who, owner?.pickups?.get(id)));
    this.summons[idx - 1] = {
      id: this.key(id),
      actor: scope.who,
      faction: def.faction === undefined ? 0 : tag('Faction', def.faction),
      children,
      default_child: def.childSkill ? children[0] : 0,
      infinite: def.lifetime.kind === 'infinite',
      limited_count: def.maxStackingCount !== undefined,
      text: this.stringAssignments(def.blackboard),
      soul: part && {
        hp_key: this.key(part.soulHpBlackboardKey),
        initial_damage: part.damageRatio,
        initial_poise: part.poiseRatio,
        damage: this.value(part.soulDamageRatio),
        poise: this.value(part.soulPoiseRatio),
        main_poise: !!part.useMainBodyPoise,
        direct_buff: !!part.canBeDirectlyBuffed,
        individual_exclude: !!part.asIndividualInExcludeTargetProcessor,
        individual_hit: !!part.canBeHitIndividually,
        normal_only: !!part.onlyHitByNormalAttack,
        block_angle: part.halfBlockAngle ?? 0,
      },
      release: def.deathReleaseDelaySeconds ?? 0,
      ttl: this.value(def.lifetime.durationSeconds ?? -1),
      max: this.value(def.maxStackingCount ?? -1),
      board: this.initialBoard(def.blackboard),
      tags: this.gameplayTags(def.bornTags),
      initializers,
      hooks,
    };
    return idx;
  }
  // 独立条件与对应的动作序列同属一张图，子调用需有自己的命中和诊断路径。
  condition({ condition, sequence }, scope, consumer) {
    const visit = (entry, port, parent) =>
      this.sequence(
        { graph: sequence.graph, entry, callSite: childCallSite(sequence.callSite, parent, port) },
        scope,
      );
    return predicate(this, condition, scope, visit, consumer);
  }
  sequence(seq, scope, macro, active) {
    if (!seq?.entry) return 0;
    active ??= new Set();
    // 同一子图被不同的调用点引用时，命中身份和诊断路径各自独立。
    const sites = new Map();
    const identity = id => macro?.identities?.[id] ?? id;
    const visit = (entry, site = seq.callSite) => {
      if (entry == null) return 0;
      const node = seq.graph.nodes.get(entry);
      if (!node) throw Error('No action at ' + entry);
      if (active.has(node)) throw new Unsupported('recursive action graph');
      let entries = sites.get(site);
      if (!entries) sites.set(site, (entries = new Map()));
      const existing = entries.get(entry);
      if (existing !== undefined) return existing;
      active.add(node);
      const action = macro?.substitute ? macro.substitute(node.action) : node.action;
      const id = identity(entry);
      const pc = this.code.push(null);
      entries.set(entry, pc);
      const meta = { name: action.kind };
      if (this.traceNodes)
        this.traceNodes[pc] = { program: seq.graph, nodeId: entry, invocation: site, action };
      this.meta.instructions.push(meta);
      let op;
      try {
        const childSite = (port = 0, parent = id) => childCallSite(site, parent, port);
        if (action.kind === 'callMacro' || action.kind === 'callResource') {
          // 提取的宏沿用原节点的命中身份。独立的宏或资源在调用处另开一层路径。
          const resource = action.kind === 'callResource';
          const bindings = resource ? undefined : action.nodeBindings;
          const inline = bindings !== undefined;
          const body = this.sequence(
            {
              graph: resource ? action.entry.graph : seq.graph,
              entry: resource ? action.entry.entry : action.entry,
              callSite: inline ? site : childSite(),
            },
            scope,
            {
              substitute:
                !resource && action.arguments ? bindMacroParameters(action.arguments) : undefined,
              identities: inline
                ? Object.fromEntries(
                    Object.entries(bindings).map(([node, original]) => [node, identity(original)]),
                  )
                : undefined,
            },
            active,
          );
          op = { kind: 'Call', body, inline };
        } else {
          const child = (next, port, parent) =>
            next == null ? 0 : visit(next, childSite(port, parent));
          op = compileCommand(this, action, scope, {
            visit: child,
            meta,
            callSite: site,
            node: id,
          });
        }
      } catch (error) {
        if (!(error instanceof Unsupported)) throw error;
        throw new Unsupported(site + ' / ' + action.kind + ': ' + error.message);
      }
      this.code[pc - 1] = { op, next: visit(node.next, site) };
      active.delete(node);
      return pc;
    };
    return visit(seq.entry);
  }
  childSkill(def, who, binding) {
    // 同名回调的发射点、动作图和匿名命中键均属于编译后的具体定义。
    // 同一份定义只需按干员和拾取绑定分组，施放身份由 Rust 在登记时记录。
    requireRule(def, 'missing child skill program');
    let programs = this.childCache.get(def);
    if (!programs) this.childCache.set(def, (programs = new Map()));
    // 拾取绑定由所属干员逐实体创建，已有绑定时它本身即可区分施放来源。
    return this.compileSkill(def, who, programs, binding ?? who, true, binding);
  }
  skill(def, who) {
    requireRule(def, 'missing skill program');
    // 场景编译器已让同一构筑下的常规施放指向模板，自定义块各有独立程序。
    return this.compileSkill(def, who, this.skillCache, def, false);
  }
  compileSkill(def, who, programs, key, auxiliary, binding) {
    if (programs.has(key)) return programs.get(key);
    const costs = def.costs ?? [];
    if (auxiliary && def.castResource) {
      const { cost, maxChargeTime } = def.castResource;
      requireRule(
        cost?.value === 0 && cost?.availabilityThreshold === 0 && maxChargeTime === 1,
        'invalid auxiliary skill resource configuration',
      );
    }
    requireRule(
      costs.every(c => ['sp', 'ultimateEnergy'].includes(c.resource)),
      'skill cost',
    );
    const category = auxiliary ? 'auxiliary' : def.skillType;
    const id = this.skills.push(null);
    programs.set(key, id);
    const scope = { who, skill: id, snapshots: [] };
    if (binding?.skillId === def.skillId) {
      const seq = def.timelineActions[binding.sequenceIndex]?.sequence;
      const action = seq?.entry == null ? undefined : seq.graph.nodes.get(seq.entry)?.action;
      if (action?.kind === 'aura')
        scope.pickup = { group: binding.group, parameters: action.parameters };
    }
    this.meta.skills.push({
      id: def.skillId,
      level: def.skillLevel,
      who,
      category,
      initial: def.initialBlackboard,
    });
    const timeline = this.timeline(def.timelineActions, scope);
    const route = def.switchToBuffCast;
    let guard = 0;
    if (route?.condition) {
      const condition = this.condition(route, scope, route.sequence.callSite);
      this.meta.instructions.push({ name: 'checkCondition', check: route.condition.kind });
      guard = this.code.push({ op: { kind: 'Test', condition }, next: 0 });
    }
    this.skills[id - 1] = {
      snapshots: scope.snapshots,
      origin: this.origin('skill', def.skillId, def.skillId),
      tags: (def.skillTags ?? []).map(t => this.key(t)),
      additional: def.normalSkillSubType === 'additionalNormalSkill',
      transition: this.key(def.executionSkillId ?? def.skillId),
      native: def.nativeSkillType ? tag('Native', def.nativeSkillType) : 0,
      block: def.timelineBlockFrames ?? 0,
      active_boundary: def.exclusiveFrame !== undefined,
      default_enemy: def.defaultTarget === 'enemy',
      costs: costs.map(cost => ({ sp: cost.resource === 'sp', value: cost.value })),
      buff_cast: route && {
        categories: route.currentSkillTypes?.map(t => tag('Category', t)),
        locked: !!route.requiresCurrentSkillNotInterruptible,
        cast: !!route.asSkillCast,
        condition: guard,
        entry: this.sequence(route.sequence, scope),
      },
      object_cooldown: auxiliary ? Math.max(0, def.castResource?.cooldownSeconds ?? 0) * 30 : 0,
      element: def.element ? this.key(def.element) : 0,
      order: this.skillOrders[who].get(def.skillId) ?? 0,
      follow: def.timelineBlockFollowUpSkillId ? this.key(def.timelineBlockFollowUpSkillId) : 0,
      preserve: !!def.dontInterruptCombo,
      switch_to_center: !!def.switchToCenterBeforeCast,
      record: def.offsetRecordFrame ?? -1,
      default_owner: def.defaultTarget === 'owner',
      smart: def.smartTarget && { kind: pascal(def.smartTarget) },
      id: this.key(def.skillId),
      category: tag('Category', category),
      critical: def.statModifiers?.criticalRate ?? 0,
      staggered: def.statModifiers?.damageToStaggeredEnemyIncrease ?? 0,
      duration: def.naturalDurationFrames ?? -1,
      exclusive: def.exclusiveFrame ?? -1,
      cost_frame: def.costFrame ?? def.castResource?.costFrame ?? -1,
      text: this.stringAssignments(def.initialBlackboard),
      board: this.initialBoard(def.initialBlackboard),
      timeline,
    };
    return id;
  }
  timeline(actions, scope) {
    return actions.map(a => ({
      begin: a.startFrame,
      end: a.endFrame ?? a.startFrame,
      pc: this.sequence(a.sequence, scope),
    }));
  }
  enemyProgram(enemy) {
    const def = enemy.defenderAttributes;

    return {
      armor: enemy.superArmor,
      rank: this.key(enemy.rank),
      hp: enemy.health,
      poise: enemy.stagger.maximum,
      knots: enemy.stagger.knotThresholds,
      recovery_frames: enemy.stagger.brokenDurationFrames,
      enemy_tags: [],
      finisher_sp: enemy.stagger.finisherSpRecovery,
      defense: def.defense,
      breaking: def.breakingAttackDamageTakenMultiplier,
      level: enemy.source.level,
      shelter: def.shelterDamageMultiplier,
      resistances: Object.keys(DAMAGE_RESISTANCE_ATTRIBUTES).map(type => ({
        percent: def.resistances[type].percent,
        taken: def.resistances[type].damageTakenMultiplier,
      })),
    };
  }
  initializer(program, scope) {
    const equipment = 'eventHandlers' in program;
    const init = equipment ? program.initializationSequence : program.sequence;
    const board = equipment ? program.blackboard : program.initialBlackboard;
    const origin =
      init || program.enableSequence
        ? this.origin('initialization', program.key, 'upgrade-initialization:' + program.key)
        : 0;
    const entry = this.sequence(init, scope);
    const action = equipment
      ? {
          kind: 'Equipment',
          enable: this.sequence(program.enableSequence, scope),
          entry,
          handlers: program.eventHandlers.map(h => {
            const origin = this.origin(
              'equipment',
              h.key,
              ['equipment', program.source.kind, program.source.slug, h.key].join(':'),
            );
            const guard = h.condition && this.condition(h, scope, h.key);
            return semanticRule(this, h, this.sequence(h.sequence, scope), guard, origin);
          }),
        }
      : { kind: 'Sequence', entry };
    return { origin, action, board: this.initialBoard(board), text: this.stringAssignments(board) };
  }
  actor(o, index) {
    const who = index + 1,
      scope = { who },
      initializers = [],
      hooks = [];
    const member = this.compiled.resources.squad.find(x => x.operatorId === o.operatorId);
    const panel = o.panel;
    const order = new Map(),
      catalog = [];
    // 固定目录给出同帧推进顺序。实际施放的首份定义决定同名技能共用的冷却配置。
    const directory = new Map(o.skills.map(p => [p.skillId, p]));
    const placed = new Set();
    for (const { program } of o.skillCasts) {
      if (placed.has(program.skillId)) continue;
      placed.add(program.skillId);
      directory.set(program.skillId, program);
    }
    for (const [key, p] of directory) {
      requireRule(o.operatorId === p.operatorId, 'cooldown binding on another operator');
      const native = p.nativeSkillType;
      const transition = this.key(p.executionSkillId ?? key);
      const index = catalog.length + 1;
      catalog.push({
        skill: this.key(key),
        order: index,
        native: native ? tag('Native', native) : 0,
        category: tag('Category', p.skillType),
        transition,
        program: 0,
        additional: p.normalSkillSubType === 'additionalNormalSkill',
        period: p.cooldownFrames ?? -1,
        commit: p.costFrame ?? -1,
      });
      order.set(key, index);
    }
    this.skillOrders.push(order);
    for (const def of o.skills) {
      catalog[order.get(def.skillId) - 1].program = this.skill(def, who);
    }
    for (const program of o.initializationPrograms) {
      initializers.push(this.initializer(program, scope));
    }
    const upgrades = o.upgradeEventPrograms.map(h =>
      semanticRule(
        this,
        h,
        this.sequence(h.sequence, scope),
        undefined,
        this.origin('upgrade', h.key, 'upgrade-event:' + h.key),
        true,
      ),
    );
    for (const ps of o.passivePrograms) this.passive(ps, scope, initializers, hooks);
    for (const h of o.comboConditionPrograms) {
      const binding = ABILITY_EVENT_ACTION_CONTEXT_BINDINGS[h.event];
      requireRule(!h.immediately && binding, 'combo subscription ' + h.event);
      this.combos.push({
        origin: this.origin('combo', h.key, 'native-combo-condition:' + h.key),
        owner: who,
        skill: this.key(h.skillKey),
        slot: this.key(h.skillSlotKey),
        event: tag('Signal', h.event),
        entry: this.sequence(h.sequence, scope),
        initial: this.initialBoard(h.initialValues ?? {}),
        text: this.stringAssignments(h.initialValues ?? {}),
        capture: h.initialValues !== null,
        ...this.binding(h.event),
      });
    }
    for (const cast of o.skillCasts) this.byId.set(cast.castId, cast.program);
    const attackRoute = o.playerActionRoutes?.basicAttack;
    const motion = this.compiled.plungingAttackMotion;
    const plunge = o.plungingAttack;
    const breaking = attackRoute?.skillKeys.find(key =>
      o.skills.some(p => p.skillId === key && p.nativeSkillType === 'breakingAttack'),
    );
    const slots = o.skillSlotGroups
      .filter(g => values.Category[g.input])
      .map(g => ({
        category: tag('Category', g.input),
        key: this.key(g.key),
        skill: this.key(g.baseSkillKey),
        routed: o.playerActionRoutes?.[g.input]?.skillSlotKey === g.key,
        stable: (g.stableSkillKeys ?? [g.baseSkillKey]).map(k => this.key(k)),
        variants: g.replacementSkillKeys.map(k => this.key(k)),
      }));
    const stats = OPERATOR_ATTRIBUTES.map(k => ({
      id: this.key(k),
      factor: this.key(ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE[k]),
      value: panel.attributes[k],
    }));
    const poiseBuff = id => (o.buffDefinitions[id] ? this.effect(id, scope) : 0);
    return {
      hp: o.panel.health,
      upgrades,
      primary: this.key(o.panel.mainAttribute),
      secondary: this.key(o.panel.secondaryAttribute),
      vulnerable: poiseBuff(POISE_BREAK_BUFF_ID),
      finisher: poiseBuff(FINISHER_ELIGIBILITY_BUFF_ID),
      panel: {
        level: panel.level,
        attack: panel.attackBase?.rawValue ?? panel.attackBeforeAttributeScalar,
        percent: panel.attackBase?.baseMultiplier ?? 0,
        flat: panel.attackBase?.baseFinalAddition ?? 0,
        defense: panel.defense ?? 0,
        intensity: panel.artsIntensity ?? 0,
        efficiency: panel.ultimateEnergyGainEfficiency ?? 1,
        poise: panel.staggerDamagePercent ?? 0,
        chance: panel.criticalRate ?? 0,
        increase: panel.criticalDamage ?? 0,
        healing: (panel.combatModifiers ?? [])
          .filter(m => m.kind === 'staticHealingIncrease' && ['output', 'taken'].includes(m.target))
          .map(m => ({ output: m.target === 'output', value: m.value })),
      },
      stats,
      bonuses: panelBonuses(this, o, who),
      has_detail: o.panel.attackDetail !== undefined,
      element: this.key(o.element),
      character_type: o.characterTypeId ? this.key(o.characterTypeId) : 0,
      element_code: { heat: 0, electric: 1, cryo: 2, nature: 3, physical: 4 }[o.element],
      profession: { guard: 0, defender: 2, supporter: 4, caster: 5, vanguard: 7, striker: 8 }[
        o.operatorRole
      ],
      role: this.key(o.operatorRole),
      weapon: this.key(o.weaponType),
      energy: member.ultimateEnergy,
      max_energy: member.maxUltimateEnergy,
      efficiency: member.ultimateEnergyGainMultiplier,
      allowed_energy:
        member.allowedUltimateEnergyRecoveryTags == null
          ? undefined
          : Array.from(member.allowedUltimateEnergyRecoveryTags, k => this.key(k)),
      attacks: (attackRoute?.skillKeys ?? []).map(k => this.key(k)),
      combo_order:
        this.compiled.comboSkillOrder === undefined
          ? index
          : this.compiled.comboSkillOrder.includes(o.operatorId)
            ? this.compiled.comboSkillOrder.indexOf(o.operatorId)
            : this.compiled.comboSkillOrder.length,
      modes: (o.playerActionModes ?? []).map(m => ({
        key: this.key(m.modeId),
        layer: this.key(m.modeLayer),
        active: m.defaultEnabled,
        cache: m.commandMappings?.basicAttack?.cacheTimeSeconds,
        expire: m.commandMappings?.basicAttack?.cacheEndByAction !== false,
        attack: m.commandMappings?.basicAttack
          ? this.key(m.commandMappings.basicAttack.skillId)
          : 0,
        chain: m.normalAttackSkillKeys?.map(k => this.key(k)),
      })),
      dodge: o.dodgeProgram ? this.key(o.dodgeProgram.skillId) : 0,
      plunge: plunge &&
        motion && {
          start: this.key(plunge.startSkillId),
          end: this.key(plunge.endSkillId),
          apex_time: motion.apexTimeSeconds,
          apex_gravity: motion.apexGravity,
          duration: plunge.startDurationSeconds,
          down: plunge.downSpeed ?? motion.downSpeed,
          delay: motion.jumpDelaySeconds,
          height: motion.maxJumpHeight,
          gravity: motion.gravity,
          falling: motion.fallingGravity,
          minimum: motion.minPlungingAttackHeight,
          offset: motion.jumpOffsetFrames,
        },
      dash_buffs: (o.dodgeProgram?.dashBuffs ?? []).map(d => ({
        effect: this.effect(d.buffId, scope),
        board: this.initialBoard(d.blackboard),
        text: this.stringAssignments(d.blackboard),
      })),
      basic: attackRoute?.defaultSkillKey ? this.key(attackRoute.defaultSkillKey) : 0,
      chain: (attackRoute?.normalAttackSkillKeys ?? []).map(k => this.key(k)),
      breaking: breaking ? this.key(breaking) : 0,
      slots,
      catalog,
      cooldown_modifiers: (panel.combatModifiers ?? [])
        .filter(m => m.kind === 'skillCooldownMultiplier')
        .map(m => ({
          categories: [m.skillTypes].flat().map(t => tag('Category', t)),
          value: m.value,
        })),
      board: this.initialBoard(o.initialEntityBlackboard),
      text: this.stringAssignments(o.initialEntityBlackboard),
      initializers,
      hooks,
    };
  }
  control() {
    const c = this.compiled;
    const gate = ({ name, filter, candidates }) => ({
      name: this.key(name),
      filter: this.tagFilter(filter),
      candidates: candidates.map(({ tag, roots }) => ({
        key: this.key(tag),
        roots: roots.map(t => this.key(t)),
      })),
    });
    const gates = c.inputGates;
    return {
      commands: {
        ultimate: c.skillButtonTiming.skillPressingUltimateTime,
        cancel: c.skillButtonTiming.skillPressingCancelTime,
        normal_skill: c.normalSkillCacheSeconds,
        attack: c.attackCacheSeconds.normal,
        dash: c.attackCacheSeconds.dash,
        perfect: c.attackCacheSeconds.perfectDodge,
      },
      cant_jump: this.tagQuery('CantJump'),
      finisher_enabled: this.key('Status/CanBeBreakingAttacked'),
      finisher_disabled: this.key('Status/DisableBreakingAttack'),
      gates: gates && {
        any: gate(gates.any),
        channeling: gate(gates.channeling),
        disarmed: gate(gates.disarmed),
        silence: gate(gates.silence),
        normal_except_additional: gate(gates.normalExceptAdditional),
        normal: gate(gates.normal),
        combo: gate(gates.combo),
        dash: gate(gates.dash),
        immobilized: this.tagQuery('InImmobilized'),
        super_armor: this.key(standardGameplayTags.getTag('SuperArmor')),
      },
      switch_seconds: c.controlSwitchCooldownSeconds,
      enter: this.tagQuery('CantSwitchToCenter'),
      leave: this.tagQuery('CantMainCharSwitched'),
      keep: this.tagQuery('DontInterruptSkillBySwitchIn'),
    };
  }
  targeting() {
    const slots = Array(this.compiled.squadSlotCount).fill(0);
    this.compiled.operators.forEach((op, i) => {
      slots[op.squadSlotIndex] = i + 1;
    });
    // 原生的等血量优先级在正式模拟器中用实例标识打破平局。
    const party = this.meta.actorIds
      .map((_, i) => i + 1)
      .sort((a, b) => (this.meta.actorIds[a - 1] < this.meta.actorIds[b - 1] ? -1 : 1));
    return {
      all: this.tagQuery('IsUnMarkable'),
      hostile: this.tagQuery('IsUnMarkableAnti'),
      friendly: this.tagQuery('IsUnMarkableAlly'),
      can_add_to_soul: this.tagQuery('CanAddToSoul'),
      slots,
      party,
    };
  }
  enemyLife(enemy) {
    const life = enemy.lifecycle;
    return {
      spawn: life.spawnFrame,
      death: life.deathFrame ?? undefined,
      changes: life.presenceChanges,
      birth: (enemy.birthBuffs?.applications ?? []).map(({ buffId, blackboard }) => ({
        effect: this.effect(buffId, { who: 0, enemy }),
        origin: this.origin('enemyBirth', buffId, 'enemy-birth'),
        board: this.initialBoard(blackboard),
        text: this.stringAssignments(blackboard),
      })),
    };
  }
  environment(c) {
    const actorId = id => {
      const actor = this.meta.actorIds.indexOf(id) + 1;
      requireRule(actor, 'unknown event target ' + id);
      return actor;
    };
    const order = (a, b) => a.frame - b.frame;
    const items = c.consumableUses
      .map(use => {
        const item = c.consumables.find(d => d.id === use.consumableId);
        requireRule(item, 'unknown consumable ' + use.consumableId);
        const actor = actorId(use.operatorId);
        const replace = c.consumables
          .filter(d => d.exclusiveGroup === item.exclusiveGroup)
          .flatMap(d => d.applications.map(a => this.key(a.buffId)));
        const origin = this.origin('consumable', use.useId, 'consumable:' + use.useId);
        return {
          frame: use.frame,
          actor,
          id: this.key(use.useId),
          item: this.key(item.id),
          replace,
          buffs: item.applications.map(({ buffId, blackboardValues }) => ({
            effect: this.effect(buffId, { who: actor }),
            origin,
            board: this.initialBoard(blackboardValues),
            text: this.stringAssignments(blackboardValues),
          })),
        };
      })
      .sort(order);
    const scene = (c.sceneInitialization?.programs ?? []).map(s => ({
      entry: this.sequence(s.sequence, { who: 0, enemy: this.enemy }),
      origin: this.origin('scene', s.key, 'scene-initialization:' + s.key),
      board: this.initialBoard(s.initialBlackboard),
      text: this.stringAssignments(s.initialBlackboard),
    }));
    return { items, scene };
  }
  build(scenario, end) {
    return this.buildEditable(scenario, end).plan;
  }
  buildEditable(scenario, end) {
    const c = this.compiled,
      r = c.resources;
    requireRule(c.operators.length <= 4 && c.enemyPrograms.size > 0, 'team or targets');
    const enemyList = [...c.enemyPrograms.values()];
    requireRule(
      Number.isInteger(end) && end <= 2147483647 && end >= c.initialFrame,
      'invalid range',
    );
    const first = this.meta.actorIds.indexOf(c.operatorControl.initialOperatorId) + 1;
    requireRule(first || c.operatorControl.initialOperatorId === null, 'initial control');
    const control = this.control();
    const actors = c.operators.map((o, i) => this.actor(o, i));
    const bindings = c.inputs.map(press => {
      const actor = this.meta.actorIds.indexOf(press.operatorId) + 1;
      const skill = this.byId.get(press.castId);
      requireRule(
        actor && skill && skill.operatorId === press.operatorId && skill.skillId === press.skillId,
        'input identity',
      );
      return {
        actor,
        skill: this.skill(skill, actor),
        automatic:
          c.operatorControl.automaticSwitches &&
          (press.action === 'basicAttack' ||
            ['finisher', 'plungingAttack'].includes(skill.skillType)),
        action: press.action ? tag('Category', press.action) : 0,
        plunge: press.operationType === 'plungingAttack',
        board: this.initialBoard(press.simulationInputs?.initialBlackboard),
        by_skill: !!skill.switchToCenterBeforeCast,
      };
    });
    const t = c.dashTiming;
    const skill_rules = {
      dash: t && {
        offset: t.dashOffsetFrames,
        interval: t.dashInputCooldownFrames,
        repeat: t.dashSecondDashIntervalFrames,
        block: t.blockAttackFramesInDash,
        allow: t.allowAttackAfterFramesInDash,
        perfect_block: t.blockAttackFramesInPerfectDodge,
        perfect_allow: t.allowAttackAfterFramesInPerfectDodge,
        cooldown: t.blockDashAfterPerfectDodgeFrames,
      },
      spent: r.dashEnergy?.spent ?? 0,
      capacity: r.dashEnergy?.capacity ?? undefined,
      overdraft: r.dashEnergy?.inOverdraft ?? false,
      combo_scale: this.key('ComboSkillCooldownScalar'),
      combo_recovery: this.key('ComboSkillCooldownRecoveryScalar'),
      combo_extra: this.key('ComboSkillCooldownFinalAddition'),
      normal_extra: this.key('NormalSkillCooldownAddition'),
      combo_cost: this.key('ComboSkillAtbCostAddition'),
      normal_cost: this.key('AtbCostAddition'),
      normal_gain: this.key('normalAttack'),
      power_gain: this.key('powerAttack'),
    };
    const { items, scene } = this.environment(c);
    const lifetimes = enemyList.map(enemy => this.enemyLife(enemy));
    const catalogs = this.linkBuffCatalogs();
    const reactions = compileReactions(this);

    const random = scenario.battle.random;
    const program = {
      scene,
      initial: c.initialFrame,
      end,
      enemies: enemyList.map(enemy => this.enemyProgram(enemy)),
      lifetimes,
      targeting: this.targeting(),
      automatic_death: c.enemyAutomaticDeath,
      automatic_pickup: c.automaticPickup,
      knock_down: {
        control: this.key(standardGameplayTags.getTag('KnockDown')),
        path: this.gameplayTags([standardGameplayTags.getTag('KnockDown')]),
        immune: this.tagImmunity(standardGameplayTags.getTag('KnockDown')),
        interruption: this.key(standardGameplayTags.getTag('SkillWeaknessInterrupted')),
        time_addition: this.key('KnockDownTimeAddition'),
      },
      control,
      skill_rules,
      first,
      sampled: random?.mode === 'sampled',
      seed: random?.globalSeed ?? 0,
      sp: r.sp,
      max_sp: r.maxSp,
      returned: r.returnedSp,
      sp_efficiency: r.sharedSpGain.baseGainEfficiency,
      regen: r.spRecovery.valuePerSecond,
      pause: r.spRecovery.pauseDuration,
      paused: r.spRecovery.pauseRemaining,
      energy_self: r.normalSkillUltimateEnergy.selfGainPerSp,
      energy_other: r.normalSkillUltimateEnergy.otherGainPerSp,
      energy_on: r.ultimateEnergySystemUnlocked,
      break_origin: this.origin('environment', 'poise', 'poise-break'),
      max_hp_key: this.key('MaxHp'),
      max_poise_key: this.key('MaxPoise'),
      recovery_key: this.key('PoiseRecTime'),
      recovery_scalar_key: this.key('PoiseRecTimeScalar'),
      heal_output_key: this.key('healOutputIncrease'),
      heal_taken_key: this.key('healTakenIncrease'),
      defense_key: this.key('Def'),
      attack_key: this.key('Atk'),
      panel_keys: {
        will: this.key('will'),
        stagger: this.key('KnockDownTimeAddition'),
        speed: this.key('KeywordSpeedUpScalar'),
        slow: this.key('SlowActionSpeedScalar'),
        turn: this.key('TurnRateScalar'),
        damage: damageTags(this),
        resistances: Object.entries(DAMAGE_RESISTANCE_ATTRIBUTES).map(([type, keys]) => ({
          key: this.key(keys.resistance),
          taken: this.key(keys.damageTaken),
          stat: this.key(type === 'physical' ? 'agility' : 'intellect'),
          element: this.key(type),
          normal: this.key(type + 'DamageIncrease'),
          enhanced: this.key(type + 'EnhancedDamageIncrease'),
          vulnerability: this.key(type + 'VulnerabilityIncrease'),
        })),
      },
      weakness_key: this.key('weaknessDamageMultiplier'),
      physical_key: this.key('PhysicalInflictionDamageScalar'),
      ignite_key: this.key('IgniteDamageScalar'),
      level_key: this.key('Level'),
      max_energy_key: this.key('MaxUltimateSp'),
      poise_output_key: this.key('PoiseDamageOutputScalar'),
      poise_taken_key: this.key('PoiseDamageTakenScalar'),
      arts_key: this.key('PhysicalAndSpellInflictionEnhance'),
      energy_key: this.key('UltimateSpGainScalar'),
      offset_frames: c.dashTiming?.skillOffsetFrames ?? 0,
      combos: this.combos,
      semantic_rules: this.semanticRules,
      combo_duration: c.comboSkillPendingInterval * 30,
      trigger_key: this.key('trigger'),
      smart_key: this.key('smart_target'),
      count_key: this.key('count'),
      entity_keys: [...this.keys].filter(([k]) => k.startsWith('EntityBB_')).map(([, id]) => id),
      chance_key: this.key('criticalRate'),
      critical_key: this.key('criticalDamageIncrease'),
      shelter_key: this.key('shelterDamageMultiplier'),
      reactions,
      consumed_type: this.key('consumed_type'),
      infliction_heat: this.key('heat'),
      consumed_layer: this.key('consumed_layer'),
      corrosion_key: this.key('def_decrease'),
      actors,
      skills: this.skills,
      summons: this.summons,
      effects: this.effects,
      catalogs,
      code: this.code,
      hits: this.hits,
      marks: compileHitMarks(this, scenario.battle),
      curves: this.curves,
    };
    const compiler = new TimelineCompiler(this.meta, this.keys, items);
    const { timeline, casts } = compiler.compile(c, bindings);
    const data = encodeBattle({ ...program, timeline });
    // 发布端只保留回执需要的元数据，编译后的计划可直接传给 Worker。
    const meta = {
      ...this.meta,
      casts,
      operatorPanels: c.operators.map(o => o.panel),
      resources: c.resources,
      enemyBaselines: enemyList.map(enemy => ({
        health: enemy.health,
        poise: enemy.stagger.maximum,
      })),
    };
    return {
      compiler,
      plan: { abi: ABI, data, words: data.length, meta, end, initial: c.initialFrame },
    };
  }
}
export function prepareBattle(repository, scenario, end) {
  const compiled = compileBattle(repository, scenario, end);
  return new Builder(compiled).build(scenario, end);
}

// 图定义及节点定位仅用于当前诊断，不进入战斗程序、切面或 Worker 消息。
export function prepareDiagnosticBattle(repository, scenario, end, castId) {
  const nodes = [];
  const plan = new Builder(compileBattle(repository, scenario, end), nodes).build(scenario, end);
  const origin = plan.meta.origins.findIndex(
    entry => entry?.kind === 'cast' && entry.key === castId,
  );
  return { plan, nodes, origin: Math.max(0, origin) };
}

// 编辑器只保留重新绑定排程所需的索引，不保留整个动作图编译器或原始场景。
export function prepareEditableBattle(repository, scenario) {
  const end = scenario.battle.durationFrames;
  const builder = new Builder(compileBattle(repository, scenario, end));
  return builder.buildEditable(scenario, end);
}
