use super::*;

impl Actor {
    pub fn cooldown_factor(&self, category: usize) -> f64 {
        self.cooldown_modifiers
            .iter()
            .filter(|m| m.categories.contains(&category))
            .map(|m| m.value)
            .product()
    }
}

impl SkillBinding {
    fn cooldown_type(&self) -> usize {
        if self.native == 0 {
            slots::fallback_type(self.category)
        } else {
            self.native
        }
    }

    pub fn base_period(&self, actor: &Actor) -> Option<f64> {
        if self.period < 0.
            && !matches!(
                self.cooldown_type(),
                Native::normalSkill | Native::comboSkill
            )
        {
            return None;
        }
        Some(self.period.max(0.) * actor.cooldown_factor(self.category))
    }
}

#[derive(Clone)]
struct Cooldown {
    skill: usize,
    order: usize,
    period: f64,
    frames: f64,
    passed: f64,
    start: i32,
}

#[derive(Clone)]
struct Reservation {
    skill: usize,
    cast: usize,
    period: f64,
}

/// 同一干员的所有技能槽按技能标识共享冷却，计时器只存仍在冷却的技能。
#[derive(Default, Clone)]
pub(super) struct Cooldowns {
    base: Vec<Option<f64>>,
    timers: Vec<Cooldown>,
    reservations: Vec<Reservation>,
    starts: Vec<(usize, i32)>,
}

impl Cooldowns {
    pub fn new(actor: &Actor) -> Self {
        Self {
            base: actor
                .catalog
                .iter()
                .map(|binding| binding.base_period(actor))
                .collect(),
            ..Self::default()
        }
    }

    fn timer(&self, skill: usize) -> Option<&Cooldown> {
        self.timers.iter().find(|t| t.skill == skill)
    }

    // 转为 Buff 的技能也预占冷却，但没有进入 DoCast，仍需推进本帧的计时。
    fn start(&mut self, skill: usize, frame: i32, starts_timeline: bool) -> Option<f64> {
        self.reservations.retain(|r| r.skill != skill);
        self.starts.retain(|r| r.1 == frame);
        if starts_timeline {
            self.starts.push((skill, frame));
        }
        let timer = self.timers.iter_mut().find(|t| t.skill == skill)?;
        if starts_timeline {
            timer.start = frame;
        }
        Some(timer.frames)
    }

    fn take_reservation(&mut self, skill: usize, cast: usize) -> Option<f64> {
        let pos = self
            .reservations
            .iter()
            .position(|r| r.skill == skill && r.cast == cast)?;
        let reservation = self.reservations.remove(pos);
        Some(self.timer(skill).map_or(reservation.period, |t| t.passed))
    }

    fn set_timer(&mut self, def: &SkillBinding, period: f64, frames: f64) {
        let skill = def.skill;
        let passed = (period - frames).max(0.);
        if let Some(saved) = self.reservations.iter_mut().find(|r| r.skill == skill) {
            saved.period = period;
        }
        self.timers.retain(|v| v.skill != skill);
        if frames <= EPS {
            return;
        }
        let order = def.order;
        let start = self
            .starts
            .iter()
            .find(|v| v.0 == skill)
            .map_or(i32::MIN, |v| v.1);
        let pos = self.timers.partition_point(|a| a.order < order);
        self.timers.insert(
            pos,
            Cooldown {
                skill,
                order,
                period,
                frames,
                passed,
                start,
            },
        );
    }
}

// 预占冷却或对已就绪的技能设置冷却时，按当前面板重算周期。
impl Engine<'_> {
    fn base_period(&self, owner: usize, def: &SkillBinding) -> Option<f64> {
        self.w.members[owner - 1].ability.cooldowns.base[def.order - 1]
    }

    fn cooldown_multiplier(&self, owner: usize, key: usize) -> f64 {
        self.read_field(owner, key, true, &self.w.buffs.active_modifiers(owner), &[])
            .map_or(1., |v| v.value())
    }

    fn period(&self, owner: usize, def: &SkillBinding) -> f64 {
        let r = &self.p.skill_rules;
        let base = self.base_period(owner, def).unwrap_or_default();
        match def.cooldown_type() {
            Native::comboSkill => {
                base * self.cooldown_multiplier(owner, r.combo_scale)
                    + self.attribute(owner, r.combo_extra, false) * 30.
            }
            Native::normalSkill => base + self.attribute(owner, r.normal_extra, false) * 30.,
            _ => base,
        }
        .max(0.)
    }

    fn timer(&self, owner: usize, skill: usize) -> Option<&Cooldown> {
        self.w
            .members
            .get(owner.checked_sub(1)?)?
            .ability
            .cooldowns
            .timer(skill)
    }

    // 计时已开始但尚未达到冷却确认帧时，技能仍能再次施放。
    pub fn skill_can_cast(&self, owner: usize, skill: usize) -> bool {
        let Some(timer) = self.timer(owner, skill) else {
            return true;
        };
        let Some(def) = self.skill_binding(owner, skill) else {
            return false;
        };
        def.commit >= 0. && ((timer.passed / 30.) as f32) < def.commit as f32 / 30.
    }

    pub fn reserve_cooldown(&mut self, c: Context, starts_timeline: bool) {
        if !(1..=self.p.actors.len()).contains(&c.owner) {
            return;
        }
        let key = self.p.skills[c.skill - 1].id;
        let Some(def) = self.p.actors[c.owner - 1]
            .catalog
            .iter()
            .find(|d| d.skill == key)
            .filter(|d| self.base_period(c.owner, d).is_some())
        else {
            return;
        };
        let cooldowns = &mut self.w.members[c.owner - 1].ability.cooldowns;
        if let Some(frames) = cooldowns.start(key, self.w.frame, starts_timeline) {
            if !self.skill_can_cast(c.owner, key) {
                self.log.record(
                    self.w.frame,
                    Event::Cooldown {
                        cast: c.cast,
                        frames,
                        deferred: false,
                    },
                )
            }
            return;
        }
        let period = self.period(c.owner, def);
        if period > 0. {
            let cooldowns = &mut self.w.members[c.owner - 1].ability.cooldowns;
            cooldowns.set_timer(def, period, period);
            cooldowns.reservations.push(Reservation {
                skill: key,
                cast: c.cast,
                period,
            });
            self.log.record(
                self.w.frame,
                Event::Cooldown {
                    cast: c.cast,
                    frames: period,
                    deferred: true,
                },
            );
        }
    }

    pub fn finish_cooldown(&mut self, c: Context) {
        if !(1..=self.p.actors.len()).contains(&c.owner) {
            return;
        }
        let key = self.p.skills[c.skill - 1].id;
        let Some(passed) = self.w.members[c.owner - 1]
            .ability
            .cooldowns
            .take_reservation(key, c.cast)
        else {
            return;
        };
        let Some(def) = self.skill_binding(c.owner, key) else {
            return;
        };
        if def.commit >= 0. && passed < def.commit - EPS {
            self.w.members[c.owner - 1]
                .ability
                .cooldowns
                .timers
                .retain(|t| t.skill != key);
            self.log
                .record(self.w.frame, Event::CooldownRefunded { cast: c.cast });
        }
    }

    // 按技能定义的登记顺序推进，当前施法的动作可改变排在它之后的计时器。
    pub fn advance_cooldowns(
        &mut self,
        owner: usize,
        elapsed: f64,
        from: usize,
        to: usize,
    ) -> Result {
        let member = owner - 1;
        let mut j = self.w.members[member]
            .ability
            .cooldowns
            .timers
            .partition_point(|t| t.order <= from);
        while let Some(timer) = self.w.members[member].ability.cooldowns.timers.get(j) {
            if timer.order > to {
                break;
            }
            if timer.start != self.w.frame {
                let recovery = if self
                    .skill_binding(owner, timer.skill)
                    .is_some_and(|def| def.category == Category::comboSkill)
                {
                    self.cooldown_multiplier(owner, self.p.skill_rules.combo_recovery)
                } else {
                    1.
                };
                if !recovery.is_finite() || recovery < 0. {
                    return Err(Fault::Unsupported("negative cooldown recovery"));
                }
                let timers = &mut self.w.members[member].ability.cooldowns.timers;
                let timer = &mut timers[j];
                timer.frames -= elapsed * recovery;
                timer.passed += elapsed * recovery;
                if timer.frames <= EPS {
                    if timer.frames <= 0. {
                        self.log.record(
                            self.w.frame,
                            Event::Ready {
                                owner,
                                skill: timer.skill,
                            },
                        )
                    }
                    timers.remove(j);
                    continue;
                }
            }
            j += 1;
        }
        Ok(())
    }

    pub fn inherit_cooldown(
        &mut self,
        owner: usize,
        previous: usize,
        target: usize,
    ) -> Result<f64> {
        let entries = &self.p.actors[owner - 1].catalog;
        let from = entries.iter().find(|v| v.skill == previous);
        let to = entries.iter().find(|v| v.skill == target);
        if from.is_none() && to.is_none() {
            return Ok(-1.);
        }
        let (Some(_), Some(def)) = (from, to) else {
            return Err(Fault::Unsupported(
                "cooldown inheritance needs both skill definitions",
            ));
        };
        // 槽位替换继承完成比例。目标技能保留自己已生效的周期。
        let progress = self
            .timer(owner, previous)
            .map_or(1., |q| (1. - q.frames / q.period).clamp(0., 1.));
        if self.base_period(owner, def).is_some() {
            let period = self
                .timer(owner, target)
                .map_or_else(|| self.period(owner, def), |t| t.period);
            self.w.members[owner - 1].ability.cooldowns.set_timer(
                def,
                period,
                period * (1. - progress),
            );
        }
        Ok(progress)
    }

    pub fn override_combo_cooldown(&mut self, owner: usize, ready: bool) {
        for def in &self.p.actors[owner - 1].catalog {
            let Some(base) = self.base_period(owner, def) else {
                continue;
            };
            if def.category != Category::comboSkill {
                continue;
            }
            self.w.members[owner - 1]
                .ability
                .cooldowns
                .reservations
                .retain(|r| r.skill != def.skill);
            let frames = if ready { 0. } else { base };
            let period = self
                .timer(owner, def.skill)
                .map_or(base, |t| t.period.max(base));
            self.w.members[owner - 1]
                .ability
                .cooldowns
                .set_timer(def, period, frames);
            self.log.record(
                self.w.frame,
                Event::CooldownSet {
                    owner,
                    skill: def.skill,
                    reduce: false,
                    ratio: true,
                    value: if ready { 0. } else { 1. },
                    frames,
                    ready: (frames <= EPS),
                },
            );
            self.log.record(
                self.w.frame,
                Event::CooldownOverride {
                    owner,
                    skill: def.skill,
                    ready,
                },
            );
        }
    }

    pub fn adjust_cooldown(&mut self, owner: usize, c: Context, s: &Scope, pc: usize) -> Result {
        let Op::AdjustCooldown {
            skill,
            by_type,
            ratio,
            value,
            reduce,
            ..
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let Some(actor) = owner.checked_sub(1).and_then(|i| self.p.actors.get(i)) else {
            return Err(Fault::Unsupported("cooldown on non-operator"));
        };
        let n = self.read(c, &s.board, value)? * if ratio { 1. } else { 30. };
        if n < 0. || !n.is_finite() {
            return Err(Fault::Unsupported("invalid adjustment"));
        }
        for def in &actor.catalog {
            // 替换战技可以借用另一技能的动作。冷却仍按各自的技能 ID 或当前原生类型匹配。
            let selected = if by_type {
                def.native != 0 && self.native_type(owner, def.skill) == skill
            } else {
                def.skill == skill
            };
            if !selected || self.base_period(owner, def).is_none() {
                continue;
            }
            let active = self.timer(owner, def.skill);
            if reduce && active.is_none() {
                continue;
            }
            let (remaining, period) =
                active.map_or_else(|| (0., self.period(owner, def)), |q| (q.frames, q.period));
            let amount = if ratio { period * n } else { n };
            let frames = if reduce {
                (remaining - amount).max(0.)
            } else {
                amount
            };
            let duration = if frames > period + EPS {
                frames
            } else {
                period
            };
            self.w.members[owner - 1]
                .ability
                .cooldowns
                .set_timer(def, duration, frames);
            self.log.record(
                self.w.frame,
                Event::CooldownSet {
                    owner,
                    skill: def.skill,
                    reduce,
                    ratio,
                    value: n,
                    frames,
                    ready: (frames <= EPS),
                },
            );
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changing_a_reserved_timer_preserves_its_start_frame_and_cast() {
        let skill = SkillBinding {
            skill: 2,
            order: 3,
            commit: 4.,
            period: 12.,
            category: Category::comboSkill,
            native: Native::comboSkill,
            program: 0,
            transition: 0,
            additional: false,
        };
        let mut timers = Cooldowns::default();
        assert_eq!(timers.start(skill.skill, 6, true), None);
        timers.set_timer(&skill, 12., 12.);
        timers.reservations.push(Reservation {
            skill: skill.skill,
            cast: 5,
            period: 12.,
        });
        timers.set_timer(&skill, 18., 16.);
        assert_eq!(timers.timer(skill.skill).unwrap().start, 6);
        assert_eq!(timers.take_reservation(skill.skill, 4), None);
        assert_eq!(timers.take_reservation(skill.skill, 5), Some(2.));
        assert_eq!(timers.take_reservation(skill.skill, 5), None);
        // 技能转为 Buff 时不会因本帧开始施法而跳过冷却推进。
        timers.start(skill.skill, 8, false);
        timers.set_timer(&skill, 18., 11.);
        assert_ne!(timers.timer(skill.skill).unwrap().start, 8);
    }
}
