//! 失衡使用受击者自己的上限、阈值和恢复时钟。治疗造成的正变化只写账本。
use super::*;

/// 同一轮恢复前可能重复触发失衡。处决只消费资格，承伤修正随失衡恢复结束。
#[derive(Clone, Default)]
pub struct BreakEffects {
    pub finishers: Vec<usize>,
    vulnerabilities: Vec<usize>,
}

impl BreakEffects {
    fn register(list: &mut Vec<usize>, id: usize) {
        if id != 0 && !list.contains(&id) {
            list.push(id);
        }
    }
}

impl Engine<'_> {
    fn knots(&self, index: usize) -> usize {
        let state = &self.w.enemies[index].vitals;
        if state.max_poise <= EPS {
            return 0;
        }
        let lost = 1. - state.poise / state.max_poise;
        self.p.enemies[index]
            .knots
            .iter()
            .filter(|t| lost >= **t - EPS)
            .count()
    }
    fn break_effect(&mut self, source: usize, target: usize, def: usize) -> Result<usize> {
        if def == 0 {
            return Err(Fault::Unsupported("poise break definition"));
        }
        let mut board = Board::defaults(&self.p.effects[def - 1].initial, 0);
        board.apply_text(&self.p.effects[def - 1].text);
        let c = Context {
            origin: self.p.break_origin,
            input: target,
            ..Context::actor(source)
        };
        self.grant(c, target, def, board, GrantInfo::default())
    }
    pub fn recover_poise(&mut self, source: usize, target: usize, value: f64) -> Result {
        let frame = self.w.frame;
        let v = self
            .w
            .vitals_mut(target)
            .ok_or(Fault::Unsupported("poise recovery without ledger"))?;
        let before = v.poise;
        let delta = v.poise_delta(value);
        self.log.record(
            frame,
            Event::Poise {
                source,
                base: value,
                previous: before,
                current: v.poise,
                amount: 0.,
                broke: false,
                recovering: v.recovering(),
                target,
                change: value,
                delta,
                ignore_immune: true,
                broken: v.broken,
            },
        );
        Ok(())
    }

    pub fn hit_poise(
        &mut self,
        c: Context,
        scope: &Scope,
        hit: usize,
        target: usize,
        transfer: Option<f64>,
    ) -> Result {
        let def = &self.p.hits[hit - 1];
        let Some(value) = def.poise else {
            return Ok(());
        };
        if def.controlled_poise && self.w.main != c.source {
            return Ok(());
        }
        let multiplier = def
            .poise_multiplier
            .map(|v| self.read(c, &scope.board, v))
            .transpose()?
            .unwrap_or(1.) as f32 as f64;
        let base = self.read(c, &scope.board, value)? * multiplier;
        self.poise_damage(c.source, target, hit, base, transfer)
    }

    pub fn poise_damage(
        &mut self,
        source: usize,
        target: usize,
        hit: usize,
        base: f64,
        transfer: Option<f64>,
    ) -> Result {
        let index = enemy_index(target).ok_or(Fault::Unsupported("poise target must be enemy"))?;
        let mut output = self
            .read_field(
                source,
                self.p.poise_output_key,
                true,
                &self.w.buffs.active_modifiers(source),
                &[],
            )
            .ok_or(Fault::Unsupported("poise source"))?;
        let mut taken = self
            .read_field(
                target,
                self.p.poise_taken_key,
                true,
                &self.w.buffs.active_modifiers(target),
                &[],
            )
            .unwrap_or_else(|| attributes::Attribute::new(1.));
        let payload = Payload {
            source,
            target,
            ..Payload::default()
        };
        let condition = Payload {
            data: EventData::Poise { hit },
            ..Payload::default()
        };
        // 处理器只在计算前写槽；两个阶段均执行条件及其黑板副作用。
        for after in [false, true] {
            for (side, owner, input) in [
                (Side::attacker, source, target),
                (Side::defender, target, source),
            ] {
                for (id, effect) in self.modifier_buffs(owner) {
                    for (index, rule) in self.p.effects[effect - 1].poise.iter().enumerate() {
                        if rule.side != side {
                            continue;
                        }
                        let modifier = ModifierId {
                            buff: id,
                            rule: ModifierRule::Poise(index),
                        };
                        self.run_modifier(
                            modifier,
                            input,
                            condition,
                            rule.condition,
                            |engine, source, board| {
                                if !after {
                                    for p in &rule.processors {
                                        let field = if p.side == Side::attacker {
                                            &mut output
                                        } else {
                                            &mut taken
                                        };
                                        field.modify(
                                            p.slot,
                                            engine.modifier_value(source, board, p.value)?,
                                        );
                                    }
                                }
                                Ok(())
                            },
                        )?;
                    }
                }
            }
        }
        let amount = base * output.value() * taken.value() * transfer.unwrap_or(1.);
        if amount.abs() <= EPS {
            return Ok(());
        }
        if !amount.is_finite() {
            return Err(Fault::Unsupported("non-finite poise delta"));
        }
        if transfer.is_none() {
            self.dispatch(source, Signal::beforeOutputPoiseDamage, payload)?;
        }
        self.dispatch(target, Signal::beforeTakePoiseDamage, payload)?;
        let before = self.w.enemies[index].vitals.poise;
        let mut broke = false;
        let mut delta = 0.;
        if self.w.enemies[index].vitals.max_poise > EPS {
            let previous = self.knots(index);
            delta = self.w.enemies[index].vitals.poise_delta(-amount);
            let current = self.knots(index);
            if current > previous {
                self.log.record(
                    self.w.frame,
                    Event::Knot {
                        source,
                        previous,
                        current,
                        target,
                    },
                );
                self.dispatch(target, Signal::poiseKnotBreak, payload)?;
            }
            if amount > 0. {
                self.dispatch(target, Signal::takePoiseDamage, payload)?;
            }
            let v = &self.w.enemies[index].vitals;
            if v.max_poise > EPS && v.poise.abs() <= EPS && !v.recovering() {
                let recovery = self.attribute(target, self.p.recovery_key, false)
                    * self.attribute(target, self.p.recovery_scalar_key, false);
                broke = true;
                let v = &mut self.w.enemies[index].vitals;
                v.broken = true;
                if recovery > 0. {
                    v.recovery = recovery;
                }
                let actor = &self.p.actors[source - 1];
                let vulnerability = self.break_effect(source, target, actor.vulnerable)?;
                BreakEffects::register(
                    &mut self.w.enemies[index].vitals.breaks.vulnerabilities,
                    vulnerability,
                );
                let finisher = self.break_effect(source, target, actor.finisher)?;
                BreakEffects::register(
                    &mut self.w.enemies[index].vitals.breaks.finishers,
                    finisher,
                );
                self.dispatch(target, Signal::poiseZero, payload)?;
            }
        }
        let v = &self.w.enemies[index].vitals;
        self.log.record(
            self.w.frame,
            Event::Poise {
                source,
                base,
                previous: before,
                current: v.poise,
                amount,
                broke,
                recovering: v.recovering(),
                target,
                change: -amount,
                delta,
                ignore_immune: false,
                broken: v.broken,
            },
        );
        Ok(())
    }

    pub fn tick_poise(&mut self, target: usize) -> Result {
        let dt = self.w.time.global_delta();
        let Some(index) = enemy_index(target) else {
            return Ok(());
        };
        let v = &mut self.w.enemies[index].vitals;
        if v.recovery <= 0. {
            return Ok(());
        }
        v.recovery -= dt;
        if v.recovery > 0. {
            return Ok(());
        }
        v.recovery = 0.;
        v.poise = v.max_poise;
        v.broken = false;
        // 先移交本轮实例，结束动作触发的新一轮失衡保留到下次恢复。
        let pending = std::mem::take(&mut v.breaks);
        for id in pending.finishers.into_iter().chain(pending.vulnerabilities) {
            self.finish(id, Reason::other)?;
        }
        self.dispatch(
            target,
            Signal::poiseRecovered,
            Payload {
                target,
                source: target,
                ..Payload::default()
            },
        )?;
        let v = &self.w.enemies[index].vitals;
        self.log.record(
            self.w.frame,
            Event::Recovered {
                poise: v.poise,
                target,
                broken: v.broken,
            },
        );
        Ok(())
    }
}
