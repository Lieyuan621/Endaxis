use super::*;

/// 回调能新建和销毁对象。每个阶段开始时固定成员和顺序，只在本轮推进内复用分配。
#[derive(Default)]
pub(super) struct ObjectBatch(Vec<usize>);

impl ObjectBatch {
    pub fn select(&mut self, world: &World, include: impl Fn(&Object) -> bool) -> &[usize] {
        self.0.clear();
        self.0
            .extend(world.objects.iter().filter(|o| include(o)).map(|o| o.id));
        &self.0
    }
}

#[derive(Clone)]
pub struct Soul {
    pub body: usize,
    pub damage_ratio: f64,
    pub poise_ratio: f64,
    pub use_main_body_poise: bool,
    pub direct_buff: bool,
    pub individual_exclude: bool,
    pub individual_hit: bool,
    pub normal_only: bool,
    pub block_angle: f64,
    pub attributes: attributes::InheritedAttributes,
}

impl Object {
    // 飞行结束后，已发出的引用继续有效。重置才会从来源的子对象集合脱链。
    pub fn active(&self) -> bool {
        self.shot.as_ref().is_none_or(|s| !s.reset)
    }
}
impl World {
    pub fn same_cast(&self, a: usize, b: usize) -> bool {
        if a == 0 || b == 0 {
            return false;
        }
        let left = self.casts[a - 1].identity;
        left != 0 && left == self.casts[b - 1].identity
    }
    pub fn object_mut(&mut self, id: usize) -> Option<&mut Object> {
        self.objects.iter_mut().find(|o| o.id == id)
    }
    pub fn object_source(&self, id: usize) -> usize {
        self.object(id)
            .filter(|o| o.active())
            .map_or(id, |o| o.source)
    }
    pub fn soul(&self, id: usize) -> Option<&Soul> {
        if self.soul_parts.is_empty() {
            return None;
        }
        self.object(id)?.soul.as_ref()
    }
    pub fn main_body(&self, id: usize) -> usize {
        self.soul(id).map_or(id, |s| s.body)
    }
    pub fn channel_target(&self, id: usize) -> usize {
        self.soul(id)
            .filter(|s| !s.individual_hit)
            .map_or(id, |s| s.body)
    }
    pub fn exclusion_target(&self, id: usize) -> usize {
        self.soul(id)
            .filter(|s| !s.direct_buff && !s.individual_exclude)
            .map_or(id, |s| s.body)
    }
    pub fn buff_source(&self, id: usize) -> usize {
        self.soul(id)
            .filter(|s| !s.direct_buff)
            .map_or(id, |s| s.body)
    }
    pub fn buff_transfers(&self, c: Context) -> &[PartTransfer] {
        let Producer::Buff(id) = c.producer else {
            return &[];
        };
        self.buffs
            .owned_by(c.owner)
            .find(|b| b.id == id)
            .map_or(&[], |b| b.transfers.as_slice())
    }
    // 当前事件覆盖同一主体的来源。延迟执行时需要回到 Buff 施加时保存的部位。
    pub fn action_transfer(&self, c: Context, event: Payload) -> Option<PartTransfer> {
        event
            .transfer
            .or_else(|| self.buff_transfers(c).last().copied())
    }
    pub fn transferred_source(&self, c: Context, event: Payload, body: usize) -> usize {
        if self.owner_soul(body) == NONE {
            return body;
        }
        // 当前事件优先。已有 Buff 保存的是施加时的部位，不能用新召唤的灵体代替。
        if let Some(t) = event.transfer.filter(|t| t.body == body) {
            return t.part;
        }
        self.buff_transfers(c)
            .iter()
            .find(|v| v.body == body)
            .map_or(body, |t| t.part)
    }
    pub fn owner_soul(&self, id: usize) -> usize {
        let body = self.main_body(id);
        self.soul_parts
            .iter()
            .find(|p| p.0 == body)
            .map_or(NONE, |p| p.1)
    }
    // 零空间模型中主体与部位同点。非独立部位只能有一个与主体互斥的候选。
    pub fn filter_hit_boxes(&self, targets: &mut Vec<usize>, input: usize, normal: bool) {
        let mut groups: Vec<(usize, Vec<usize>)> = Vec::new();
        for &target in targets.iter() {
            let Some(s) = self.soul(target).filter(|s| !s.individual_hit) else {
                continue;
            };
            if let Some((_, parts)) = groups.iter_mut().find(|p| p.0 == s.body) {
                parts.push(target);
            } else {
                groups.push((s.body, vec![target]));
            }
        }
        for (body, parts) in groups {
            let mut blocking = parts.iter().copied().filter(|&id| {
                self.soul(id)
                    .is_some_and(|s| s.block_angle >= 0. && (!s.normal_only || normal))
            });
            let first = blocking.next();
            let selected = if parts.contains(&input)
                && self
                    .soul(input)
                    .is_some_and(|s| s.block_angle >= 0. && (!s.normal_only || normal))
            {
                input
            } else if targets.contains(&body) {
                body
            } else if blocking.next().is_none() {
                first.unwrap_or(parts[0])
            } else {
                parts[0]
            };
            targets.retain(|&id| id == selected || (id != body && !parts.contains(&id)));
        }
    }
}

impl Engine<'_> {
    pub fn object_assignment(&self, c: Context, scope: &Board, v: Value) -> Result<Cell> {
        if let Value::Variable {
            key, negate: false, ..
        } = v
        {
            if let Some(cell) = self.lookup(c, scope, key) {
                return Ok(cell);
            }
        }
        Ok(Cell {
            number: self.read(c, scope, v)?,
            ..Cell::default()
        })
    }
    pub fn pickup_open(&mut self, c: Context, group: usize, active: bool) -> Result {
        if group != 0 && c.owner != NONE {
            self.log.record(
                self.w.frame,
                Event::Pickup {
                    source: c.source,
                    owner: c.owner,
                    group,
                    phase: active as u8,
                    visitor: 0,
                },
            );
        }
        Ok(())
    }
    pub fn pickup_targets(
        &mut self,
        c: Context,
        group: usize,
        opening: bool,
    ) -> Result<Vec<usize>> {
        if group == 0
            || c.owner == NONE
            || self.w.main == 0
            || (self.p.automatic_pickup && !opening)
        {
            return Ok(vec![]);
        }
        if !self.p.automatic_pickup {
            // 光环可能在外部事件阶段前后查询。一次性加载本帧所有标记，消费时只移除首个匹配项。
            let frame = self.w.frame;
            if self.w.pickup_frame != Some(frame) {
                self.w.pickup_frame = Some(frame);
                let first = self.timeline.pickups.partition_point(|p| p.frame < frame);
                self.w.pending_pickups.clear();
                self.w.pending_pickups.extend(
                    self.timeline.pickups[first..]
                        .iter()
                        .take_while(|p| p.frame == frame)
                        .map(|p| (p.actor, p.group)),
                );
            }
            let Some(i) = self
                .w
                .pending_pickups
                .iter()
                .position(|x| *x == (c.source, group))
            else {
                return Ok(vec![]);
            };
            self.w.pending_pickups.remove(i);
        }
        self.log.record(
            self.w.frame,
            Event::Pickup {
                source: c.source,
                owner: c.owner,
                group,
                phase: 2,
                visitor: self.w.main,
            },
        );
        Ok(vec![self.w.main])
    }
    pub fn find_children(&mut self, c: Context, pc: usize, s: &mut Scope) -> Result<bool> {
        let Op::FindChildren {
            ref owner,
            same,
            empty,
            ref filters,
            ref order,
            max,
            key,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let Some(actor) = self
            .targets(c, s, owner)?
            .into_iter()
            .find(|&id| !is_point(id))
        else {
            return Ok(false);
        };
        if same && c.cast == 0 {
            return Err(Fault::Unsupported("same-cast query requires a cast"));
        }
        let mut selected = self
            .w
            .objects
            .iter()
            .filter(|o| {
                !empty
                    && o.def != 0
                    && o.source == actor
                    && (!same || self.w.same_cast(o.ctx.cast, c.cast))
                    && filters
                        .iter()
                        .all(|q| self.tag_query(self.w.buff_source(o.id), q))
            })
            .map(|o| o.id)
            .collect::<Vec<_>>();
        if let Some(order) = order {
            if order.count != selected.len() {
                selected.clear();
            } else if !selected.is_empty() {
                let mut slots = vec![NONE; selected.len()];
                let valid = selected.iter().copied().all(|id| {
                    let Some(cell) = self.w.number(id, order.index) else {
                        return false;
                    };
                    let n = cell.number;
                    if n < 0.
                        || n.fract() != 0.
                        || n >= slots.len() as f64
                        || slots[n as usize] != NONE
                    {
                        return false;
                    }
                    slots[n as usize] = id;
                    true
                });
                // 槽位不唯一时按原注册顺序保留。逆序仍从槽位零开始。
                if valid {
                    if !order.ascending {
                        slots[1..].reverse();
                    }
                    selected = slots;
                }
            }
        }
        if let Some(n) = max {
            selected.truncate(n)
        }
        self.set_group(s, key, selected);
        Ok(true)
    }

    pub fn spawn(&mut self, c: Context, pc: usize, scope: &mut Scope) -> Result {
        let Op::Spawn {
            definition,
            child,
            key,
            inherit,
            ref assign,
            ref text,
            ref at,
            ref source,
            current_source,
            current_target,
            actor_target,
            ref target,
            ref duration,
            inherit_cast,
            multi,
            source_death,
            target_death,
            finish,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let def = &self.p.summons[definition - 1];
        let origins = self.targets(c, scope, at)?;
        let mut args = if inherit {
            scope.board.clone()
        } else {
            Board::default()
        };
        for pair in assign {
            args.assign(
                pair.key,
                self.object_assignment(c, &scope.board, pair.value)?,
            );
        }
        args.apply_text(text);
        let base = args.read(def.ttl)?;
        let limit = args.read(def.max)?;
        let override_life = duration
            .first()
            .map(|&v| self.read(c, &scope.board, v))
            .transpose()?;
        let life = if def.infinite {
            -1.
        } else {
            override_life.unwrap_or(base).max(0.)
        };
        let actor = def.actor;
        let fallback = if current_source {
            self.w
                .object(c.owner)
                .or_else(|| c.current.and_then(|id| self.w.object(id)))
                .map(|o| o.id)
                .ok_or(Fault::Unsupported("missing current source entity"))?
        } else {
            actor
        };
        if current_target && c.current.is_none() {
            return Err(Fault::Unsupported("missing current spawn target"));
        }
        let skill = if child == 0 {
            def.default_child
        } else {
            // 原生 TryCastSkill 允许请求不存在的出生技能，此时仅生成实体。
            def.children
                .iter()
                .copied()
                .find(|&i| self.p.skills[i - 1].id == child)
                .unwrap_or(0)
        };
        let mut spawned = Vec::with_capacity(origins.len());
        for _ in origins {
            let direct = if let Some(query) = source {
                self.targets(c, scope, query)?
                    .into_iter()
                    .find(|&id| !is_point(id))
                    .ok_or(Fault::Unsupported("missing spawn source ability system"))?
            } else {
                fallback
            };
            let targets = if current_target {
                vec![c.current.unwrap()]
            } else if actor_target {
                vec![actor]
            } else {
                self.targets(c, scope, target)?
            };
            let input = targets.first().copied().unwrap_or(NONE);
            let body = self.w.main_body(input);
            let mut vitals = None;
            if let Some(part) = &def.soul {
                if enemy_index(body).is_none()
                    || !part.initial_damage.is_finite()
                    || !part.initial_poise.is_finite()
                {
                    return Err(Fault::Unsupported(
                        "Soul requires a valid enemy body and ratios",
                    ));
                }
                let maximum = self
                    .w
                    .vitals(body)
                    .ok_or(Fault::Unsupported("Soul body has no vitals"))?
                    .max_health;
                vitals = Some(Vitals {
                    max_health: maximum,
                    ..Vitals::default()
                });
            }
            if (!def.infinite && (base < 0. || !base.is_finite() || !life.is_finite()))
                || !(0. ..300.).contains(&def.release)
            {
                return Err(Fault::Unsupported("invalid summon duration or death delay"));
            }
            if def.limited_count {
                if limit <= 0. || limit.fract() != 0. {
                    return Err(Fault::Unsupported("invalid summon limit"));
                }
                let group: Vec<_> = self
                    .w
                    .objects
                    .iter()
                    .filter(|o| !o.finishing && o.def > 0 && self.p.summons[o.def - 1].id == def.id)
                    .map(|o| o.id)
                    .collect();
                for &oldest in group
                    .iter()
                    .take((group.len() + 1).saturating_sub(limit as usize))
                {
                    self.dispose(oldest, Reason::stackingLimit)?;
                }
            }
            let mut board = Board::defaults(&def.board, 0);
            board.apply_text(&def.text);
            board.extend(&args);
            self.w.next_object += 1;
            let id = self.w.next_object;
            let ctx = Context {
                owner: id,
                source: actor,
                current: Some(id),
                skill,
                input,
                cast: if inherit_cast { c.cast } else { 0 },
                producer: Producer::AbilityEntity(id),
                origin: 0,
            };
            let soul = def.soul.as_ref().map(|s| Soul {
                body,
                damage_ratio: s.initial_damage,
                poise_ratio: s.initial_poise,
                use_main_body_poise: s.main_poise,
                direct_buff: s.direct_buff,
                individual_hit: s.individual_hit,
                individual_exclude: s.individual_exclude,
                normal_only: s.normal_only,
                block_angle: s.block_angle,
                attributes: attributes::InheritedAttributes::default(),
            });
            if soul.is_some() {
                self.w.soul_parts.retain(|p| p.0 != body);
                self.w.soul_parts.push((body, id));
            }
            self.w.objects.push(Object {
                id,
                def: definition,
                ctx,
                source: direct,
                board,
                lifetime: life,
                remaining: life,
                faction: def.faction,
                targets,
                multi,
                die_with_source: source_death,
                death_target: (target_death && input != NONE).then_some(input),
                soul,
                vitals,
                ..Object::default()
            });
            self.track_child(c, MarkStep::abilityEntity, id, def.id, actor, 0);
            self.log.record(
                self.w.frame,
                Event::Spawn {
                    id,
                    actor,
                    cast: ctx.cast,
                    cause: c.producer,
                    definition,
                    skill,
                    life,
                    source: direct,
                    action_cast: c.cast,
                    origin: c.origin,
                    owner: c.owner,
                },
            );
            self.dispatch(
                actor,
                Signal::abilityEntitySpawned,
                Payload {
                    source: actor,
                    target: id,
                    cast: ctx.cast,
                    ..Payload::default()
                },
            )?;
            if self.w.object(id).is_some() {
                if def.soul.is_some() {
                    // 生成回调可以改主体属性。回调完成后、实体被动安装前才固定继承值。
                    let inherited = self.inherit_attributes(body);
                    self.w
                        .object_mut(id)
                        .unwrap()
                        .soul
                        .as_mut()
                        .unwrap()
                        .attributes = inherited;
                }
                self.initialize(ctx, &def.initializers, definition)?;
            }
            if self.w.object(id).is_some() {
                if let Some(part) = &def.soul {
                    self.initialize_soul(id, part)?;
                }
                if skill != 0 {
                    self.start_child(id, skill, ctx.cast)?;
                }
            }
            if finish {
                scope.own_entity(id);
            }
            if key != 0 {
                spawned.push(id);
            }
        }
        if key != 0 {
            self.set_group(scope, key, spawned);
        }
        Ok(())
    }
    fn initialize_soul(&mut self, id: usize, def: &SoulDefinition) -> Result {
        let maximum = self.attribute(id, self.p.max_hp_key, false);
        let o = self.w.object_mut(id).unwrap();
        let part = o.soul.as_mut().unwrap();
        let vitals = o.vitals.as_mut().unwrap();
        let hp = o.board.lookup(def.hp_key).map_or(0., |c| c.number);
        if hp > 0. {
            part.attributes.max_health = Some(hp);
            vitals.max_health = hp;
        } else if maximum > 0. {
            vitals.max_health = maximum;
        }
        vitals.health = vitals.max_health;
        part.damage_ratio = o.board.read(def.damage)?;
        part.poise_ratio = o.board.read(def.poise)?;
        if !part.damage_ratio.is_finite() || !part.poise_ratio.is_finite() {
            return Err(Fault::Unsupported("invalid Soul transfer ratio"));
        }
        Ok(())
    }

    pub fn finish_owner(&mut self, id: usize) -> Result {
        if self.w.object(id).is_some_and(|o| o.shot.is_some()) {
            self.finish_projectile(id);
        } else if self.w.object(id).is_some() {
            self.kill_object(id, Reason::explicit)?;
        } else if matches!(id, GOD | BATTLE)
            || id <= self.p.actors.len()
            || enemy_index(id).is_some()
            || is_point(id)
            || id == NONE
        {
            return Err(Fault::Unsupported("FinishOwner requires an ability entity"));
        }
        Ok(())
    }
    pub fn kill_object(&mut self, id: usize, reason: usize) -> Result {
        let Some(o) = self
            .w
            .object_mut(id)
            .filter(|o| o.def != 0 && o.ending.is_none())
        else {
            return Ok(());
        };
        o.ending = Some(0.);
        o.release_reason = reason;
        if let Some(soul) = &o.soul {
            let body = soul.body;
            self.dispatch(
                body,
                Signal::soulDisabled,
                Payload {
                    source: body,
                    target: id,
                    ..Payload::default()
                },
            )?;
        }
        self.notify_object_death(id)
    }
    pub fn notify_object_death(&mut self, source: usize) -> Result {
        let children: Vec<_> = self
            .w
            .objects
            .iter()
            .filter(|o| o.def != 0 && o.ending.is_none())
            .filter_map(|o| {
                let reason = if o.soul.as_ref().is_some_and(|p| p.body == source) {
                    Reason::soulMainBodyDied
                } else if o.die_with_source && o.source == source {
                    Reason::sourceDied
                } else if o.death_target == Some(source) {
                    Reason::targetDied
                } else {
                    return None;
                };
                Some((o.id, reason))
            })
            .collect();
        for (id, reason) in children {
            self.kill_object(id, reason)?;
        }
        Ok(())
    }
    pub fn advance_objects(&mut self, batch: &mut ObjectBatch) -> Result {
        for &id in batch.select(self.w, |o| o.def != 0) {
            let dt = self.delta(id);
            let Some(o) = self.w.object_mut(id) else {
                continue;
            };
            if let Some(elapsed) = &mut o.ending {
                *elapsed += dt;
                if *elapsed >= self.p.summons[o.def - 1].release - EPS {
                    let reason = o.release_reason;
                    self.dispose(id, reason)?;
                }
                continue;
            }
            o.tick_delta = dt;
            o.elapsed += dt;
            self.sweep_markers(id);
            let Some(o) = self.w.object_mut(id) else {
                continue;
            };
            if o.remaining >= 0. {
                o.remaining = (o.remaining - dt).max(0.);
                if o.remaining == 0. {
                    self.dispose(id, Reason::durationExpired)?;
                    continue;
                }
            }
            self.tick_buffs(id)?;
            if self.w.object(id).is_none_or(|o| o.ending.is_some()) {
                continue;
            }
            self.update_object_skills(id, dt)?;
            if self.w.object(id).is_some_and(|o| o.ending.is_none()) {
                self.recycle(id)?
            }
        }
        Ok(())
    }
    pub fn dispose(&mut self, id: usize, reason: usize) -> Result {
        let Some(obj) = self.w.object_mut(id).filter(|o| o.def != 0 && !o.finishing) else {
            return Ok(());
        };
        obj.finishing = true;
        let actor = obj.ctx.source;
        let cast = obj.ctx.cast;
        let def = obj.def;
        let body = obj.soul.as_ref().map(|s| s.body);
        self.interrupt(id, 0, false)?;
        let children = std::mem::take(&mut self.w.object_mut(id).unwrap().child_buffs);
        for child in children {
            self.finish(child, Reason::other)?;
        }
        self.finish_markers(id);
        if let Some(body) = body {
            self.w.soul_parts.retain(|p| p.0 != body || p.1 != id);
        }
        let finish_reason = match reason {
            Reason::durationExpired => Reason::lifetime,
            Reason::stackingLimit => Reason::stackEvicted,
            Reason::sourceDied | Reason::targetDied | Reason::soulMainBodyDied => reason,
            _ => Reason::other,
        };
        let payload = Payload {
            source: id,
            target: id,
            cast,
            data: EventData::EntityFinished {
                reason: finish_reason,
            },
            ..Payload::default()
        };
        self.dispatch(id, Signal::abilityEntitySelfFinished, payload)?;
        self.dispatch(actor, Signal::abilityEntityFinished, payload)?;
        if matches!(reason, Reason::durationExpired | Reason::explicit) {
            self.dispatch(
                id,
                Signal::ownerHpZero,
                Payload {
                    source: id,
                    target: id,
                    ..Payload::default()
                },
            )?;
        }
        self.release_buffs(id)?;
        self.release_semantic_owner(id);
        self.w.objects.retain(|o| o.id != id);
        self.ignore_global(id, false);
        self.log.record(
            self.w.frame,
            Event::Dispose {
                id,
                actor,
                definition: def,
                reason,
            },
        );
        // reset 回调在实体移出登记表并记录结束后才释放关联的 SkillAffix 引用。
        self.release_affix_entity(id)
    }
}
