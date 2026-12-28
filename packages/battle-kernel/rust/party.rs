use super::*;

#[derive(Default, Clone)]
pub(super) struct PartyEffects {
    active: Vec<PartyEffect>,
    last_id: usize,
}

#[derive(Clone)]
struct PartyEffect {
    modifiers: Vec<resources::SpModifier>,
    id: usize,
    key: usize,
    remaining: f64,
    children: Vec<usize>,
}

impl PartyEffects {
    pub fn count(&self, key: usize) -> usize {
        self.active.iter().filter(|p| p.key == key).count()
    }
    pub fn sp_modifiers(&self) -> impl Iterator<Item = resources::SpModifier> + '_ {
        self.active.iter().flat_map(|p| p.modifiers.iter().copied())
    }
}

impl Engine<'_> {
    // 结束动作可能重新施加全队效果。只结束本次查询开始时已经存在的实例。
    pub fn stop_party(&mut self, ids: &[usize]) -> Result<bool> {
        let limit = self.w.party.last_id;
        let mut changed = false;
        for key in ids {
            let found: Vec<_> = self
                .w
                .party
                .active
                .iter()
                .filter(|v| v.id <= limit && v.key == *key)
                .map(|v| v.id)
                .collect();
            for id in found {
                self.end_party(id)?;
                changed = true;
            }
        }
        Ok(changed)
    }

    pub fn end_party(&mut self, id: usize) -> Result {
        let Some(i) = self.w.party.active.iter().position(|p| p.id == id) else {
            return Ok(());
        };
        // 先摘除父状态，再依次清理各队员上的镜像。结束动作仍可能消费同一父状态。
        let party = self.w.party.active.remove(i);
        for child in party.children {
            self.finish(child, Reason::other)?
        }
        Ok(())
    }
    pub fn tick_party(&mut self) -> Result {
        if self.w.party.active.is_empty() {
            return Ok(());
        }
        let delta = self.w.time.global_delta();
        let mut ended = Vec::new();
        for p in &mut self.w.party.active {
            if p.remaining < 0. {
                continue;
            }
            p.remaining -= delta;
            if p.remaining <= 1e-8 {
                ended.push(p.id)
            }
        }
        for id in ended {
            self.end_party(id)?
        }
        Ok(())
    }
    pub fn add_party(&mut self, pc: usize, c: Context, s: &mut Scope, source: usize) -> Result {
        let Op::GrantGlobal { count, .. } = self.p.code[pc - 1].op else {
            unreachable!()
        };
        let count = self.read(c, &s.board, count)?;
        if !count.is_finite() {
            return Err(Fault::Unsupported("invalid global buff count"));
        }
        for _ in 0..count.ceil() as usize {
            self.grant_party(pc, c, s, source)?
        }
        Ok(())
    }
    fn grant_party(&mut self, pc: usize, c: Context, s: &mut Scope, source: usize) -> Result {
        let Op::GrantGlobal {
            ref modifiers,
            linked,
            id: key,
            cap,
            duration,
            ref board,
            ref bind,
            ref grants,
            ..
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let mut data = Board::defaults(board, 0);
        for item in bind {
            data.assign(
                item.key,
                Cell {
                    number: self.read(c, &s.board, item.value)?,
                    ..Cell::default()
                },
            )
        }
        if cap != 0 {
            let mut iter = self.w.party.active.iter().filter(|p| p.key == key);
            if let Some(first) = iter.next() {
                if 1 + iter.count() >= cap {
                    self.end_party(first.id)?
                }
            }
        }
        self.w.party.last_id += 1;
        let id = self.w.party.last_id;
        if linked {
            s.track(pc, c.owner, slots::Release::Global(id))
        }
        self.w.party.active.push(PartyEffect {
            modifiers: modifiers
                .iter()
                .map(|m| {
                    Ok(resources::SpModifier {
                        attribute: m.attribute,
                        multiply: m.multiply,
                        refund: m.refund,
                        value: data.read(m.value)?,
                    })
                })
                .collect::<Result<_>>()?,
            id,
            key,
            remaining: data.read(duration)?,
            children: Vec::new(),
        });
        let origin = if c.origin != 0 {
            c.origin
        } else if c.cast != 0 {
            self.w.casts[c.cast].origin
        } else {
            return Err(Fault::Unsupported("party effect origin"));
        };
        self.track_child(
            Context {
                owner: c.source,
                origin,
                ..c
            },
            MarkStep::globalBuff,
            id,
            key,
            c.source,
            0,
        );
        self.log.record(
            self.w.frame,
            Event::GlobalBuff {
                id,
                key,
                source,
                cast: c.cast,
                cause: c.producer,
                origin,
                actor: c.source,
            },
        );
        let ctx = Context {
            source,
            owner: c.owner,
            input: c.input,
            origin,
            ..Context::default()
        };
        for owner in (1..=self.p.actors.len()).rev() {
            for g in grants {
                let def = g.effect.resolve(self, ctx, &data)?;
                let definition = &self.p.effects[def - 1];
                let mut child = Board::defaults(&definition.initial, 0);
                child.apply_text(&definition.text);
                child.apply_text(&g.text);
                for a in &g.assign {
                    child.assign(
                        a.key,
                        Cell {
                            number: data.read(a.value)?,
                            ..Cell::default()
                        },
                    )
                }
                let handle = self.grant(
                    ctx,
                    owner,
                    def,
                    child,
                    GrantInfo {
                        global: id,
                        ..GrantInfo::default()
                    },
                )?;
                if let Some(p) = self.w.party.active.iter_mut().find(|p| p.id == id) {
                    if handle > 0 {
                        p.children.push(handle)
                    }
                } else {
                    if handle > 0 {
                        self.finish(handle, Reason::other)?
                    }
                    return Ok(());
                }
            }
        }
        Ok(())
    }
}

// 技能词缀持有施法、预施放请求和派生对象的引用。引用在对应对象回收时释放，
// 同一施法编号派生的新对象也能独立延续词缀。
#[derive(Clone)]
pub struct Affix {
    pub owner: usize,
    pub order: usize,
    buff: usize,
    cast: usize,
    references: usize,
    pending: bool,
    bindings: Vec<Binding>,
}
#[derive(Clone, Copy, PartialEq)]
enum Binding {
    Entity(usize),
    Buff(usize),
}

pub fn affix_event(event: usize) -> bool {
    matches!(
        event,
        Signal::beforeCastSkill
            | Signal::skillEnd
            | Signal::outputBuff
            | Signal::abilityEntitySpawned
            | Signal::projectileLaunched
    )
}

impl Engine<'_> {
    pub fn bind_affix(&mut self, c: Context, s: &mut Scope, pc: usize) -> bool {
        let Producer::Buff(buff) = c.producer else {
            return false;
        };
        let owner = c.owner;
        let Some(actor) = self.w.members.get(owner.wrapping_sub(1)) else {
            return false;
        };
        let Some(source) = self
            .processing_cast()
            .filter(|current| current.owner == owner)
            .or(actor.ability.active)
            .filter(|current| current.cast != 0)
        else {
            return false;
        };
        let Some(instance) = self.w.buffs.live_mut(buff) else {
            return false;
        };
        let cast = source.cast;
        instance.affix = cast;
        let order = self.w.next_registration();
        self.w.affixes.push(Affix {
            owner,
            order,
            buff,
            cast,
            references: 1,
            pending: false,
            bindings: Vec::new(),
        });
        s.track(pc, owner, slots::Release::Affix(order));
        true
    }

    // 延迟施法可能在原技能结束后才启动。先保留一次引用，在施法前事件中转交或释放。
    pub fn reserve_affixes(&mut self, owner: usize, inherited: usize) {
        if inherited == 0 {
            return;
        }
        for i in 0..self.w.affixes.len() {
            let current = &self.w.affixes[i];
            if current.owner == owner
                && !current.pending
                && self.w.casts.same(current.cast, inherited)
            {
                let current = &mut self.w.affixes[i];
                current.references += 1;
                current.pending = true;
            }
        }
    }

    fn drop_affix_reference(&mut self, index: usize) -> Result {
        let current = &mut self.w.affixes[index];
        current.references = current.references.saturating_sub(1);
        if current.references == 0 {
            let buff = current.buff;
            self.finish(buff, Reason::other)?;
        }
        Ok(())
    }

    pub fn notify_affix(&mut self, order: usize, event: Payload) -> Result {
        let Some(index) = self.w.affixes.iter().position(|a| a.order == order) else {
            return Ok(());
        };
        let current = &self.w.affixes[index];
        if event.source != current.owner {
            return Ok(());
        }
        let same = self.w.casts.same(current.cast, event.cast);
        match event.signal {
            Signal::beforeCastSkill => {
                let current = &mut self.w.affixes[index];
                if std::mem::take(&mut current.pending) {
                    if !same {
                        self.drop_affix_reference(index)?;
                    }
                } else if same {
                    current.references += 1;
                }
            }
            Signal::skillEnd if same => self.drop_affix_reference(index)?,
            Signal::abilityEntitySpawned | Signal::projectileLaunched if same => {
                let current = &mut self.w.affixes[index];
                current.references += 1;
                current.bindings.push(Binding::Entity(event.target));
            }
            Signal::outputBuff => {
                let Some(change) = event.buff() else {
                    return Ok(());
                };
                let Some(output) = self.w.buffs.get(change.instance) else {
                    return Ok(());
                };
                if output.affix == 0 && self.w.casts.same(output.ctx.cast, current.cast) {
                    let current = &mut self.w.affixes[index];
                    current.references += 1;
                    current.bindings.push(Binding::Buff(change.instance));
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn release_binding(&mut self, key: Binding) -> Result {
        // 同一实例可能被重复刷新并登记多次。先摘除引用，防止释放中的嵌套回调重复消费。
        while let Some((index, pos)) = self
            .w
            .affixes
            .iter()
            .enumerate()
            .find_map(|(i, a)| a.bindings.iter().position(|&v| v == key).map(|p| (i, p)))
        {
            self.w.affixes[index].bindings.swap_remove(pos);
            self.drop_affix_reference(index)?;
        }
        Ok(())
    }
    pub fn release_affix_entity(&mut self, id: usize) -> Result {
        self.release_binding(Binding::Entity(id))
    }
    pub fn release_affix_buff(&mut self, id: usize) -> Result {
        self.release_binding(Binding::Buff(id))
    }
}
