use super::*;

const JUMP_OFFSET: usize = usize::MAX;
#[derive(Clone, Copy)]
pub struct FreeJump {
    pub start: i32,
    seconds: f64,
    height: f64,
}

impl FreeJump {
    // 录制跳跃在普攻接入前按自由跳跃的三段轨迹采样。接入后改用下落攻击的位移积分。
    fn advance(&mut self, cfg: &PlungeConfig, delta: f64) -> bool {
        self.seconds += delta;
        let t = (self.seconds - cfg.delay).max(0.);
        let ascent = (2. * cfg.height / cfg.gravity).sqrt();
        self.height = if t <= ascent {
            cfg.gravity * t * (ascent - 0.5 * t)
        } else {
            let after = t - ascent;
            let apex = after.min(cfg.apex_time);
            let fall = after - apex;
            (cfg.height
                - cfg.apex_gravity * apex * (0.5 * apex + fall)
                - 0.5 * cfg.falling * fall * fall)
                .max(0.)
        };
        t > 0. && self.height == 0.
    }
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Stage {
    Jump,
    Pending,
    Start,
    Fall,
    FreeFall,
    Landed,
}

#[derive(Clone, Copy)]
struct Motion {
    stage: Stage,
    seconds: f32,
    height: f32,
    speed: f32,
}

#[derive(Clone)]
pub struct Plunge {
    pub cast: usize,
    pub input_frame: i32,
    last: i32,
    cancelled: bool,
    start_cast: usize,
    motion: Motion,
}

impl Motion {
    fn jump(cfg: &PlungeConfig) -> Self {
        let speed = (((2. * cfg.height) as f32 as f64 * cfg.gravity) as f32).sqrt();
        Self {
            stage: Stage::Jump,
            seconds: 0.,
            height: 0.,
            speed,
        }
    }
    fn transition(&mut self, stage: Stage) {
        self.stage = stage;
        self.seconds = 0.;
        self.speed = 0.;
    }
    fn move_vertical(&mut self, step: f32, speed: f32) {
        self.height = (self.height + (self.speed + speed) * (step * 0.5)).max(0.);
        self.speed = speed;
    }
    // 位移积分使用移动系统的单精度时钟。起手切到下落的当帧仍为零速。
    fn advance(&mut self, cfg: &PlungeConfig, delta: f64) -> Option<Stage> {
        if delta <= 0. || self.stage == Stage::Landed {
            return None;
        }
        let before = self.seconds;
        let dt = delta as f32;
        self.seconds += dt;
        match self.stage {
            Stage::Jump => {
                let step = ((self.seconds as f64 - cfg.delay).max(0.)
                    - (before as f64 - cfg.delay).max(0.)) as f32;
                self.move_vertical(step, self.speed - (cfg.gravity * step as f64) as f32);
                if self.height as f64 + 1e-5 < cfg.minimum {
                    return None;
                }
                self.transition(Stage::Start);
                Some(Stage::Start)
            }
            Stage::Pending => {
                self.transition(Stage::Start);
                Some(Stage::Start)
            }
            Stage::Start => {
                if self.seconds >= cfg.duration as f32 {
                    self.transition(Stage::Fall)
                }
                None
            }
            Stage::Fall | Stage::FreeFall => {
                let speed = if self.stage == Stage::FreeFall {
                    self.speed - (cfg.falling * dt as f64) as f32
                } else {
                    -cfg.down as f32
                };
                self.move_vertical(dt, speed);
                if self.height > 0. {
                    return None;
                }
                self.transition(Stage::Landed);
                Some(Stage::Landed)
            }
            Stage::Landed => None,
        }
    }
}

impl Engine<'_> {
    pub fn vertical_height(&self, owner: usize) -> f64 {
        self.w.members.get(owner.wrapping_sub(1)).map_or(0., |m| {
            m.ability.jump.map_or_else(
                || {
                    m.ability
                        .plunge
                        .as_ref()
                        .map_or(0., |p| p.motion.height as f64)
                },
                |jump| jump.height,
            )
        })
    }
    pub fn in_air(&self, owner: usize) -> bool {
        self.w.members.get(owner.wrapping_sub(1)).is_some_and(|m| {
            m.ability.jump.is_some()
                || m.ability
                    .plunge
                    .as_ref()
                    .is_some_and(|p| p.motion.stage != Stage::Landed)
        })
    }
    pub fn air_attack(&self, owner: usize) -> Option<usize> {
        let jump = self.w.members[owner - 1].ability.jump?;
        let cfg = self.p.actors[owner - 1].plunge.as_ref()?;
        (jump.height + 1e-5 >= cfg.minimum).then_some(cfg.end)
    }
    pub fn try_jump(&mut self, press: usize) -> Result {
        let owner = self.w.main;
        if owner == 0
            || self.w.presentation
            || !self.alive(owner)
            || self.in_air(owner)
            || self.tag_query(owner, &self.p.control.cant_jump)
        {
            return Ok(());
        }
        let Some(cfg) = &self.p.actors[owner - 1].plunge else {
            return Ok(());
        };
        if self
            .w
            .skills
            .iter()
            .any(|run| run.ctx.owner == owner && self.can_interrupt(run) != Some(true))
        {
            return Ok(());
        }
        self.interrupt_for_jump(owner, cfg, true)?;
        self.w.members[owner - 1].ability.jump = Some(FreeJump {
            start: self.w.frame,
            seconds: 0.,
            height: 0.,
        });
        self.log.record(
            self.w.frame,
            Event::PlayerJump {
                actor: owner,
                press,
            },
        );
        Ok(())
    }
    pub fn advance_free_jump(&mut self, owner: usize) {
        let Some(cfg) = self.p.actors[owner - 1].plunge.as_ref() else {
            return;
        };
        let delta = self.delta(owner);
        let member = &mut self.w.members[owner - 1];
        if member
            .ability
            .jump
            .as_mut()
            .is_some_and(|j| j.advance(cfg, delta))
        {
            member.ability.jump = None;
            if member.chain.trigger == JUMP_OFFSET {
                member.chain.countdown = true;
            }
        }
    }
    pub fn is_plunge_stage(&self, owner: usize, cast: usize) -> bool {
        self.w.members[owner - 1]
            .ability
            .plunge
            .as_ref()
            .is_some_and(|p| p.cast == cast || p.start_cast == cast)
    }
    pub fn cancel_plunge(&mut self, owner: usize) {
        let Some(member) = self.w.members.get_mut(owner.wrapping_sub(1)) else {
            return;
        };
        let Some(p) = member.ability.plunge.as_mut() else {
            return;
        };
        if p.motion.stage == Stage::Landed {
            member.ability.plunge = None;
            return;
        }
        if p.cancelled {
            return;
        }
        p.cancelled = true;
        p.motion.transition(Stage::FreeFall);
        self.w.casts[p.cast - 1].interrupted = true;
        self.log
            .record(self.w.frame, Event::PlungeInterrupted { cast: p.cast });
    }

    pub fn start_plunge(&mut self, c: Context) -> Result<bool> {
        let owner = c.owner;
        let cfg = self.p.actors[owner - 1]
            .plunge
            .as_ref()
            .ok_or(Fault::Unsupported("missing plunging attack movement"))?;
        if let Some(jump) = self.w.members[owner - 1].ability.jump {
            if self.air_attack(owner) != Some(self.p.skills[c.skill - 1].id) {
                return Ok(false);
            }
            let frame = self.w.frame;
            self.w.casts[c.cast - 1].began = Some(frame);
            let ability = &mut self.w.members[owner - 1].ability;
            ability.plunge = Some(Plunge {
                cast: c.cast,
                input_frame: frame,
                last: frame,
                cancelled: false,
                start_cast: 0,
                motion: Motion {
                    stage: Stage::Start,
                    seconds: 0.,
                    height: jump.height as f32,
                    speed: 0.,
                },
            });
            self.run_plunge_stage(owner, c.cast, cfg, Stage::Start)?;
            self.w.members[owner - 1].ability.jump = None;
            return Ok(true);
        }
        let previous = self.w.members[owner - 1]
            .ability
            .plunge
            .as_ref()
            .map(|p| p.motion)
            .filter(|m| m.stage != Stage::Landed);
        let motion = match previous {
            None => Motion::jump(cfg),
            Some(m) if m.stage == Stage::Jump => m,
            Some(mut m) => {
                m.transition(Stage::Pending);
                m
            }
        };
        self.cancel_plunge(owner);
        self.interrupt_for_jump(owner, cfg, previous.is_none())?;
        let frame = self.w.frame;
        self.w.casts[c.cast - 1].began = Some(frame);
        self.w.members[owner - 1].ability.plunge = Some(Plunge {
            cast: c.cast,
            input_frame: frame,
            last: frame,
            cancelled: false,
            start_cast: 0,
            motion,
        });
        Ok(true)
    }

    fn interrupt_for_jump(&mut self, owner: usize, cfg: &PlungeConfig, grounded: bool) -> Result {
        if grounded
            && owner == self.w.main
            && (self.w.members[owner - 1].chain.offset != 0
                || self.w.skills.iter().any(|s| {
                    s.ctx.owner == owner
                        && self.native_type(owner, self.p.skills[s.ctx.skill - 1].id)
                            == Native::attack
                }))
        {
            self.create_offset(owner, JUMP_OFFSET, cfg.offset, false);
        }
        self.interrupt_with(owner, None, 0, skills::DEFAULT)?;
        Ok(())
    }

    pub fn advance_plunge(&mut self, owner: usize, delta: f64) -> Result {
        let Some(cfg) = self.p.actors[owner - 1].plunge.as_ref() else {
            return Ok(());
        };
        let member = &mut self.w.members[owner - 1];
        let Some(p) = member.ability.plunge.as_mut() else {
            return Ok(());
        };
        if p.last >= self.w.frame {
            return Ok(());
        }
        p.last = self.w.frame;
        let Some(event) = p.motion.advance(cfg, delta) else {
            return Ok(());
        };
        if event == Stage::Landed && member.chain.trigger == JUMP_OFFSET {
            member.chain.countdown = true
        }
        if p.cancelled {
            return Ok(());
        }
        let placement = p.cast;
        self.run_plunge_stage(owner, placement, cfg, event)
    }

    fn run_plunge_stage(
        &mut self,
        owner: usize,
        placement: usize,
        cfg: &PlungeConfig,
        event: Stage,
    ) -> Result {
        let (program, cast) = if event == Stage::Start {
            let program = self
                .skill_binding(owner, cfg.start)
                .map(|def| def.program)
                .filter(|&v| v != 0)
                .ok_or(Fault::Unsupported("missing plunging attack start program"))?;
            let cast = self.allocate_stage(owner, program, placement);
            self.w.members[owner - 1]
                .ability
                .plunge
                .as_mut()
                .unwrap()
                .start_cast = cast;
            (program, cast)
        } else {
            (self.w.casts[placement - 1].skill, placement)
        };
        self.prepare_identity(cast, 0);
        let ctx = self.skill_context(owner, program, cast);
        self.start_operator_skill(ctx, skills::CastRequest::Immediate(None))
    }
}
