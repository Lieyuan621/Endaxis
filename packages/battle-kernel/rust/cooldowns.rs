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

// 每个干员的同名施放共用计时器。实际周期只在预占或就绪时显式设置时按当前面板重算。
impl Engine<'_> {
    fn base_period(&self, owner: usize, def: &SkillBinding) -> Option<f64> {
        self.w.members[owner - 1].ability.cooldowns[def.order - 1]
    }

    fn cooldown_multiplier(&self, owner: usize, key: usize) -> f64 {
        self.read_field(owner, key, true, &self.w.active_modifiers(owner), &[])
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
            .cooldowns
            .iter()
            .find(|q| q.owner == owner && q.skill == skill)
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
        let a = &mut self.w.members[c.owner - 1].ability;
        a.cooldown_reservations.retain(|r| r.0 != key);
        a.cooldown_starts.retain(|r| r.1 == self.w.frame);
        // 技能转为 Buff 时也预占冷却，但没有进入 DoCast，仍需推进本帧的计时。
        if starts_timeline {
            a.cooldown_starts.push((key, self.w.frame));
        }
        if let Some(t) = self
            .w
            .cooldowns
            .iter_mut()
            .find(|t| t.owner == c.owner && t.skill == key)
        {
            if starts_timeline {
                t.start = self.w.frame;
            }
            let frames = t.frames;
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
            self.set_timer(c.owner, def, period, period);
            self.w.members[c.owner - 1]
                .ability
                .cooldown_reservations
                .push((key, c.cast, period));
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
        let reservations = &mut self.w.members[c.owner - 1].ability.cooldown_reservations;
        let Some(i) = reservations
            .iter()
            .position(|r| (r.0, r.1) == (key, c.cast))
        else {
            return;
        };
        let (_, _, completed) = reservations.remove(i);
        let Some(def) = self.skill_binding(c.owner, key) else {
            return;
        };
        let passed = self.timer(c.owner, key).map_or(completed, |t| t.passed);
        if def.commit >= 0. && passed < def.commit - EPS {
            self.w
                .cooldowns
                .retain(|t| t.owner != c.owner || t.skill != key);
            self.log
                .record(self.w.frame, Event::CooldownRefunded { cast: c.cast });
        }
    }

    fn set_timer(&mut self, owner: usize, def: &SkillBinding, period: f64, frames: f64) {
        let skill = def.skill;
        let passed = (period - frames).max(0.);
        if let Some(saved) = self.w.members[owner - 1]
            .ability
            .cooldown_reservations
            .iter_mut()
            .find(|r| r.0 == skill)
        {
            saved.2 = period;
        }
        self.w
            .cooldowns
            .retain(|v| v.owner != owner || v.skill != skill);
        if frames <= EPS {
            return;
        }
        let order = def.order;
        let start = self.w.members[owner - 1]
            .ability
            .cooldown_starts
            .iter()
            .find(|v| v.0 == skill)
            .map_or(i32::MIN, |v| v.1);
        let pos = self
            .w
            .cooldowns
            .partition_point(|a| (a.owner, a.order) < (owner, order));
        self.w.cooldowns.insert(
            pos,
            Cooldown {
                owner,
                skill,
                order,
                period,
                frames,
                passed,
                start,
            },
        );
    }

    // 按技能定义的登记顺序推进，当前施法的动作可改变排在它之后的计时器。
    pub fn advance_cooldowns(
        &mut self,
        owner: usize,
        elapsed: f64,
        from: usize,
        to: usize,
    ) -> Result {
        let mut j = 0;
        while j < self.w.cooldowns.len() {
            let timer = &self.w.cooldowns[j];
            if timer.owner == owner
                && timer.start != self.w.frame
                && timer.order > from
                && timer.order <= to
            {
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
                let timer = &mut self.w.cooldowns[j];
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
                    self.w.cooldowns.remove(j);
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
            self.set_timer(owner, def, period, period * (1. - progress));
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
                .cooldown_reservations
                .retain(|r| r.0 != def.skill);
            let frames = if ready { 0. } else { base };
            let period = self
                .timer(owner, def.skill)
                .map_or(base, |t| t.period.max(base));
            self.set_timer(owner, def, period, frames);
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
            self.set_timer(owner, def, duration, frames);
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
