//! 每个实体独立持有生命和失衡。一次写入先固定回执，再通知可能递归修改生命的动作。
use super::*;

#[derive(Clone, Copy)]
pub enum Request {
    Floor { owner: usize, token: usize },
    Raw { owner: usize, token: usize },
}

impl Vitals {
    pub fn new(health: f64, poise: f64) -> Self {
        Self {
            health,
            max_health: health,
            poise,
            max_poise: poise,
            ..Self::default()
        }
    }
    fn floor(&self) -> f64 {
        self.floors
            .iter()
            .fold(0., |result, &(_, value)| result.max(value))
    }
    pub fn damage(&mut self, damage: f64) -> Result<(f64, f64)> {
        if !damage.is_finite() {
            return Err(Fault::Unsupported("non-finite damage"));
        }
        let previous = self.health;
        self.health = previous.min((previous - damage.max(0.)).max(self.floor()));
        Ok((previous, self.health))
    }
    fn resize(&mut self, maximum: f64) {
        let mut health = if maximum == 0. || self.max_health == 0. {
            0.
        } else {
            (self.health / self.max_health * maximum).clamp(0., maximum)
        };
        if health < self.health {
            health = self.health.min(health.max(self.floor().min(maximum)));
        }
        self.max_health = maximum;
        self.health = health;
    }
    pub fn poise_delta(&mut self, delta: f64) -> f64 {
        if self.max_poise <= EPS {
            return 0.;
        }
        let previous = self.poise;
        let next = (previous + delta).clamp(0., self.max_poise);
        if (next - previous).abs() > EPS {
            self.poise = next;
        }
        self.poise - previous
    }
    pub fn recovering(&self) -> bool {
        self.recovery > EPS
    }
}

impl World {
    pub fn vitals(&self, who: usize) -> Option<&Vitals> {
        if let Some(index) = enemy_index(who) {
            self.enemies.get(index)
        } else if let Some(m) = self.members.get(who.wrapping_sub(1)) {
            Some(&m.vitals)
        } else {
            self.object(who)?.vitals.as_ref()
        }
    }
    pub fn vitals_mut(&mut self, who: usize) -> Option<&mut Vitals> {
        if let Some(index) = enemy_index(who) {
            self.enemies.get_mut(index)
        } else if let Some(m) = self.members.get_mut(who.wrapping_sub(1)) {
            Some(&mut m.vitals)
        } else {
            self.objects
                .iter_mut()
                .find(|o| o.id == who)?
                .vitals
                .as_mut()
        }
    }
    pub fn poise_vitals(&self, who: usize) -> Option<&Vitals> {
        let source = self
            .object(who)
            .and_then(|o| o.soul.as_ref())
            .filter(|s| s.use_main_body_poise)
            .map_or(who, |s| s.body);
        self.vitals(source)
    }
}

struct Healing {
    source: usize,
    target: usize,
    action: usize,
    value: f64,
    output: f64,
    taken: f64,
}

impl Engine<'_> {
    pub fn health_changed(&mut self, owner: usize) -> Result {
        if self.w.object(owner).is_some() {
            if self.w.vitals(owner).is_some_and(|v| v.health <= 0.) {
                self.kill_object(owner, Reason::explicit)?;
            }
            return Ok(());
        }
        self.dispatch(
            owner,
            Signal::hpChanged,
            Payload {
                source: owner,
                target: owner,
                ..Payload::default()
            },
        )?;
        if enemy_index(owner).is_some() {
            self.enemy_health_changed(owner)?;
        }
        Ok(())
    }

    pub fn check_health(
        &self,
        who: Option<usize>,
        ratio: bool,
        op: Compare,
        threshold: f64,
    ) -> bool {
        let vitals = who.and_then(|id| self.w.vitals(id));
        let enemy = who.and_then(enemy_index).is_some();
        let dummy = !enemy || !self.automatic_death && who.is_some_and(|id| self.w.enemy_alive(id));
        if dummy && vitals.is_some() && threshold == 0. {
            if enemy && op == Compare::LessOrEqual {
                return false;
            }
            if op == Compare::Greater {
                return true;
            }
        }
        let health = vitals.map_or(0., |v| v.health);
        let value = if ratio {
            health / vitals.map_or(0., |v| v.max_health)
        } else {
            health
        };
        rules::compare(value, op, threshold)
    }

    pub fn sync_attribute_ledger(&mut self, owner: usize, effect: &Effect) -> Result {
        if effect.modifiers.iter().any(|m| {
            matches!(m.selector, Selector::Specific { key }
                if key == self.p.max_hp_key || key == self.p.max_poise_key || key == self.p.max_energy_key)
        }) {
            self.sync_vitals(owner)?;
        }
        Ok(())
    }
    // 同一批槽位注册完后再发布上限变化，避免观察到旧、新修正同时存在的中间值。
    pub fn sync_vitals(&mut self, owner: usize) -> Result {
        let Some(vitals) = self.w.vitals(owner) else {
            return Ok(());
        };
        let maximum = self.attribute(owner, self.p.max_hp_key, false);
        if !maximum.is_finite() || maximum < 0. {
            return Err(Fault::Unsupported("invalid maximum health"));
        }
        if maximum != vitals.max_health {
            let old = vitals.health;
            let before = vitals.max_health;
            let v = self.w.vitals_mut(owner).unwrap();
            v.resize(maximum);
            let health = v.health;
            if self.w.object(owner).is_none() {
                self.log.record(
                    self.w.frame,
                    Event::MaxHealth {
                        owner,
                        previous: old,
                        before,
                        current: health,
                        maximum,
                    },
                );
            }
            if health != 0. || old != 0. {
                self.health_changed(owner)?;
            }
        }
        if let Some(index) = enemy_index(owner) {
            let maximum = self.attribute(owner, self.p.max_poise_key, false);
            if !maximum.is_finite() || maximum < 0. {
                return Err(Fault::Unsupported("invalid maximum poise"));
            }
            let v = &mut self.w.enemies[index];
            if maximum != v.max_poise {
                let previous = v.max_poise;
                let old = v.poise;
                let scaled = if previous as f32 == 0. || maximum as f32 == 0. {
                    0.
                } else {
                    ((old / previous as f32 as f64) as f32 * maximum as f32) as f64
                };
                v.poise = scaled.clamp(0., maximum);
                v.max_poise = maximum;
                self.log.record(
                    self.w.frame,
                    Event::MaxPoise {
                        owner,
                        previous: old,
                        before: previous,
                        current: v.poise,
                        maximum,
                    },
                );
            }
        } else if owner > 0 && owner <= self.w.members.len() {
            let maximum = self.attribute(owner, self.p.max_energy_key, false);
            if self.w.members[owner - 1].max_energy != maximum {
                self.w.members[owner - 1].max_energy = maximum;
                self.clamp_energy(owner);
            }
        }
        Ok(())
    }

    pub fn release_vital(&mut self, request: Request) -> Result {
        match request {
            Request::Raw { owner, token } => {
                self.w.attribute_overrides.retain(|r| r.token != token);
                self.sync_vitals(owner)?;
            }
            Request::Floor { owner, token } => {
                if let Some(state) = self.w.vitals_mut(owner) {
                    state.floors.retain(|&(id, _)| id != token);
                }
            }
        }
        Ok(())
    }
    pub fn register_floor(
        &mut self,
        scope: &mut Scope,
        pc: usize,
        owner: usize,
        ratio: bool,
        value: f64,
    ) -> Result {
        if let Some(previous) = scope.take_vital(pc) {
            self.release_vital(previous)?;
        }
        self.w.next_vital_request += 1;
        let token = self.w.next_vital_request;
        let v = self
            .w
            .vitals_mut(owner)
            .ok_or(Fault::Unsupported("health floor without ledger"))?;
        let value = if ratio { value * v.max_health } else { value };
        if !value.is_finite() || value < 0. {
            return Err(Fault::Unsupported("invalid health floor"));
        }
        v.floors.push((token, value.min(v.max_health)));
        scope.own_vital(pc, Request::Floor { owner, token });
        Ok(())
    }
    pub fn override_raw(
        &mut self,
        c: Context,
        scope: &mut Scope,
        pc: usize,
        target: &Target,
        entries: &[Assignment],
    ) -> Result {
        for owner in self
            .targets(c, scope, target)?
            .into_iter()
            .filter(|&id| !is_point(id))
        {
            for entry in entries {
                let value = self.read(c, &scope.board, entry.value)? as f32 as f64;
                self.w.next_vital_request += 1;
                let token = self.w.next_vital_request;
                self.w.attribute_overrides.push(attributes::RawOverride {
                    owner,
                    token,
                    value,
                    key: entry.key,
                });
                scope.own_vital(pc, Request::Raw { owner, token });
                self.sync_vitals(owner)?;
            }
        }
        Ok(())
    }

    // 同步条件只绑定本次计算和对侧目标，不能借用外层事件。处理器读取条件结束后的实例黑板。
    pub(super) fn run_modifier(
        &mut self,
        id: ModifierId,
        input: usize,
        payload: Payload,
        condition: usize,
        process: impl FnOnce(&Self, usize, &Board) -> Result,
    ) -> Result {
        let Some(buff) = self
            .w
            .buffs
            .iter()
            .find(|b| b.id == id.buff && b.enabled && b.combat_order != 0 && !b.dead)
        else {
            return Ok(());
        };
        let source = buff.ctx.source;
        if condition == 0 {
            return process(self, source, &buff.scope.board);
        }
        let mut scope = Scope {
            modifier: Some(id),
            board: buff.scope.board.clone(),
            sequence_owner: SequenceOwner::Buff(id.buff),
            payload: Payload {
                source: NONE,
                target: NONE,
                ..payload
            },
            ..Scope::default()
        };
        let ctx = Context {
            owner: buff.owner,
            input,
            current: Some(input),
            producer: Producer::Buff(id.buff),
            skill: 0,
            ..buff.ctx
        };
        let applied = self.execute_mode(ctx, &mut scope, condition, true)?;
        self.close_scope(&mut scope, ctx.owner)?;
        let board = if let Some(index) = self.locate(id.buff) {
            let owner = &mut self.w.buffs[index].scope;
            // 写入时可能已同步刷新并触发了嵌套修正，不能用旧副本覆盖其结果。
            if owner.board.revision < scope.board.revision {
                owner.board = scope.board;
            }
            &self.w.buffs[index].scope.board
        } else {
            &scope.board
        };
        if applied {
            process(self, source, board)?;
        }
        Ok(())
    }
    pub fn modifier_buffs(&self, owner: usize) -> Vec<(usize, usize)> {
        // 属性刷新会改变属性槽的注册次序，伤害、治疗和失衡处理器的次序只随启停变化。
        let mut list: Vec<_> = self
            .w
            .buffs
            .owned_by(owner)
            .filter(|b| b.enabled && b.combat_order != 0 && !b.dead)
            .filter(|b| {
                let effect = &self.p.effects[b.def - 1];
                !effect.damage.is_empty() || !effect.healing.is_empty() || !effect.poise.is_empty()
            })
            .collect();
        list.sort_unstable_by_key(|b| b.combat_order);
        list.into_iter().map(|b| (b.id, b.def)).collect()
    }
    pub fn modifier_value(&self, source: usize, board: &Board, value: Value) -> Result<f64> {
        match value {
            Value::Number { value } => Ok(value),
            Value::Variable { key, negate, .. } => {
                let value = self
                    .lookup(Context::actor(source), board, key)
                    .ok_or(Fault::Unsupported("missing combat modifier operand"))?
                    .number;
                Ok(if negate { -value } else { value })
            }
        }
    }
    fn heal_modifiers(&mut self, context: &mut Healing, after: bool, healer: bool) -> Result {
        let (owner, input) = if healer {
            (context.source, context.target)
        } else {
            (context.target, context.source)
        };
        let payload = Payload {
            data: EventData::Heal {
                action: context.action,
                amount: None,
            },
            ..Payload::default()
        };
        for (id, def) in self.modifier_buffs(owner) {
            for (index, m) in self.p.effects[def - 1].healing.iter().enumerate() {
                if m.healer != healer {
                    continue;
                }
                let modifier = ModifierId {
                    buff: id,
                    rule: ModifierRule::Heal(index),
                };
                self.run_modifier(
                    modifier,
                    input,
                    payload,
                    m.condition,
                    |engine, source, board| {
                        for proc in &m.processors {
                            match *proc {
                                HealProcessor::Increase { healer, addition } if !after => {
                                    let amount = engine.modifier_value(source, board, addition)?;
                                    if healer {
                                        context.output += amount;
                                    } else {
                                        context.taken += amount;
                                    }
                                }
                                HealProcessor::Scale { multiplier, count } if after => {
                                    context.value *= 1.
                                        + engine.modifier_value(source, board, multiplier)?
                                            * engine.modifier_value(source, board, count)?;
                                }
                                _ => {}
                            }
                        }
                        Ok(())
                    },
                )?;
            }
        }
        Ok(())
    }

    pub fn recover_vitals(
        &mut self,
        c: Context,
        scope: &Scope,
        pc: usize,
        formula: &Recovery,
    ) -> Result<bool> {
        let mut applied = false;
        for target in self.targets(c, scope, &formula.target)? {
            if is_point(target) || (enemy_index(target).is_some() && !self.w.enemy_alive(target)) {
                continue;
            }
            let source = if let Some(healer) = &formula.healer {
                let Some(source) = self
                    .targets(c, scope, healer)?
                    .into_iter()
                    .find(|&id| !is_point(id))
                else {
                    continue;
                };
                source
            } else {
                target
            };
            let multiplier = self.read(c, &scope.board, formula.multiplier)?;
            let addition = self.read(c, &scope.board, formula.addition)?;
            let attribute = if formula.attribute == 0 {
                0.
            } else {
                let who = if formula.target_attribute {
                    target
                } else {
                    source
                };
                if enemy_index(who).is_some() {
                    self.attribute(who, formula.attribute, false)
                } else {
                    self.source_attribute(
                        who,
                        &Selector::Specific {
                            key: formula.attribute,
                        },
                        false,
                    )?
                }
            };
            let base = ((attribute * multiplier) as f32 as f64 + addition) as f32 as f64;
            applied = true;
            if formula.poise {
                self.recover_poise(source, target, base.max(0.))?;
                continue;
            }
            let mut context = Healing {
                source,
                target,
                action: pc,
                value: base,
                output: self.source_attribute(
                    source,
                    &Selector::Specific {
                        key: self.p.heal_output_key,
                    },
                    false,
                )?,
                taken: self.source_attribute(
                    target,
                    &Selector::Specific {
                        key: self.p.heal_taken_key,
                    },
                    false,
                )?,
            };
            for after in [false, true] {
                self.heal_modifiers(&mut context, after, true)?;
                self.heal_modifiers(&mut context, after, false)?;
            }
            let total = context.value * (1. + context.output + context.taken);
            if !total.is_finite() {
                return Err(Fault::Unsupported("non-finite healing"));
            }
            let requested = total.max(0.);
            let vitals = self
                .w
                .vitals_mut(target)
                .ok_or(Fault::Unsupported("healing without ledger"))?;
            let before = vitals.health;
            vitals.health = (before + requested).min(vitals.max_health);
            let remaining = vitals.health;
            let actual = remaining - before;
            self.log.record(
                self.w.frame,
                Event::Heal {
                    source,
                    target,
                    pc,
                    attribute,
                    multiplier,
                    addition,
                    requested,
                    actual,
                    excess: requested - actual,
                    before,
                    remaining,
                },
            );
            if actual != 0. {
                self.health_changed(target)?;
            }
            let payload = Payload {
                source,
                target,
                data: EventData::Heal {
                    action: pc,
                    amount: Some(Amount { requested, actual }),
                },
                ..Payload::default()
            };
            self.dispatch(source, Signal::outputHeal, payload)?;
            self.dispatch(target, Signal::receiveHeal, payload)?;
        }
        Ok(formula.always || applied)
    }
}
