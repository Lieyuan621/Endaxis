//! 选择器只保存静态条件，每次调用从当前战斗取得有序目标快照。
//! 部位的身份在明确要求归一化时才转换，命名组允许重复目标。
use super::*;

fn hostile(source: usize, other: usize) -> bool {
    match source {
        Faction::good => matches!(other, Faction::bad | Faction::neutral),
        Faction::bad => matches!(other, Faction::good | Faction::neutral),
        Faction::neutral => matches!(other, Faction::good | Faction::bad),
        _ => other == Faction::invalid,
    }
}

pub type Groups = Vec<(usize, Vec<usize>)>;

impl SequenceOwner {
    // 响应共享宿主的命名组，Trigger 只属于当前调用。
    fn is_response(self) -> bool {
        matches!(self, Self::BuffResponse(_) | Self::PassiveResponse(_))
    }
}

pub fn set(groups: &mut Groups, key: usize, values: Vec<usize>) {
    if let Some(pair) = groups.iter_mut().find(|p| p.0 == key) {
        pair.1 = values;
    } else {
        groups.push((key, values));
    }
}

impl Engine<'_> {
    fn groups<'s>(&'s self, s: &'s Scope) -> &'s Groups {
        match s.sequence_owner {
            SequenceOwner::Local => None,
            SequenceOwner::Buff(id) | SequenceOwner::BuffResponse(id) => {
                self.w.buffs.iter().find(|v| v.id == id).map(|v| &v.groups)
            }
            SequenceOwner::PassiveResponse(order) => self
                .w
                .passives
                .iter()
                .find(|v| v.order == order)
                .map(|v| &v.scope.groups),
        }
        .unwrap_or(&s.groups)
    }

    pub fn group<'s>(&'s self, s: &'s Scope, key: usize) -> Option<&'s [usize]> {
        let groups = if s.sequence_owner.is_response() && key == self.p.trigger_key {
            &s.groups
        } else {
            self.groups(s)
        };
        groups.iter().find(|v| v.0 == key).map(|v| v.1.as_slice())
    }

    pub fn set_group(&mut self, s: &mut Scope, key: usize, values: Vec<usize>) {
        let shared = match s.sequence_owner {
            SequenceOwner::Local => None,
            owner if owner.is_response() && key == self.p.trigger_key => None,
            SequenceOwner::Buff(id) | SequenceOwner::BuffResponse(id) => self
                .w
                .buffs
                .iter_mut()
                .find(|v| v.id == id)
                .map(|v| &mut v.groups),
            SequenceOwner::PassiveResponse(order) => self
                .w
                .passives
                .iter_mut()
                .find(|v| v.order == order)
                .map(|v| &mut v.scope.groups),
        };
        set(shared.unwrap_or(&mut s.groups), key, values);
    }

    pub fn snapshot_groups(&self, s: &Scope) -> Groups {
        let mut groups = self.groups(s).clone();
        if s.sequence_owner.is_response() {
            groups.retain(|v| v.0 != self.p.trigger_key);
            groups.extend_from_slice(&s.groups);
        }
        groups
    }

    fn faction(&self, id: usize) -> usize {
        if enemy_index(id).is_some() {
            Faction::bad
        } else if id <= self.p.actors.len() {
            Faction::good
        } else {
            self.w.object(id).map_or(0, |o| o.faction)
        }
    }
    fn unmarkable(&self, id: usize, source: usize, target: usize) -> bool {
        let flags = &self.p.targeting;
        self.tag_query(id, &flags.all)
            || hostile(source, target) && self.tag_query(id, &flags.hostile)
            || hostile(target, source) && self.tag_query(id, &flags.friendly)
    }

    pub fn smart_targets(
        &self,
        owner: usize,
        strategy: &SmartTarget,
        pending: Option<&Window>,
    ) -> Vec<usize> {
        // 连携只校验首实体；通过时保存整组，保留原顺序和重复目标。
        if let Some(window) = pending.filter(|w| w.slot != 0) {
            let candidates: &[usize] = match strategy {
                SmartTarget::Input => &window.inputs,
                SmartTarget::Trigger => window.triggers.as_deref().unwrap_or_default(),
                SmartTarget::Enemy => &[],
            };
            if candidates.first().is_some_and(|&id| {
                self.can_hit_entity(id)
                    && !self.unmarkable(id, self.faction(owner), self.faction(id))
            }) {
                return candidates.to_vec();
            }
        }
        // 无空间模拟只保存实体。主目标也离场时写入空组，避免后续发射命中虚构目标。
        match self.w.main_enemy() {
            NONE => Vec::new(),
            id => vec![id],
        }
    }

    pub fn matches_effect(&self, def: usize, lookup: &BuffLookup) -> bool {
        let effect = &self.p.effects[def - 1];
        match lookup {
            BuffLookup::Id { ids } => ids.contains(&effect.id),
            BuffLookup::Tag { query } => {
                conditions::matches(&query.tags, query.mode, |tag| effect.tags.contains(&tag))
            }
        }
    }
    fn candidates(&self) -> impl Iterator<Item = usize> + '_ {
        self.w
            .present_enemies()
            .chain(1..=self.p.actors.len())
            .chain(self.w.objects.iter().filter(|o| o.def != 0).map(|o| o.id))
    }
    pub fn first_entity(&self, c: Context, s: &Scope, t: &Target) -> Result<Option<usize>> {
        Ok(self.targets(c, s, t)?.into_iter().find(|&id| !is_point(id)))
    }
    pub fn targets(&self, c: Context, s: &Scope, t: &Target) -> Result<Vec<usize>> {
        let first = |q| self.first_entity(c, s, q).map(|v| v.unwrap_or(NONE));
        let read = |q| self.targets(c, s, q);
        let one = match t {
            Target::Current => c.current.unwrap_or(NONE),
            Target::Empty => return Ok(Vec::new()),
            Target::Global => GOD,
            Target::Controlled if self.w.main == 0 => NONE,
            Target::Controlled => self.w.main,
            Target::Party => return Ok((1..=self.p.actors.len()).collect()),
            Target::Enemy => self.w.main_enemy(),
            Target::Main { owner } => {
                if first(owner)? == NONE {
                    NONE
                } else {
                    self.w.main_enemy()
                }
            }
            Target::Owner => c.owner,
            Target::Caster => c.source,
            Target::EventSource => s.payload.source,
            Target::EventTarget => s.payload.target,
            Target::Source => c
                .producer
                .ability_entity()
                .map_or(c.source, |id| self.w.object_source(id)),
            Target::Input if s.inputs.first() == Some(&c.input) => return Ok(s.inputs.clone()),
            Target::Input => c.input,
            Target::Group { key } => return Ok(self.group(s, *key).unwrap_or_default().to_vec()),
            Target::ImmediateSource { owner } => self.w.object_source(first(owner)?),
            Target::Entity { owner } => {
                return Ok(self
                    .w
                    .object(first(owner)?)
                    .filter(|o| o.def != 0)
                    .map_or_else(Vec::new, |o| o.targets.clone()))
            }
            Target::Soul { owner } => self.w.owner_soul(first(owner)?),
            Target::Flying => {
                return Ok(self
                    .w
                    .objects
                    .iter()
                    .filter(|o| o.shot.as_ref().is_some_and(|p| p.active))
                    .map(|o| o.id)
                    .collect())
            }
            Target::Archery => return Ok(self.w.archery.targets.clone()),
            Target::Point {
                owner,
                center,
                direction,
            } => {
                if first(owner)? == NONE {
                    return Ok(Vec::new());
                }
                read(direction)?;
                read(center)?;
                self.w.point()
            }
            Target::Limit { base, max } => {
                let mut items = read(base)?;
                items.truncate(*max);
                return Ok(items);
            }
            Target::Except { include, exclude } => {
                let mut items = read(include)?;
                let skip: Vec<_> = read(exclude)?
                    .into_iter()
                    .map(|id| self.w.exclusion_target(id))
                    .collect();
                items.retain(|&id| !skip.contains(&self.w.exclusion_target(id)));
                return Ok(items);
            }
            Target::Intersect { base, parents } => {
                let mut items = read(base)?;
                let accepted: Vec<_> = read(parents)?
                    .into_iter()
                    .map(|id| self.w.buff_source(id))
                    .collect();
                items.retain(|&id| accepted.contains(&self.w.buff_source(id)));
                return Ok(items);
            }
            Target::Parts { base } => {
                return Ok(read(base)?
                    .into_iter()
                    .map(|id| self.w.buff_source(id))
                    .collect())
            }
            Target::Filtered { base, query } => {
                let mut items = read(base)?;
                items.retain(|&id| is_point(id) || self.tag_query(self.w.buff_source(id), query));
                return Ok(items);
            }
            Target::Distance {
                base,
                center,
                op,
                threshold,
            } => {
                let mut items = read(base)?;
                if read(center)?.is_empty() {
                    return Ok(Vec::new());
                }
                if !rules::compare(0., *op, self.read(c, &s.board, *threshold)? as f32 as f64) {
                    items.retain(|&id| is_point(id));
                }
                return Ok(items);
            }
            Target::ByBuff {
                base,
                query,
                present,
            } => {
                let mut items = read(base)?;
                items.retain(|&id| {
                    let who = self.w.buff_source(id);
                    is_point(who)
                        || self
                            .w
                            .buffs
                            .owned_by(who)
                            .any(|b| !b.dead && self.matches_effect(b.def, query))
                            == *present
                });
                return Ok(items);
            }
            Target::EnemyTagged {
                query,
                global,
                reverse,
            } => {
                let mut items = Vec::new();
                for (i, life) in self.w.lives.iter().enumerate() {
                    let id = enemy_id(i);
                    if (if *global {
                        self.w.enemy_alive(id)
                    } else {
                        self.w.enemy_present(life)
                    }) && self.tag_query(id, query)
                    {
                        items.push(id)
                    }
                }
                if *reverse {
                    items.reverse()
                }
                return Ok(items);
            }
            Target::SmartTag { owner, query } => {
                if first(owner)? == NONE {
                    return Ok(Vec::new());
                }
                self.w
                    .present_enemies()
                    .find(|&id| self.tag_query(id, query))
                    .unwrap_or_else(|| self.w.main_enemy())
            }
            Target::SmartBuff { owner, ids } => {
                if first(owner)? == NONE {
                    return Ok(Vec::new());
                }
                self.w
                    .present_enemies()
                    .find(|&id| {
                        self.w
                            .buffs
                            .owned_by(id)
                            .any(|b| !b.dead && ids.contains(&self.p.effects[b.def - 1].id))
                    })
                    .unwrap_or_else(|| self.w.main_enemy())
            }
            Target::Team { exclude } => {
                let excluded = exclude.as_deref().map(first).transpose()?.unwrap_or(NONE);
                return Ok((1..=self.p.actors.len())
                    .rev()
                    .filter(|&id| id != excluded)
                    .collect());
            }
            Target::Owned {
                owner,
                same,
                projectiles,
            } => {
                let parent = first(owner)?;
                if parent == NONE {
                    return Ok(Vec::new());
                }
                return Ok(self
                    .w
                    .objects
                    .iter()
                    .filter(|o| {
                        o.active()
                            && o.source == parent
                            && if o.shot.is_some() {
                                *projectiles
                            } else {
                                !*same || self.w.same_cast(c.cast, o.ctx.cast)
                            }
                    })
                    .map(|o| o.id)
                    .collect());
            }
            Target::Lowest {
                caster,
                current,
                group,
            } => {
                let candidates = self.p.targeting.party.iter().copied().filter(|&id| {
                    !(*caster && id == c.source
                        || *current && c.current == Some(id)
                        || *group != 0 && self.group(s, *group).unwrap_or_default().contains(&id))
                });
                let ratio = |id: usize| {
                    let v = &self.w.members[id - 1].vitals;
                    v.health / v.max_health
                };
                let min = candidates.clone().map(ratio).fold(f64::INFINITY, f64::min);
                candidates
                    .into_iter()
                    .find(|&id| ratio(id) - min < 0.001)
                    .unwrap_or(NONE)
            }
            Target::ByFaction {
                owner,
                explicit,
                ally,
                alive,
                unmarkable,
                replace,
            } => {
                let actor = first(owner)?;
                if actor == NONE {
                    return Ok(Vec::new());
                }
                let a = self.faction(actor);
                let mut out = self
                    .candidates()
                    .filter(|&id| {
                        let b = self.faction(id);
                        let opposing = hostile(a, b);
                        let allowed = explicit.as_ref().map_or_else(
                            || if *ally { a == b } else { opposing },
                            |f| f.contains(&b),
                        );
                        allowed
                            && (!*alive || self.alive(id))
                            && (*unmarkable || !self.unmarkable(id, a, b))
                    })
                    .collect();
                let normal = c
                    .cast
                    .checked_sub(1)
                    .and_then(|i| self.w.casts.get(i))
                    .is_some_and(|cast| {
                        cast.skill > 0 && self.p.skills[cast.skill - 1].native == Native::attack
                    });
                self.w.filter_hit_boxes(&mut out, c.input, normal);
                if *replace {
                    for id in &mut out {
                        *id = self.w.main_body(*id);
                    }
                }
                return Ok(out);
            }
        };
        Ok(if one == NONE { vec![] } else { vec![one] })
    }
}

impl Engine<'_> {
    pub(super) fn select_into(&mut self, c: Context, s: &mut Scope, op: &Op) -> Result<bool> {
        match *op {
            Op::Push {
                ref source,
                ref targets,
                ref point,
            } => {
                if !self
                    .first_entity(c, s, source)?
                    .is_some_and(|id| self.alive(id))
                    || self.targets(c, s, targets)?.is_empty()
                {
                    return Ok(false);
                }
                if let Some(q) = point {
                    self.targets(c, s, q)?;
                }
            }
            Op::Pull {
                ref targets,
                ref destination,
                enemy,
                always,
            } => {
                let items = self.targets(c, s, targets)?;
                let located = self
                    .targets(c, s, destination)?
                    .iter()
                    .any(|&id| self.w.exists(id) && id != GOD);
                return Ok(always
                    || located
                        && items.iter().any(|&id| {
                            if enemy {
                                enemy_index(id).is_some()
                            } else {
                                (1..=self.p.actors.len()).contains(&id)
                            }
                        }));
            }
            Op::Merge { key, ref sources } => {
                let mut out = Vec::new();
                for group in sources {
                    for item in self.targets(c, s, group)? {
                        if !out.contains(&item) {
                            out.push(item);
                        }
                    }
                }
                self.set_group(s, key, out)
            }
            Op::Points {
                key,
                count,
                ref origin,
            } => {
                let n = self.read(c, &s.board, count)?.ceil();
                if !n.is_finite() || n > u32::MAX as f64 {
                    return Err(Fault::Unsupported("invalid logical point count"));
                }
                let mut count = n.max(0.) as usize;
                if let Some(query) = origin {
                    let origins = self.targets(c, s, query)?;
                    if origins.len() > 1 {
                        return Err(Fault::Unsupported("ambiguous point origin"));
                    }
                    if origins.is_empty() {
                        count = 0;
                    }
                }
                let points = (0..count).map(|_| self.w.point()).collect();
                self.set_group(s, key, points)
            }
            Op::Ground {
                ref source,
                key,
                offset,
                max,
                ..
            } => {
                let height = self.first_entity(c, s, source)?.and_then(|id| {
                    if enemy_index(id).is_some() {
                        Some(0.)
                    } else if id <= self.p.actors.len() {
                        Some(self.vertical_height(id))
                    } else {
                        None
                    }
                });
                let hit = height.is_some_and(|y| (0. ..=max).contains(&(y + offset)));
                let points = if hit { vec![self.w.point()] } else { vec![] };
                self.set_group(s, key, points);
                return Ok(hit);
            }
            Op::Transferred { key, ref source } if key != 0 => {
                let targets = self
                    .first_entity(c, s, source)?
                    .map(|id| self.w.transferred_source(c, s.payload, id));
                self.set_group(s, key, targets.into_iter().collect());
            }
            Op::Transferred { .. } => {}
            Op::Member { key, start, next } => {
                let start = self.read(c, &s.board, start)? as i32;
                let slots = &self.p.targeting.slots;
                let actor = if next {
                    (1..=slots.len())
                        .map(|off| start.wrapping_add(off as i32) % slots.len() as i32)
                        .filter_map(|i| slots.get(i as usize))
                        .copied()
                        .find(|&id| id != 0 && self.alive(id))
                } else {
                    slots.get(start as usize).copied().filter(|&id| id != 0)
                };
                let Some(id) = actor else { return Ok(false) };
                self.set_group(s, key, vec![id]);
            }
            Op::Find {
                ref target,
                key,
                ref owner,
                ref center,
                ..
            } => {
                if owner
                    .as_ref()
                    .map(|q| self.first_entity(c, s, q))
                    .transpose()?
                    .is_some_and(|id| id.is_none())
                    || center
                        .as_ref()
                        .map(|q| self.targets(c, s, q))
                        .transpose()?
                        .is_some_and(|items| items.is_empty())
                {
                    return Ok(false);
                }
                self.set_group(s, key, self.targets(c, s, target)?)
            }
            Op::Copy {
                ref target,
                key,
                main,
                points,
            } => {
                let mut ids = self.targets(c, s, target)?;
                if main {
                    for id in &mut ids {
                        *id = self.w.main_body(*id);
                    }
                }
                if points {
                    for id in &mut ids {
                        if !is_point(*id) {
                            *id = self.w.point();
                        }
                    }
                }
                self.set_group(s, key, ids)
            }
            Op::Pick { source, key, index } => {
                let index = self.read(c, &s.board, index)?;
                if index < 0. || index.fract() != 0. {
                    return Err(Fault::Unsupported("invalid target index"));
                }
                let Some(&item) = self
                    .group(s, source)
                    .unwrap_or_default()
                    .get(index as usize)
                else {
                    return Ok(false);
                };
                self.set_group(s, key, vec![item]);
            }
            _ => unreachable!(),
        }
        Ok(true)
    }
}
