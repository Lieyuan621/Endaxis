use super::*;

const RESOURCE_EPSILON: f64 = 0.0001;

/// 技力由全队共用。返还额度属于余额的一部分，不能再次用于触发全队回能。
#[derive(Default, Clone)]
pub(super) struct SkillPoints {
    current: f64,
    returned: f64,
    pause: f64,
}

impl SkillPoints {
    pub fn new(p: &Program) -> Self {
        Self {
            current: p.sp,
            returned: p.returned,
            pause: p.paused,
        }
    }

    pub fn current(&self) -> f64 {
        self.current
    }
    pub fn returned(&self) -> f64 {
        self.returned
    }
    pub fn recovery_pause(&self) -> f64 {
        self.pause
    }

    fn gain(&mut self, amount: f64, maximum: f64, refund: bool) -> f64 {
        let before = self.current;
        self.current = (before + amount).min(maximum);
        let actual = self.current - before;
        if refund {
            self.returned += actual;
        }
        actual
    }

    fn paused(&mut self, dt: f64) -> bool {
        if self.pause > RESOURCE_EPSILON {
            self.pause -= dt;
            return true;
        }
        false
    }

    fn recover(&mut self, amount: f64, maximum: f64) {
        let overflow = amount - self.gain(amount, maximum, false);
        if self.returned > RESOURCE_EPSILON && overflow > RESOURCE_EPSILON {
            self.returned = (self.returned - overflow).max(0.);
        }
    }

    /// 先消费返还额度，返回可计入本次技能回能的技力。强制施放允许余额为负。
    fn spend(&mut self, amount: f64, forced: bool, pause: f64) -> f64 {
        let refund = amount.min(self.returned);
        self.returned -= refund;
        self.current -= amount;
        if !forced {
            self.current = self.current.max(0.);
        }
        self.pause = pause;
        amount - refund
    }
}

#[derive(Clone, Copy)]
pub struct SpModifier {
    pub attribute: usize,
    pub multiply: bool,
    pub refund: bool,
    pub value: f64,
}

#[derive(Default)]
struct Efficiency {
    addition: f64,
    multiplier: f64,
}
impl Efficiency {
    fn apply(&self, base: f64) -> f64 {
        (base + self.addition) * (1. + self.multiplier).max(0.)
    }
}

#[derive(Default, Clone, Copy)]
struct EnergyOptions {
    coefficient: Option<f64>,
    percent: bool,
    ignore: bool,
    tag: usize,
    payment: bool,
    clamp: bool,
}

impl Engine<'_> {
    fn sp_factor(&self, key: usize, base: f64, refund: bool) -> Result<f64> {
        let mut total = Efficiency::default();
        let mut add = |v: SpModifier| {
            if v.attribute != key || (refund && !v.refund) {
                return;
            }
            if v.multiply {
                total.multiplier += v.value
            } else {
                total.addition += v.value
            }
        };
        for modifier in self.w.party.sp_modifiers() {
            add(modifier)
        }
        for b in self.w.buffs.iter().filter(|b| b.sp_applied && !b.dead) {
            for m in &self.p.effects[b.def - 1].shared_sp {
                add(SpModifier {
                    attribute: m.attribute,
                    multiply: m.multiply,
                    refund: m.refund,
                    value: b.scope.board.read(m.value)?,
                });
            }
        }
        Ok(total.apply(base))
    }

    pub fn gain_sp(
        &mut self,
        c: Context,
        base: f64,
        refund: bool,
        source: usize,
        method: usize,
    ) -> Result {
        if base < 0. || !base.is_finite() {
            return Err(Fault::Unsupported("invalid SP gain"));
        }
        let before = self.w.sp.current();
        let gain = self.sp_factor(SpAttribute::gainEfficiency, self.p.sp_efficiency, refund)?;
        let source_gain = if source == self.p.skill_rules.normal_gain {
            self.sp_factor(SpAttribute::normalAttackEfficiency, 1., false)?
        } else if source == self.p.skill_rules.power_gain {
            self.sp_factor(SpAttribute::powerAttackEfficiency, 1., false)?
        } else {
            1.
        };
        let requested = base * (gain * source_gain);
        let actual = self.w.sp.gain(requested, self.p.max_sp, refund);
        self.log.record(
            self.w.frame,
            Event::SpGain {
                cast: c.cast,
                source: c.source,
                cause: c.producer,
                base,
                previous: before,
                current: self.w.sp.current(),
                origin_kind: source,
                method,
                requested,
                origin: c.origin,
                skill: self.operation_skill(c),
            },
        );
        if requested > 0. {
            self.dispatch(
                c.source,
                Signal::skillSpGained,
                Payload {
                    source: c.source,
                    target: c.source,
                    data: EventData::Sp {
                        source,
                        method,
                        amount: Amount { requested, actual },
                    },
                    ..Payload::default()
                },
            )?;
        }
        Ok(())
    }

    pub fn recover(&mut self) -> Result {
        if self.w.frame <= 0 {
            return Ok(());
        }
        let dt = self.w.time.global_delta();
        if self.w.sp.paused(dt) {
            return Ok(());
        }
        let old = self.w.sp.current();
        let gain = self.sp_factor(SpAttribute::spRecovery, self.p.regen, false)? * dt;
        self.w.sp.recover(gain, self.p.max_sp);
        if self.w.sp.current() != old {
            self.log.record(
                self.w.frame,
                Event::SpRecovery {
                    base: gain,
                    previous: old,
                    current: self.w.sp.current(),
                },
            );
        }
        Ok(())
    }

    // 多份恢复限制的许可标签取并集。None 代表无限制，空列表禁止所有正向恢复。
    fn refresh_restrictions(&mut self, id: usize) {
        let member = &mut self.w.members[id - 1];
        let mut allowed = self.p.actors[id - 1].allowed_energy.clone();
        for &(_, pc) in &member.restrictions {
            let Op::RestrictEnergy { ref tags, .. } = self.p.code[pc - 1].op else {
                unreachable!()
            };
            let list = allowed.get_or_insert_with(Vec::new);
            for &tag in tags {
                if !list.contains(&tag) {
                    list.push(tag)
                }
            }
        }
        member.allowed_energy = allowed;
    }

    pub fn end_restriction(&mut self, actor: usize, id: usize, ctx: Context, clear: bool) {
        let m = &mut self.w.members[actor - 1];
        let Some(i) = m.restrictions.iter().position(|r| r.0 == id) else {
            return;
        };
        m.restrictions.remove(i);
        let old = m.energy;
        self.refresh_restrictions(actor);
        if clear {
            self.energy(ctx, actor, -old, EnergyOptions::default());
        }
    }

    pub fn clamp_energy(&mut self, owner: usize) {
        self.energy(
            Context::actor(owner),
            owner,
            0.,
            EnergyOptions {
                clamp: true,
                ..Default::default()
            },
        );
    }

    fn energy(&mut self, c: Context, id: usize, base: f64, opt: EnergyOptions) {
        let program = self.operation_skill(c);
        // 能量的基础量、效率换算、百分比换算和最终余额分别按单精度结算。
        let mut amount = base as f32;
        if base > 0. && !opt.ignore {
            let gain = self
                .read_field(
                    id,
                    self.p.energy_key,
                    true,
                    &self.w.buffs.active_modifiers(id),
                    &[],
                )
                .map_or(self.p.actors[id - 1].efficiency, |v| v.value());
            amount = (amount as f64 * gain) as f32;
        }
        let m = &mut self.w.members[id - 1];
        if opt.percent {
            amount = (amount as f64 * m.max_energy) as f32
        }
        if let Some(coef) = opt.coefficient {
            amount = (amount as f64 * coef) as f32
        }
        let old = m.energy;
        let raw = old + amount as f64;
        let after = (raw as f32).max(0.).min(m.max_energy as f32) as f64;
        let allowed = raw <= old
            || m.allowed_energy
                .as_ref()
                .is_none_or(|tags| opt.tag != 0 && tags.contains(&opt.tag));
        let applied = self.p.energy_on && allowed && ((after - old) as f32).abs() > 1e-5;
        if applied {
            m.energy = after
        }
        if opt.clamp && !applied {
            return;
        }
        let requested = if opt.payment { base } else { amount as f64 };
        self.log.record(
            self.w.frame,
            Event::Energy {
                cast: c.cast,
                source: c.source,
                target: id,
                cause: c.producer,
                base,
                requested,
                previous: old,
                current: m.energy,
                applied,
                payment: opt.payment,
                origin: c.origin,
                skill: program,
                clamped: opt.clamp,
            },
        );
    }

    pub fn team_energy(&mut self, c: Context, coef: f64) -> Result {
        let paid = self.w.casts.get(c.cast).map_or(0., |cast| cast.paid_sp()) as f32;
        for member in 1..=self.p.actors.len() {
            let rate = if member == c.source {
                self.p.energy_self
            } else {
                self.p.energy_other
            };
            let base = coef as f32 * paid * rate as f32;
            self.energy(c, member, base as f64, EnergyOptions::default());
        }
        Ok(())
    }

    pub fn resource_action(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result<bool> {
        let op = &self.p.code[pc - 1].op;
        let read = |v: Value| -> Result<f64> {
            let n = self.read(c, &s.board, v)?;
            Ok(if matches!(v, Value::Number { .. }) {
                n
            } else {
                n as f32 as f64
            })
        };
        match *op {
            Op::RestrictEnergy {
                ref target, clear, ..
            } => {
                for actor in self.targets(c, s, target)? {
                    if !(1..=self.p.actors.len()).contains(&actor) {
                        continue;
                    }
                    let id = self.w.next_registration();
                    self.w.members[actor - 1].restrictions.push((id, pc));
                    self.refresh_restrictions(actor);
                    s.track(pc, actor, slots::Release::Restriction { id, ctx: c, clear });
                }
            }
            Op::Sp {
                ref from,
                ref target,
                value,
                coef,
                ..
            }
            | Op::EnergyGain {
                ref from,
                ref target,
                value,
                coef,
                ..
            } => {
                let Some(source) = self
                    .targets(c, s, from)?
                    .into_iter()
                    .find(|v| !is_point(*v))
                else {
                    return Ok(false);
                };
                let ctx = Context { source, ..c };
                let targets = self.targets(c, s, target)?;
                let amount = read(value)?;
                let coefficient = read(coef)?;
                for actor in targets.into_iter().filter(|&id| !is_point(id)) {
                    if let Op::Sp {
                        source: kind,
                        method,
                        refund,
                        main,
                        ..
                    } = *op
                    {
                        if main && (source == 0 || self.w.main != source) {
                            return Ok(true);
                        }
                        self.gain_sp(
                            ctx,
                            (amount * coefficient) as f32 as f64,
                            refund,
                            kind,
                            method,
                        )?;
                    } else if let Op::EnergyGain {
                        tag,
                        percent,
                        ignore,
                        ..
                    } = *op
                    {
                        if !(1..=self.p.actors.len()).contains(&actor) {
                            return Err(Fault::Unsupported("energy recipient is not an operator"));
                        }
                        self.energy(
                            ctx,
                            actor,
                            amount as f32 as f64,
                            EnergyOptions {
                                coefficient: Some(coefficient),
                                percent,
                                ignore,
                                tag,
                                ..Default::default()
                            },
                        );
                    }
                }
            }
            Op::RecoverDash { amount, overdraft } => {
                let program = self.operation_skill(c);
                let amount = read(amount)? as f32 as f64;
                if amount < 0. || !amount.is_finite() {
                    return Err(Fault::Unsupported("dash recovery"));
                }
                let state = &mut self.w.dash;
                let old = state.spent;
                let was = state.overdraft;
                if !was || overdraft {
                    if overdraft {
                        state.overdraft = false
                    }
                    state.spent = (old - amount).max(0.) as f32 as f64;
                }
                self.log.record(
                    self.w.frame,
                    Event::DashEnergy {
                        source: c.source,
                        cast: c.cast,
                        cause: c.producer,
                        origin: c.origin,
                        skill: program,
                        requested: amount,
                        actual: (old - state.spent) as f32,
                        previous: old,
                        spent: state.spent,
                        capacity: self.p.skill_rules.capacity.unwrap_or(-1.),
                        was_overdraft: was,
                        overdraft: state.overdraft,
                    },
                );
            }
            Op::PerfectDodge => {
                self.dispatch(
                    c.source,
                    Signal::perfectDodge,
                    Payload {
                        source: c.source,
                        target: c.source,
                        ..Payload::default()
                    },
                )?;
                self.log.record(
                    self.w.frame,
                    Event::DodgeSucceeded {
                        source: c.source,
                        cast: c.cast,
                        cause: c.producer,
                        origin: c.origin,
                        skill: self.operation_skill(c),
                    },
                );
            }
            _ => unreachable!(),
        }
        Ok(true)
    }

    fn costs(&self, c: Context, preparation: bool) -> Vec<ResourceCost> {
        let k = &self.p.skills[c.skill - 1];
        let key = match k.native {
            Native::normalSkill => self.p.skill_rules.normal_cost,
            Native::comboSkill => self.p.skill_rules.combo_cost,
            _ => 0,
        };
        let extra = if key != 0 && !preparation {
            self.attribute(c.owner, key, false)
        } else {
            0.
        };
        let mut costs = Vec::with_capacity(k.costs.len());
        for cost in &k.costs {
            if !cost.sp {
                costs.push(ResourceCost {
                    sp: false,
                    value: cost.value,
                })
            } else if !preparation {
                costs.push(ResourceCost {
                    sp: true,
                    value: (cost.value + extra).max(0.) as f32 as f64,
                })
            }
        }
        if extra != 0. && !k.costs.iter().any(|v| v.sp) {
            costs.push(ResourceCost {
                sp: true,
                value: extra.max(0.) as f32 as f64,
            });
        }
        costs
    }

    fn can_pay_cost(&self, actor: usize, cost: &ResourceCost) -> bool {
        let available = if cost.sp {
            self.w.sp.current()
        } else {
            self.w.members[actor - 1].energy
        };
        available + RESOURCE_EPSILON >= cost.value
    }

    pub fn can_pay(&self, c: Context) -> bool {
        self.costs(c, self.w.frame < 0)
            .iter()
            .all(|cost| self.can_pay_cost(c.owner, cost))
    }

    fn report_cost(
        &mut self,
        c: Context,
        costs: &[ResourceCost],
        payment: bool,
        forced: bool,
    ) -> bool {
        // 手排允许透支。费用被减到零时也要比较余额，不能用零代表「没有缺口」。
        let (mut sp, mut energy) = (None, None);
        for cost in costs
            .iter()
            .filter(|cost| !self.can_pay_cost(c.owner, cost))
        {
            if cost.sp {
                sp = Some(cost.value);
            } else {
                energy = Some(cost.value);
            }
        }
        if sp.is_none() && energy.is_none() {
            return true;
        }
        self.log.record(
            self.w.frame,
            Event::CostMissing {
                cast: c.cast,
                payment,
                rejected: payment && !forced,
                missing_sp: sp.is_some(),
                sp_cost: sp.unwrap_or_default(),
                sp: self.w.sp.current(),
                missing_energy: energy.is_some(),
                energy_cost: energy.unwrap_or_default(),
                energy: self.w.members[c.owner - 1].energy,
            },
        );
        false
    }

    pub fn check_cost(&mut self, c: Context) {
        if (1..=self.p.actors.len()).contains(&c.owner) {
            let costs = self.costs(c, self.w.frame < 0);
            self.report_cost(c, &costs, false, false);
        }
    }

    pub fn payment(&mut self, c: Context, preparation: bool, forced: bool) -> Result {
        if !(1..=self.p.actors.len()).contains(&c.owner) {
            self.log.record(
                self.w.frame,
                Event::Cost {
                    owner: c.owner,
                    cast: c.cast,
                    skill: c.skill,
                    paid: 0.,
                    sp: 0.,
                    energy: 0.,
                },
            );
            return self.skill_signal(c, Signal::afterSkillApplyCost);
        }
        let costs = self.costs(c, preparation);
        if !self.report_cost(c, &costs, true, forced) && !forced {
            return Ok(());
        }
        let mut paid = 0.;
        for ResourceCost { sp, value: amount } in costs {
            if sp {
                if amount <= RESOURCE_EPSILON {
                    continue;
                }
                let before = self.w.sp.current();
                paid = self.w.sp.spend(amount, forced, self.p.pause);
                self.log.record(
                    self.w.frame,
                    Event::SpCost {
                        cast: c.cast,
                        base: -amount,
                        previous: before,
                        current: self.w.sp.current(),
                    },
                );
            } else {
                self.energy(
                    c,
                    c.owner,
                    -amount,
                    EnergyOptions {
                        payment: true,
                        ..Default::default()
                    },
                );
            }
        }
        if paid > 1e-5 && c.cast > 0 {
            self.w.casts[c.cast].record_payment(paid);
        }
        self.log.record(
            self.w.frame,
            Event::Cost {
                owner: c.owner,
                cast: c.cast,
                skill: c.skill,
                paid,
                sp: self.w.sp.current(),
                energy: self.w.members[c.owner - 1].energy,
            },
        );
        self.skill_signal(c, Signal::afterSkillApplyCost)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overflow_reduces_refunded_balance_before_payment() {
        let mut sp = SkillPoints::default();
        sp.gain(70., 100., false);
        assert_eq!(sp.gain(50., 100., true), 30.);
        sp.recover(12., 100.);
        assert_eq!(sp.returned(), 18.);
        assert_eq!(sp.spend(13., false, 0.), 0.);
        assert_eq!(sp.spend(100., true, 0.), 95.);
        assert_eq!(sp.current(), -13.);
        assert_eq!(sp.returned(), 0.);
    }
}
