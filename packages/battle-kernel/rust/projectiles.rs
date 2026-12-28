use super::*;
use object_store::Object;
use ProjectileCallbackEvent::*;

#[derive(Clone)]
pub struct Flight {
    /// 发射时绑定的操作程序和动作施放。它们可以与本次命中的根施法不同。
    pub action_skill: usize,
    pub action_cast: usize,
    pub pc: usize,
    pub end: f64,
    pub elapsed: f64,
    pub active: bool,
    pub marked: bool,
    pub reset: bool,
    pub did_hit: bool,
    pub collision_or_block: bool,
    pub hit_targets: Option<Vec<usize>>,
    pub only_hit: Option<Vec<usize>>,
    pub schedule: Vec<(f64, usize)>,
    pub next: usize,
    pub targets: Vec<usize>,
    pub inherited: Board,
}

fn valid_frame(frame: f64) -> bool {
    frame >= 0. && frame.fract() == 0. && frame <= 9007199254740991.
}

impl Engine<'_> {
    pub fn launch(&mut self, c: Context, pc: usize, scope: &Scope) -> Result {
        let Op::Launch {
            ref schedule,
            actor,
            faction,
            inherit,
            targets,
            emitters,
            projectile_id,
            ref initial,
            ref assign,
            has_entity_board,
            source_owner,
            sync_time,
            selection,
            ref only_hit,
            recycle,
            ..
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let group = |key| {
            self.group(scope, key)
                .ok_or(Fault::Unsupported("missing projectile context group"))
        };
        // 两个组以及碰撞白名单在首个 launch 回调前冻结，不随同步动作重新选取。
        let selected = if targets == 0 {
            vec![c.current]
        } else {
            group(targets)?.iter().copied().map(Some).collect()
        };
        let count = if emitters == 0 {
            1
        } else {
            group(emitters)?.len()
        };
        let allowed = only_hit
            .as_ref()
            .map(|t| self.targets(c, scope, t))
            .transpose()?;
        let source = if source_owner {
            c.owner
        } else if c.skill != 0 && self.w.objects.get(c.owner).is_some() {
            self.w.objects.source(c.owner)
        } else {
            c.source
        };
        let first_hit = schedule
            .callbacks
            .iter()
            .find(|cb| cb.event == Hit)
            .and_then(|cb| cb.hit_kind);
        let arrival = first_hit == Some(ProjectileHitKind::Arrival);
        let collision_or_block = first_hit == Some(ProjectileHitKind::CollisionOrBlock);
        let action_skill = self.operation_skill(c);
        let action_cast = self.bound_action_cast(c);
        // 干员自动施放的子技能没有自己的放置块。其弹体沿用发射技能的动作来源，
        // 另由 ctx.cast 保留可能继承自上一次施放的快照。
        let origin = match self.w.casts.get(action_cast) {
            Some(cast)
                if c.origin == 0
                    && c.producer == Producer::Action
                    && matches!(cast.binding, casts::CastBinding::Internal) =>
            {
                cast.origin
            }
            _ => c.origin,
        };
        for _ in 0..count {
            // 发射动作总是建立独立的实体层，即使没有配置实体初值。
            let mut board = if has_entity_board {
                Board::defaults(initial, 0)
            } else {
                Board::default()
            };
            for a in assign {
                board.assign(a.key, self.object_assignment(c, &scope.board, a.value)?);
            }
            let inherited = if inherit {
                scope.board.clone()
            } else {
                Board::default()
            };
            for &current in &selected {
                let mut times = Vec::new();
                let mut collision = None;
                let mut block = None;
                for (i, cb) in schedule.callbacks.iter().enumerate() {
                    let mut previous = -1.;
                    for &value in &cb.trigger_frames {
                        let f = self.read(c, &scope.board, value)?;
                        if !valid_frame(f) || f <= previous {
                            return Err(Fault::Unsupported("invalid projectile callback frames"));
                        }
                        times.push((f, i));
                        previous = f;
                    }
                    if cb.hit_kind == Some(ProjectileHitKind::CollisionOrBlock) {
                        collision = Some((cb.trigger_frames.len(), previous));
                    } else if cb.event == Block && block.is_none() {
                        block = Some((cb.trigger_frames.len(), previous));
                    }
                }
                if let Some((n, hit)) = collision {
                    if n != 1 || !block.is_some_and(|(n, t)| n == 1 && t > hit) {
                        return Err(Fault::Unsupported(
                            "collisionOrBlock requires one later block frame",
                        ));
                    }
                }
                // 稳定排序保留同帧回调的声明顺序，动态帧号只在发射时求值。
                times.sort_by(|a, b| a.0.total_cmp(&b.0));
                let end = self.read(c, &scope.board, schedule.end_frame)?;
                if !valid_frame(end)
                    || times.last().is_some_and(|t| t.0 > end)
                    || recycle < 0.
                    || !(recycle as f32).is_finite()
                {
                    return Err(Fault::Unsupported(
                        "invalid projectile end or recycle delay",
                    ));
                }
                let hit_targets = match selection {
                    ProjectileSelection::Party => Some((1..=self.p.actors.len()).collect()),
                    ProjectileSelection::Controlled => {
                        if self.w.main == 0 {
                            return Err(Fault::Unsupported("missing controlled projectile target"));
                        }
                        Some(vec![self.w.main])
                    }
                    ProjectileSelection::Current => Some(vec![current
                        .ok_or(Fault::Unsupported("projectile requires a current target"))?]),
                    ProjectileSelection::Dynamic if arrival => {
                        let target = if targets != 0 {
                            current.unwrap_or(NONE)
                        } else {
                            self.w.main_enemy()
                        };
                        Some(if target != NONE { vec![target] } else { vec![] })
                    }
                    ProjectileSelection::Dynamic => None,
                };
                let id = self.w.objects.allocate_id();
                let inputs = schedule
                    .callbacks
                    .iter()
                    .map(|cb| match cb.event {
                        Launch => id,
                        Reach | Block => self.w.point(),
                        Finish | Hit => NONE,
                    })
                    .collect();
                let shot = Flight {
                    action_skill,
                    action_cast,
                    pc,
                    end,
                    elapsed: 0.,
                    active: true,
                    marked: false,
                    reset: false,
                    did_hit: false,
                    schedule: times,
                    next: 0,
                    targets: inputs,
                    inherited: inherited.clone(),
                    collision_or_block,
                    hit_targets,
                    only_hit: if arrival { None } else { allowed.clone() },
                };
                let ctx = Context {
                    source: actor,
                    owner: id,
                    origin,
                    producer: Producer::AbilityEntity(id),
                    current: None,
                    input: NONE,
                    skill: 0,
                    ..c
                };
                self.w.objects.push(Object {
                    id,
                    ctx,
                    source,
                    faction,
                    board: board.clone(),
                    lifetime: -1.,
                    remaining: (end / 30.) as f32 as f64,
                    shot: Some(Box::new(shot)),
                    ..Object::default()
                });
                if sync_time {
                    self.w.time.inherit_time_scale(id, source)?;
                }
                self.track_child(c, MarkStep::abilityEntity, id, projectile_id, source, 0);
                self.log.record(
                    self.w.frame,
                    Event::Launch {
                        cast: c.cast,
                        id,
                        pc,
                        cause: c.producer,
                        source,
                        owner: c.owner,
                    },
                );
                self.dispatch(
                    source,
                    Signal::projectileLaunched,
                    Payload {
                        source,
                        target: id,
                        cast: c.cast,
                        data: EventData::Projectile { hit: None },
                        ..Payload::default()
                    },
                )?;
                // 回调开始时对象已可通过来源、身份和时间倍率查询。
                self.advance_flight(id, 0.)?;
            }
        }
        Ok(())
    }
    pub fn finish_projectile(&mut self, id: usize) {
        let Some(o) = self.w.objects.get_mut(id) else {
            return;
        };
        let Some(s) = o.shot.as_mut().filter(|s| s.active) else {
            return;
        };
        let Op::Launch { recycle, .. } = self.p.code[s.pc - 1].op else {
            unreachable!()
        };
        s.active = false;
        o.remaining = recycle as f32 as f64;
    }
    fn advance_flight(&mut self, id: usize, delta: f64) -> Result {
        let Some(s) = self
            .w
            .objects
            .get_mut(id)
            .and_then(|o| o.shot.as_mut())
            .filter(|s| s.active)
        else {
            return Ok(());
        };
        let Op::Launch {
            ref children,
            ref schedule,
            ref hit_filter,
            hit,
            ..
        } = self.p.code[s.pc - 1].op
        else {
            unreachable!()
        };
        s.elapsed += delta * 30.;
        loop {
            let Some(s) = self
                .w
                .objects
                .get_mut(id)
                .and_then(|o| o.shot.as_mut())
                .filter(|s| s.active)
            else {
                return Ok(());
            };
            let Some(&(_, i)) = s.schedule.get(s.next).filter(|t| t.0 <= s.elapsed) else {
                if s.elapsed >= s.end {
                    self.finish_projectile(id);
                }
                return Ok(());
            };
            // 回调可同步发射或结束自身，先推进游标，再释放对实例的借用。
            s.next += 1;
            let event = schedule.callbacks[i].event;
            if event == Block && s.collision_or_block && s.did_hit {
                continue;
            }
            if event != Hit {
                let input = s.targets[i];
                self.invoke_callback(id, i, children[i], input)?;
                continue;
            }
            if !hit {
                return Err(Fault::Unsupported("projectile hit has no target binding"));
            }
            let fixed = s.hit_targets.clone();
            let allowed = s.only_hit.clone();
            let arrival = schedule.callbacks[i].hit_kind == Some(ProjectileHitKind::Arrival);
            let selected = fixed.unwrap_or_else(|| {
                let target = self.w.main_enemy();
                if target == NONE {
                    vec![]
                } else {
                    vec![target]
                }
            });
            for input in selected {
                if !is_point(input) && !self.w.can_hit_entity(input) {
                    continue;
                }
                if allowed
                    .as_ref()
                    .is_some_and(|ids| is_point(input) || !ids.contains(&input))
                {
                    continue;
                }
                if !arrival
                    && hit_filter.as_ref().is_some_and(|q| {
                        is_point(input) || !self.tag_query(self.w.objects.buff_source(input), q)
                    })
                {
                    continue;
                }
                let Some(state) = self.w.objects.get_mut(id).and_then(|o| o.shot.as_mut()) else {
                    return Ok(());
                };
                state.did_hit = true;
                state.targets[i] = input;
                self.invoke_callback(id, i, children[i], input)?;
            }
        }
    }
    fn tick_shot(&mut self, id: usize, dt: f64) -> Result {
        let Some(o) = self.w.objects.get_mut(id) else {
            return Ok(());
        };
        let Some(s) = o.shot.as_mut().filter(|s| !s.reset) else {
            return Ok(());
        };
        let delta = dt as f32;
        if !delta.is_finite() || dt < 0. {
            return Err(Fault::Unsupported("invalid projectile tick delta"));
        }
        if s.marked {
            for i in 0..s.targets.len() {
                self.interrupt_host(id, Some(i), 0, false)?;
            }
            // 回池不等于释放实例。仍被 Buff 持有的黑板保留，但停止单独计时。
            if let Some(o) = self.w.objects.get_mut(id) {
                o.shot.as_mut().unwrap().reset = true;
            }
            self.release_affix_entity(id)?;
            if let Some(o) = self.w.objects.get_mut(id) {
                o.children.clear();
                o.source = id;
            }
            if self.w.buffs.owned_by(id).next().is_none() {
                self.w.objects.remove(id);
            }
            self.release_semantic_owner(id);
            self.w.time.release_time_scale(id);
            return Ok(());
        }
        if !s.active {
            o.remaining = (o.remaining as f32 - delta).max(0.) as f64;
            s.marked = o.remaining == 0.;
            return Ok(());
        }
        self.advance_flight(id, delta as f64)
    }
    pub fn move_shots(&mut self, batch: &mut object_store::ObjectBatch) -> Result {
        for &id in batch.select(&self.w.objects, |o| o.shot.is_some() && o.active()) {
            self.tick_shot(id, self.w.time.delta(id))?;
        }
        Ok(())
    }
    pub fn shot_actions(&mut self, batch: &mut object_store::ObjectBatch, limit: usize) -> Result {
        for &id in batch.select(&self.w.objects, |o| {
            o.id <= limit && o.shot.is_some() && o.active()
        }) {
            self.tick_buffs(id)?;
            self.update_object_skills(id, self.w.time.delta(id))?;
            self.recycle(id)?;
        }
        Ok(())
    }
}
