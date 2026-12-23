//! 装备、养成和动作区间共享原生事件的分发阶段。订阅只记录静态规则号与运行时宿主。
//! 同一阶段开始时冻结监听列表，执行期间增删订阅只影响后续阶段和嵌套分发。
use super::*;

#[derive(Clone, Default)]
pub struct Registry {
    hosts: Vec<Host>,
    listeners: Vec<Listener>,
    scheduled: Vec<Listener>,
}

#[derive(Clone, Copy)]
struct Listener {
    order: usize,
    group: usize,
    host: usize,
    ctx: Context,
    rule: usize,
}

#[derive(Clone, Default)]
struct Host {
    id: usize,
    owner: usize,
    /// 干员开场程序中的位置，从 1 开始。临时订阅为 0。
    activation: usize,
    enabled: bool,
    revision: usize,
    board: Board,
    groups: targets::Groups,
    snapshots: Vec<(usize, std::sync::Arc<damage::AttackSnapshot>)>,
    once: Vec<usize>,
    local_frame: f64,
    jumps: Vec<i32>,
    jump_phase: JumpPhase,
    interrupted: bool,
    hit: bool,
    adopted_cast: Option<usize>,
}

fn copy_groups(dst: &mut targets::Groups, src: &[(usize, Vec<usize>)], skip: usize) {
    if skip == 0 {
        if dst != src {
            dst.clear();
            dst.extend_from_slice(src);
        }
        return;
    }
    if dst
        .iter()
        .filter(|g| g.0 != skip)
        .eq(src.iter().filter(|g| g.0 != skip))
    {
        return;
    }
    dst.retain(|g| g.0 == skip);
    dst.extend(src.iter().filter(|g| g.0 != skip).cloned());
}

impl Host {
    // 响应借用宿主黑板以及非 Trigger 目标组；事件、入参和 Trigger 只在本次响应可见。
    fn load(&self, scope: &mut Scope, trigger: usize) {
        scope.semantic_host = self.id;
        scope.semantic_revision = self.revision;
        if scope.board.revision != self.board.revision {
            scope.board.clone_from(&self.board);
        }
        copy_groups(
            &mut scope.groups,
            &self.groups,
            if scope.semantic_response != 0 {
                trigger
            } else {
                0
            },
        );
        if scope.once != self.once {
            scope.once.clone_from(&self.once);
        }
        if scope.semantic_response != 0 {
            scope.local_frame = self.local_frame;
        }
        scope.hit = self.hit;
        scope.interrupted |= self.interrupted;
        scope.adopted_cast = self.adopted_cast;
    }

    fn save(&mut self, scope: &Scope, trigger: usize) {
        if scope.board.revision != self.board.revision {
            self.board.clone_from(&scope.board);
        }
        copy_groups(
            &mut self.groups,
            &scope.groups,
            if scope.semantic_response != 0 {
                trigger
            } else {
                0
            },
        );
        if self.once != scope.once {
            self.once.clone_from(&scope.once);
        }
        self.local_frame = scope.local_frame;
        self.hit = scope.hit;
        self.interrupted |= scope.interrupted;
        self.adopted_cast = scope.adopted_cast;
    }
}

impl Registry {
    fn host(&self, id: usize) -> Option<&Host> {
        self.hosts.iter().find(|h| h.id == id)
    }

    fn prune(&mut self) {
        self.hosts.retain(|h| {
            h.activation != 0
                || self
                    .listeners
                    .iter()
                    .chain(&self.scheduled)
                    .any(|r| r.host == h.id)
        });
    }
}

fn bound_target(which: usize, payload: Payload) -> usize {
    match which {
        1 => payload.source,
        2 => payload.target,
        _ => NONE,
    }
}

impl Engine<'_> {
    fn register_semantic(&mut self, ctx: Context, host: usize, group: usize, handlers: &[usize]) {
        for &rule in handlers {
            let origin = self.p.semantic_rules[rule - 1].origin;
            let order = self.next_registration();
            self.w.semantic.listeners.push(Listener {
                order,
                host,
                group,
                rule,
                ctx: if origin == 0 {
                    ctx
                } else {
                    Context { origin, ..ctx }
                },
            });
        }
    }

    // 全队的装备先按开场顺序登记，启用动作执行完毕才开放响应。
    pub fn install_semantics(&mut self) {
        for (i, actor) in self.p.actors.iter().enumerate() {
            let owner = i + 1;
            for (j, init) in actor.initializers.iter().enumerate() {
                let Activation::Equipment { handlers, .. } = &init.action else {
                    continue;
                };
                if handlers.is_empty() {
                    continue;
                }
                let id = self.next_registration();
                self.w.semantic.hosts.push(Host {
                    id,
                    owner,
                    activation: j + 1,
                    ..Host::default()
                });
                self.register_semantic(Context::actor(owner), id, 0, handlers);
            }
        }
        for (i, actor) in self.p.actors.iter().enumerate() {
            self.register_semantic(Context::actor(i + 1), 0, 0, &actor.upgrades);
        }
    }

    pub fn bind_equipment(&mut self, owner: usize, activation: usize, scope: &mut Scope) -> Result {
        let host = self
            .w
            .semantic
            .hosts
            .iter_mut()
            .find(|h| h.owner == owner && h.activation == activation)
            .ok_or(Fault::Unsupported("missing equipment event host"))?;
        scope.semantic_host = host.id;
        host.save(scope, self.p.trigger_key);
        Ok(())
    }

    pub fn enable_equipment(&mut self, id: usize) -> Result {
        self.w
            .semantic
            .hosts
            .iter_mut()
            .find(|h| h.id == id)
            .ok_or(Fault::Unsupported("missing equipment event host"))?
            .enabled = true;
        Ok(())
    }

    pub fn enter_fight(&mut self) -> Result {
        if self
            .w
            .semantic
            .hosts
            .iter()
            .any(|h| h.activation != 0 && !h.enabled)
        {
            return Err(Fault::Unsupported(
                "equipment initializer did not enable its handlers",
            ));
        }
        for owner in 1..=self.p.actors.len() {
            self.dispatch(
                owner,
                Signal::enterFight,
                Payload {
                    source: owner,
                    target: owner,
                    ..Payload::default()
                },
            )?;
        }
        Ok(())
    }

    pub fn listen_semantic(&mut self, c: Context, s: &mut Scope, pc: usize, handlers: &[usize]) {
        if handlers.is_empty()
            || s.skill_actions.iter().any(|a| {
                a.pc == pc
                    && a.interval == s.interval
                    && matches!(a.kind, slots::Release::Semantic(_))
            })
        {
            return;
        }
        if s.semantic_host == 0 {
            let id = self.next_registration();
            let mut host = Host {
                id,
                owner: c.owner,
                enabled: true,
                snapshots: s.snapshots.clone(),
                ..Host::default()
            };
            host.save(s, self.p.trigger_key);
            self.w.semantic.hosts.push(host);
            s.semantic_host = id;
            s.semantic_revision = 0;
        }
        let group = self.next_registration();
        self.register_semantic(c, s.semantic_host, group, handlers);
        s.track(pc, c.owner, slots::Release::Semantic(group));
    }

    pub fn unregister_semantic(&mut self, group: usize) {
        self.w.semantic.listeners.retain(|r| r.group != group);
        self.w.semantic.prune();
    }

    pub fn release_semantic_owner(&mut self, owner: usize) {
        self.w.semantic.listeners.retain(|r| r.ctx.owner != owner);
        self.w.semantic.hosts.retain(|h| h.owner != owner);
    }

    pub fn set_jump_phase(&mut self, id: usize, phase: JumpPhase) {
        if id == 0 {
            return;
        }
        if let Some(host) = self.w.semantic.hosts.iter_mut().find(|host| host.id == id) {
            host.jump_phase = phase;
        }
    }

    pub fn semantic_jump(&mut self, c: Context, scope: &mut Scope, destination: i32) -> Result {
        let id = scope.semantic_host;
        if id == 0 {
            return Err(Fault::Unsupported("timeline jump without a skill host"));
        }
        if let Some(i) = self
            .w
            .skills
            .iter()
            .position(|run| run.scope.semantic_host == id)
        {
            scope.local_frame = self.jump_running_skill(i, destination)?;
        } else if let Some(host) = self.w.semantic.hosts.iter_mut().find(|host| host.id == id) {
            match host.jump_phase {
                JumpPhase::Jumping => {}
                JumpPhase::Closing => {
                    // 正常结束先移交全部活动区间。此时事件仍可移动技能帧，但不能再次关闭同一区间。
                    let duration = self.p.skills[c.skill - 1].duration;
                    if let JumpDecision::Move =
                        jump_decision(host.local_frame, destination, duration)
                    {
                        host.local_frame = destination as f64;
                        scope.local_frame = host.local_frame;
                        self.record_skill_frame(c, scope.local_frame);
                        self.log.record(
                            self.w.frame,
                            Event::Jumped {
                                owner: c.owner,
                                cast: c.cast,
                                skill: c.skill,
                                destination,
                            },
                        );
                    }
                }
                JumpPhase::Casting => {
                    // 正在执行的施法暂时离开世界队列。在其动作返回边沿逐条处理。
                    host.jumps.push(destination);
                }
            }
        }
        Ok(())
    }

    pub fn sync_semantic(&mut self, c: Context, s: &mut Scope) -> Result {
        let Some(host) = self
            .w
            .semantic
            .hosts
            .iter_mut()
            .find(|h| h.id == s.semantic_host)
        else {
            s.semantic_host = 0;
            return Ok(());
        };
        // 嵌套分发返回时，内层响应可能已经更新黑板。只在版本一致时写回外层数据。
        if s.semantic_revision != host.revision {
            host.load(s, self.p.trigger_key);
        } else {
            host.save(s, self.p.trigger_key);
        }
        if s.semantic_response == 0 && !host.jumps.is_empty() {
            for destination in std::mem::take(&mut host.jumps) {
                self.request_jump(c, s, destination)?;
            }
        }
        Ok(())
    }

    fn watches(&self, listener: Listener, owner: usize, event: usize) -> bool {
        let rule = &self.p.semantic_rules[listener.rule - 1];
        rule.event == event
            && if rule.team {
                (1..=self.p.actors.len()).contains(&owner)
            } else {
                owner == listener.ctx.owner
            }
    }

    pub fn listens_semantic(&self, owner: usize, event: usize) -> bool {
        self.w
            .semantic
            .listeners
            .iter()
            .any(|&l| self.watches(l, owner, event))
    }

    pub fn semantic_queue(
        &mut self,
        owner: usize,
        event: usize,
        skill_phase: bool,
    ) -> Vec<(i32, usize, usize)> {
        let mut queue = Vec::new();
        for &listener in &self.w.semantic.listeners {
            let rule = &self.p.semantic_rules[listener.rule - 1];
            if rule.skill_phase != skill_phase || !self.watches(listener, owner, event) {
                continue;
            }
            self.w.semantic.scheduled.push(listener);
            queue.push((rule.priority, listener.order, listener.order));
        }
        queue
    }

    fn accepts_semantic(&self, owner: usize, rule: &SemanticRule, p: Payload) -> bool {
        let from = rule.team || p.source == owner;
        let buff = || {
            p.buff()
                .and_then(|b| self.p.effects.get(b.effect.wrapping_sub(1)))
        };
        match &rule.predicate {
            SemanticFilter::Any => true,
            SemanticFilter::From => from,
            SemanticFilter::To => p.target == owner,
            SemanticFilter::Buff { ids } => {
                from && ids
                    .as_ref()
                    .is_none_or(|list| buff().is_some_and(|e| list.contains(&e.id)))
            }
            SemanticFilter::Attachment { tag } => {
                from && buff().is_some_and(|e| e.tags.contains(tag))
            }
            SemanticFilter::Skill { key } => {
                from && matches!(
                    p.data,
                    EventData::Skill { id, .. } | EventData::Damage(DamageInfo { skill_id: id, .. })
                        if id == *key
                )
            }
            SemanticFilter::DamageTag { tag } => {
                from && self
                    .damage_tags(p, false)
                    .is_some_and(|tags| tags.contains(tag))
            }
            SemanticFilter::Physical { kinds } => {
                from && matches!(p.data, EventData::Physical { kind } if kinds.contains(&kind))
            }
            SemanticFilter::Element { kinds } => {
                from && matches!(
                    p.data,
                    EventData::Skill { element, .. }
                        | EventData::Spell { element }
                        | EventData::Damage(DamageInfo { element, .. }) if kinds.contains(&element)
                )
            }
            SemanticFilter::Sp { source, method } => {
                from && matches!(
                    p.data,
                    EventData::Sp { source: origin, method: way, .. }
                        if (*source == 0 || origin == *source) && (*method == 0 || way == *method)
                )
            }
        }
    }

    pub fn run_semantic(&mut self, order: usize, payload: Payload) -> Result {
        let pending = &mut self.w.semantic.scheduled;
        // 同一登记可被同步事件再次调度，先处理最内层那次分发。
        let i = pending
            .iter()
            .rposition(|r| r.order == order)
            .ok_or(Fault::Unsupported(
                "semantic event is not in the current phase",
            ))?;
        let listener = pending[i];
        let result = self.semantic_response(listener, payload);
        let registry = &mut self.w.semantic;
        registry.scheduled.remove(i);
        if listener.group != 0 && !registry.listeners.iter().any(|l| l.host == listener.host) {
            registry.prune();
        }
        result
    }

    fn semantic_response(&mut self, l: Listener, payload: Payload) -> Result {
        let rule = &self.p.semantic_rules[l.rule - 1];
        if !self.accepts_semantic(l.ctx.owner, rule, payload) {
            return Ok(());
        }
        let input = bound_target(rule.target, payload);
        let mut ctx = Context { input, ..l.ctx };
        if let Producer::Buff(id) = ctx.producer {
            let Some(i) = self.locate(id) else {
                return Ok(());
            };
            let buff = &self.w.buffs[i];
            if !buff.enabled {
                return Ok(());
            }
            ctx.cast = buff.ctx.cast;
        }
        let mut scope = Scope {
            sequence_owner: match ctx.producer {
                Producer::Buff(id) => SequenceOwner::BuffResponse(id),
                _ => SequenceOwner::Local,
            },
            semantic_response: l.order,
            payload,
            ..Scope::default()
        };
        if l.host != 0 {
            let Some(host) = self.w.semantic.host(l.host).filter(|h| h.enabled) else {
                return Ok(());
            };
            host.load(&mut scope, self.p.trigger_key);
            scope.snapshots = host.snapshots.clone();
        } else {
            scope.board = Board::defaults(&rule.board, 0);
            scope.board.apply_text(&rule.text);
            for key in [rule.layers, rule.infliction] {
                if key != 0 {
                    scope.board.assign(
                        key,
                        Cell {
                            number: payload.buff().map_or(0, |b| b.layers) as f64,
                            ..Cell::default()
                        },
                    );
                }
            }
        }
        if input != NONE {
            scope.inputs.push(input);
        }
        let trigger = bound_target(rule.trigger, payload);
        if trigger != NONE {
            targets::set(&mut scope.groups, self.p.trigger_key, vec![trigger]);
        }
        let pass = match &rule.guard {
            None => true,
            Some(guard) => self.test(ctx, &mut scope, 0, 0, guard)?,
        };
        if pass {
            self.instant(ctx, &mut scope, rule.body)?;
        }
        if l.host == 0 {
            return Ok(());
        }
        self.sync_semantic(ctx, &mut scope)?;
        if let Some(host) = self.w.semantic.hosts.iter_mut().find(|h| h.id == l.host) {
            host.revision = host.revision.wrapping_add(1);
            if let Some(b) = self
                .w
                .buffs
                .iter_mut()
                .find(|b| b.scope.semantic_host == l.host)
            {
                host.load(&mut b.scope, self.p.trigger_key);
            }
            if let Some(run) = self
                .w
                .skills
                .iter_mut()
                .find(|run| run.scope.semantic_host == l.host)
            {
                host.load(&mut run.scope, self.p.trigger_key);
                if scope.interrupted {
                    let callback = run.callback;
                    self.interrupt_host(ctx.owner, callback, 0, false)?;
                }
            }
        }
        Ok(())
    }
}
