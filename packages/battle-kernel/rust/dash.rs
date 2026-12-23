use super::*;

// 连续闪避计时由玩家共用，窗体和临时 Buff 的生命周期归各自的主控干员。
#[derive(Clone, Default)]
pub struct Controller {
    next: usize,
    elapsed: Option<f64>,
    count: usize,
    pub spent: f64,
    pub overdraft: bool,
}
impl Controller {
    pub fn new(rules: &SkillRules) -> Self {
        Self {
            spent: rules.spent,
            overdraft: rules.overdraft,
            ..Self::default()
        }
    }
}

#[derive(Default, Clone)]
pub struct Center {
    pub id: usize,
    active: bool,
    perfect: bool,
    consumed: bool,
    pending: usize,
    block: f64,
    allow: f64,
    cooldown: f64,
    pub switch_ready: Option<i32>,
    refs: Vec<usize>,
}
impl Center {
    pub fn attack_cache(&self, timing: &CommandTiming, casting: bool, cache: Option<f64>) -> f64 {
        if self.active {
            timing.dash
        } else if self.perfect && casting {
            timing.perfect
        } else {
            cache.unwrap_or(timing.attack)
        }
    }
    pub fn attack_transition_blocked(&self) -> bool {
        (self.active || self.perfect) && self.allow > 0.
    }
    pub fn attack_input_blocked(&self) -> bool {
        (self.active || self.perfect) && self.block > 0.
    }
}

impl Engine<'_> {
    pub fn advance_centers(&mut self) {
        let global = self.global_scale() * DT * 30.;
        if let Some(time) = self.w.dash.elapsed.as_mut() {
            *time += global
        }
        for i in 0..self.p.actors.len() {
            if self.w.members[i].ability.jump.is_some() {
                self.advance_free_jump(i + 1);
            }
            let delta = self.delta(i + 1) * 30.;
            let c = &mut self.w.members[i].center;
            c.block = (c.block - delta).max(0.);
            c.allow = (c.allow - delta).max(0.);
            c.cooldown = (c.cooldown - delta).max(0.);
        }
    }

    pub fn apply_dashes(&mut self) -> Result {
        if let Some(dodge) = self.recorded_frame().and_then(|frame| frame.dodge.as_ref()) {
            let actor = self.w.main;
            let manual = self
                .timeline
                .dashes
                .get(self.w.dash.next)
                .is_some_and(|d| d.frame == self.w.frame && !d.success);
            if actor != 0 && !manual {
                self.enter_dash(
                    &DashInput {
                        actor,
                        frame: self.w.frame,
                        id: dodge.id,
                        origin: dodge.origin,
                        backward: !dodge.moving && self.w.main_enemy() != NONE,
                        success: false,
                    },
                    Some(dodge.press),
                )?;
            }
        }
        while let Some(d) = self.timeline.dashes.get(self.w.dash.next) {
            if d.frame > self.w.frame {
                break;
            }
            self.w.dash.next += 1;
            if d.frame != self.w.frame {
                continue;
            }
            if d.success {
                self.declare_perfect(d)?
            } else {
                self.enter_dash(d, None)?
            }
        }
        Ok(())
    }

    pub fn leave_dash(&mut self, actor: usize) -> Result {
        let c = &mut self.w.members[actor - 1].center;
        if !c.active {
            return Ok(());
        }
        let refs = std::mem::take(&mut c.refs);
        for handle in refs {
            self.finish(handle, Reason::early)?;
        }
        let c = &mut self.w.members[actor - 1].center;
        c.active = false;
        c.id = 0;
        Ok(())
    }

    fn enter_dash(&mut self, d: &DashInput, press: Option<usize>) -> Result {
        let t = self.p.skill_rules.dash.as_ref();
        let owner = d.actor;
        let state = &self.w.members[owner - 1];
        let limit = state.ability.dash_limit.unwrap_or(2);
        let repeated = self
            .w
            .dash
            .elapsed
            .is_some_and(|v| v < t.map_or(0., |t| (t.interval - 1.).max(0.)));
        let early = repeated
            && self
                .w
                .dash
                .elapsed
                .is_some_and(|v| v < t.map_or(0., |t| (t.repeat - 1.).max(0.)));
        let blocked_ultimate = self.w.skills.iter().any(|r| {
            r.ctx.owner == owner
                && self.native_type(owner, self.p.skills[r.ctx.skill - 1].id)
                    == Native::ultimateSkill
                && !r.scope.dashable
                && self.can_interrupt(r) != Some(true)
        });
        let gates = self.p.control.gates.as_ref();
        let reasons = [
            self.w.presentation,
            self.w.main != owner,
            state.center.cooldown > 0.,
            early,
            repeated && self.w.dash.count >= limit,
            blocked_ultimate,
            gates.is_some_and(|g| self.tag_query(owner, &g.immobilized)),
            gates.is_some_and(|g| self.tag_query(owner, &g.dash.filter)),
            gates.is_some_and(|g| self.tagged(owner, g.super_armor)),
            false,
            state.ability.gait_blocks,
            self.vertical_height(owner) > 0.,
        ];
        let flags = reasons
            .iter()
            .enumerate()
            .fold(0u32, |v, (i, &active)| v | ((active as u32) << i));
        if press.is_some() && (flags != 0 || self.w.dash.overdraft || !self.alive(owner)) {
            return Ok(());
        }
        let shared = &mut self.w.dash;
        if !shared.overdraft {
            shared.spent = (shared.spent + 1.) as f32 as f64;
            if let Some(cap) = self.p.skill_rules.capacity {
                if shared.spent > cap {
                    shared.spent = cap;
                    shared.overdraft = true;
                }
            }
        }
        self.leave_dash(owner)?;
        self.cancel_plunge(owner);
        let (cast, program, native, frame) = self
            .w
            .skills
            .iter()
            .find(|r| r.ctx.owner == owner)
            .map_or((0, 0, 0, 0.), |r| {
                (
                    r.ctx.cast,
                    r.ctx.skill,
                    self.native_type(owner, self.p.skills[r.ctx.skill - 1].id),
                    r.scope.local_frame.round_ties_even(),
                )
            });
        if program != 0 {
            if let Some(t) = t {
                if native == Native::attack || self.w.members[owner - 1].chain.offset != 0 {
                    self.create_offset(owner, 0, t.offset, true);
                }
            }
            self.interrupt_with(owner, None, 0, skills::DASH)?;
        }
        let center = &mut self.w.members[owner - 1].center;
        center.id = d.id;
        center.active = true;
        center.perfect = false;
        center.consumed = false;
        center.block = t.map_or(0., |t| t.block);
        center.allow = t.map_or(0., |t| t.allow);
        for application in &self.p.actors[owner - 1].dash_buffs {
            let def = &self.p.effects[application.effect - 1];
            let mut board = Board::defaults(&def.initial, 0);
            board.apply_text(&def.text);
            board.extend(&Board::defaults(&application.board, 0));
            board.apply_text(&application.text);
            let ctx = Context {
                origin: d.origin,
                input: owner,
                ..Context::actor(owner)
            };
            let id = self.grant(ctx, owner, application.effect, board, GrantInfo::default())?;
            if id != 0 {
                self.w.members[owner - 1].center.refs.push(id);
            }
        }
        self.log.record(
            self.w.frame,
            Event::DashExecuted {
                owner,
                id: d.id,
                backward: d.backward,
                known: t.is_some(),
                skill: program,
                cast,
                native,
            },
        );
        self.w.dash.count = if repeated { self.w.dash.count + 1 } else { 1 };
        self.w.dash.elapsed = Some(0.);
        if let Some(press) = press {
            self.log.record(
                self.w.frame,
                Event::PlayerDodge {
                    actor: owner,
                    id: d.id,
                    press,
                    backward: d.backward,
                },
            );
        } else if flags != 0 {
            self.log.record(
                self.w.frame,
                Event::DashForced {
                    owner,
                    id: d.id,
                    flags,
                    skill: program,
                    timeline_frame: frame,
                },
            )
        }
        let missing = self.p.actors[owner - 1].dodge == 0;
        if missing || t.is_none() || gates.is_none() {
            self.log.record(
                self.w.frame,
                Event::DashPartial {
                    owner,
                    id: d.id,
                    missing_timing: t.is_none(),
                    missing_skill: missing,
                    missing_tags: gates.is_none(),
                },
            );
        }
        Ok(())
    }

    fn declare_perfect(&mut self, d: &DashInput) -> Result {
        let owner = d.actor;
        let skill = self.p.actors[owner - 1].dodge;
        let member = &mut self.w.members[owner - 1];
        let center = &mut member.center;
        let inactive = !center.active || center.id != d.id || center.consumed;
        self.log.record(
            self.w.frame,
            Event::DashDeclaration {
                owner,
                id: d.id,
                phase: 0,
                missing_skill: false,
                inactive: false,
            },
        );
        if skill == 0 || inactive {
            self.log.record(
                self.w.frame,
                Event::DashDeclaration {
                    owner,
                    id: d.id,
                    phase: 1,
                    missing_skill: (skill == 0),
                    inactive,
                },
            );
            return Ok(());
        }
        center.pending = d.id;
        center.consumed = true;
        let serial = member.ability.request_serial;
        self.receive_hit(owner)?;
        let member = &mut self.w.members[owner - 1];
        let requested = member.ability.request_serial != serial
            && member
                .ability
                .request
                .is_some_and(|q| self.p.skills[q.skill - 1].id == skill);
        if !requested && member.center.pending == d.id {
            member.center.pending = 0;
            self.log.record(
                self.w.frame,
                Event::DashDeclaration {
                    owner,
                    id: d.id,
                    phase: 2,
                    missing_skill: false,
                    inactive: false,
                },
            );
        }
        Ok(())
    }

    pub fn resolve_perfect(&mut self, owner: usize) {
        let id = std::mem::take(&mut self.w.members[owner - 1].center.pending);
        if id != 0 {
            self.log.record(
                self.w.frame,
                Event::DashDeclaration {
                    owner,
                    id,
                    phase: 3,
                    missing_skill: false,
                    inactive: false,
                },
            )
        }
    }

    pub fn center_skill_started(&mut self, owner: usize, native: usize) -> Result {
        let c = &self.w.members[owner - 1].center;
        let id = if c.pending != 0 { c.pending } else { c.id };
        let perfect = native == Native::dodge && id != 0 && (c.pending == id || c.active);
        self.leave_dash(owner)?;
        let c = &mut self.w.members[owner - 1].center;
        c.id = if perfect { id } else { 0 };
        c.perfect = perfect;
        if perfect {
            c.pending = 0;
            c.consumed = true;
            if let Some(t) = self.p.skill_rules.dash.as_ref() {
                c.block = t.perfect_block;
                c.allow = t.perfect_allow;
                c.cooldown = t.cooldown;
            }
            self.log.record(
                self.w.frame,
                Event::DashDeclaration {
                    owner,
                    id,
                    phase: 4,
                    missing_skill: false,
                    inactive: false,
                },
            );
        }
        Ok(())
    }
    pub fn center_skill_ended(&mut self, owner: usize) {
        let center = &mut self.w.members[owner - 1].center;
        if !center.active {
            center.id = 0;
            center.perfect = false;
        }
    }
}
