//! 订阅中只持有程序号和游戏对象身份。同次派发按阶段取快照，调用前检查监听宿主是否仍在。
use super::*;

/// 同一条战斗事实在处理器中保留具体类型，交给通用监听器时才封装为 EventData。
#[derive(Clone, Copy, Default)]
pub struct EventContext<T> {
    pub signal: usize,
    pub source: usize,
    pub target: usize,
    pub cast: usize,
    pub transfer: Option<PartTransfer>,
    pub data: T,
}

pub type Payload = EventContext<EventData>;
pub type BuffEvent = EventContext<BuffChange>;
pub type DamageEvent = EventContext<DamageInfo>;

#[derive(Clone, Copy, Default)]
pub struct BuffChange {
    pub effect: usize,
    pub instance: usize,
    pub layers: usize,
    pub layer_delta: Option<i32>,
    pub finish_reason: Option<usize>,
    pub extra: bool,
}

#[derive(Clone, Copy, Default)]
pub struct DamageInfo {
    pub hit: usize,
    pub category: usize,
    pub element: usize,
    pub skill_id: usize,
    pub value: f64,
}

#[derive(Clone, Copy)]
pub struct Amount {
    pub requested: f64,
    pub actual: f64,
}

#[derive(Clone, Copy, Default)]
pub enum EventData {
    #[default]
    None,
    Skill {
        program: usize,
        id: usize,
        element: usize,
        interrupt: usize,
    },
    Buff(BuffChange),
    EntityFinished {
        reason: usize,
    },
    Damage(DamageInfo),
    Poise {
        hit: usize,
    },
    // 修正器判断时尚未结算，只有治疗事件能读取实际恢复量。
    Heal {
        action: usize,
        amount: Option<Amount>,
    },
    Sp {
        source: usize,
        method: usize,
        amount: Amount,
    },
    ShieldGain(f64),
    Spell {
        element: usize,
    },
    Physical {
        kind: usize,
    },
    Projectile {
        hit: Option<(bool, f64)>,
    },
    Custom {
        name: usize,
        param: f64,
    },
}

impl From<BuffChange> for EventData {
    fn from(change: BuffChange) -> Self {
        Self::Buff(change)
    }
}
impl From<DamageInfo> for EventData {
    fn from(hit: DamageInfo) -> Self {
        Self::Damage(hit)
    }
}

impl Payload {
    pub fn buff(&self) -> Option<BuffChange> {
        if let EventData::Buff(change) = self.data {
            Some(change)
        } else {
            None
        }
    }
    pub fn skill_program(&self) -> Option<usize> {
        if let EventData::Skill { program, .. } = self.data {
            Some(program)
        } else {
            None
        }
    }
}

#[derive(Clone)]
pub struct Passive {
    ctx: Context,
    pub(super) order: usize,
    pub(super) scope: Scope,
}

enum Listener {
    Passive(usize, usize),
    Buff(usize, usize),
    Affix(usize),
    Semantic(usize),
}
impl Engine<'_> {
    pub fn keep_passive(&mut self, ctx: Context, scope: Scope) {
        if self.trace.is_some() {
            let entries = self
                .passive_hooks(ctx.owner)
                .iter()
                .filter(|hook| hook.origin == ctx.origin)
                .map(|hook| hook.pc);
            self.trace_sequence_resets(ctx, &scope, entries);
        }
        let order = self.next_registration();
        self.w.passives.push(Passive { ctx, order, scope });
    }

    pub fn release_passives(&mut self, owner: usize) -> Result {
        while let Some(i) = self.w.passives.iter().position(|p| p.ctx.owner == owner) {
            let mut p = self.w.passives.remove(i);
            self.close_scope(&mut p.scope, owner)?;
        }
        Ok(())
    }

    fn passive_hooks(&self, who: usize) -> &[Hook] {
        if let Some(actor) = self.p.actors.get(who.wrapping_sub(1)) {
            return &actor.hooks;
        }
        if let Some(obj) = self.w.object(who).filter(|o| o.def != 0) {
            return &self.p.summons[obj.def - 1].hooks;
        }
        &[]
    }

    pub fn listens(&self, who: usize, event: usize) -> bool {
        self.listens_semantic(who, event)
            || (party::affix_event(event) && self.w.affixes.iter().any(|a| a.owner == who))
            || self.p.combos.iter().any(|v| v.event == event)
            || self.passive_hooks(who).iter().any(|h| h.event == event)
            || self.w.buffs.owned_by(who).any(|b| {
                b.hook_order != 0
                    && !b.dead
                    && self.p.effects[b.def - 1]
                        .hooks
                        .iter()
                        .any(|h| h.event == event)
            })
    }
    pub fn dispatch<T: Into<EventData>>(
        &mut self,
        who: usize,
        signal: usize,
        ctx: EventContext<T>,
    ) -> Result {
        self.notify(
            who,
            Payload {
                signal,
                source: ctx.source,
                target: ctx.target,
                cast: ctx.cast,
                transfer: ctx.transfer,
                data: ctx.data.into(),
            },
        )
    }

    fn notify(&mut self, who: usize, payload: Payload) -> Result {
        let event = payload.signal;
        let previous = self
            .trace
            .as_ref()
            .map(|trace| trace.borrow_mut().enter_event());
        let mut queue = Vec::new();
        for (priority, order, id) in self.semantic_queue(who, event, false) {
            queue.push((priority, order, Listener::Semantic(id)));
        }
        if party::affix_event(event) {
            for affix in self.w.affixes.iter().filter(|a| a.owner == who) {
                queue.push((0, affix.order, Listener::Affix(affix.order)));
            }
        }
        for (index, h) in self
            .passive_hooks(who)
            .iter()
            .enumerate()
            .filter(|(_, h)| h.event == event)
        {
            if let Some(p) = self
                .w
                .passives
                .iter()
                .find(|p| p.ctx.owner == who && p.ctx.origin == h.origin)
            {
                queue.push((h.priority, p.order, Listener::Passive(p.order, index)));
            }
        }
        for b in self
            .w
            .buffs
            .owned_by(who)
            .filter(|b| b.hook_order != 0 && !b.dead)
        {
            for (index, h) in self.p.effects[b.def - 1]
                .hooks
                .iter()
                .enumerate()
                .filter(|(_, h)| h.event == event)
            {
                queue.push((h.priority, b.hook_order, Listener::Buff(b.id, index)));
            }
        }
        queue.sort_by_key(|v| (std::cmp::Reverse(v.0), v.1));
        for (_, order, listener) in queue {
            let (h, ctx, board, sequence_owner) = match listener {
                Listener::Affix(order) => {
                    self.notify_affix(order, payload)?;
                    continue;
                }
                Listener::Semantic(id) => {
                    self.run_semantic(id, payload)?;
                    continue;
                }
                Listener::Passive(token, index) => {
                    let Some(p) = self.w.passives.iter().find(|p| p.order == token) else {
                        continue;
                    };
                    let h = &self.passive_hooks(who)[index];
                    (
                        h,
                        p.ctx,
                        p.scope.board.clone(),
                        SequenceOwner::PassiveResponse(token),
                    )
                }
                Listener::Buff(id, index) => {
                    let Some(b) = self
                        .w
                        .buffs
                        .owned_by(who)
                        .find(|b| b.id == id && b.hook_order == order && !b.dead)
                    else {
                        continue;
                    };
                    let h = &self.p.effects[b.def - 1].hooks[index];
                    let ctx = Context {
                        owner: who,
                        skill: 0,
                        producer: Producer::Buff(id),
                        ..b.ctx
                    };
                    (
                        h,
                        ctx,
                        b.scope.board.clone(),
                        SequenceOwner::BuffResponse(id),
                    )
                }
            };
            let entry = h.pc;
            let input = if h.input_source {
                payload.source
            } else {
                payload.target
            };
            let ctx = Context { input, ..ctx };
            let mut scope = Scope {
                board,
                sequence_owner,
                payload,
                ..Scope::default()
            };
            if h.trigger != 0 {
                targets::set(
                    &mut scope.groups,
                    self.p.trigger_key,
                    vec![if h.trigger == 1 {
                        payload.source
                    } else {
                        payload.target
                    }],
                );
            }
            self.instant(ctx, &mut scope, entry)?;
            if let Listener::Passive(token, _) = listener {
                if let Some(p) = self.w.passives.iter_mut().find(|p| p.order == token) {
                    p.scope.board = scope.board;
                }
            }
        }
        for (_, _, id) in self.semantic_queue(who, event, true) {
            self.run_semantic(id, payload)?;
        }
        if who != BATTLE {
            self.combo_event(event, payload)?;
        }
        if let (Some(trace), Some(previous)) = (&self.trace, previous) {
            trace.borrow_mut().leave_event(previous);
        }
        Ok(())
    }
}
