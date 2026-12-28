use super::*;
use rules::compare;

fn tag_set_matches(owned: &[usize], tags: &[usize], mode: Match, exact: bool) -> bool {
    matches(tags, mode, |tag| owned.contains(&tag))
        && (!exact || owned.iter().all(|tag| tags.contains(tag)))
}

pub fn matches(tags: &[usize], mode: Match, has: impl Fn(usize) -> bool) -> bool {
    rules::matches(tags.iter().copied(), mode, has)
}

impl Check {
    // 转接的条件子图自带执行门禁和结果反转，只有纯判断需要由分支代为处理。
    pub fn invokes_action(&self) -> bool {
        match self {
            Self::Action { .. } => true,
            Self::Not { inner } => inner.invokes_action(),
            Self::All { checks } | Self::Any { checks } => checks.iter().any(Self::invokes_action),
            _ => false,
        }
    }
}

impl Engine<'_> {
    pub fn test(
        &mut self,
        c: Context,
        s: &mut Scope,
        pc: usize,
        index: usize,
        check: &Check,
    ) -> Result<bool> {
        let passed = self.evaluate_check(c, s, pc, index, check)?;
        self.observe_condition(index, passed);
        Ok(passed)
    }

    fn evaluate_check(
        &mut self,
        c: Context,
        s: &mut Scope,
        pc: usize,
        index: usize,
        check: &Check,
    ) -> Result<bool> {
        let ok = match *check {
            Check::Not { ref inner } => !self.evaluate_check(c, s, pc, index, inner)?,
            Check::All { ref checks } | Check::Any { ref checks } => {
                let all = matches!(check, Check::All { .. });
                let mut pass = all;
                for n in checks {
                    if self.evaluate_check(c, s, pc, index, n)? != all {
                        pass = !all;
                        break;
                    }
                }
                pass
            }
            Check::Probability { value } => {
                let chance = self.read(c, &s.board, value)? as f32;
                chance > EPS as f32
                    && chance + EPS as f32
                        >= self.sample(random::Kind::Probability, c.cast, c.source) as f32
            }
            Check::Text {
                ref left,
                ref right,
            } => self.text_operand(c, &s.board, left)? == self.text_operand(c, &s.board, right)?,
            Check::Character {
                ref target,
                ref elements,
            } => self
                .first_entity(c, s, target)?
                .and_then(|id| self.p.actors.get(id.wrapping_sub(1)))
                .is_some_and(|a| elements.contains(&a.element)),
            Check::GlobalCount { key, op, value } => compare(
                self.w.party.count(key) as f64,
                op,
                self.read(c, &s.board, value)?,
            ),
            Check::BuffValue { .. } => self.buff_value_check(c, s, check)?,
            Check::Pending { ref target } => self
                .first_entity(c, s, target)?
                .is_some_and(|n| self.w.combo.latest(n).is_some()),
            Check::Recorded => c
                .producer
                .buff()
                .and_then(|id| self.w.buffs.live(id))
                .is_some_and(|b| {
                    b.recorded_casts
                        .iter()
                        .any(|&id| self.w.casts.same(id, s.payload.cast))
                }),
            Check::Finished { ref reasons } => s
                .payload
                .buff()
                .and_then(|b| b.finish_reason)
                .is_some_and(|reason| reasons.contains(&reason)),
            Check::Custom { name, save } => {
                if let EventData::Custom {
                    name: actual,
                    param,
                } = s.payload.data
                {
                    if name == actual && save != 0 {
                        self.write(
                            c,
                            &mut s.board,
                            save,
                            Cell {
                                number: param as f32 as f64,
                                ..Cell::default()
                            },
                        )?;
                    }
                    name == actual
                } else {
                    false
                }
            }
            Check::EntityReason { ref reasons } => matches!(
                s.payload.data,
                EventData::EntityFinished { reason } if reasons.contains(&reason)
            ),
            Check::ProjectileDodge { value } => matches!(
                s.payload.data,
                EventData::Projectile { hit: Some((cooldown, _)) }
                    if s.payload.signal == Signal::beforeHitByProjectile && cooldown == value
            ),
            Check::ProjectileImmunity { op, value } => matches!(
                s.payload.data,
                EventData::Projectile { hit: Some((_, level)) }
                    if s.payload.signal == Signal::beforeHitByProjectile && compare(level, op, value)
            ),
            Check::TransferredPart { ref query, save } => {
                // CheckDamageTransferredSource 直接检查事件部位，不转发到主体。
                let matched = s.payload.transfer.filter(|t| self.tag_query(t.part, query));
                if let Some(t) = matched.filter(|_| save != 0) {
                    self.set_group(s, save, vec![t.part]);
                }
                matched.is_some()
            }
            Check::EntityPresent { actor, same } => {
                if same && c.cast == 0 {
                    return Err(Fault::Unsupported(
                        "same-cast presence check requires a cast",
                    ));
                }
                self.w.objects.iter().any(|o| {
                    o.def != 0
                        && o.source == actor
                        && (!same || self.w.casts.same(o.ctx.cast, c.cast))
                })
            }
            Check::EntityRemaining {
                ref target,
                op,
                value,
                save,
            } => {
                let remaining = self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|&id| !is_point(id))
                    .and_then(|id| self.w.objects.get(id))
                    .filter(|o| o.def != 0)
                    .map(|o| o.remaining as f32 as f64);
                if let Some(seconds) = remaining {
                    let passed = rules::compare_double(
                        seconds,
                        op,
                        self.read(c, &s.board, value)? as f32 as f64,
                    );
                    if passed && save != 0 {
                        self.write(
                            c,
                            &mut s.board,
                            save,
                            Cell {
                                number: seconds,
                                ..Cell::default()
                            },
                        )?;
                    }
                    passed
                } else {
                    false
                }
            }
            Check::Role {
                ref target,
                weapon,
                ref items,
            } => self
                .targets(c, s, target)?
                .into_iter()
                .find(|&who| who > 0 && who <= self.p.actors.len())
                .is_some_and(|who| {
                    let a = &self.p.actors[who - 1];
                    items.contains(&if weapon { a.weapon } else { a.role })
                }),
            Check::Attribute {
                ref target,
                op,
                ref left,
                ref right,
            } => {
                if let Some(who) = self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|&who| who > 0 && who <= self.p.actors.len())
                {
                    let read = |x: &Deck| match *x {
                        Deck::Attribute { id } => self.p.actors[who - 1]
                            .stats
                            .iter()
                            .find(|v| v.id == id)
                            .map(|v| v.value)
                            .ok_or(Fault::Unsupported("deck attribute")),
                        Deck::Operand { value } => Ok(self.read(c, &s.board, value)? as f32 as f64),
                    };
                    rules::compare_double(read(left)?, op, read(right)?)
                } else {
                    false
                }
            }
            Check::ObjectKind {
                ref target,
                actor,
                enemy,
                entity,
                projectile,
                global,
            } => self.targets(c, s, target)?.iter().any(|&id| {
                if is_point(id) {
                    false
                } else if id == GOD {
                    global
                } else if enemy_index(id).is_some() {
                    enemy
                } else if id <= self.p.actors.len() {
                    actor
                } else {
                    self.w.objects.get(id).is_some_and(|item| {
                        if item.shot.is_some() {
                            projectile
                        } else {
                            entity
                        }
                    })
                }
            }),
            Check::Same {
                ref first,
                ref second,
                subset,
            } => {
                let a = self.targets(c, s, first)?;
                let b = self.targets(c, s, second)?;
                b.iter().all(|id| a.contains(id)) && (subset || a.iter().all(|id| b.contains(id)))
            }
            Check::Layers { op, value } => {
                let b = c
                    .producer
                    .buff()
                    .and_then(|id| self.w.buffs.get(id))
                    .ok_or(Fault::Unsupported("missing layer source"))?;
                compare(b.layers as f64, op, self.read(c, &s.board, value)?)
            }
            Check::Constant { value } => value,
            Check::Infliction {
                physical,
                ref types,
                ref codes,
                save,
            } => self.match_infliction(c, s, physical, types, codes, save)?,
            Check::Consumed {
                enhanced,
                op,
                value,
                save,
            } => {
                let quantity =
                    s.payload
                        .buff()
                        .and_then(|change| match (enhanced, s.payload.signal) {
                            (true, Signal::buffAbsorbedFrameEnd | Signal::buffConsumedFrameEnd)
                            | (false, Signal::buffConsumed | Signal::buffAbsorbed) => {
                                Some(change.layers as i32)
                            }
                            (true, _) => change.layer_delta,
                            _ => None,
                        });
                let ok = match quantity {
                    Some(n) => compare(n as f64, op, self.read(c, &s.board, value)?),
                    None => false,
                };
                let quantity = quantity.unwrap_or(0) as f64;
                if ok && save != 0 {
                    self.write(
                        c,
                        &mut s.board,
                        save,
                        Cell {
                            number: quantity,
                            ..Cell::default()
                        },
                    )?
                }
                ok
            }
            Check::Hit => c.skill != 0 && s.hit,
            Check::Staggered { ref target } => self
                .targets(c, s, target)?
                .into_iter()
                .find(|&id| !is_point(id))
                .and_then(|id| self.w.poise_vitals(id))
                .is_some_and(|v| v.broken),
            Check::Poise {
                ref target,
                op,
                value,
                missing,
            } => {
                match self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|&id| !is_point(id))
                {
                    None => compare(0., op, self.read(c, &s.board, value)?),
                    Some(id) => match self.w.poise_vitals(id).filter(|v| v.max_poise > EPS) {
                        Some(v) => compare(v.poise, op, self.read(c, &s.board, value)?),
                        None => missing,
                    },
                }
            }
            Check::Health {
                ref target,
                ratio,
                op,
                value,
            } => {
                let entity = self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|&id| !is_point(id));
                self.check_health(entity, ratio, op, self.read(c, &s.board, value)?)
            }
            Check::SameCast => {
                // Buff 检查绑定的施法编号。技能自身的动作上下文直接使用当前施法。
                let expected = if let Producer::Buff(id) = c.producer {
                    self.w.buffs.live(id).map_or(0, |b| b.affix)
                } else {
                    c.cast
                };
                !matches!(
                    s.payload.data,
                    EventData::Poise { .. } | EventData::Heal { .. }
                ) && self.w.casts.same(expected, s.payload.cast)
            }
            Check::Armor {
                ref target,
                op,
                value,
            } => match self.first_entity(c, s, target)?.and_then(enemy_index) {
                Some(i) => compare(self.p.enemies[i].armor, op, self.read(c, &s.board, value)?),
                None => false,
            },
            Check::Rank {
                ref target,
                ref ranks,
            } => self
                .first_entity(c, s, target)?
                .and_then(enemy_index)
                .is_some_and(|i| ranks.contains(&self.p.enemies[i].rank)),
            Check::Range {
                ref source,
                ref target,
                within,
            } => {
                within
                    && !self.targets(c, s, source)?.is_empty()
                    && !self.targets(c, s, target)?.is_empty()
            }
            Check::Marker {
                ref target,
                ref id,
                absent,
                cooldown,
            } => self.check_marker(c, s, target, id, absent, cooldown)?,
            Check::Main { ref target } => self.targets(c, s, target)?.contains(&self.w.main),
            Check::Count {
                ref target,
                op,
                value,
                alive,
                save,
            } => {
                let count = self
                    .targets(c, s, target)?
                    .into_iter()
                    .filter(|&id| {
                        if is_point(id) {
                            return false;
                        }
                        if alive {
                            return self.w.alive(id);
                        }
                        enemy_index(id).map_or_else(
                            || self.w.exists(id),
                            |i| {
                                self.w
                                    .enemies
                                    .get(i)
                                    .is_some_and(enemies::EnemyState::spawned)
                            },
                        )
                    })
                    .count() as f64;
                let result = compare(count, op, value);
                if result && save != 0 {
                    self.write(
                        c,
                        &mut s.board,
                        save,
                        Cell {
                            number: count,
                            ..Cell::default()
                        },
                    )?;
                }
                result
            }
            Check::Tagged {
                ref target,
                mode,
                ref tags,
            } => {
                let targets = self.targets(c, s, target)?;
                let mut valid = targets
                    .into_iter()
                    .rev()
                    .filter(|&id| {
                        !is_point(id) && (self.w.exists(id) || self.w.enemy_available(id))
                    })
                    .peekable();
                valid.peek().is_some()
                    && valid.all(|id| matches(tags, mode, |x| self.tagged(id, x)))
            }
            Check::Compare { left, op, right } => compare(
                self.read(c, &s.board, left)?,
                op,
                self.read(c, &s.board, right)?,
            ),
            // 复合条件的动作会自行产生检查回执，外层本身不再登记一次。
            Check::Action { entry } => return self.instant(c, s, entry),
            Check::SkillId { ref ids } => {
                matches!(s.payload.data, EventData::Skill { id, .. } if ids.contains(&id))
            }
            Check::SkillType {
                ref types,
                origin,
                additional,
            } => {
                if origin {
                    s.payload.carries_origin_skill()
                        && types.contains(&self.category(s.payload.cast))
                } else {
                    s.payload.skill_program().is_some_and(|program| {
                        self.skill_matches(s.payload.source, program, types, additional)
                    })
                }
            }
            Check::CurrentSkillType {
                ref target,
                ref types,
                additional,
            } => self
                .first_entity(c, s, target)?
                .and_then(|owner| self.w.members.get(owner.wrapping_sub(1))?.ability.active)
                .is_some_and(|ctx| self.skill_matches(ctx.owner, ctx.skill, types, additional)),
            Check::SkillInterrupted { ref reasons } => {
                s.payload.signal == Signal::skillInterrupted
                    && matches!(
                        s.payload.data,
                        EventData::Skill { interrupt, .. } if reasons.contains(&interrupt)
                    )
            }
            Check::SkillTags { ref tags, mode } => self
                .event_skill(s.payload)
                .is_some_and(|k| matches(tags, mode, |v| k.tags.contains(&v))),
            Check::SkillDamage { ref elements } => {
                let skill = s.payload.skill_program();
                let program = skill.unwrap_or(c.skill);
                let element = self
                    .p
                    .skills
                    .get(program.wrapping_sub(1))
                    .map_or(0, |k| k.element);
                if element == 0 && (skill.is_some() || c.cast != 0) {
                    return Err(Fault::Unsupported(
                        "skill element unavailable for this cast",
                    ));
                }
                element != 0 && elements.contains(&element)
            }
            Check::SpGain {
                ref sources,
                ref methods,
            } => {
                matches!(
                    s.payload.data,
                    EventData::Sp { source, method, .. }
                        if (sources.is_empty() || sources.contains(&source))
                            && (methods.is_empty() || methods.contains(&method))
                )
            }
            Check::Element { ref elements } => matches!(
                s.payload.data,
                EventData::Damage(hit) if hit.element != 0 && elements.contains(&hit.element)
            ),
            Check::EventBuff { save, .. } | Check::EventTags { save, .. } => {
                let effect = s.payload.buff().map_or(0, |b| b.effect);
                let matched = effect > 0
                    && match check {
                        Check::EventBuff { ids, .. } => {
                            ids.contains(&self.p.effects[effect - 1].id)
                        }
                        Check::EventTags { tags, mode, .. } => matches(tags, *mode, |x| {
                            self.p.effects[effect - 1].tags.contains(&x)
                        }),
                        _ => unreachable!(),
                    };
                if matched && save != 0 {
                    s.board.set_text(save, self.p.effects[effect - 1].id);
                }
                matched
            }
            Check::HasBuff {
                ref target,
                ref effects,
                ref tags,
                mode,
                same,
                distinct,
                missing,
                op,
                value,
            } => {
                let first = self.first_entity(c, s, target)?;
                if first.is_none() && !missing {
                    false
                } else {
                    if same && c.cast == 0 {
                        return Err(Fault::Unsupported("same-cast buff query outside a skill"));
                    }
                    let mut ids = Vec::new();
                    let mut n = 0;
                    for b in first.into_iter().flat_map(|who| self.w.buffs.owned_by(who)) {
                        if !b.registered || b.dead || same && !self.w.casts.same(c.cast, b.ctx.cast)
                        {
                            continue;
                        }
                        let def = &self.p.effects[b.def - 1];
                        if !(if tags.is_empty() {
                            effects.contains(&def.id)
                        } else {
                            matches(tags, mode, |t| def.tags.contains(&t))
                        }) {
                            continue;
                        }
                        if distinct {
                            if !ids.contains(&def.id) {
                                ids.push(def.id);
                                n += 1
                            }
                        } else {
                            n += b.layers
                        }
                    }
                    compare(n as f64, op, self.read(c, &s.board, value)?)
                }
            }
            Check::DamageTags {
                ref tags,
                mode,
                exact,
            } => self
                .damage_tags(s.payload, false)
                .is_some_and(|owned| tag_set_matches(owned, tags, mode, exact)),
            Check::DamageGameplayTags {
                ref tags,
                mode,
                exact,
            } => self.damage_tags(s.payload, true).is_some_and(|owned| {
                !owned.is_empty() && tag_set_matches(owned, tags, mode, exact)
            }),
            Check::HealTags {
                ref tags,
                mode,
                exact,
            } => {
                if let EventData::Heal { action, .. } = s.payload.data {
                    matches!(
                        &self.p.code[action - 1].op,
                        Op::Recover { formula } if tag_set_matches(&formula.tags, tags, mode, exact)
                    )
                } else {
                    false
                }
            }
            Check::Overheal {
                requested,
                actual,
                excess,
            } => {
                if let EventData::Heal {
                    amount: Some(amount),
                    ..
                } = s.payload.data
                {
                    for (key, value) in [
                        (excess, amount.requested - amount.actual),
                        (requested, amount.requested),
                        (actual, amount.actual),
                    ] {
                        self.event_number(c, &mut s.board, key, value as f32 as f64, true);
                    }
                    amount.requested > amount.actual + 0.00001_f32 as f64
                } else {
                    false
                }
            }
        };
        if c.skill > 0 && pc != 0 {
            let cast = if s.route_cast == 0 {
                c.cast
            } else {
                s.route_cast
            };
            self.log.record(
                self.w.frame,
                Event::Test {
                    owner: c.owner,
                    cast,
                    skill: c.skill,
                    pc,
                    passed: ok,
                    index,
                },
            )
        }
        Ok(ok)
    }
}
