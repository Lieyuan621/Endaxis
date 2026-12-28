use super::*;
use rules::{bezier, bezier_parameter};

#[derive(Default, Clone)]
pub(super) struct Clocks {
    local: Vec<Dilation>,
    global: Vec<Dilation>,
    ignored: Vec<usize>,
    bindings: Vec<ScaleBinding>,
    next: usize,
}

#[derive(Clone)]
struct Dilation {
    actor: usize,
    action_cast: usize,
    id: usize,
    curve: usize,
    elapsed: f64,
    ctx: Context,
    target: usize,
    scale: f64,
    ignored: Vec<usize>,
    duration: f64,
    influence: f64,
}

/// 同一宿主本帧的推进量。顿帧可在回调中改变，不跨宿主保存。
#[derive(Clone, Copy)]
pub(super) struct FrameTime {
    pub global: f64,
    pub entity: f64,
    combined: f64,
    pub cooldown_frames: f64,
}

impl FrameTime {
    pub fn for_buff(self, clock: BuffClock) -> f64 {
        match clock {
            BuffClock::Default => self.global,
            BuffClock::Global => self.entity,
            BuffClock::Local => self.combined,
        }
    }
}

// 按时间解带权三次曲线。冻结等时钟受全局倍率影响，无法按整数帧查表。
fn sample(keys: &[Knot], t: f64) -> f64 {
    let first = &keys[0];
    let last = keys.last().unwrap();
    if t <= first.time {
        return first.value;
    }
    if t >= last.time {
        return last.value;
    }
    let j = keys.partition_point(|k| k.time < t);
    let (a, b) = (&keys[j - 1], &keys[j]);
    if a.step_out || b.step_in {
        return a.value;
    }
    let x = (b.time - a.time) * a.outgoing;
    let y = (b.time - a.time) * b.incoming;
    let parameter = bezier_parameter(a.time, a.time + x, b.time - y, b.time, t);
    bezier(
        a.value,
        a.value + x * a.slope_out,
        b.value - y * b.slope_in,
        b.value,
        parameter,
    )
}
#[repr(u8)]
enum Phase {
    Expired = 0,
    Started = 1,
    Rejected = 2,
    Replaced = 3,
    Stopped = 4,
}

impl Dilation {
    fn event(&self, phase: Phase) -> Event {
        Event::Clock {
            phase: phase as u8,
            id: self.id,
            target: self.target,
            actor: self.actor,
            cast: self.ctx.cast,
            cause: self.ctx.producer,
            curve: self.curve,
            scale: self.scale,
            duration: self.duration,
            origin: self.ctx.origin,
            owner: self.ctx.owner,
            skill: self.ctx.skill,
            action_cast: self.action_cast,
        }
    }
    fn tick(&mut self, def: &Curve, dt: f64) {
        if !def.keys.is_empty() {
            let progress = if self.duration > 0. {
                (self.elapsed / self.duration).min(1.)
            } else {
                0.
            };
            self.scale = sample(&def.keys, progress).max(0.)
        }
        self.elapsed += dt;
    }
}

// 来源变化按发射顺序同步传播。初值使用 additionalScale，后续数值通知取来源的 selfScale。
#[derive(Clone, Copy)]
struct ScaleBinding {
    id: usize,
    source: usize,
    inherited: f64,
    source_final: f64,
    source_ignores_global: bool,
}

impl Engine<'_> {
    fn clock_objects(
        &self,
        c: Context,
        s: &Scope,
        actor: usize,
        queries: &[ObjectQuery],
        optional: bool,
    ) -> Result<Vec<usize>> {
        let mut ids = vec![];
        for query in queries {
            match query {
                ObjectQuery::Current => {
                    let owner = self.w.objects.get(c.owner).ok_or(Fault::Unsupported(
                        "time dilation requires an ability entity owner",
                    ))?;
                    if owner.active() {
                        ids.push(c.owner)
                    }
                }
                ObjectQuery::Context { key } => {
                    let Some(group) = self.group(s, *key) else {
                        if optional {
                            continue;
                        }
                        return Err(Fault::Unsupported("missing time dilation context group"));
                    };
                    for &id in group {
                        if id <= self.w.members.len() || id >= BATTLE {
                            return Err(Fault::Unsupported(
                                "time dilation context requires ability entities",
                            ));
                        }
                        if self.w.objects.get(id).is_some_and(|o| o.active()) {
                            ids.push(id)
                        }
                    }
                }
                ObjectQuery::Children { filters } => {
                    for o in self.w.objects.iter() {
                        if o.def != 0
                            && o.source == actor
                            && filters
                                .iter()
                                .all(|q| self.tag_query(self.w.objects.buff_source(o.id), q))
                        {
                            ids.push(o.id);
                        }
                    }
                }
            }
        }
        Ok(ids)
    }
    pub fn set_ignore_action(&mut self, c: Context, pc: usize, s: &mut Scope) -> Result {
        let Op::IgnoreGlobal {
            ref target,
            ref objects,
            actor,
            ignore,
            revert,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let targets = if let Some(t) = target {
            self.targets(c, s, t)?
        } else {
            self.clock_objects(c, s, self.effect_operator(c, actor), objects, false)?
        };
        for id in targets.into_iter().filter(|&id| !is_point(id)) {
            self.w.time.ignore_global(id, ignore);
            if revert {
                s.overrides.push((s.interval, id, !ignore));
            }
        }
        Ok(())
    }
    pub fn clock_action(&mut self, c: Context, pc: usize, s: &mut Scope) -> Result {
        let Op::Clock {
            curve,
            link,
            ultimate,
            ref attacker,
            include_attacker,
            include_target,
            ref targets,
            ref objects,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let def = &self.p.curves[curve - 1];
        let actor = self.effect_operator(c, def.actor);
        let mut ids = vec![];
        if ultimate {
            let source = if c.skill != 0 && self.w.objects.get(c.owner).is_some() {
                self.w.objects.source(c.owner)
            } else {
                c.source
            };
            ids.push(source);
        }
        if let Some(q) = attacker {
            let Some(id) = self.targets(c, s, q)?.into_iter().find(|&id| !is_point(id)) else {
                return Ok(());
            };
            if include_attacker {
                ids.push(id);
            }
        }
        for t in targets {
            let mut group = match t {
                TimeTarget::Query { target } => self.targets(c, s, target)?,
                TimeTarget::Caster => vec![actor],
                TimeTarget::BuffOwner => {
                    if c.producer.buff().is_none() {
                        return Err(Fault::Unsupported("time dilation requires a buff owner"));
                    }
                    vec![c.owner]
                }
                TimeTarget::Enemy => vec![self.w.main_enemy()],
                TimeTarget::Controlled => vec![if self.w.main == 0 { NONE } else { self.w.main }],
            };
            group.retain(|&id| !is_point(id) && id != NONE);
            if !def.global && !matches!(t, TimeTarget::Query { .. }) && group.len() != 1 {
                return Err(Fault::Unsupported(
                    "time dilation requires exactly one resolved entity",
                ));
            }
            if include_target {
                if attacker.is_some() {
                    ids.extend(group.into_iter().map(|id| self.w.objects.buff_source(id)));
                } else {
                    ids.extend(group);
                }
            }
        }
        ids.extend(self.clock_objects(c, s, actor, objects, def.global)?);
        if def.global {
            self.start_clock(c, s, curve, NONE, ids, link)?;
        } else {
            for id in ids {
                self.start_clock(c, s, curve, id, vec![], link)?;
            }
        }
        Ok(())
    }
    fn start_clock(
        &mut self,
        ctx: Context,
        s: &mut Scope,
        curve: usize,
        target: usize,
        ignored: Vec<usize>,
        link: bool,
    ) -> Result {
        let def = &self.p.curves[curve - 1];
        let duration = self.read(ctx, &s.board, def.seconds)?;
        let influence = self.read(ctx, &s.board, def.influence)?;
        let constant = self.read(ctx, &s.board, def.constant)?;
        if !duration.is_finite() || !constant.is_finite() || constant < 0. {
            return Err(Fault::Unsupported(
                "invalid time dilation duration or constant",
            ));
        }
        let d = Dilation {
            actor: self.effect_operator(ctx, def.actor),
            action_cast: self.bound_action_cast(ctx),
            id: self.w.time.allocate_id(),
            curve,
            elapsed: 0.,
            ctx: Context {
                skill: self.operation_skill(ctx),
                ..ctx
            },
            target,
            scale: 1.,
            duration,
            influence,
            ignored,
        };
        if link {
            s.own_clock(d.id);
        }
        let frame = self.w.frame;
        self.w.time.start(d, constant, &self.p.curves, |event| {
            self.log.record(frame, event)
        });
        Ok(())
    }
    pub fn update_clocks(&mut self) {
        let frame = self.w.frame;
        self.w
            .time
            .advance(&self.p.curves, |event| self.log.record(frame, event));
        self.w
            .markers
            .advance(&self.w.time, self.w.members.len(), self.w.enemies.len());
    }
    pub fn stop_clock(&mut self, id: usize) {
        if let Some(d) = self.w.time.stop(id) {
            self.log.record(self.w.frame, d.event(Phase::Stopped));
        }
    }
}

impl Clocks {
    fn allocate_id(&mut self) -> usize {
        self.next += 1;
        self.next
    }

    fn start(
        &mut self,
        mut d: Dilation,
        constant: f64,
        curves: &[Curve],
        mut emit: impl FnMut(Event),
    ) {
        let def = &curves[d.curve - 1];
        if !def.bypass {
            let clocks = self.list_mut(def.global);
            for i in (0..clocks.len()).rev() {
                let other = &clocks[i];
                if other.target != d.target || curves[other.curve - 1].slot != def.slot {
                    continue;
                }
                if curves[other.curve - 1].priority > def.priority {
                    emit(d.event(Phase::Rejected));
                    return;
                }
                let replaced = clocks.remove(i);
                emit(replaced.event(Phase::Replaced));
            }
        }
        d.scale = constant;
        d.tick(def, 0.);
        emit(d.event(Phase::Started));
        self.list_mut(def.global).push(d);
        self.refresh_inherited();
    }

    fn advance(&mut self, curves: &[Curve], mut emit: impl FnMut(Event)) {
        let global_dt = self.global_delta();
        for global in [false, true] {
            let len = if global {
                self.global.len()
            } else {
                self.local.len()
            };
            for i in (0..len).rev() {
                let clocks = self.list_mut(global);
                let d = &mut clocks[i];
                let def = &curves[d.curve - 1];
                if d.duration >= 0. && d.elapsed > d.duration + EPS {
                    let expired = clocks.remove(i);
                    self.refresh_inherited();
                    emit(expired.event(Phase::Expired));
                } else {
                    d.tick(def, if def.scaled { global_dt } else { DT });
                    self.refresh_inherited();
                }
            }
        }
    }

    fn stop(&mut self, id: usize) -> Option<Dilation> {
        for global in [false, true] {
            let clocks = self.list_mut(global);
            if let Some(i) = clocks.iter().position(|d| d.id == id) {
                let d = clocks.remove(i);
                self.refresh_inherited();
                return Some(d);
            }
        }
        None
    }

    fn list_mut(&mut self, global: bool) -> &mut Vec<Dilation> {
        if global {
            &mut self.global
        } else {
            &mut self.local
        }
    }

    fn active_global(&self) -> Option<&Dilation> {
        let mut scale = f64::MAX;
        let mut current = None;
        for d in &self.global {
            if d.scale < scale - EPS {
                scale = d.scale;
                current = Some(d)
            }
        }
        current
    }
    pub fn global_delta(&self) -> f64 {
        DT * self.global_scale()
    }

    fn global_scale(&self) -> f64 {
        self.active_global().map_or(1., |d| d.scale)
    }
    pub(super) fn frame_time(&self, id: usize) -> FrameTime {
        let dilation = self.active_global();
        let scale = dilation.map_or(1., |d| d.scale);
        let global = DT * scale;
        let local = self.local_scale(id);
        FrameTime {
            global,
            entity: DT * self.effective_scale(id, scale, local),
            combined: global * local,
            cooldown_frames: if dilation.is_some_and(|d| d.elapsed <= d.influence) {
                global * 30.
            } else {
                1.
            },
        }
    }
    fn local_scale(&self, id: usize) -> f64 {
        let inherited = self
            .bindings
            .iter()
            .find(|b| b.id == id)
            .map_or(1., |b| b.inherited);
        self.local
            .iter()
            .filter(|d| d.target == id)
            .fold(inherited, |a, d| a * d.scale)
    }
    fn ignores_global(&self, id: usize) -> bool {
        self.ignored.contains(&id) || self.global.iter().any(|d| d.ignored.contains(&id))
    }
    fn set_ignore(&mut self, id: usize, ignore: bool) {
        if ignore {
            if !self.ignored.contains(&id) {
                self.ignored.push(id);
            }
        } else {
            self.ignored.retain(|&v| v != id);
        }
    }
    pub fn ignore_global(&mut self, id: usize, ignore: bool) {
        self.set_ignore(id, ignore);
        self.refresh_inherited();
    }
    fn effective_scale(&self, id: usize, global: f64, local: f64) -> f64 {
        let scale = if self.ignores_global(id) {
            local
        } else {
            global * local
        };
        scale.max(0.)
    }
    fn entity_scale(&self, id: usize) -> f64 {
        self.effective_scale(id, self.global_scale(), self.local_scale(id))
    }
    pub fn inherit_time_scale(&mut self, id: usize, source: usize) -> Result {
        if source == id || self.bindings.iter().any(|b| b.id == id) {
            return Err(Fault::Unsupported("invalid time-scale inheritance"));
        }
        // 投射物按身份递增分配，发射来源必定先于新实例存在。
        let ignores = self.ignores_global(source);
        let source_final = self.entity_scale(source);
        self.bindings.push(ScaleBinding {
            id,
            source,
            inherited: 1.,
            source_final,
            source_ignores_global: ignores,
        });
        self.ignore_global(id, ignores);
        Ok(())
    }
    pub fn release_time_scale(&mut self, id: usize) {
        if let Some(i) = self.bindings.iter().position(|b| b.id == id) {
            self.bindings.remove(i);
            self.ignore_global(id, false);
        }
    }
    fn refresh_inherited(&mut self) {
        for i in 0..self.bindings.len() {
            let binding = self.bindings[i];
            let ignores = self.ignores_global(binding.source);
            if binding.source_ignores_global != ignores {
                self.bindings[i].source_ignores_global = ignores;
                self.set_ignore(binding.id, ignores);
            }
            let local = self.local_scale(binding.source);
            let scale = self.effective_scale(binding.source, self.global_scale(), local);
            let delta = (scale - binding.source_final).abs();
            if delta <= (1e-6 * scale.abs().max(binding.source_final.abs())).max(1.121039e-44) {
                continue;
            }
            self.bindings[i].source_final = scale;
            self.bindings[i].inherited = local;
        }
    }
    // 顿帧即时影响后续宿主；强制全局与自身倍率的时钟不受忽略全局开关影响。
    pub fn delta(&self, id: usize) -> f64 {
        DT * self.entity_scale(id)
    }
    pub fn global_and_local_delta(&self, id: usize) -> f64 {
        self.global_delta() * self.local_scale(id)
    }
}
