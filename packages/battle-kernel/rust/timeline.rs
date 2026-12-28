use super::*;

// 技能与 Buff 共用区间调度。时钟由宿主推进，区间状态随宿主进入切面。
#[derive(Clone)]
pub struct Timeline {
    stage: Vec<u8>,
    order: Vec<usize>,
    starting: Option<usize>,
    close_starting: bool,
    jumping: bool,
    ended: bool,
}
impl Timeline {
    pub fn new(count: usize) -> Self {
        Self {
            stage: vec![0; count],
            order: Vec::new(),
            starting: None,
            close_starting: false,
            jumping: false,
            ended: false,
        }
    }
}
#[derive(Clone)]
pub struct Animation {
    pub ctx: Context,
    pub interval: usize,
    pub pc: usize,
    pub remaining: f32,
}
impl Timeline {
    pub fn complete(&self) -> bool {
        self.stage.iter().all(|&stage| stage == 2)
    }
}
impl Scope {
    pub fn timeline(&self) -> &Timeline {
        self.timeline.as_deref().expect("active timeline")
    }
    fn timeline_mut(&mut self) -> &mut Timeline {
        self.timeline.as_deref_mut().expect("active timeline")
    }
    pub fn closed_interval(&self, interval: usize) -> bool {
        self.timeline.as_ref().is_some_and(|t| {
            t.stage
                .get(interval.wrapping_sub(1))
                .is_some_and(|&stage| t.ended || stage == 2)
        })
    }
    pub fn ended(&self) -> bool {
        self.timeline.as_ref().is_some_and(|t| t.ended)
    }
}
pub enum Tick {
    Continue,
    End(Option<usize>),
    Interrupted(Option<usize>),
}

#[derive(Default, Clone, Copy, PartialEq)]
pub enum JumpPhase {
    #[default]
    Casting,
    Jumping,
    Closing,
}

pub enum JumpDecision {
    Ignore,
    End,
    Move,
}
pub fn jump_decision(frame: f64, destination: i32, duration: f64) -> JumpDecision {
    let seconds = destination as f32 / 30.;
    if seconds < (frame / 30.) as f32 - 1e-5 {
        return JumpDecision::Ignore;
    }
    if duration >= 0. && seconds > (duration / 30.) as f32 + 1e-5 {
        return JumpDecision::End;
    }
    JumpDecision::Move
}

impl Engine<'_> {
    fn animate(&mut self, s: &mut Scope, interval: usize, delta: Option<f64>) -> Result {
        let mut pos = 0;
        let last = s.animations.len();
        for _ in 0..last {
            let Some(item) = s.animations.get_mut(pos) else {
                break;
            };
            if item.interval != interval {
                pos += 1;
                continue;
            }
            if let Some(dt) = delta {
                item.remaining -= dt as f32;
                if item.remaining > 0. {
                    pos += 1;
                    continue;
                }
            }
            let anim = s.animations.remove(pos);
            let Op::Animation { normal, body, .. } = self.p.code[anim.pc - 1].op else {
                unreachable!()
            };
            if anim.remaining <= 0. || !normal {
                let prior = std::mem::replace(&mut s.interval, interval);
                let phase = if delta.is_some() {
                    trace::TICK
                } else {
                    trace::END
                };
                let trace = self.begin_node(anim.ctx, s, anim.pc, phase);
                let result = self.instant(anim.ctx, s, body);
                self.end_node(trace, None, result.is_err());
                result?;
                s.interval = prior;
            }
        }
        Ok(())
    }
    pub fn end_animations(&mut self, s: &mut Scope, interval: usize) -> Result {
        self.animate(s, interval, None)
    }
    pub fn tick_animations(&mut self, s: &mut Scope, interval: usize, delta: f64) -> Result {
        self.animate(s, interval, Some(delta))
    }
    pub fn set_presentation(&mut self, c: Context, active: bool) {
        self.w.presentation = active;
        self.log.record(
            self.w.frame,
            Event::Presentation {
                source: c.source,
                cast: c.cast,
                active,
                skill: c.skill,
                origin: c.origin,
            },
        );
    }

    pub fn end_timeline_actions(&mut self, scope: &mut Scope, interval: usize) {
        let matches = |id: usize| interval == 0 || id == interval;
        scope.waiting.retain(|item| !matches(item.0));
        scope.allowed.retain(|item| !matches(item.0));
        while let Some(pos) = scope.hidden.iter().position(|v| matches(v.0)) {
            let (_, ctx) = scope.hidden.remove(pos);
            self.set_presentation(ctx, false);
        }
        while let Some(pos) = scope.overrides.iter().position(|v| matches(v.0)) {
            let (_, id, ignore) = scope.overrides.remove(pos);
            self.w.time.ignore_global(id, ignore)
        }
    }

    pub fn close_timeline_interval(
        &mut self,
        ctx: Context,
        scope: &mut Scope,
        seq: &Interval,
        i: usize,
    ) -> Result {
        let node = if seq.pc > 0 {
            self.begin_node(ctx, scope, seq.pc, trace::END)
        } else {
            None
        };
        let result = self.close_interval(scope, i + 1);
        self.end_node(node, None, result.is_err());
        result
    }

    fn end_interval(
        &mut self,
        ctx: Context,
        scope: &mut Scope,
        seq: &Interval,
        i: usize,
    ) -> Result {
        scope.timeline_mut().stage[i] = 2;
        self.close_timeline_interval(ctx, scope, seq, i)?;
        if ctx.skill != 0 {
            self.log.record(
                self.w.frame,
                Event::Closed {
                    owner: ctx.owner,
                    cast: ctx.cast,
                    skill: ctx.skill,
                    start: seq.begin,
                },
            )
        }
        Ok(())
    }

    pub fn end_timeline(&mut self, c: Context, scope: &mut Scope, actions: &[Interval]) -> Result {
        let attached: Vec<_> = if c.skill != 0 && c.owner <= self.p.actors.len() {
            self.w
                .buffs
                .iter()
                .filter(|b| b.lifetime_cast != 0 && b.lifetime_cast == c.cast && !b.dead)
                .map(|b| b.id)
                .collect()
        } else {
            Vec::new()
        };
        let timeline = scope.timeline_mut();
        timeline.ended = true;
        let active = std::mem::take(&mut timeline.order);
        for i in active {
            self.end_interval(c, scope, &actions[i], i)?;
        }
        for id in attached {
            self.finish(id, Reason::other)?;
        }
        Ok(())
    }

    // 每个请求立即处理。清理动作同步发起的跳转会被门禁拦住，后续独立请求则读取新的帧号。
    pub fn request_jump(&mut self, c: Context, s: &mut Scope, destination: i32) -> Result {
        if c.skill == 0 {
            return Err(Fault::Unsupported("timeline jump outside skill"));
        }
        if s.semantic_response != 0 {
            return self.semantic_jump(c, s, destination);
        }
        let Some(t) = s.timeline.as_deref_mut() else {
            return Err(Fault::Unsupported("timeline jump outside active interval"));
        };
        if t.jumping || t.ended {
            return Ok(());
        }
        let k = &self.p.skills[c.skill - 1];
        match jump_decision(s.local_frame, destination, k.duration) {
            JumpDecision::Ignore => return Ok(()),
            JumpDecision::End => {
                t.ended = true;
                return Ok(());
            }
            JumpDecision::Move => {}
        }
        let actions = &k.timeline;
        let frame = destination as f64;
        t.jumping = true;
        self.set_jump_phase(s.semantic_host, JumpPhase::Jumping);
        if t.starting.is_some_and(|i| actions[i].end <= frame) {
            t.close_starting = true;
        }
        // 当前刚开始的序列尚未插入活动列表。由 execute 返回边沿单独结束。
        for j in (0..t.order.len()).rev() {
            let Some(&i) = s.timeline().order.get(j) else {
                continue;
            };
            if actions[i].end <= frame {
                s.timeline_mut().order.remove(j);
                self.end_interval(c, s, &actions[i], i)?;
            }
        }
        for (stage, interval) in s.timeline_mut().stage.iter_mut().zip(actions) {
            if *stage == 0 && interval.begin < frame {
                *stage = 2;
            }
        }
        s.local_frame = frame;
        self.record_skill_frame(c, frame);
        self.log.record(
            self.w.frame,
            Event::Jumped {
                owner: c.owner,
                cast: c.cast,
                skill: c.skill,
                destination,
            },
        );
        s.timeline_mut().jumping = false;
        self.set_jump_phase(s.semantic_host, JumpPhase::Casting);
        Ok(())
    }

    fn tick_callbacks(&mut self, c: Context, scope: &mut Scope, i: usize, delta: f64) -> Result {
        let running = |s: &Scope| !s.interrupted && !s.ended() && s.timeline().stage[i] == 1;
        self.tick_activities(scope, i + 1, delta)?;
        if !running(scope) {
            return Ok(());
        }
        self.tick_animations(scope, i + 1, delta)?;
        // 各跳转动作独立跳过初次 Tick，直到条件第一次成立。跳转会同步移除已关闭的动作。
        let mut cursor = 0;
        while running(scope) && cursor < scope.waiting.len() {
            let (interval, pc, skip) = scope.waiting[cursor];
            if interval != i + 1 {
                cursor += 1;
                continue;
            }
            if skip {
                scope.waiting[cursor].2 = false;
                cursor += 1;
                continue;
            }
            let Op::Jump {
                destination,
                ref condition,
            } = self.p.code[pc - 1].op
            else {
                unreachable!()
            };
            let trace = self.begin_node(c, scope, pc, trace::TICK);
            if self.test(c, scope, pc, 0, condition)? {
                scope.waiting.remove(cursor);
                self.request_jump(c, scope, destination)?;
            } else {
                cursor += 1;
            }
            self.end_node(trace, None, false);
        }
        Ok(())
    }

    pub fn tick_timeline(
        &mut self,
        c: Context,
        scope: &mut Scope,
        actions: &[Interval],
        delta: f64,
    ) -> Result<Tick> {
        // 到期集合按进入本轮时的帧冻结。跳转可以移除集合中的成员，不能提前执行目标帧的动作。
        let now = scope.local_frame;
        for (i, seq) in actions.iter().enumerate() {
            let stage = scope.timeline().stage[i];
            let starting = stage == 0 && now >= seq.begin;
            if starting {
                let timeline = scope.timeline_mut();
                timeline.stage[i] = 1;
                timeline.starting = Some(i);
                if c.skill != 0 {
                    self.log.record(
                        self.w.frame,
                        Event::Opened {
                            owner: c.owner,
                            cast: c.cast,
                            skill: c.skill,
                            start: seq.begin,
                        },
                    )
                }
                let prior = std::mem::replace(&mut scope.interval, i + 1);
                self.execute(c, scope, seq.pc)?;
                scope.interval = prior;
                scope.timeline_mut().starting = None;
            } else if stage == 1 {
                self.tick_callbacks(c, scope, i, delta)?;
            } else {
                continue;
            }
            if scope.interrupted {
                if c.skill == 0 {
                    return Err(Fault::Unsupported("buff interruption"));
                }
                return Ok(Tick::Interrupted(starting.then_some(i)));
            }
            if scope.ended() {
                return Ok(Tick::End(starting.then_some(i)));
            }
            if starting {
                if std::mem::take(&mut scope.timeline_mut().close_starting) {
                    self.end_interval(c, scope, seq, i)?;
                } else {
                    scope.timeline_mut().order.push(i);
                }
            } else if now >= seq.end && scope.timeline().stage[i] == 1 {
                scope.timeline_mut().order.retain(|&index| index != i);
                self.end_interval(c, scope, seq, i)?;
            }
        }
        Ok(Tick::Continue)
    }
}
