//! 跨帧动作由执行它的区间持有。切面只保存数据，恢复后从同一指令继续推进。
use super::*;

#[derive(Clone)]
pub struct Running {
    interval: usize,
    state: State,
}
#[derive(Clone)]
enum State {
    Aim(usize),
    Aura {
        pc: usize,
        ctx: Context,
        area: Aura,
    },
    Channel {
        ctx: Context,
        channel: Channel,
    },
    Find {
        ctx: Context,
        pc: usize,
        gap: f32,
        elapsed: f32,
        last: f32,
    },
    GroundBranch(usize),
    Repeat {
        pc: usize,
        ctx: Context,
        repetition: Repetition,
    },
    Entity(usize),
    Marker {
        pc: usize,
        owner: usize,
        instance: usize,
    },
    Clock(usize),
    Buff {
        pc: usize,
        id: usize,
    },
    HeldBuff(usize),
    Vital {
        pc: usize,
        request: healing::Request,
    },
}
#[derive(Clone, Default)]
struct Aura {
    active: Vec<(usize, Vec<usize>)>,
    counts: Vec<(usize, usize)>,
}
#[derive(Clone, Default)]
struct Repetition {
    elapsed: f32,
    scans: usize,
    previous: Option<i32>,
    child: Option<usize>,
}
#[derive(Clone)]
struct Channel {
    pc: usize,
    frame: Option<i32>,
    elapsed: f32,
    scans: usize,
    targets: Vec<(usize, i32, f32)>,
}
impl Running {
    fn callback(&self) -> Option<(Context, usize)> {
        match self.state {
            State::Aura { ctx, pc, .. }
            | State::Repeat { ctx, pc, .. }
            | State::Find { ctx, pc, .. } => Some((ctx, pc)),
            State::Channel { ctx, ref channel } => Some((ctx, channel.pc)),
            _ => None,
        }
    }

    fn ticking(&self) -> bool {
        matches!(
            self.state,
            State::Aura { .. } | State::Repeat { .. } | State::Channel { .. } | State::Find { .. }
        )
    }
}
impl Scope {
    // 一个区间内按动作启动顺序结束。不同种类的结束回调也能同步触发后续动作。
    fn own(&mut self, state: State) {
        self.activities.push(Running {
            interval: self.interval,
            state,
        });
    }
    pub fn ticking(&self) -> bool {
        !self.animations.is_empty() || self.activities.iter().any(Running::ticking)
    }
    pub fn own_aim(&mut self, id: usize) {
        self.own(State::Aim(id));
    }
    pub fn own_entity(&mut self, id: usize) {
        self.own(State::Entity(id));
    }
    pub fn forget_marker(&mut self, pc: usize) {
        let slot = self.interval;
        self.activities.retain(|entry| {
            entry.interval != slot
                || !matches!(entry.state, State::Marker { pc: other, .. } if other == pc)
        });
    }
    pub fn own_marker(&mut self, pc: usize, owner: usize, instance: usize) {
        self.own(State::Marker {
            pc,
            owner,
            instance,
        });
    }
    pub fn own_clock(&mut self, id: usize) {
        self.own(State::Clock(id));
    }
    pub fn own_buff(&mut self, pc: usize, id: usize) {
        self.own(State::Buff { pc, id });
    }
    pub fn hold_buff(&mut self, id: usize) {
        self.own(State::HeldBuff(id));
    }
    pub fn own_vital(&mut self, pc: usize, request: healing::Request) {
        self.own(State::Vital { pc, request });
    }
    pub fn take_vital(&mut self, pc: usize) -> Option<healing::Request> {
        let index = self.activities.iter().position(|a| {
            a.interval == self.interval
                && matches!(a.state, State::Vital { pc: key, .. } if key == pc)
        })?;
        let State::Vital { request, .. } = self.activities.remove(index).state else {
            unreachable!()
        };
        Some(request)
    }
}
impl Engine<'_> {
    // 子序列共享变量和上下文，寿命与宿主区间分开。高位编号只在当前战斗内使用。
    fn child_interval(&mut self) -> usize {
        self.w.next_registration += 1;
        usize::MAX - self.w.next_registration
    }

    pub fn instant(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result<bool> {
        if pc == 0 {
            return Ok(true);
        }
        let interval = self.child_interval();
        let saved = std::mem::replace(&mut s.interval, interval);
        let result = self.execute_mode(c, s, pc, true);
        s.interval = saved;
        result
    }

    pub fn start_activity(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result {
        let op = &self.p.code[pc - 1].op;
        let state = match op {
            Op::Find {
                interval: Some(gap),
                ..
            } => {
                self.select_into(c, s, op)?;
                State::Find {
                    ctx: c,
                    pc,
                    gap: *gap as f32,
                    elapsed: 0.,
                    last: 0.,
                }
            }
            Op::Ground { hit, miss, .. } => {
                // 物理查询不短路外层序列。选中分支随宿主结束，但不接受逐帧推进。
                let entry = if self.select_into(c, s, op)? {
                    *hit
                } else {
                    *miss
                };
                if entry == 0 {
                    return Ok(());
                }
                let branch = self.child_interval();
                let saved = std::mem::replace(&mut s.interval, branch);
                self.execute(c, s, entry)?;
                s.interval = saved;
                State::GroundBranch(branch)
            }
            Op::Apply {
                aura: Some(area), ..
            } => {
                let mut aura = Aura::default();
                if area.pickup != 0 {
                    self.pickup_open(c, area.pickup, true)?;
                }
                self.sync_area(c, s, pc, &mut aura, true)?;
                State::Aura {
                    pc,
                    ctx: c,
                    area: aura,
                }
            }
            Op::Channel { .. } => {
                let mut channel = Channel {
                    pc,
                    frame: None,
                    elapsed: 0.,
                    scans: 0,
                    targets: Vec::new(),
                };
                self.tick_channel(c, s, &mut channel, 0.)?;
                State::Channel { ctx: c, channel }
            }
            Op::Repeat { mode, .. } => {
                let mut repetition = Repetition::default();
                if !matches!(mode, RepeatMode::Counted) {
                    self.repeat_body(c, s, pc, &mut repetition)?;
                }
                State::Repeat {
                    pc,
                    ctx: c,
                    repetition,
                }
            }
            _ => unreachable!(),
        };
        s.own(state);
        Ok(())
    }
    fn leave_area(
        &mut self,
        c: Context,
        s: &mut Scope,
        exit: usize,
        (input, buffs): (usize, Vec<usize>),
    ) -> Result {
        for id in buffs.into_iter().rev() {
            self.finish(id, Reason::other)?;
        }
        self.instant(
            Context {
                input,
                current: Some(input),
                ..c
            },
            s,
            exit,
        )?;
        Ok(())
    }

    fn sync_area(
        &mut self,
        c: Context,
        s: &mut Scope,
        pc: usize,
        a: &mut Aura,
        opening: bool,
    ) -> Result {
        let Op::Apply {
            target,
            aura: Some(area),
            ..
        } = &self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let targets = if area.pickup != 0 {
            self.pickup_targets(c, area.pickup, opening)?
        } else {
            self.targets(c, s, target)?
        };
        for i in (0..a.active.len()).rev() {
            if !targets.contains(&a.active[i].0) {
                self.leave_area(c, s, area.exit, a.active.remove(i))?;
            }
        }
        for input in targets.into_iter().filter(|id| !is_point(*id)) {
            if a.active.iter().any(|v| v.0 == input) {
                continue;
            }
            if let Some(max) = area.maximum {
                if let Some((_, count)) = a.counts.iter_mut().find(|v| v.0 == input) {
                    if *count >= max {
                        continue;
                    }
                    *count += 1;
                } else {
                    a.counts.push((input, 1));
                }
            }
            let mut buffs = Vec::new();
            self.apply_to(c, s, pc, input, &mut buffs)?;
            a.active.push((input, buffs));
            self.instant(
                Context {
                    input,
                    current: Some(input),
                    ..c
                },
                s,
                area.enter,
            )?;
        }
        Ok(())
    }
    // 引导使用宿主的缩放时钟。逻辑轮次与每目标间隔均按 float32 计算。
    fn tick_channel(
        &mut self,
        ctx: Context,
        s: &mut Scope,
        state: &mut Channel,
        delta: f64,
    ) -> Result {
        let Op::Channel {
            ref target,
            body,
            each,
            gap,
            per_target,
            max,
            catch_up,
        } = self.p.code[state.pc - 1].op
        else {
            unreachable!()
        };
        state.elapsed += delta as f32;
        let gap = gap as f32;
        let previous = state.frame;
        let scan = |world: &mut Self, s: &mut Scope, state: &mut Channel, time: f32| -> Result {
            state.scans += 1;
            for input in world.targets(ctx, s, target)? {
                if is_point(input) {
                    continue;
                }
                let key = world.w.channel_target(input);
                let prior = state.targets.iter().position(|t| t.0 == key);
                let (_, count, when) = prior.map_or((key, 0, 0.), |i| state.targets[i]);
                if (max >= 0 && count >= max) || (count > 0 && time - when <= per_target as f32) {
                    continue;
                }
                world.instant(
                    Context {
                        input,
                        current: Some(input),
                        ..ctx
                    },
                    s,
                    body,
                )?;
                if s.interrupted || s.closed_interval(s.interval) {
                    break;
                }
                let entry = (key, count + 1, time);
                if let Some(i) = prior {
                    state.targets[i] = entry
                } else {
                    state.targets.push(entry)
                }
            }
            Ok(())
        };
        if catch_up && !each && gap >= 0.03299 {
            let mut time = state.scans as f32 * gap;
            while state.elapsed >= time {
                scan(self, s, state, time)?;
                if s.interrupted || s.closed_interval(s.interval) {
                    break;
                }
                time = state.scans as f32 * gap
            }
        } else {
            state.frame = Some(self.w.frame);
            if catch_up {
                let n = previous.map_or(1, |frame| {
                    if frame == self.w.frame {
                        0
                    } else if frame < 0 {
                        1
                    } else {
                        self.w.frame - frame
                    }
                });
                if n > 0 {
                    let step = delta as f32 / n as f32;
                    for remaining in (0..n).rev() {
                        scan(self, s, state, state.elapsed - remaining as f32 * step)?;
                        if s.interrupted || s.closed_interval(s.interval) {
                            break;
                        }
                    }
                }
            } else if each && previous != state.frame || state.elapsed >= state.scans as f32 * gap {
                scan(self, s, state, state.elapsed)?
            }
        }
        Ok(())
    }
    fn repeat_body(&mut self, c: Context, s: &mut Scope, pc: usize, r: &mut Repetition) -> Result {
        let Op::Repeat { body, ref mode, .. } = self.p.code[pc - 1].op else {
            unreachable!()
        };
        r.scans += 1;
        if matches!(mode, RepeatMode::Execute) {
            if let Some(child) = r.child {
                self.close_interval(s, child)?;
            }
            let interval = self.child_interval();
            r.child = Some(interval);
            let saved = std::mem::replace(&mut s.interval, interval);
            self.execute(c, s, body)?;
            s.interval = saved;
        } else if !self.instant(c, s, body)? && matches!(mode, RepeatMode::Frame) {
            return Err(Fault::Unsupported("repeat sequence short-circuited"));
        }
        Ok(())
    }
    fn repeat_tick(
        &mut self,
        c: Context,
        s: &mut Scope,
        pc: usize,
        r: &mut Repetition,
        delta: f64,
    ) -> Result {
        let Op::Repeat {
            ref mode,
            each,
            gap,
            limit,
            ..
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let previous = r.previous.replace(self.w.frame);
        if matches!(mode, RepeatMode::Frame) {
            if previous.is_some() {
                self.repeat_body(c, s, pc, r)?;
            }
            return Ok(());
        }
        r.elapsed += delta as f32;
        let counted = matches!(mode, RepeatMode::Counted);
        let per_frame =
            each || !matches!(mode, RepeatMode::Execute) && (gap as f32) < 0.0329900011_f64 as f32;
        let rounds = if counted && per_frame {
            previous.map_or(1, |f| (self.w.frame - f).max(0) as usize)
        } else {
            1
        };
        for _ in 0..rounds {
            if counted && limit > 0 && r.scans >= limit {
                break;
            }
            let edge = if counted {
                r.scans as f32 * gap as f32
            } else {
                (r.scans as f64 * gap) as f32
            };
            if !per_frame && r.elapsed < edge {
                break;
            }
            self.repeat_body(c, s, pc, r)?;
            if s.interrupted
                || c.producer
                    .buff()
                    .is_some_and(|id| self.locate(id).is_none())
            {
                break;
            }
        }
        Ok(())
    }

    pub fn tick_activities(&mut self, s: &mut Scope, interval: usize, delta: f64) -> Result {
        if s.activities.is_empty() {
            return Ok(());
        }
        let saved = std::mem::replace(&mut s.interval, interval);
        let mut index = 0;
        let end = s.activities.len();
        while index < end && index < s.activities.len() {
            if s.activities[index].interval != interval || !s.activities[index].ticking() {
                index += 1;
                continue;
            }
            let mut running = s.activities.remove(index);
            let trace = if self.trace.is_some() {
                running
                    .callback()
                    .and_then(|(ctx, pc)| self.begin_node(ctx, s, pc, trace::TICK))
            } else {
                None
            };
            match &mut running.state {
                State::Aura { pc, ctx, area } => self.sync_area(*ctx, s, *pc, area, false)?,
                State::Channel { ctx, channel } => self.tick_channel(*ctx, s, channel, delta)?,
                State::Find {
                    ctx,
                    pc,
                    gap,
                    elapsed,
                    last,
                } => {
                    *elapsed += delta as f32;
                    if *elapsed - *last > *gap {
                        // 首次查询使用完整输入组，后续查询只携带启动时的首个输入。
                        let inputs = std::mem::take(&mut s.inputs);
                        let result = self.select_into(*ctx, s, &self.p.code[*pc - 1].op);
                        s.inputs = inputs;
                        result?;
                        *last = *elapsed;
                    }
                }
                State::Repeat {
                    pc,
                    ctx,
                    repetition,
                } => self.repeat_tick(*ctx, s, *pc, repetition, delta)?,
                _ => unreachable!(),
            }
            self.end_node(trace, None, false);
            if s.closed_interval(interval) {
                self.end_activity(s, running)?;
                break;
            }
            s.activities.insert(index.min(s.activities.len()), running);
            if s.interrupted {
                break;
            }
            index += 1;
        }
        s.interval = saved;
        Ok(())
    }

    fn end_activity(&mut self, s: &mut Scope, action: Running) -> Result {
        let trace = self
            .trace
            .and_then(|_| action.callback())
            .and_then(|(ctx, pc)| self.begin_node(ctx, s, pc, trace::END));
        let result = self.finish_activity(s, action);
        self.end_node(trace, None, result.is_err());
        result
    }

    fn finish_activity(&mut self, s: &mut Scope, action: Running) -> Result {
        match action.state {
            State::Channel { .. } | State::Find { .. } => {}
            State::GroundBranch(branch) => self.close_interval(s, branch)?,
            State::Aim(id) => self.unregister_aim(id)?,
            State::Entity(id) => self.dispose(id, Reason::ownerFinished)?,
            State::Marker {
                owner, instance, ..
            } => self.remove_marker(owner, instance),
            State::Clock(id) => self.stop_clock(id),
            State::Buff { pc, id } => self.close_link(id, pc, s.successor)?,
            State::HeldBuff(id) => self.release_hold(id)?,
            State::Vital { request, .. } => self.release_vital(request)?,
            State::Aura {
                pc,
                ctx: c,
                area: aura,
            } => {
                let Op::Apply {
                    aura: Some(area), ..
                } = &self.p.code[pc - 1].op
                else {
                    unreachable!()
                };
                if area.pickup != 0 {
                    self.pickup_open(c, area.pickup, false)?;
                }
                for item in aura.active.into_iter().rev() {
                    self.leave_area(c, s, area.exit, item)?;
                }
            }
            State::Repeat {
                pc,
                ctx: c,
                repetition: mut r,
            } => {
                let Op::Repeat {
                    ref mode,
                    limit,
                    duration,
                    ..
                } = self.p.code[pc - 1].op
                else {
                    unreachable!()
                };
                if matches!(mode, RepeatMode::Counted)
                    && duration > 0.
                    && r.elapsed >= duration as f32
                {
                    while r.scans < limit {
                        self.repeat_body(c, s, pc, &mut r)?;
                    }
                }
                if let Some(child) = r.child {
                    self.close_interval(s, child)?;
                }
            }
        }
        Ok(())
    }

    pub fn close_interval(&mut self, s: &mut Scope, interval: usize) -> Result {
        let prior = std::mem::replace(&mut s.interval, interval);
        self.end_timeline_actions(s, interval);
        self.end_animations(s, interval)?;
        while let Some(pos) = s
            .activities
            .iter()
            .position(|a| interval == 0 || a.interval == interval)
        {
            let action = s.activities.remove(pos);
            self.end_activity(s, action)?;
        }
        self.close_skill_actions(s, interval)?;
        self.release_tags(s, interval, None)?;
        s.interval = prior;
        Ok(())
    }
    pub fn close_scope(&mut self, s: &mut Scope, _owner: usize) -> Result {
        self.close_interval(s, 0)
    }
}
