//! 已登记的子技能保留施法身份、局部初值及冷却。时间轴由公共技能执行器管理。
use super::*;

#[derive(Clone)]
pub struct Host {
    pub skill: usize,
    callback: Option<usize>,
    inherited: usize,
    initial: Board,
    inputs: Vec<usize>,
    cast: usize,
    producer: CastOrigin,
    began: i32,
    remaining: f64,
    reserved: bool,
}

impl Engine<'_> {
    /// 子技能的动作来源在注册时绑定，后续请求继承的施法只改变本次执行上下文。
    pub fn bound_action_cast(&self, c: Context) -> usize {
        if c.producer.ability_entity().is_none() || c.skill == 0 {
            return c.cast;
        }
        if let Some(shot) = self
            .w
            .objects
            .get(c.owner)
            .and_then(|entity| entity.shot.as_deref())
        {
            return shot.action_cast;
        }
        self.w
            .objects
            .get(c.owner)
            .and_then(|entity| {
                entity
                    .children
                    .iter()
                    .find(|host| host.skill == c.skill && host.callback.is_none())
            })
            .map_or(c.cast, |host| host.inherited)
    }

    pub fn child_program(&self, owner: usize, key: usize) -> Result<usize> {
        let entity = self
            .w
            .objects
            .get(owner)
            .filter(|o| o.def > 0)
            .ok_or(Fault::Unsupported(
                "child skill requires a logical ability entity",
            ))?;
        self.p.summons[entity.def - 1]
            .children
            .iter()
            .copied()
            .find(|&i| self.p.skills[i - 1].id == key)
            .ok_or(Fault::Unsupported("unknown ability entity child skill"))
    }
    fn register_child(
        &mut self,
        owner: usize,
        skill: usize,
        callback: Option<usize>,
        inherited: usize,
    ) -> Result<usize> {
        let entity = self
            .w
            .objects
            .get_mut(owner)
            .ok_or(Fault::Unsupported("child skill owner released"))?;
        if let Some(i) = entity
            .children
            .iter()
            .position(|h| h.skill == skill && h.callback == callback)
        {
            return Ok(i);
        }
        let index = entity.children.len();
        // 普通实体在登记时覆盖该子技能初值。投射物只复制发射动作的直接层，
        // 各回调仍读写同一枚投射物自己的实体黑板。
        let initial = match &entity.shot {
            Some(shot) => shot.inherited.clone(),
            None => entity.board.child_inputs(&self.p.entity_keys),
        };
        entity.children.push(Host {
            skill,
            callback,
            inherited,
            initial,
            inputs: vec![],
            cast: 0,
            producer: CastOrigin::default(),
            began: i32::MIN,
            remaining: 0.,
            reserved: false,
        });
        Ok(index)
    }
    pub fn start_named_child(&mut self, c: Context, key: usize) -> Result {
        let owner = c
            .current
            .ok_or(Fault::Unsupported("child skill requires a current target"))?;
        let skill = self.child_program(owner, key)?;
        self.start_child(owner, skill, c.cast)
    }
    pub fn start_child(&mut self, owner: usize, skill: usize, inherited: usize) -> Result {
        let entity = self
            .w
            .objects
            .get(owner)
            .ok_or(Fault::Unsupported("missing child skill host"))?;
        self.log.record(
            self.w.frame,
            Event::Child {
                owner,
                source: entity.ctx.source,
                definition: entity.def,
                skill,
            },
        );
        let mut inputs = entity.targets.clone();
        if !entity.multi {
            inputs.truncate(1)
        }
        let index = self.register_child(owner, skill, None, inherited)?;
        self.cast_child(owner, index, inputs, None)
    }
    pub fn invoke_callback(
        &mut self,
        owner: usize,
        index: usize,
        skill: usize,
        input: usize,
    ) -> Result {
        let inherited = self
            .w
            .objects
            .get(owner)
            .ok_or(Fault::Unsupported("missing projectile"))?
            .ctx
            .cast;
        let host = self.register_child(owner, skill, Some(index), inherited)?;
        self.cast_child(
            owner,
            host,
            if input != NONE { vec![input] } else { vec![] },
            None,
        )
    }
    pub fn request_entity_skill(&mut self, owner: usize, request: DeferredCast) -> Result {
        self.register_child(owner, request.skill, None, 0)?;
        self.w.objects.get_mut(owner).unwrap().pending_skill = Some(request);
        Ok(())
    }
    fn cast_child(
        &mut self,
        owner: usize,
        index: usize,
        inputs: Vec<usize>,
        deferred: Option<DeferredCast>,
    ) -> Result {
        let Some(entity) = self
            .w
            .objects
            .get(owner)
            .filter(|o| o.active() && !o.finishing)
        else {
            return Ok(());
        };
        let actor = entity.ctx.source;
        let host = &entity.children[index];
        let skill = host.skill;
        let callback = host.callback;
        let inherited = deferred.map_or(host.inherited, |r| r.inherited);
        let origin = if callback.is_some() {
            entity.ctx.origin
        } else {
            0
        };
        if callback.is_some() {
            // 投射物每个回调独立消费一次中断，随后再检查技能冷却。
            self.interrupt_host(owner, callback, 0, false)?;
        }
        let Some(host) = self
            .w
            .objects
            .get(owner)
            .and_then(|o| o.children.get(index))
        else {
            return Ok(());
        };
        if deferred.is_none() && (host.cast != 0 || host.remaining > EPS) {
            return Ok(());
        }
        if deferred.is_some_and(|r| r.require_castable && host.cast != 0) {
            return Ok(());
        }
        let cast = if inherited != 0 {
            inherited
        } else {
            self.allocate_cast(actor, skill)
        };
        let ctx = Context {
            cast,
            owner,
            source: actor,
            origin,
            skill,
            producer: Producer::AbilityEntity(owner),
            current: callback.is_none().then_some(owner),
            input: inputs.first().copied().unwrap_or(NONE),
        };
        if callback.is_none() {
            self.interrupt(owner, cast, false)?;
        }
        if !self.w.objects.get(owner).is_some_and(|o| o.active()) {
            return Ok(());
        }
        self.with_processing_cast(Some(ctx), |engine| {
            engine.skill_signal(ctx, Signal::beforeCastSkill)
        })?;
        let frame = self.w.frame;
        let Some(host) = self
            .w
            .objects
            .get_mut(owner)
            .and_then(|o| o.children.get_mut(index))
        else {
            return Ok(());
        };
        host.inputs = inputs;
        host.began = frame;
        host.cast = cast;
        host.producer = deferred.map_or(CastOrigin::default(), |r| r.source);
        let board = host.initial.clone();
        let def = &self.p.skills[skill - 1];
        if def.object_cooldown > 0. {
            host.reserved = host.remaining <= EPS;
            if host.reserved {
                host.remaining = def.object_cooldown;
                self.log.record(
                    frame,
                    Event::ObjectCooldown {
                        owner,
                        skill,
                        phase: 1,
                        remaining: host.remaining,
                    },
                );
            } else if ((def.object_cooldown - host.remaining) / 30.) as f32
                >= def.cost_frame as f32 / 30.
            {
                self.log.record(
                    frame,
                    Event::ObjectCooldown {
                        owner,
                        skill,
                        phase: 2,
                        remaining: host.remaining,
                    },
                );
            }
        }
        self.begin_prepared(
            ctx,
            Some(&board),
            None,
            callback,
            deferred.is_some_and(|r| r.skip_cost),
            false,
        )
    }
    pub fn object_cast_producer(&self, c: Context, callback: Option<usize>) -> CastOrigin {
        self.w
            .objects
            .get(c.owner)
            .and_then(|o| {
                o.children
                    .iter()
                    .find(|h| h.callback == callback && h.skill == c.skill && h.cast == c.cast)
            })
            .map_or(CastOrigin::default(), |h| h.producer)
    }
    pub fn object_inputs(&self, c: Context, callback: Option<usize>) -> Vec<usize> {
        self.w
            .objects
            .get(c.owner)
            .and_then(|o| {
                o.children
                    .iter()
                    .find(|h| h.callback == callback && h.skill == c.skill)
            })
            .map_or_else(Vec::new, |h| h.inputs.clone())
    }
    pub fn object_delta(&self, owner: usize) -> f64 {
        self.w.objects.get(owner).map_or(0., |o| o.tick_delta)
    }
    pub fn object_casting(&self, run: &Cast) -> bool {
        let c = run.ctx;
        c.owner <= self.p.actors.len()
            || self.w.objects.get(c.owner).is_some_and(|o| {
                o.active()
                    && o.children.iter().any(|h| {
                        h.callback == run.callback && h.skill == c.skill && h.cast == c.cast
                    })
            })
    }
    pub fn end_object_cast(&mut self, run: &Cast, _interrupted: bool) -> Result {
        let c = run.ctx;
        let Some(host) = self.w.objects.get_mut(c.owner).and_then(|o| {
            o.children
                .iter_mut()
                .find(|h| h.skill == c.skill && h.callback == run.callback && h.cast == c.cast)
        }) else {
            return Ok(());
        };
        host.cast = 0;
        let k = &self.p.skills[c.skill - 1];
        let reserved = std::mem::take(&mut host.reserved);
        if reserved && k.object_cooldown - host.remaining < k.cost_frame - EPS {
            host.remaining = 0.;
            self.log.record(
                self.w.frame,
                Event::ObjectCooldown {
                    owner: c.owner,
                    skill: c.skill,
                    phase: 3,
                    remaining: 0.,
                },
            );
        }
        Ok(())
    }
    fn tick_registered_skill(&mut self, owner: usize, index: usize, dt: f64) -> Result {
        let frame = self.w.frame;
        let Some(host) = self
            .w
            .objects
            .get_mut(owner)
            .and_then(|o| o.children.get_mut(index))
        else {
            return Ok(());
        };
        let casting = host.cast != 0;
        let callback = host.callback;
        if host.remaining > EPS && frame != host.began {
            host.remaining -= dt * 30.;
            if host.remaining <= 0. {
                host.remaining = 0.;
                self.log.record(
                    frame,
                    Event::ObjectCooldown {
                        owner,
                        skill: host.skill,
                        phase: 0,
                        remaining: 0.,
                    },
                );
            }
        }
        if casting {
            self.advance_host(owner, callback)?;
        }
        Ok(())
    }
    pub fn update_object_skills(&mut self, owner: usize, dt: f64) -> Result {
        let Some(entity) = self.w.objects.get_mut(owner) else {
            return Ok(());
        };
        entity.tick_delta = dt;
        if let Some(flight) = &entity.shot {
            for i in 0..flight.targets.len() {
                let index = self
                    .w
                    .objects
                    .get(owner)
                    .and_then(|o| o.children.iter().position(|h| h.callback == Some(i)));
                if let Some(index) = index {
                    self.tick_registered_skill(owner, index, dt)?;
                }
            }
            return Ok(());
        }
        let mut index = 0;
        while self
            .w
            .objects
            .get(owner)
            .is_some_and(|o| index < o.children.len())
        {
            self.tick_registered_skill(owner, index, dt)?;
            index += 1;
        }
        if let Some(request) = self
            .w
            .objects
            .get_mut(owner)
            .and_then(|o| o.pending_skill.take())
        {
            let index = self
                .w
                .objects
                .get(owner)
                .unwrap()
                .children
                .iter()
                .position(|h| h.skill == request.skill)
                .ok_or(Fault::Unsupported("unregistered deferred child skill"))?;
            let inputs = if request.input == NONE {
                vec![]
            } else {
                vec![request.input]
            };
            self.cast_child(owner, index, inputs, Some(request))?;
        }
        Ok(())
    }
}
