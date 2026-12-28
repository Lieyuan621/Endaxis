//! Buff 操作。施加前的检查和数值收集允许同步嵌套，临时上下文随调用返回而释放。
use super::*;

#[derive(Default)]
pub(super) struct BuffCalls {
    pending: Vec<Pending>,
    releasing: Vec<usize>,
}

enum Pending {
    Immunity { stopped: bool },
    Collect(Board),
    Recycled(usize, usize, Board),
}

#[derive(Clone)]
pub struct FrameBuff {
    frame: i32,
    event: usize,
    payload: BuffEvent,
    board: Option<(usize, Board)>,
}

impl Engine<'_> {
    // 派发可能同步进入其他 Buff。回到调用方前，恢复它原先看到的上下文。
    fn dispatch_pending(
        &mut self,
        actor: usize,
        event: usize,
        payload: BuffEvent,
        pending: Pending,
    ) -> Result<Pending> {
        self.buff_calls.pending.push(pending);
        let result = self.dispatch(actor, event, payload);
        let completed = self.buff_calls.pending.pop().unwrap();
        result?;
        Ok(completed)
    }

    pub fn release_buffs(&mut self, owner: usize) -> Result {
        if self.buff_calls.releasing.contains(&owner) {
            return Ok(());
        }
        self.buff_calls.releasing.push(owner);
        let result = self.release_container(owner);
        self.buff_calls.releasing.pop();
        result
    }

    pub fn buff_read_target(
        &self,
        c: Context,
        s: &Scope,
        target: &Target,
    ) -> Result<Option<usize>> {
        // 单体引用直接绑定事件或动作上下文。对象型查询在编译时包入 Parts，
        // 仅对这类查询沿部位的 Buff 路由查找宿主。
        if matches!(target, Target::EventSource) && s.payload.signal == 0 {
            return self.first_entity(c, s, &Target::Source);
        }
        if matches!(target, Target::EventTarget) && s.payload.signal == 0 {
            return Err(Fault::Unsupported("Buff read requires an event target"));
        }
        let selected = self.first_entity(c, s, target)?;
        if selected.is_none()
            && matches!(
                target,
                Target::EventTarget | Target::Current | Target::Input
            )
        {
            return Err(Fault::Unsupported(
                "Buff read requires a single entity target",
            ));
        }
        Ok(selected)
    }

    pub fn buff_cell(&self, c: Context, s: &Scope, b: &Buff, key: usize) -> Cell {
        let local = if c.producer == Producer::Buff(b.id) {
            &s.board
        } else {
            &b.scope.board
        };
        self.lookup(Context::actor(b.ctx.source), local, key)
            .unwrap_or_default()
    }
    pub fn buff_permitted(&mut self, mut payload: BuffEvent) -> Result<bool> {
        payload.data.extra = false;
        for (actor, event) in [
            (payload.source, Signal::beforeOutputBuffBeforeImmune),
            (payload.target, Signal::beforeAddedBuffBeforeImmune),
        ] {
            if !self.listens(actor, event) {
                continue;
            }
            let check =
                self.dispatch_pending(actor, event, payload, Pending::Immunity { stopped: false })?;
            if matches!(check, Pending::Immunity { stopped: true }) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    pub fn collect_values(&mut self, payload: BuffEvent, mut board: Board) -> Result<Board> {
        for (actor, event) in [
            (payload.target, Signal::collectAddedBuffBlackboard),
            (payload.source, Signal::collectOutputBuffBlackboard),
        ] {
            if !self.listens(actor, event) {
                continue;
            }
            let Pending::Collect(values) =
                self.dispatch_pending(actor, event, payload, Pending::Collect(board))?
            else {
                unreachable!()
            };
            board = values;
        }
        Ok(board)
    }

    pub fn notify_consumed(&mut self, payload: BuffEvent, reason: usize) -> Result {
        let absorbed = reason == Reason::absorbed;
        if payload.source == NONE || !absorbed && !matches!(reason, Reason::early | Reason::ignite)
        {
            return Ok(());
        }
        let signal = if absorbed {
            Signal::buffAbsorbed
        } else {
            Signal::buffConsumed
        };
        let event = if absorbed {
            Signal::buffAbsorbedFrameEnd
        } else {
            Signal::buffConsumedFrameEnd
        };
        self.log.record(
            self.w.frame,
            Event::Consumed {
                buff: payload.data.instance,
                source: payload.source,
                cast: payload.cast,
                layers: payload.data.layers,
                target: payload.target,
                definition: payload.data.effect,
                absorbed,
            },
        );
        if self.listens(payload.source, event) {
            let found = self.w.frame_buffs.iter().position(|b| {
                let p = b.payload;
                b.frame == self.w.frame
                    && b.event == event
                    && p.source == payload.source
                    && p.data.instance == payload.data.instance
                    && p.target == payload.target
                    && p.data.effect == payload.data.effect
                    && (p.cast == payload.cast || self.w.casts.same(p.cast, payload.cast))
            });
            if let Some(index) = found {
                self.w.frame_buffs[index].payload.data.layers += payload.data.layers;
            } else {
                let board = self
                    .w
                    .buffs
                    .get(payload.data.instance)
                    .map(|b| (b.ctx.source, b.scope.board.clone()));
                self.w.frame_buffs.push(FrameBuff {
                    frame: self.w.frame,
                    event,
                    payload,
                    board,
                });
            }
        }
        self.dispatch(payload.source, signal, payload)
    }

    pub fn flush_consumptions(&mut self) -> Result {
        for batch in std::mem::take(&mut self.w.frame_buffs) {
            let p = batch.payload;
            if !self.listens(p.source, batch.event) {
                continue;
            }
            if let Some((source, board)) = batch.board {
                let saved = Pending::Recycled(p.data.instance, source, board);
                self.dispatch_pending(p.source, batch.event, p, saved)?;
            } else {
                self.dispatch(p.source, batch.event, p)?;
            }
        }
        Ok(())
    }

    fn matching_buffs<'a>(
        &'a self,
        owner: usize,
        query: &'a BuffLookup,
    ) -> impl DoubleEndedIterator<Item = &'a Buff> {
        self.w
            .buffs
            .owned_by(owner)
            .filter(move |b| !b.dead && b.registered && self.matches_effect(b.def, query))
    }

    pub fn release_hold(&mut self, id: usize) -> Result {
        if let Some(b) = self.w.buffs.live_mut(id) {
            b.held = false;
            if b.expired {
                self.finish(id, Reason::lifetime)?;
            }
        }
        Ok(())
    }

    pub fn buff_action(
        &mut self,
        c: Context,
        s: &mut Scope,
        pc: usize,
        action: &BuffAction,
    ) -> Result<bool> {
        use BuffAction::*;
        match action {
            Terminate => {
                if matches!(
                    s.payload.signal,
                    Signal::beforeOutputBuffBeforeImmune | Signal::beforeAddedBuffBeforeImmune
                ) {
                    if let Some(Pending::Immunity { stopped }) = self.buff_calls.pending.last_mut()
                    {
                        *stopped = true;
                    }
                }
            }
            TriggerConsumption {
                source,
                owner,
                effect,
                layers,
            } => {
                let n = self.read(c, &s.board, *layers)?.trunc() as usize;
                if n == 0 {
                    return Ok(false);
                }
                let Some(from) = self.first_entity(c, s, source)? else {
                    return Ok(false);
                };
                let Some(to) = self.first_entity(c, s, owner)? else {
                    return Ok(false);
                };
                self.notify_consumed(
                    BuffEvent {
                        source: from,
                        target: to,
                        cast: c.cast,
                        data: BuffChange {
                            effect: *effect,
                            layers: n,
                            ..BuffChange::default()
                        },
                        ..BuffEvent::default()
                    },
                    Reason::early,
                )?;
            }
            Custom {
                receivers,
                source,
                name,
                value,
            } => {
                let receivers = self.targets(c, s, receivers)?;
                if receivers.is_empty() {
                    return Ok(true);
                }
                let from = self
                    .first_entity(c, s, source)?
                    .ok_or(Fault::Unsupported("custom event requires a source"))?;
                let param = self.read(c, &s.board, *value)?;
                for target in receivers.into_iter().filter(|&i| !is_point(i)) {
                    self.dispatch(
                        target,
                        Signal::customAbilityEvent,
                        Payload {
                            source: from,
                            target,
                            data: EventData::Custom { name: *name, param },
                            ..Payload::default()
                        },
                    )?;
                }
            }
            ReadCollected { key, .. } | ModifyCollected { key, .. } => {
                if !matches!(
                    s.payload.signal,
                    Signal::collectOutputBuffBlackboard | Signal::collectAddedBuffBlackboard
                ) {
                    return Ok(false);
                }
                let Some(Pending::Collect(board)) = self.buff_calls.pending.last() else {
                    return Ok(false);
                };
                let Some(current) = board.lookup(*key) else {
                    return Ok(false);
                };
                let n = current.number as f32;
                if let ModifyCollected {
                    direct,
                    multiplier,
                    add,
                    ..
                } = action
                {
                    let read = |v| self.read(c, &s.board, v).map(|value| value as f32);
                    let number = match direct {
                        Some(v) => read(*v)?,
                        None => n * read(*multiplier)? + read(*add)?,
                    };
                    let Some(Pending::Collect(board)) = self.buff_calls.pending.last_mut() else {
                        unreachable!()
                    };
                    board.assign(
                        *key,
                        Cell {
                            number: number as f64,
                            ..Cell::default()
                        },
                    );
                } else if let ReadCollected { save, .. } = action {
                    self.event_number(c, &mut s.board, *save, n as f64, false);
                }
            }
            ReadEvent { key, save } => {
                let Some(BuffChange { instance: id, .. }) = s.payload.buff() else {
                    return Ok(false);
                };
                if c.input == NONE
                    || id == 0
                    || !matches!(
                        s.payload.signal,
                        Signal::outputBuff
                            | Signal::buffConsumed
                            | Signal::buffAbsorbed
                            | Signal::buffConsumedFrameEnd
                            | Signal::buffAbsorbedFrameEnd
                            | Signal::finishedBuff
                            | Signal::buffEndsEarly
                    )
                {
                    return Ok(false);
                }
                let cell = self
                    .w
                    .buffs
                    .get(id)
                    .map(|b| self.buff_cell(c, s, b, *key))
                    .or_else(|| {
                        self.buff_calls
                            .pending
                            .iter()
                            .rev()
                            .find_map(|entry| match entry {
                                Pending::Recycled(k, source, board) if *k == id => Some(
                                    self.lookup(Context::actor(*source), board, *key)
                                        .unwrap_or_default(),
                                ),
                                _ => None,
                            })
                    });
                let Some(cell) = cell else {
                    return Ok(false);
                };
                self.assign_value(c, &mut s.board, *save, cell.number, |_| cell.calculation);
            }
            Remaining {
                target,
                query,
                save,
            } => {
                let mut n = 0.;
                if let Some(who) = self.first_entity(c, s, target)? {
                    if let Some(q) = query {
                        if let Some(b) = self.matching_buffs(who, q).rfind(|b| b.remaining >= 0.) {
                            n = b.remaining;
                        }
                    } else if who == c.owner {
                        if let Some(b) = c.producer.buff().and_then(|id| self.w.buffs.live(id)) {
                            n = b.remaining.max(0.);
                        }
                    }
                }
                self.event_number(c, &mut s.board, *save, n, false);
            }
            ChangeTime {
                target,
                query,
                op,
                value,
            } => {
                let actor = target
                    .as_ref()
                    .map_or(Ok(Some(c.owner)), |q| self.first_entity(c, s, q))?;
                let Some(who) = actor else { return Ok(true) };
                let ids = if let Some(q) = query {
                    self.matching_buffs(who, q)
                        .map(|b| b.id)
                        .collect::<Vec<_>>()
                } else if c.owner == who {
                    c.producer.buff().into_iter().collect()
                } else {
                    return Ok(false);
                };
                let operand = self.read(c, &s.board, *value)?;
                for id in ids {
                    let Some(b) = self.w.buffs.live_mut(id) else {
                        continue;
                    };
                    if b.remaining < 0. {
                        continue;
                    }
                    b.remaining = match op {
                        MathOp::Assign => operand,
                        MathOp::Add => b.remaining + operand,
                        MathOp::Multiply => b.remaining * operand,
                        _ => return Err(Fault::Unsupported("invalid duration operation")),
                    }
                    .max(0.);
                    b.expired = false;
                }
            }
            Pause { paused } => {
                let Some(b) = c.producer.buff().and_then(|id| self.w.buffs.live_mut(id)) else {
                    return Ok(false);
                };
                b.paused = *paused;
            }
            Finish { reason, source } => {
                let from = source
                    .as_ref()
                    .map(|q| self.first_entity(c, s, q))
                    .transpose()?
                    .flatten()
                    .unwrap_or(NONE);
                if let Producer::Buff(id) = c.producer {
                    self.remove_batch(&[id], usize::MAX, *reason, from, c.cast)?;
                }
            }
            Dispel {
                target,
                source,
                level,
                query,
            } => {
                let Some(from) = self.first_entity(c, s, source)? else {
                    return Ok(false);
                };
                for owner in self.targets(c, s, target)? {
                    let items: Vec<_> = self
                        .w
                        .buffs
                        .owned_by(owner)
                        .filter(|b| {
                            if b.dead || !b.registered {
                                return false;
                            }
                            let d = &self.p.effects[b.def - 1];
                            d.dispel_level.is_some_and(|v| *level >= v)
                                && query.as_ref().is_none_or(|q| {
                                    conditions::matches(&q.tags, q.mode, |tag| {
                                        d.tags.contains(&tag)
                                    })
                                })
                        })
                        .map(|b| (b.id, b.def))
                        .collect();
                    for (id, def) in items {
                        self.phase_with_input(id, &self.p.effects[def - 1].dispelled, Some(from))?;
                        self.finish(id, Reason::dispelled)?;
                    }
                }
            }
            StopGlobal { ids } => return self.stop_party(ids),
            Hold { ids } => {
                for b in self.w.buffs.iter_mut() {
                    if b.owner == c.source && !b.dead && ids.contains(&self.p.effects[b.def - 1].id)
                    {
                        b.held = true;
                        s.hold_buff(b.id);
                    }
                }
            }
            Inherit { id, linked, .. } => {
                if let Some(b) = self.w.buffs.iter_mut().find(|b| {
                    b.owner == c.source
                        && !b.dead
                        && b.registered
                        && self.p.effects[b.def - 1].id == *id
                }) {
                    b.lifetime_cast = 0;
                    if *linked {
                        s.own_buff(pc, b.id);
                    }
                }
            }
        }
        Ok(true)
    }
}
