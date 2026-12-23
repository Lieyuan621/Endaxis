//! 物理异常共用无防御、标签免疫和 Buff 路径。普通击倒的控制组件单独持有标签和计时器。
use super::*;

#[derive(Clone, Default)]
pub struct Control {
    active: bool,
    tagged: bool,
    remaining: Option<f64>,
}

enum Outcome {
    Failure,
    Interrupted,
    Success,
}

impl Engine<'_> {
    pub fn knock_down_tagged(&self, owner: usize, key: usize) -> bool {
        enemy_index(owner)
            .and_then(|i| self.w.knock_downs.get(i))
            .is_some_and(|control| control.tagged && self.p.knock_down.path.contains(&key))
    }
    pub fn exit_knock_down(&mut self, owner: usize) -> Result {
        let Some(index) = enemy_index(owner).filter(|&i| i < self.w.enemies.len()) else {
            return Ok(());
        };
        let key = self.p.knock_down.control;
        if self.knock_down_tagged(owner, key) {
            self.w.knock_downs[index].tagged = false;
            self.tags_changed(owner)?;
        } else if self.tagged(owner, key) {
            self.consume_control_tag(owner, key)?;
        }
        if let Some(control) = self.w.knock_downs.get_mut(index) {
            control.active = false;
            control.remaining = None;
        }
        Ok(())
    }
    pub fn advance_knock_down(&mut self) -> Result {
        for i in 0..self.w.knock_downs.len() {
            let Some(remaining) = self.w.knock_downs[i].remaining else {
                continue;
            };
            let id = enemy_id(i);
            let next = remaining - self.delta(id);
            if next <= 0. {
                self.exit_knock_down(id)?;
            } else {
                self.w.knock_downs[i].remaining = Some(next);
            }
        }
        Ok(())
    }
    fn control_immune(&self, owner: usize) -> bool {
        self.p
            .knock_down
            .immune
            .as_ref()
            .is_some_and(|q| self.tag_query(owner, q))
    }
    fn knock_down(&mut self, event: Payload, duration: f64) -> Result<Outcome> {
        let to = event.target;
        let from = event.source;
        let index = enemy_index(to).ok_or(Fault::Unsupported("missing enemy control component"))?;
        self.dispatch(to, Signal::beforeTakeKnockDown, event)?;
        self.dispatch(to, Signal::beforeApplyPhysics, event)?;
        self.dispatch(from, Signal::beforeOutputKnockDown, event)?;
        let key = self.p.knock_down.interruption;
        let interrupted = self.tagged(to, key);
        if interrupted {
            self.consume_control_tag(to, key)?;
        }
        if self.control_immune(to) {
            return Ok(if interrupted {
                Outcome::Interrupted
            } else {
                Outcome::Failure
            });
        }
        if self.w.knock_downs.len() < self.w.enemies.len() {
            self.w
                .knock_downs
                .resize(self.w.enemies.len(), Control::default());
        }
        if self.w.knock_downs[index].active {
            self.exit_knock_down(to)?;
        }
        let addition = self.attribute(from, self.p.knock_down.time_addition, false);
        let adjusted = (duration as f32 + addition as f32) as f64;
        self.dispatch(to, Signal::forceTriggerWeakness, event)?;
        // 弱点回调可能增加免疫。此时安装标签失败，控制结果仍是成功。
        if !self.tagged(to, self.p.knock_down.control) && !self.control_immune(to) {
            self.w.knock_downs[index].tagged = true;
            self.tags_changed(to)?;
        }
        let control = &mut self.w.knock_downs[index];
        control.active = true;
        control.remaining = (adjusted > 0.).then_some(adjusted);
        self.dispatch(to, Signal::afterTakeKnockDown, event)?;
        self.dispatch(to, Signal::afterApplyPhysics, event)?;
        self.dispatch(from, Signal::afterOutputKnockDown, event)?;
        Ok(Outcome::Success)
    }

    pub fn physical(&mut self, c: Context, s: &Scope, pc: usize) -> Result<bool> {
        let Op::Physical {
            multiplier,
            multiplier_key,
            ignore_key,
            ref target,
            ref source,
            type_id,
            knock_down,
            airborne,
            extra,
            ref immune,
            result,
            no_guard,
            reaction,
            skip,
            force,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let Some(from) = self.first_entity(c, s, source)? else {
            return Ok(false);
        };
        let targets = self.targets(c, s, target)?;
        let any = !targets.is_empty();
        let mut success = false;
        let mut interrupted = false;
        for receiver in targets {
            if is_point(receiver) {
                continue;
            }
            let to = self.w.buff_source(receiver);
            let event = Payload {
                source: from,
                target: to,
                cast: c.cast,
                data: EventData::Physical { kind: type_id },
                ..Payload::default()
            };
            if knock_down.is_some() {
                if enemy_index(to).is_none_or(|i| i >= self.w.enemies.len()) {
                    return Err(Fault::Unsupported(
                        "knock-down target has no enemy control component",
                    ));
                }
                if skip || !self.w.enemy_alive(to) {
                    continue;
                }
                self.dispatch(to, Signal::triggerDodge, event)?;
            } else if skip || (!airborne && enemy_index(to).is_none()) {
                continue;
            }

            let active = force
                || (knock_down.is_some() && !self.w.enemy_alive(to))
                || self.w.buffs.owned_by(to).any(|b| {
                    b.registered
                        && !b.dead
                        && self.p.effects[b.def - 1].id == self.p.effects[no_guard - 1].id
                });
            let def = if active { reaction } else { no_guard };
            let mut board = Board::defaults(&self.p.effects[def - 1].initial, 0);
            if active {
                if multiplier_key != 0 {
                    let value = self.read(c, &s.board, multiplier)?;
                    if (value - 1.).abs() > EPS {
                        board.assign(
                            multiplier_key,
                            Cell {
                                number: value,
                                ..Cell::default()
                            },
                        );
                    }
                    if ignore_key != 0 {
                        board.assign(
                            ignore_key,
                            Cell {
                                number: 1.,
                                ..Cell::default()
                            },
                        );
                    }
                }
                if immune.as_ref().is_some_and(|q| self.tag_query(to, q)) {
                    continue;
                }
                self.dispatch(from, Signal::beforeOutputPhysicalInfliction, event)?;
                self.dispatch(to, Signal::beforeTakePhysicalInfliction, event)?;
            }
            self.grant(
                Context { source: from, ..c },
                to,
                def,
                board,
                GrantInfo {
                    physical: type_id,
                    extra: active && extra,
                    ..GrantInfo::default()
                },
            )?;
            if active {
                if let Some(op) = knock_down {
                    let duration = self.read(c, &s.board, op)?;
                    match self.knock_down(event, duration)? {
                        Outcome::Success => success = true,
                        Outcome::Interrupted => interrupted = true,
                        Outcome::Failure => {}
                    }
                }
                self.dispatch(from, Signal::afterOutputPhysicalInfliction, event)?;
                self.dispatch(to, Signal::afterTakePhysicalInfliction, event)?;
            }
            if knock_down.is_some() {
                self.log.record(
                    self.w.frame,
                    Event::KnockDown {
                        source: from,
                        target: to,
                        kind: type_id,
                        active,
                    },
                );
            }
        }
        if knock_down.is_none() && !airborne {
            return Ok(any);
        }
        Ok(match result {
            PhysicalResult::Always => true,
            PhysicalResult::Success => success,
            PhysicalResult::Interrupted => interrupted,
            PhysicalResult::SuccessAndInterrupted => success && interrupted,
        })
    }
}
