use super::*;

// 冷却属于容器的叠加组。即使实例在本帧内结束，已登记的冷却仍然有效。
#[derive(Clone)]
pub struct AddingCooldown {
    pub owner: usize,
    group: usize,
    remaining: f64,
}
impl Engine<'_> {
    pub fn spell_burst_events(&mut self, c: Context, element: usize) -> Result {
        let target = if c.producer.buff().is_some() {
            c.owner
        } else {
            ENEMY
        };
        let event = Payload {
            source: c.source,
            target,
            cast: c.cast,
            data: EventData::Spell { element },
            ..Payload::default()
        };
        self.dispatch(c.source, Signal::beforeOutputSpellBurst, event)?;
        self.dispatch(target, Signal::beforeTakeSpellBurst, event)
    }
    pub fn accepts_buff(&self, owner: usize, def: usize) -> bool {
        !self.p.effects[def - 1].immunity.iter().any(|query| {
            conditions::matches(&query.tags, query.mode, |key| self.tagged(owner, key))
        })
    }
    fn on_adding_cooldown(&self, owner: usize, group: usize) -> bool {
        self.w
            .adding_cooldowns
            .iter()
            .any(|cd| cd.owner == owner && cd.group == group && cd.remaining > EPS)
    }
    pub fn reserve_buff_cooldown(
        &mut self,
        c: Context,
        owner: usize,
        def: usize,
        board: &Board,
    ) -> Result<bool> {
        let effect = &self.p.effects[def - 1];
        let Some(operand) = effect.adding_cooldown else {
            return Ok(true);
        };
        if !effect.ignore_cooldown && self.on_adding_cooldown(owner, effect.group) {
            return Ok(false);
        }
        let duration = match operand {
            Value::Number { value } => value,
            Value::Variable { key, .. } => {
                board
                    .lookup(key)
                    .or_else(|| self.w.number(c.source, key))
                    .ok_or(Fault::Unsupported("missing adding cooldown duration"))?
                    .number
            }
        };
        if !duration.is_finite() {
            return Err(Fault::Unsupported("invalid adding cooldown duration"));
        }
        if duration > EPS {
            self.w.adding_cooldowns.push(AddingCooldown {
                owner,
                group: effect.group,
                remaining: duration,
            });
        }
        Ok(true)
    }
    pub fn advance_adding_cooldowns(&mut self, owner: usize, delta: f64) {
        self.w.adding_cooldowns.retain_mut(|cd| {
            if cd.owner == owner {
                cd.remaining -= delta.max(0.);
            }
            cd.remaining > EPS
        });
    }
    pub fn character_signal(
        &mut self,
        owner: usize,
        source: usize,
        event: usize,
        element: usize,
    ) -> Result {
        self.dispatch(
            owner,
            event,
            Payload {
                source: owner,
                target: source,
                data: EventData::Spell { element },
                ..Payload::default()
            },
        )?;
        if event == Signal::afterTakeSpellAbnormal {
            // 原生事件池复位后再倒序通知队伍，第二份上下文的元素固定为 Fire。
            for member in (1..=self.p.actors.len()).rev() {
                self.dispatch(
                    member,
                    Signal::squadTakeSpellAbnormal,
                    Payload {
                        source: member,
                        target: owner,
                        data: EventData::Spell {
                            element: self.p.infliction_heat,
                        },
                        ..Payload::default()
                    },
                )?;
            }
        }
        Ok(())
    }
    pub fn character_infliction(&mut self, c: Context, s: &Scope, pc: usize) -> Result<bool> {
        let Op::CharacterInflict {
            ref source,
            ref target,
            direct,
            count,
            ignore_cooldown,
            weak,
            key,
            effect,
            element,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let Some(source) = self.first_entity(c, s, source)? else {
            return Ok(false);
        };
        let def = &self.p.effects[effect - 1];
        for owner in self.targets(c, s, target)? {
            if !(1..=self.p.actors.len()).contains(&owner)
                || (weak != 0 && self.tagged(owner, weak))
            {
                continue;
            }
            if direct {
                let active: Vec<_> = self
                    .w
                    .buffs
                    .owned_by(owner)
                    .filter(|v| !v.dead && v.registered && self.p.effects[v.def - 1].id == key)
                    .map(|v| v.id)
                    .collect();
                self.remove_batch(&active, usize::MAX, Reason::ignite, source, 0)?;
            } else {
                self.character_signal(owner, source, Signal::beforeTakeSpellInfliction, element)?;
                if !ignore_cooldown
                    && def.adding_cooldown.is_some()
                    && self.on_adding_cooldown(owner, def.group)
                {
                    continue;
                }
            }
            let amount = if direct {
                1
            } else {
                self.read(c, &s.board, count)?.trunc() as usize
            };
            for _ in 0..amount {
                let mut board = Board::defaults(&def.initial, 0);
                board.apply_text(&def.text);
                self.grant(
                    Context { source, ..c },
                    owner,
                    effect,
                    board,
                    GrantInfo::default(),
                )?;
            }
        }
        Ok(true)
    }

    pub fn match_infliction(
        &mut self,
        c: Context,
        s: &mut Scope,
        physical: bool,
        types: &[usize],
        codes: &[usize],
        save: usize,
    ) -> Result<bool> {
        let event = s.payload;
        let key = if physical {
            if !matches!(
                event.signal,
                Signal::beforeOutputPhysicalInfliction
                    | Signal::beforeTakePhysicalInfliction
                    | Signal::afterOutputPhysicalInfliction
                    | Signal::afterTakePhysicalInfliction
            ) {
                return Ok(false);
            }
            let EventData::Physical { kind } = event.data else {
                return Ok(false);
            };
            kind
        } else {
            if !matches!(
                event.signal,
                Signal::beforeOutputInfliction
                    | Signal::beforeTakeInfliction
                    | Signal::afterOutputInfliction
                    | Signal::afterTakeInfliction
                    | Signal::beforeOutputSpellBurst
                    | Signal::beforeTakeSpellBurst
                    | Signal::beforeTakeSpellInfliction
                    | Signal::afterTakeSpellInfliction
                    | Signal::beforeTakeSpellAbnormal
                    | Signal::afterTakeSpellAbnormal
                    | Signal::squadTakeSpellAbnormal
            ) {
                return Ok(false);
            }
            let EventData::Spell { element } = event.data else {
                return Ok(false);
            };
            element
        };
        let Some(index) = types.iter().position(|&k| k == key) else {
            return Ok(false);
        };
        if save != 0 {
            let previous = self
                .lookup(c, &s.board, save)
                .ok_or(Fault::Unsupported("undeclared infliction event output"))?
                .number as f32;
            let code = codes[index] as f32;
            if (previous - code).abs() > EPS as f32 {
                self.event_number(c, &mut s.board, save, code as f64, true);
                self.refresh(c, &s.board)?;
            }
        }
        Ok(true)
    }

    pub fn read_settings(&mut self, c: Context, s: &mut Scope, items: &[SettingItem]) -> Result {
        for item in items {
            let column = self.read(c, &s.board, item.column)?;
            if !(1. ..=item.values.len() as f64).contains(&column.round_ties_even()) {
                continue;
            }
            let intensity = if item.has_enhance {
                let owner = match item.source {
                    SettingSource::Caster => c.source,
                    SettingSource::BuffOwner if c.producer.buff().is_some() => c.owner,
                    SettingSource::BuffSource if c.producer.buff().is_some() => c.source,
                    SettingSource::CurrentTarget => c
                        .current
                        .filter(|n| (1..=self.p.actors.len()).contains(n))
                        .ok_or(Fault::Unsupported(
                            "skill setting requires current operator",
                        ))?,
                    _ => return Err(Fault::Unsupported("skill setting enhancement source")),
                };
                self.source_attribute(
                    owner,
                    &Selector::Specific {
                        key: self.p.arts_key,
                    },
                    false,
                )?
            } else {
                0.
            };
            let Some((column, setting, arts, number)) = item.value(column, intensity, false) else {
                continue;
            };
            let calculation = Calculation::setting(
                column,
                setting,
                arts,
                item.has_enhance.then_some(intensity),
                item.unit,
            );
            self.write(
                c,
                &mut s.board,
                item.key,
                Cell {
                    number,
                    calculation,
                },
            )?;
        }
        Ok(())
    }
}

// 图节点保留 f64 和倍率来源；原生复合状态配方在读表、增强和相乘后各舍入一次。
impl SettingItem {
    pub fn value(
        &self,
        column: f64,
        intensity: f64,
        catalog: bool,
    ) -> Option<(usize, f64, f64, f64)> {
        let round = |n: f64| if catalog { n as f32 as f64 } else { n };
        let i = round(column).round_ties_even() as usize;
        let base = round(*self.values.get(i.checked_sub(1)?)?);
        let factor = round(
            1. + if self.saturating {
                self.enhance * intensity / (self.denominator + intensity)
            } else {
                self.enhance * intensity
            },
        );
        Some((i, base, factor, round(base * factor)))
    }
}

impl Engine<'_> {
    // 强制反应先固定参数与计算来源，逐个目标检查可消费层数。消费会同步触发其它动作。
    pub fn force_status(&mut self, c: Context, s: &Scope, pc: usize) -> Result<bool> {
        let Op::ForceStatus {
            extra,
            ref source,
            ref target,
            tag,
            native,
            layers,
            count,
            effect,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let Some(source) = self
            .targets(c, s, source)?
            .into_iter()
            .find(|id| !is_point(*id))
        else {
            return Ok(false);
        };
        let read = |operand| -> Result<Cell> {
            Ok(Cell {
                number: self.read(c, &s.board, operand)?.trunc(),
                calculation: self.w.calculation(c, &s.board, operand),
            })
        };
        let layers = read(layers)?;
        let mut board = Board::defaults(&self.p.effects[effect - 1].initial, 0);
        board.apply_text(&self.p.effects[effect - 1].text);
        board.assign(
            self.p.consumed_type,
            Cell {
                number: native as f64,
                ..Cell::default()
            },
        );
        board.assign(self.p.count_key, read(count)?);
        let amount = layers.number as usize;
        board.assign(self.p.consumed_layer, layers);
        for owner in self.targets(c, s, target)? {
            if is_point(owner) {
                continue;
            }
            let owner = self.w.objects.buff_source(owner);
            if amount > 0 {
                let mut total = 0;
                let matching: Vec<_> = self
                    .w
                    .buffs
                    .owned_by(owner)
                    .filter(|b| {
                        b.registered && !b.dead && self.p.effects[b.def - 1].tags.contains(&tag)
                    })
                    .map(|b| {
                        total += b.layers;
                        b.id
                    })
                    .collect();
                if total < amount {
                    continue;
                }
                self.remove_batch(&matching, amount, Reason::early, source, c.cast)?;
            }
            self.grant(
                Context { source, ..c },
                owner,
                effect,
                board.clone(),
                GrantInfo {
                    extra,
                    ..GrantInfo::default()
                },
            )?;
        }
        Ok(true)
    }
    fn attachment(&self, owner: usize) -> (usize, usize, usize) {
        for buff in self.w.buffs.owned_by(owner) {
            if buff.registered && buff.enabled && !buff.dead {
                let element = self.p.effects[buff.def - 1].attachment;
                if element != 0 {
                    return (buff.id, element, buff.layers);
                }
            }
        }
        (0, 0, 0)
    }
    fn compound(
        &mut self,
        c: Context,
        who: usize,
        reaction: &Reaction,
        layers: usize,
        transfer: Option<PartTransfer>,
    ) -> Result<usize> {
        let mut factory = Board::defaults(&reaction.initial, 0);
        let mut board = Board::defaults(&self.p.effects[reaction.def - 1].initial, 0);
        board.apply_text(&self.p.effects[reaction.def - 1].text);
        for (key, value) in [
            (self.p.consumed_type, reaction.native),
            (self.p.consumed_layer, layers),
            (self.p.count_key, layers),
        ] {
            let cell = Cell {
                number: value as f64,
                ..Cell::default()
            };
            factory.assign(key, cell.clone());
            board.assign(key, cell);
        }
        let intensity = self.attribute(c.source, self.p.arts_key, false);
        for item in &reaction.items {
            if let Some((_, _, _, number)) = item.value(factory.read(item.column)?, intensity, true)
            {
                factory.assign(
                    item.key,
                    Cell {
                        number,
                        ..Cell::default()
                    },
                )
            }
        }
        for output in &reaction.outputs {
            let cell = factory
                .lookup(output.input)
                .ok_or(Fault::Unsupported("missing compound status input"))?;
            board.assign(output.output, cell);
        }
        if reaction.inherit != 0 {
            if let Some(b) = self.w.buffs.owned_by(who).find(|b| {
                b.registered
                    && !b.dead
                    && self.p.effects[b.def - 1].tags.contains(&reaction.inherit)
            }) {
                let key = self.p.corrosion_key;
                board.assign(key, b.scope.board.lookup(key).unwrap_or_default());
            }
        }
        self.grant(
            c,
            who,
            reaction.def,
            board,
            GrantInfo {
                transfer,
                from_infliction: true,
                ..GrantInfo::default()
            },
        )
    }
    pub fn inflict(
        &mut self,
        c: Context,
        target: usize,
        rule: &Infliction,
        inherited: Option<PartTransfer>,
    ) -> Result {
        let Infliction {
            element,
            who: definition_owner,
            attachment,
            burst,
            extra,
            inverse,
        } = *rule;
        if self
            .w
            .objects
            .get(target)
            .is_some_and(|o| o.soul.is_some() && o.ending.is_some())
        {
            return Ok(());
        }
        let who = self.w.objects.buff_source(target);
        let transfer = PartTransfer::when_routed(target, who).or(inherited);
        if enemy_index(who).is_none() {
            return Err(Fault::Unsupported("infliction on non-enemy"));
        }
        let payload = Payload {
            transfer,
            source: c.source,
            cast: c.cast,
            target: who,
            data: EventData::Spell { element },
            ..Payload::default()
        };
        self.dispatch(c.source, Signal::beforeOutputInfliction, payload)?;
        self.dispatch(who, Signal::beforeTakeInfliction, payload)?;
        // 回执引用宿主注册时的施放，事件和新创建的 Buff 则携带本次执行上下文。
        let bound = self.bound_action_cast(c);
        let (consumed, previous, layers) = self.attachment(who);
        if previous != 0 && previous != element {
            let recipe = self
                .p
                .reactions
                .iter()
                .find(|r| {
                    r.who == definition_owner
                        && r.element == element
                        && r.existing == previous
                        && r.inverse == inverse
                })
                .ok_or(Fault::Unsupported("missing compound status recipe"))?;
            self.remove_batch(&[consumed], usize::MAX, Reason::ignite, c.source, c.cast)?;
            if self.w.buffs.live(consumed).is_some() {
                return Err(Fault::Unsupported("attachment could not be consumed"));
            }
            let granted = self.compound(c, who, recipe, layers, transfer)?;
            if granted != 0 {
                self.log.record(
                    self.w.frame,
                    Event::Converted {
                        source: c.source,
                        cast: bound,
                        target: who,
                        element,
                        consumed,
                        granted,
                        layers,
                        cause: c.producer,
                        owner: c.owner,
                        origin: c.origin,
                    },
                )
            }
        } else {
            if previous != 0 {
                let mut board = Board::defaults(&self.p.effects[burst - 1].initial, 0);
                board.apply_text(&self.p.effects[burst - 1].text);
                self.grant(
                    c,
                    who,
                    burst,
                    board,
                    GrantInfo {
                        transfer,
                        from_infliction: true,
                        ..GrantInfo::default()
                    },
                )?;
            }
            let mut board = Board::defaults(&self.p.effects[attachment - 1].initial, 0);
            board.apply_text(&self.p.effects[attachment - 1].text);
            self.grant(
                c,
                who,
                attachment,
                board,
                GrantInfo {
                    transfer,
                    from_infliction: true,
                    ..GrantInfo::default()
                },
            )?;
        }
        self.dispatch(c.source, Signal::afterOutputInfliction, payload)?;
        self.dispatch(who, Signal::afterTakeInfliction, payload)?;
        let (_, current, count) = self.attachment(who);
        self.log.record(
            self.w.frame,
            Event::Inflict {
                source: c.source,
                cast: bound,
                target: who,
                element,
                extra,
                previous,
                layers,
                current,
                count,
                skill: self.operation_skill(c),
                origin: c.origin,
            },
        );
        Ok(())
    }
}
