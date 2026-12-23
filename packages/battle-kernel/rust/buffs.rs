use super::*;

// 持续序列与同一宿主的定时区间共享黑板，但可在 disable 前单独结束。
const DURING_ENABLE: usize = usize::MAX / 2;

enum BuffPhase {
    Instant,
    DuringEnable,
    Finish { reason: usize, layers: usize },
}

#[derive(Clone)]
pub struct Growth {
    period: f64,
    remaining: f64,
}

// 运行时用不复用的句柄关联父子关系。面向回执的实例号由各自容器分配。
impl Board {
    fn stack_limit(&self, value: Value) -> Result<usize> {
        let count = self.read(value)?;
        if count.fract() != 0. || count.abs() > 9_007_199_254_740_991. {
            return Err(Fault::Unsupported(
                "buff stack count must resolve to a safe integer",
            ));
        }
        Ok(count.max(0.) as usize)
    }
    fn buff_duration(&self, value: Value) -> Result<f64> {
        let seconds = self.read(value)?;
        Ok(if (seconds as f32) < -1e-5 {
            -1.
        } else {
            seconds.max(0.)
        })
    }
}

impl Stack {
    fn enhances(self) -> bool {
        matches!(
            self,
            Self::Enhance
                | Self::EnhanceAndRefresh
                | Self::EnhanceAndOverwriteDuration
                | Self::TimedGrowingEnhance
        )
    }
}

enum BuffTick {
    Actions {
        pulses: usize,
        active: bool,
        scheduled: bool,
        dt: f64,
    },
    Grow {
        source: usize,
    },
    Expire,
}

impl Buff {
    fn periodic(&self) -> bool {
        self.enabled && self.count != 0 && self.interval > EPS
    }

    fn due_pulses(&mut self, dt: f64) -> usize {
        if !self.periodic() {
            return 0;
        }
        self.next -= dt;
        if self.next > EPS {
            return 0;
        }
        let n = ((-self.next / self.interval).trunc().max(0.) as usize) + 1;
        self.next += n as f64 * self.interval;
        n
    }

    fn advance(&mut self, effect: &Effect, time: time::FrameTime) -> Option<BuffTick> {
        // 常驻效果可能被刷新成限时效果。直接检查实例，不另维护一份 Tick 名单。
        let active = self.enabled && !effect.enable.is_empty() && self.scope.ticking();
        let scheduled = self.scope.timeline.is_some();
        if self.remaining < 0. && self.growth.is_none() && !scheduled && !active && !self.periodic()
        {
            return None;
        }
        let dt = if self.paused {
            0.
        } else {
            time.for_buff(effect.clock)
        };
        let pulses = self.due_pulses(dt);
        if pulses > 0 || active || scheduled {
            return Some(BuffTick::Actions {
                pulses,
                active,
                scheduled,
                dt,
            });
        }
        self.advance_lifetime(dt)
    }

    fn advance_lifetime(&mut self, dt: f64) -> Option<BuffTick> {
        if let Some(g) = &mut self.growth {
            if self.limit != 0 && self.layers >= self.limit {
                return None;
            }
            g.remaining -= dt;
            if g.remaining <= EPS {
                g.remaining += g.period;
                return Some(BuffTick::Grow {
                    source: self.ctx.source,
                });
            }
        } else if self.remaining >= 0. {
            self.remaining = (self.remaining - dt).max(0.);
            if self.remaining <= EPS {
                self.expired = true;
                return Some(BuffTick::Expire);
            }
        }
        None
    }

    // 宿主暂借执行状态时，同步进入的事件和修正器仍可读黑板，命名组始终由实例持有。
    fn take_scope(&mut self) -> Scope {
        let dormant = Scope {
            sequence_owner: self.scope.sequence_owner,
            ..Scope::default()
        };
        std::mem::replace(&mut self.scope, dormant)
    }

    fn begin_actions(&mut self) -> Scope {
        let scope = self.take_scope();
        self.scope.board = scope.board.clone();
        scope
    }
}

impl Engine<'_> {
    pub fn locate(&self, id: usize) -> Option<usize> {
        self.w.buffs.iter().position(|b| b.id == id && !b.dead)
    }
    fn buff_group(&self, owner: usize, def: usize) -> Vec<usize> {
        self.w
            .buffs
            .owned_by(owner)
            .filter(|b| !b.dead && self.p.effects[b.def - 1].group == self.p.effects[def - 1].group)
            .map(|b| b.id)
            .collect()
    }
    fn phase(&mut self, id: usize, programs: &[usize]) -> Result {
        self.phase_with_input(id, programs, None)
    }
    pub fn phase_with_input(
        &mut self,
        id: usize,
        programs: &[usize],
        input: Option<usize>,
    ) -> Result {
        self.run_buff_actions(id, programs, input, BuffPhase::Instant)
    }
    fn run_buff_actions(
        &mut self,
        id: usize,
        programs: &[usize],
        input: Option<usize>,
        phase: BuffPhase,
    ) -> Result {
        if programs.is_empty() {
            return Ok(());
        }
        let Some(ix) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[ix];
        let ctx = Context {
            owner: b.owner,
            input: input.unwrap_or(b.ctx.input),
            producer: Producer::Buff(id),
            skill: 0,
            ..b.ctx
        };
        let mut scope = b.begin_actions();
        let persistent = matches!(phase, BuffPhase::DuringEnable);
        let previous = scope.payload;
        if let BuffPhase::Finish { reason, layers } = phase {
            // 结束序列读取移除前的层数变化。另行派发的消耗、吸收事件仍携带正的数量。
            scope.payload = Payload {
                data: EventData::Buff(BuffChange {
                    finish_reason: Some(reason),
                    layer_delta: Some(-(layers as i32)),
                    ..BuffChange::default()
                }),
                ..Payload::default()
            };
        }
        for (n, &pc) in programs.iter().enumerate() {
            if persistent {
                let prior = std::mem::replace(&mut scope.interval, DURING_ENABLE + n);
                self.execute(ctx, &mut scope, pc)?;
                scope.interval = prior;
            } else {
                self.instant(ctx, &mut scope, pc)?;
            }
            if self.locate(id).is_none() {
                return self.close_scope(&mut scope, ctx.owner);
            }
            if persistent && self.enabled_buff(id).is_none() {
                for j in 0..=n {
                    self.close_interval(&mut scope, DURING_ENABLE + j)?;
                }
                break;
            }
        }
        if let Some(ix) = self.locate(id) {
            scope.payload = previous;
            self.w.buffs[ix].scope = scope
        }
        Ok(())
    }
    // 供 Buff 初次生效、层数变化、黑板写入共享。回调执行中最新黑板在当前动作作用域里。
    fn effects(&mut self, index: usize, board: Option<&Board>) -> Result {
        let b = &self.w.buffs[index];
        let id = b.id;
        let values = board.unwrap_or(&b.scope.board);
        for (i, &value) in b.mods.iter().enumerate() {
            for key in self
                .p
                .attribute_keys(b.owner, &self.p.effects[b.def - 1].modifiers[i].selector)
            {
                self.log.record(
                    self.w.frame,
                    Event::Effect {
                        id,
                        index: i,
                        value,
                        attribute: key,
                    },
                )
            }
        }
        for (j, m) in self.p.effects[b.def - 1].damage.iter().enumerate() {
            let visible = if m.gate == 0 {
                true
            } else {
                let Op::Test {
                    condition: Check::Compare { left, right, op },
                } = self.p.code[m.gate - 1].op
                else {
                    unreachable!()
                };
                rules::compare(values.read(left)?, op, values.read(right)?)
            };
            for (k, part) in m.processors.iter().enumerate() {
                let operand = match part {
                    DamageProcessor::Zone { value } => values.read(value.addition)?,
                    DamageProcessor::Instant { values: mods } if mods.len() == 1 => {
                        values.read(mods[0].value)?
                    }
                    _ => 0.,
                };
                self.log.record(
                    self.w.frame,
                    Event::DamageEffect {
                        id,
                        modifier: j,
                        processor: k,
                        value: operand,
                        visible,
                    },
                )
            }
        }
        Ok(())
    }
    pub fn refresh(&mut self, c: Context, board: &Board) -> Result {
        let Producer::Buff(id) = c.producer else {
            return Ok(());
        };
        if c.skill != 0 {
            return Ok(());
        }
        let Some(i) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[i];
        let def = &self.p.effects[b.def - 1];
        b.scope.board = board.clone();
        if def.modifiers.is_empty() && def.damage.is_empty() {
            return Ok(());
        }
        if b.modifier_order != 0 {
            self.w.next_modifier += 1;
            b.modifier_order = self.w.next_modifier;
        }
        for (value, m) in b.mods.iter_mut().zip(&def.modifiers) {
            *value = board.read(m.value)?
        }
        let owner = b.owner;
        let layers = b.layers;
        self.sync_attribute_ledger(owner, def)?;
        let Some(i) = self.locate(id) else {
            return Ok(());
        };
        self.effects(i, Some(board))?;
        self.log.record(self.w.frame, Event::Changed { id, layers });
        Ok(())
    }
    fn pulse(&mut self, id: usize, pulses: usize) -> Result {
        for _ in 0..pulses {
            let Some(pos) = self.locate(id) else { break };
            let b = &mut self.w.buffs[pos];
            if !b.enabled || b.count == 0 {
                break;
            }
            b.count -= 1;
            let entries = &self.p.effects[b.def - 1].trigger;
            self.phase(id, entries)?;
        }
        Ok(())
    }
    fn schedule(&mut self, id: usize, delta: Option<f64>) -> Result {
        let Some(pos) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[pos];
        let intervals = &self.p.effects[b.def - 1].timeline;
        if intervals.is_empty() {
            return Ok(());
        }
        let ctx = Context {
            owner: b.owner,
            producer: Producer::Buff(id),
            skill: 0,
            ..b.ctx
        };
        let mut scope = b.begin_actions();
        if let Some(dt) = delta {
            if scope.timeline.is_none() {
                scope.timeline = Some(Box::new(Timeline::new(intervals.len())));
                self.trace_sequence_resets(
                    ctx,
                    &scope,
                    intervals.iter().map(|interval| interval.pc),
                );
            }
            scope.local_frame += dt * 30.;
            self.tick_timeline(ctx, &mut scope, intervals, dt)?;
        } else if scope.timeline.is_some() {
            self.end_timeline(ctx, &mut scope, intervals)?;
            scope.timeline = None;
            scope.local_frame = 0.;
        }
        if let Some(ix) = self.locate(id) {
            if delta.is_none() || self.w.buffs[ix].enabled {
                self.w.buffs[ix].scope = scope;
                return Ok(());
            }
        }
        self.close_scope(&mut scope, ctx.owner)
    }
    fn replace_slots(&mut self, id: usize, on: bool) -> Result {
        let Some(pos) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[pos];
        if b.slots_replaced == on {
            return Ok(());
        }
        b.slots_replaced = on;
        let owner = b.owner;
        let changes = &self.p.effects[b.def - 1].replacements;
        for i in 0..changes.len() {
            let change = &changes[if on { i } else { changes.len() - 1 - i }];
            let target = if on { change.target } else { change.revert };
            self.change_slot(
                owner,
                change.slot,
                target,
                change.inherit,
                if on { change.cache } else { None },
                false,
            )?;
        }
        Ok(())
    }
    fn enabled_buff(&self, id: usize) -> Option<usize> {
        self.w
            .buffs
            .iter()
            .position(|b| b.id == id && b.enabled && !b.dead)
    }

    fn unregister_effects(&mut self, id: usize) -> Result {
        let Some(pos) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[pos];
        let owner = b.owner;
        let def = &self.p.effects[b.def - 1];
        b.combat_order = 0;
        let tags = std::mem::take(&mut b.tags_applied);
        if !def.shields.is_empty() {
            self.enable_shields(id, owner, false)?;
        }
        if tags {
            self.tags_changed(owner)?;
        }
        let Some(pos) = self.locate(id) else {
            return Ok(());
        };
        if std::mem::take(&mut self.w.buffs[pos].modifier_order) != 0 {
            self.sync_attribute_ledger(owner, def)?;
        }
        if let Some(pos) = self.locate(id) {
            self.w.buffs[pos].sp_applied = false;
        }
        Ok(())
    }

    fn disable(&mut self, id: usize) -> Result {
        let Some(pos) = self.enabled_buff(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[pos];
        if b.disabling {
            return Ok(());
        }
        b.disabling = true;
        b.hook_order = 0;
        let def = &self.p.effects[b.def - 1];
        self.stop_observing_tags(id);
        if !def.enable.is_empty() {
            self.end_enabled_sequence(id)?;
        }
        self.phase(id, &def.on_disable)?;
        if self.enabled_buff(id).is_none() {
            return Ok(());
        }
        if !def.timeline.is_empty() {
            self.schedule(id, None)?;
        }
        if !def.replacements.is_empty() {
            self.replace_slots(id, false)?;
        }
        self.unregister_effects(id)?;
        if let Some(pos) = self.enabled_buff(id) {
            let b = &mut self.w.buffs[pos];
            b.disabling = false;
            b.enabled = false;
            self.log
                .record(self.w.frame, Event::Enable { id, enabled: false });
        }
        Ok(())
    }

    fn enable(&mut self, id: usize, on: bool) -> Result {
        if !on {
            return self.disable(id);
        }
        let Some(pos) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[pos];
        if b.enabled {
            return Ok(());
        }
        b.enabled = true;
        let def = &self.p.effects[b.def - 1];
        let owner = b.owner;
        let initial = !std::mem::replace(&mut b.started, true);
        self.log
            .record(self.w.frame, Event::Enable { id, enabled: true });

        // 首次启动和首个周期触发都在注册战斗修正前。回调可能同步结束或停用自身。
        if initial {
            for &hit in &def.snapshots {
                let Some(i) = self.enabled_buff(id) else {
                    return Ok(());
                };
                let b = &self.w.buffs[i];
                let ctx = Context {
                    owner,
                    producer: Producer::Buff(id),
                    ..b.ctx
                };
                let snapshot = self.take_snapshot(ctx, &b.scope.board, hit)?;
                self.w.buffs[i]
                    .scope
                    .snapshots
                    .push((hit, std::sync::Arc::new(snapshot)));
            }
            self.phase(id, &def.start)?;
            if let Some(i) = self.locate(id) {
                let pulses = self.w.buffs[i].due_pulses(0.);
                self.pulse(id, pulses)?;
            }
        }
        let Some(pos) = self.enabled_buff(id) else {
            return Ok(());
        };
        self.w.next_modifier += 1;
        self.w.buffs[pos].combat_order = self.w.next_modifier;
        if !def.shields.is_empty() {
            self.enable_shields(id, owner, true)?;
        }
        if !def.tags.is_empty() {
            let Some(pos) = self.enabled_buff(id) else {
                return Ok(());
            };
            self.w.buffs[pos].tags_applied = true;
            self.tags_changed(owner)?;
        }
        let Some(pos) = self.enabled_buff(id) else {
            return Ok(());
        };
        self.w.next_modifier += 1;
        self.w.buffs[pos].modifier_order = self.w.next_modifier;
        self.sync_attribute_ledger(owner, def)?;
        let Some(pos) = self.enabled_buff(id) else {
            return Ok(());
        };
        self.w.buffs[pos].sp_applied = !def.shared_sp.is_empty();
        self.phase(id, &def.on_enable)?;
        if self.enabled_buff(id).is_none() {
            return Ok(());
        }
        self.run_buff_actions(id, &def.enable, None, BuffPhase::DuringEnable)?;
        let Some(pos) = self.enabled_buff(id) else {
            return Ok(());
        };
        if !def.hooks.is_empty() {
            self.w.buffs[pos].hook_order = self.next_registration();
        }
        if !def.timeline.is_empty() {
            self.schedule(id, Some(0.))?;
        }
        if !def.replacements.is_empty() && self.enabled_buff(id).is_some() {
            self.replace_slots(id, true)?;
        }
        Ok(())
    }
    fn higher(&self, id: usize, other: usize) -> bool {
        let a = &self.w.buffs[self.locate(id).unwrap()];
        let b = &self.w.buffs[self.locate(other).unwrap()];
        if (a.priority - b.priority).abs() > EPS {
            return a.priority > b.priority;
        }
        let remaining = |v: f64| if v < 0. { f64::INFINITY } else { v };
        if (remaining(a.remaining) - remaining(b.remaining)).abs() > EPS {
            return remaining(a.remaining) > remaining(b.remaining);
        }
        a.id < b.id
    }
    fn priorities(&mut self, owner: usize, def: usize) -> Result {
        let mode = self.p.effects[def - 1].stack;
        let mut all = self.buff_group(owner, def);
        if all.is_empty() {
            return Ok(());
        }
        let max = if mode == Stack::HighPriority {
            1
        } else {
            self.w.buffs[self.locate(all[0]).unwrap()].limit
        };
        all.sort_by(|a, b| {
            if a == b {
                std::cmp::Ordering::Equal
            } else if self.higher(*a, *b) {
                std::cmp::Ordering::Less
            } else {
                std::cmp::Ordering::Greater
            }
        });
        for (i, id) in all.into_iter().enumerate() {
            self.enable(id, i < max)?
        }
        Ok(())
    }
    pub fn ignite(&mut self, c: Context, from: usize, to: usize, signal: usize) -> Result<bool> {
        let ids = self
            .w
            .buffs
            .owned_by(to)
            .filter(|b| {
                b.registered
                    && !b.dead
                    && self.p.effects[b.def - 1]
                        .ignite
                        .iter()
                        .any(|response| response.signal == signal)
            })
            .map(|b| b.id)
            .collect::<Vec<_>>();
        let mut triggered = false;
        for id in ids {
            let Some(i) = self.locate(id) else { continue };
            let b = &mut self.w.buffs[i];
            let ctx = Context {
                owner: to,
                input: from,
                cast: if c.cast != 0 { c.cast } else { b.ctx.cast },
                producer: Producer::Buff(id),
                skill: 0,
                ..b.ctx
            };
            let mut scope = Scope {
                board: b.scope.board.clone(),
                sequence_owner: SequenceOwner::Buff(id),
                ..Scope::default()
            };
            let mut finish = false;
            for response in self.p.effects[b.def - 1]
                .ignite
                .iter()
                .filter(|r| r.signal == signal)
            {
                if self.locate(id).is_none() {
                    break;
                }
                for &pc in &response.entries {
                    self.execute(ctx, &mut scope, pc)?;
                }
                triggered = true;
                finish |= response.end;
            }
            if let Some(ix) = self.locate(id) {
                self.w.buffs[ix].scope.board = scope.board;
                if finish {
                    self.remove_batch(&[id], usize::MAX, Reason::ignite, from, c.cast)?;
                }
            }
        }
        Ok(triggered)
    }
    // 限量结束普通 Buff 计实例，强化型 Buff 计层。同步消费回调可能移除同批次内的下一个实例。
    pub fn remove_batch(
        &mut self,
        ids: &[usize],
        limit: usize,
        reason: usize,
        from: usize,
        cast: usize,
    ) -> Result {
        let mut count = 0;
        for &id in ids {
            let Some(i) = self.locate(id) else { continue };
            let b = &self.w.buffs[i];
            if b.finishing || b.held {
                continue;
            }
            let (owner, def, layers) = (b.owner, b.def, b.layers);
            let enhance = self.p.effects[def - 1].stack.enhances();
            if limit == 0 || (!enhance && count >= limit) {
                break;
            }
            let removed = if enhance { layers.min(limit) } else { layers };
            if removed == layers {
                self.finish(id, reason)?;
                count += 1
            } else {
                self.w.buffs[i].layers -= removed;
                self.log.record(
                    self.w.frame,
                    Event::Layer {
                        id,
                        layers: layers - removed,
                        source: 0,
                        cast,
                        cause: Producer::Action,
                        previous: layers,
                        origin: 0,
                        action_owner: 0,
                        action_cast: 0,
                        global: 0,
                        independent: true,
                    },
                );
                let original_source = self.w.buffs[i].ctx.source;
                let effect = &self.p.effects[def - 1];
                self.phase_with_input(id, &effect.enhanced, Some(original_source))?;
                if let Some(i) = self.locate(id) {
                    if self.w.buffs[i].modifier_order != 0 {
                        self.w.next_modifier += 1;
                        self.w.buffs[i].modifier_order = self.w.next_modifier;
                        self.sync_attribute_ledger(owner, effect)?;
                    }
                    if !effect.modifiers.is_empty() || !effect.damage.is_empty() {
                        if let Some(j) = self.locate(id) {
                            self.effects(j, None)?;
                            self.log.record(
                                self.w.frame,
                                Event::Changed {
                                    id,
                                    layers: layers - removed,
                                },
                            )
                        }
                    }
                }
            }
            if limit == usize::MAX || enhance || reason == Reason::absorbed {
                self.notify_consumed(
                    BuffEvent {
                        source: from,
                        target: owner,
                        cast,
                        data: BuffChange {
                            effect: def,
                            instance: id,
                            layers: removed,
                            ..BuffChange::default()
                        },
                        ..BuffEvent::default()
                    },
                    reason,
                )?;
            }
            if removed < layers {
                self.emit_stack_changed(id, owner, def, cast, -(removed as i32), reason)?;
            }
        }
        Ok(())
    }
    pub fn close_link(&mut self, id: usize, pc: usize, successor: usize) -> Result {
        if successor != 0 {
            let key = self.p.skills[self.w.casts[successor - 1].skill - 1].transition;
            let keep = match &self.p.code[pc - 1].op {
                Op::Apply { successors, .. } if successors.contains(&key) => Some(true),
                Op::BuffAction {
                    action:
                        BuffAction::Inherit {
                            successors, attach, ..
                        },
                } if successors.contains(&key) => Some(*attach),
                _ => None,
            };
            if let Some(attach) = keep {
                if attach {
                    if let Some(pos) = self.locate(id) {
                        self.w.buffs[pos].lifetime_cast = successor;
                    }
                }
                return Ok(());
            }
        }
        self.finish(id, Reason::other)
    }
    pub fn finish(&mut self, id: usize, reason: usize) -> Result {
        let Some(ix) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[ix];
        if b.finishing || b.held {
            return Ok(());
        }
        b.finishing = true;
        let (def, owner, layers) = (b.def, b.owner, b.layers);
        let info = &self.p.effects[def - 1];
        self.run_buff_actions(id, &info.finish, None, BuffPhase::Finish { reason, layers })?;
        if !info.enable.is_empty() {
            self.end_enabled_sequence(id)?;
        }
        if let Some(ix) = self.locate(id) {
            self.w.buffs[ix].hook_order = 0;
        }
        if !info.timeline.is_empty() {
            self.schedule(id, None)?
        }
        if !info.replacements.is_empty() {
            self.replace_slots(id, false)?
        }
        self.stop_observing_tags(id);
        let Some(ix) = self.locate(id) else {
            return Ok(());
        };
        let mut scope = self.w.buffs[ix].take_scope();
        self.close_scope(&mut scope, owner)?;
        if let Some(ix) = self.locate(id) {
            self.w.buffs[ix].scope.board = scope.board;
            self.w.buffs[ix].scope.snapshots = scope.snapshots;
            self.w.buffs.finish(ix);
        }
        let children: Vec<_> = self
            .w
            .buffs
            .iter()
            .filter(|b| !b.dead && b.parent == id)
            .map(|b| b.id)
            .collect();
        for c in children {
            self.finish(c, Reason::other)?
        }
        {
            self.w.shields.retain(|shield| shield.buff != id);
            self.sync_attribute_ledger(owner, info)?;
        }
        if !info.tags.is_empty() {
            self.tags_changed(owner)?
        }
        if matches!(
            info.stack,
            Stack::HighPriority | Stack::HighPriorityWithMaxStack
        ) {
            self.priorities(owner, def)?
        }
        self.log.record(
            self.w.frame,
            Event::Remove {
                id,
                layers,
                reason,
                released: false,
            },
        );
        let payload = BuffEvent {
            source: owner,
            target: owner,
            data: BuffChange {
                effect: def,
                instance: id,
                layers,
                finish_reason: Some(reason),
                ..BuffChange::default()
            },
            ..BuffEvent::default()
        };
        self.dispatch(owner, Signal::finishedBuff, payload)?;
        if matches!(reason, Reason::early | Reason::ignite) {
            self.dispatch(owner, Signal::buffEndsEarly, payload)?
        }
        if self.stack_signals(def) {
            self.emit_stack_changed(id, owner, def, 0, -(layers as i32), reason)?;
        }
        Ok(())
    }
    pub fn release_buffs(&mut self, owner: usize) -> Result {
        if self.w.releasing_buffs.contains(&owner) {
            return Ok(());
        }
        self.w.releasing_buffs.push(owner);
        let result = self.release_container(owner);
        self.w.releasing_buffs.pop();
        result
    }

    fn release_container(&mut self, owner: usize) -> Result {
        self.w.adding_cooldowns.retain(|cd| cd.owner != owner);
        self.release_passives(owner)?;
        // 已结束成员只回收，不再执行动作。回调新增的成员不属于本轮快照。
        let ids: Vec<_> = self
            .w
            .buffs
            .owned_by(owner)
            .filter(|b| b.registered)
            .map(|b| b.id)
            .collect();
        for id in ids {
            let Some(pos) = self.w.buffs.iter().position(|b| b.id == id) else {
                continue;
            };
            let b = &self.w.buffs[pos];
            let def = &self.p.effects[b.def - 1];
            if !b.dead {
                self.phase(id, &def.release)?;
                self.unregister_effects(id)?;
                if !def.timeline.is_empty() {
                    self.schedule(id, None)?;
                }
                if !def.replacements.is_empty() {
                    self.replace_slots(id, false)?;
                }
                self.stop_observing_tags(id);
                self.end_enabled(id)?;
            }
            if let Some(ix) = self.w.buffs.iter().position(|b| b.id == id) {
                let b = self.w.buffs.remove(ix);
                self.log.record(
                    self.w.frame,
                    Event::Remove {
                        id,
                        layers: b.layers,
                        reason: Reason::other,
                        released: true,
                    },
                );
                self.release_affix_buff(id)?;
            }
        }
        Ok(())
    }
    pub fn recycle(&mut self, owner: usize) -> Result {
        if self.w.affixes.is_empty() {
            self.w.buffs.recycle(owner);
            return Ok(());
        }
        // 回收一个词条可能同步结束尚未访问的成员。逆序重新查询，保留注册顺序。
        let mut before = usize::MAX;
        while let Some(index) = self.w.buffs.finished_before(owner, before) {
            let id = self.w.buffs.remove(index).id;
            self.release_affix_buff(id)?;
            before = index;
        }
        Ok(())
    }
    fn stack_signals(&self, def: usize) -> bool {
        let stack = self.p.effects[def - 1].stack;
        matches!(stack, Stack::Stack | Stack::HighPriorityWithMaxStack) || stack.enhances()
    }
    fn emit_stack_changed(
        &mut self,
        id: usize,
        owner: usize,
        def: usize,
        cast: usize,
        delta: i32,
        reason: usize,
    ) -> Result {
        self.dispatch(
            owner,
            Signal::buffEnhanceChanged,
            BuffEvent {
                source: owner,
                target: owner,
                cast,
                data: BuffChange {
                    effect: def,
                    instance: id,
                    layer_delta: Some(delta),
                    finish_reason: (reason != 0).then_some(reason),
                    ..BuffChange::default()
                },
                ..BuffEvent::default()
            },
        )
    }
    fn increase_layer(&mut self, id: usize, source: Context, info: &GrantInfo) -> Result<bool> {
        let Some(pos) = self.locate(id) else {
            return Ok(false);
        };
        let b = &mut self.w.buffs[pos];
        if b.limit > 0 && b.layers >= b.limit {
            return Ok(false);
        }
        b.layers += 1;
        // 自然成长和外部施加共用周期。刚好升满时才重置，扣层后从完整周期开始。
        if b.layers == b.limit {
            if let Some(growth) = &mut b.growth {
                growth.remaining = growth.period;
            }
        }
        let owner = b.owner;
        let def = &self.p.effects[b.def - 1];
        let layers = b.layers;
        self.log.record(
            self.w.frame,
            Event::Layer {
                id,
                layers,
                source: source.source,
                cast: source.cast,
                cause: source.producer,
                previous: layers - 1,
                origin: source.origin,
                action_owner: source.owner,
                action_cast: info.action_cast.unwrap_or(source.cast),
                global: info.global,
                independent: info.independent,
            },
        );
        self.phase_with_input(id, &def.enhanced, Some(source.source))?;
        if let Some(ix) = self.locate(id) {
            if self.w.buffs[ix].modifier_order != 0 {
                self.w.next_modifier += 1;
                self.w.buffs[ix].modifier_order = self.w.next_modifier;
                self.sync_attribute_ledger(owner, def)?;
            }
            if let Some(ix) = self.locate(id) {
                if !def.modifiers.is_empty() || !def.damage.is_empty() {
                    self.effects(ix, None)?;
                    self.log.record(self.w.frame, Event::Changed { id, layers });
                }
            }
        }
        Ok(true)
    }

    fn end_enabled_sequence(&mut self, id: usize) -> Result {
        let Some(ix) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[ix];
        let owner = b.owner;
        let mut scope = b.begin_actions();
        // 相互独立的 duringEnable 序列按配置顺序逐条 End，各自释放光环、临时效果和监听。
        for n in 0..self.p.effects[b.def - 1].enable.len() {
            self.close_interval(&mut scope, DURING_ENABLE + n)?;
        }
        if let Some(ix) = self.locate(id) {
            self.w.buffs[ix].scope = scope;
        } else {
            self.close_scope(&mut scope, owner)?;
        }
        Ok(())
    }

    fn end_enabled(&mut self, id: usize) -> Result {
        let Some(ix) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[ix];
        let mut scope = b.begin_actions();
        let owner = b.owner;
        self.close_scope(&mut scope, owner)?;
        if let Some(ix) = self.locate(id) {
            self.w.buffs[ix].scope.board = scope.board;
            self.w.buffs[ix].scope.snapshots = scope.snapshots;
        }
        Ok(())
    }

    fn tick_enabled(&mut self, id: usize, delta: f64) -> Result {
        let Some(ix) = self.locate(id) else {
            return Ok(());
        };
        let b = &mut self.w.buffs[ix];
        if !b.enabled || !b.scope.ticking() {
            return Ok(());
        }
        let owner = b.owner;
        let mut scope = b.begin_actions();
        for n in 0..self.p.effects[b.def - 1].enable.len() {
            self.tick_activities(&mut scope, DURING_ENABLE + n, delta)?;
            self.tick_animations(&mut scope, DURING_ENABLE + n, delta)?;
        }
        if let Some(ix) = self.locate(id) {
            self.w.buffs[ix].scope = scope;
        } else {
            self.close_scope(&mut scope, owner)?;
        }
        Ok(())
    }

    pub fn tick_buffs(&mut self, who: usize) -> Result {
        self.tick_buffs_with_time(who, self.frame_time(who))
    }
    pub(super) fn tick_buffs_with_time(&mut self, who: usize, time: time::FrameTime) -> Result {
        self.advance_adding_cooldowns(who, time.global);
        let mut cursor = 0;
        while let Some((current, id, tick)) = self
            .w
            .buffs
            .update_until(who, cursor, |b| b.advance(&self.p.effects[b.def - 1], time))
        {
            self.run_buff_tick(id, tick)?;
            let Some(next) = self.w.buffs.next_after(who, current, id) else {
                break;
            };
            cursor = next;
        }
        Ok(())
    }

    fn run_buff_tick(&mut self, id: usize, mut tick: BuffTick) -> Result {
        loop {
            let elapsed = match tick {
                BuffTick::Actions {
                    pulses,
                    active,
                    scheduled,
                    dt,
                } => {
                    self.pulse(id, pulses)?;
                    if active {
                        self.tick_enabled(id, dt)?;
                    }
                    if scheduled {
                        self.schedule(id, Some(dt))?;
                    }
                    dt
                }
                BuffTick::Grow { source } => {
                    let ctx = Context {
                        source,
                        producer: Producer::Buff(id),
                        ..Context::default()
                    };
                    if !self.increase_layer(id, ctx, &GrantInfo::default())? {
                        break;
                    }
                    0. // 一帧跨过多个周期时只扣一次时间。
                }
                BuffTick::Expire => return self.finish(id, Reason::lifetime),
            };
            // 周期动作可以刷新或结束自身，寿命结算必须读取回调后的状态。
            let Some(ix) = self.locate(id) else { break };
            let Some(next) = self.w.buffs[ix].advance_lifetime(elapsed) else {
                break;
            };
            tick = next;
        }
        Ok(())
    }

    // 灵体只接收 CanAddToSoul 匹配的 Buff。附着和层数查询另按 canBeDirectlyBuffed 转发。
    fn buff_recipient(&self, target: usize, effect: &Effect) -> usize {
        let Some(soul) = self.w.soul(target) else {
            return target;
        };
        let query = &self.p.targeting.can_add_to_soul;
        if conditions::matches(&query.tags, query.mode, |key| effect.tags.contains(&key)) {
            target
        } else {
            soul.body
        }
    }

    fn inherit_transfers(
        &self,
        c: Context,
        inherited: Option<PartTransfer>,
        routed: Option<PartTransfer>,
    ) -> Vec<PartTransfer> {
        let mut transfers = self.w.buff_transfers(c).to_vec();
        for item in inherited.into_iter().chain(routed) {
            transfers.retain(|t| t.body != item.body);
            transfers.push(item);
        }
        transfers
    }

    pub fn grant(
        &mut self,
        c: Context,
        target: usize,
        def: usize,
        board: Board,
        info: GrantInfo<'_>,
    ) -> Result<usize> {
        let d = &self.p.effects[def - 1];
        let owner = self.buff_recipient(target, d);
        let routed = PartTransfer::when_routed(target, owner);
        let mut payload = BuffEvent {
            source: c.source,
            target: owner,
            cast: c.cast,
            transfer: routed.or(info.transfer),
            data: BuffChange {
                effect: def,
                extra: info.extra,
                ..BuffChange::default()
            },
            ..BuffEvent::default()
        };
        if !self.buff_permitted(payload)?
            || !self.accepts_buff(owner, def)
            || !self.reserve_buff_cooldown(c, owner, def, &board)?
        {
            return Ok(0);
        }
        {
            self.dispatch(c.source, Signal::beforeOutputBuff, payload)?;
            self.dispatch(owner, Signal::beforeAddedBuff, payload)?
        }
        let members = self.buff_group(owner, def);
        // 独立叠层的上限在首个成员创建时确定，增强层数由被增强的实例持有。
        let limit = if matches!(d.stack, Stack::Stack | Stack::HighPriorityWithMaxStack) {
            match members.first().and_then(|&id| self.locate(id)) {
                Some(ix) => self.w.buffs[ix].limit,
                None => board.stack_limit(d.max)?,
            }
        } else if d.stack.enhances() && members.is_empty() {
            board.stack_limit(d.max)?
        } else {
            0
        };
        let mut reused = 0;
        let mut replace = 0;
        if !members.is_empty() {
            let id = members[0];
            match d.stack {
                Stack::Unique => return Ok(0),
                Stack::Stack if limit > 0 && members.len() >= limit => {
                    let mut lowest = id;
                    for &other in &members[1..] {
                        if self.higher(lowest, other) {
                            lowest = other
                        }
                    }
                    replace = lowest;
                }
                Stack::Stack
                | Stack::Unlimited
                | Stack::HighPriority
                | Stack::HighPriorityWithMaxStack => {}
                Stack::Modify => {
                    let ix = self.locate(id).unwrap();
                    let mut values = self.w.buffs[ix].scope.board.clone();
                    values.extend(&board);
                    self.refresh(
                        Context {
                            producer: Producer::Buff(id),
                            owner,
                            skill: 0,
                            ..c
                        },
                        &values,
                    )?;
                    reused = id;
                }
                _ => {
                    // 先从本次施加的变量读取寿命，避免求值失败前已经执行了强化动作。
                    let duration = match d.stack {
                        Stack::Refresh
                        | Stack::EnhanceAndRefresh
                        | Stack::Extend
                        | Stack::OverwriteDuration
                        | Stack::EnhanceAndOverwriteDuration => {
                            Some(board.buff_duration(d.duration)?)
                        }
                        _ => None,
                    };
                    if d.stack.enhances() {
                        self.phase_with_input(id, &d.before_enhance, Some(c.source))?;
                        self.increase_layer(id, c, &info)?;
                    }
                    if let (Some(duration), Some(ix)) = (duration, self.locate(id)) {
                        let b = &mut self.w.buffs[ix];
                        match d.stack {
                            Stack::Refresh | Stack::EnhanceAndRefresh
                                if b.remaining >= 0.
                                    && (duration < 0. || duration > b.remaining + EPS) =>
                            {
                                b.remaining = duration
                            }
                            Stack::Extend => {
                                b.remaining = if b.remaining < 0. || duration < 0. {
                                    -1.
                                } else {
                                    b.remaining + duration
                                }
                            }
                            Stack::OverwriteDuration | Stack::EnhanceAndOverwriteDuration => {
                                b.remaining = duration
                            }
                            _ => {}
                        }
                    }
                    reused = id;
                }
            }
        }
        let GrantInfo {
            transfer,
            from_infliction,
            action_cast,
            independent,
            enhancements,
            groups,
            delayed_input,
            extra: _,
            marker,
            parent,
            icon,
            physical,
            global,
        } = info;
        // 禁止继承施法快照时，创建链仍从实际施加 Buff 的动作开始。
        let producer_cast = action_cast.unwrap_or(c.cast);
        let id = if reused != 0 {
            reused
        } else {
            let board = self.collect_values(payload, board)?;
            let duration = board.buff_duration(d.duration)?;
            let growth = if d.stack == Stack::TimedGrowingEnhance {
                if duration <= EPS {
                    return Err(Fault::Unsupported(
                        "timed enhancement needs a positive period",
                    ));
                }
                Some(Growth {
                    period: duration,
                    remaining: duration,
                })
            } else {
                None
            };
            self.w.next_buff += 1;
            let id = self.w.next_buff;
            let serial = self.w.buff_number(owner);
            let interval = board.read(d.interval)?;
            let triggers = board.read(d.count)?;
            if triggers != (triggers as i32) as f64 {
                return Err(Fault::Unsupported("buff trigger count"));
            }
            let count = triggers as i32;
            let priority = if matches!(
                d.stack,
                Stack::HighPriority | Stack::HighPriorityWithMaxStack
            ) {
                board.read(d.priority)?
            } else {
                0.
            };
            let shields = self.create_shields(c, owner, &board, &d.shields)?;
            let mods: Vec<_> = d
                .modifiers
                .iter()
                .map(|m| board.read(m.value))
                .collect::<Result<_>>()?;
            if !independent {
                self.track_child(
                    Context {
                        cast: producer_cast,
                        ..c
                    },
                    MarkStep::buff,
                    id,
                    d.id,
                    owner,
                    global,
                );
            }
            let action_skill = if c.producer.ability_entity().is_some() {
                self.operation_skill(c)
            } else {
                c.skill
            };
            self.log.record(
                self.w.frame,
                Event::Buff {
                    from_infliction,
                    id,
                    owner,
                    serial,
                    definition: def,
                    source: c.source,
                    cast: c.cast,
                    origin: c.origin,
                    cause: c.producer,
                    physical,
                    global,
                    action_owner: c.owner,
                    skill: action_skill,
                    action_cast: producer_cast,
                    independent,
                },
            );
            if owner <= self.p.actors.len() || enemy_index(owner).is_some() {
                for (j, &v) in mods.iter().enumerate() {
                    for key in self.p.attribute_keys(owner, &d.modifiers[j].selector) {
                        self.log.record(
                            self.w.frame,
                            Event::PriorEffect {
                                id,
                                index: j,
                                value: v,
                                attribute: key,
                            },
                        )
                    }
                }
            }
            if replace != 0 {
                self.finish(replace, Reason::other)?
            }
            let mut groups = groups;
            if let Some((key, inputs)) = delayed_input {
                targets::set(&mut groups, key, inputs.to_vec());
            }
            let operation_skill = self.buff_operation_skill(c, action_cast);
            let transfers = self.inherit_transfers(c, transfer, routed);
            self.w.buffs.push(Buff {
                transfers,
                operation_skill,
                enhancements,
                hook_order: 0,
                recorded_casts: Vec::new(),
                remaining: if growth.is_some() { -1. } else { duration },
                growth,
                paused: false,
                held: false,
                expired: false,
                modifier_order: 0,
                combat_order: 0,
                global,
                affix: 0,
                lifetime_cast: 0,
                id,
                owner,
                def,
                // 技能转 Buff 可以由一个输入施加却携带另一个施法快照。
                // 创建回执归施加动作，实例后续动作则优先沿用快照中的施法来源。
                ctx: Context {
                    input: owner,
                    origin: if c.cast != 0 && c.skill != 0 {
                        0
                    } else {
                        c.origin
                    },
                    ..c
                },
                groups,
                scope: Scope {
                    board,
                    sequence_owner: SequenceOwner::Buff(id),
                    ..Scope::default()
                },
                next: if d.wait { interval } else { 0. },
                interval,
                limit,
                count,
                layers: 1,
                priority,
                enabled: false,
                disabling: false,
                slots_replaced: false,
                tags_applied: false,
                sp_applied: false,
                registered: false,
                started: false,
                finishing: false,
                dead: false,
                parent,
                shields,
                mods,
            });
            if matches!(
                d.stack,
                Stack::HighPriority | Stack::HighPriorityWithMaxStack
            ) {
                self.priorities(owner, def)?
            } else {
                self.enable(id, true)?
            }
            id
        };
        // 分离实例的堆叠只在结束时通知层数变化。定时增长的首层也不触发增强尝试。
        let attempted =
            d.stack.enhances() && (reused != 0 || d.stack != Stack::TimedGrowingEnhance);
        if attempted {
            self.phase_with_input(id, &d.after, Some(c.source))?;
            let Some(buff) = self.w.buffs.owned_by(owner).find(|b| b.id == id) else {
                return Ok(0);
            };
            self.log.record(
                self.w.frame,
                Event::Attempt {
                    id,
                    layers: buff.layers,
                    increment: 1,
                    cast: c.cast,
                },
            );
            self.emit_stack_changed(id, owner, def, c.cast, 1, 0)?;
        }
        // 层数通知可同步释放或重排容器。用实例身份重新定位，不能沿用通知前的位置。
        let Some(pos) = self.w.buffs.iter().position(|b| b.id == id) else {
            return Ok(0);
        };
        // StackBuff 返回后才进入宿主的公开列表，包括首次增强的回调和层数通知。
        // 期间已经结束的实例仍需发布 enabled=false 并等待正常回收。
        let pos = self.w.buffs.register(pos);
        if owner <= self.p.actors.len() || enemy_index(owner).is_some() {
            self.effects(pos, None)?;
            let current = &self.w.buffs[pos];
            let display = current
                .scope
                .board
                .lookup(self.p.count_key)
                .map_or(0., |cell| cell.number);
            self.log.record(
                self.w.frame,
                Event::Apply {
                    id,
                    layers: current.layers,
                    enabled: current.enabled,
                    finite: (current.remaining >= 0.),
                    source: c.source,
                    cast: c.cast,
                    cause: c.producer,
                    icon,
                    physical,
                    global,
                    origin: c.origin,
                    display,
                    marker,
                    from_infliction,
                    action_owner: c.owner,
                    action_cast: producer_cast,
                    independent,
                },
            );
        }
        payload.data.instance = id;
        self.dispatch(owner, Signal::addedBuff, payload)?;
        self.dispatch(c.source, Signal::outputBuff, payload)?;
        self.enhance_keywords(owner, d.id)?;
        Ok(id)
    }
}
