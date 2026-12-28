use super::*;

#[derive(Default)]
pub struct GrantInfo<'a> {
    pub transfer: Option<PartTransfer>,
    /// 元素反应施加的来源标注与动作直接施加同一 Buff 时不同。
    pub from_infliction: bool,
    /// 施加动作所属的施法。禁止继承施法上下文时仍需保留动作来源。
    pub action_cast: Option<usize>,
    pub independent: bool,
    pub enhancements: Option<Keywords>,
    pub groups: targets::Groups,
    pub delayed_input: Option<(usize, &'a [usize])>,
    pub extra: bool,
    pub marker: usize,
    pub global: usize,
    pub parent: usize,
    pub icon: usize,
    pub physical: usize,
}

impl BuffReference {
    // 先查询接收者。只有确实施加时才要求目录中存在此定义。
    pub(crate) fn resolve(&self, engine: &Engine, c: Context, board: &Board) -> Result<usize> {
        match *self {
            Self::Variable { key, catalog } => {
                let id = engine
                    .lookup_text(c, board, key)
                    .ok_or(Fault::Unsupported("missing Buff ID variable"))?;
                engine.p.catalogs[catalog - 1]
                    .entries
                    .iter()
                    .copied()
                    .find(|&index| engine.p.effects[index - 1].id == id)
                    .ok_or(Fault::UnknownBuff(id))
            }
            Self::Defined { index } => Ok(index),
            Self::Missing { id } => Err(Fault::UnknownBuff(id)),
        }
    }
}

#[derive(Clone)]
pub struct Keywords {
    // 触发列表和运算规则仍在静态程序中，实例只保存施加时读取的参数。
    pc: usize,
    grant: usize,
    values: Box<[f64]>,
}

impl Engine<'_> {
    // 来源与赋值在处理接收者时读取。前一项施加时触发的事件可以改变后一项的参数。
    // 增强值在创建时取样。成功添加指定 Buff 后，才用这个值更新同一宿主身上的关键词。
    pub fn enhance_keywords(&mut self, owner: usize, added: usize) -> Result {
        let mut refresh = Vec::new();
        for effect in self
            .w
            .buffs
            .iter_mut()
            .filter(|b| b.owner == owner && b.registered && !b.dead && b.enhancements.is_some())
        {
            let board = &mut effect.scope.board;
            let mut changed = false;
            let Some(sample) = &effect.enhancements else {
                continue;
            };
            let Op::Apply { grants, .. } = &self.p.code[sample.pc - 1].op else {
                unreachable!()
            };
            let rules = &grants[sample.grant].enhancements;
            for (kw, &value) in rules.iter().zip(&sample.values) {
                if !kw.triggers.contains(&added) {
                    continue;
                }
                let old = board
                    .lookup(kw.key)
                    .ok_or(Fault::Unsupported("keyword target missing"))?
                    .number;
                let number = match kw.op {
                    MathOp::Assign => value,
                    MathOp::Add => old + value,
                    MathOp::Multiply => old * value,
                    _ => return Err(Fault::Unsupported("invalid keyword operation")),
                };
                if (number - old).abs() > EPS {
                    board.assign(
                        kw.key,
                        Cell {
                            number,
                            ..Cell::default()
                        },
                    );
                }
                changed = true;
            }
            if changed {
                refresh.push(effect.id);
            }
        }
        for id in refresh {
            if let Some(buff) = self.w.buffs.live(id) {
                let board = buff.scope.board.clone();
                self.refresh(
                    Context {
                        producer: Producer::Buff(id),
                        ..Context::default()
                    },
                    &board,
                )?;
            }
        }
        Ok(())
    }

    pub fn apply_to(
        &mut self,
        c: Context,
        scope: &mut Scope,
        pc: usize,
        target: usize,
        area: &mut Vec<usize>,
    ) -> Result {
        let Op::Apply {
            ref source,
            ref grants,
            count,
            linked,
            lifetime_cast,
            child,
            inherit,
            icon,
            marker,
            pass_groups,
            delayed_input,
            extra,
            ref aura,
            ..
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        if is_point(target) || !(self.w.enemy_available(target) || self.w.exists(target)) {
            return Ok(());
        }
        let Some(from) = self
            .targets(c, scope, source)?
            .first()
            .copied()
            .filter(|&n| !is_point(n))
        else {
            return Ok(());
        };
        let ctx = Context {
            source: from,
            cast: if inherit { c.cast } else { 0 },
            ..c
        };
        let saved_inputs = (delayed_input != 0)
            .then(|| self.targets(c, scope, &Target::Input))
            .transpose()?;
        let repetitions = (self.read(c, &scope.board, count)? as f32).ceil().max(0.) as usize;
        if repetitions > 65535 {
            return Err(Fault::Unsupported("buff application count"));
        }
        for _ in 0..repetitions {
            for (grant, item) in grants.iter().enumerate() {
                let def = item.effect.resolve(self, c, &scope.board)?;
                let effect = self
                    .p
                    .effects
                    .get(def.wrapping_sub(1))
                    .ok_or(Fault::Unsupported("unknown buff assignment"))?;
                let mut board = Board::defaults(&effect.initial, 0);
                board.apply_text(&effect.text);
                // 延时触发捕获发起动作的数值、来源与字符串。显式赋值覆盖快照。
                if saved_inputs.is_some() {
                    board.extend(&scope.board);
                }
                board.apply_text(&item.text);
                for a in &item.assign {
                    let copied = match a.value {
                        Value::Variable {
                            key, negate: false, ..
                        } => {
                            if let Some(text) = self.lookup_text(c, &scope.board, key) {
                                board.set_text(a.key, text);
                                continue;
                            }
                            self.lookup(c, &scope.board, key)
                        }
                        _ => None,
                    };
                    board.assign(
                        a.key,
                        match copied {
                            Some(cell) => cell,
                            None => Cell {
                                number: self.read(c, &scope.board, a.value)?,
                                ..Cell::default()
                            },
                        },
                    );
                }
                let enhancements = if item.enhancements.is_empty() {
                    None
                } else {
                    Some(Keywords {
                        pc,
                        grant,
                        values: item
                            .enhancements
                            .iter()
                            .map(|rule| self.read(c, &scope.board, rule.value))
                            .collect::<Result<_>>()?,
                    })
                };
                let info = GrantInfo {
                    transfer: self.w.action_transfer(c, scope.payload),
                    enhancements,
                    action_cast: Some(self.bound_action_cast(c)),
                    groups: if pass_groups {
                        self.snapshot_groups(scope)
                    } else {
                        Vec::new()
                    },
                    delayed_input: saved_inputs
                        .as_deref()
                        .map(|inputs| (delayed_input, inputs)),
                    extra,
                    parent: if child {
                        c.producer.buff().unwrap_or_default()
                    } else {
                        0
                    },
                    icon: if icon { c.owner } else { 0 },
                    marker: if marker == 0 {
                        0
                    } else {
                        self.marker_instance(c.owner, marker)?
                    },
                    ..GrantInfo::default()
                };
                let id = self.grant(ctx, target, def, board, info)?;
                if id == 0 {
                    continue;
                }
                if child && c.producer.buff().is_none() {
                    if let Some(entity) = self.w.objects.get_mut(c.owner) {
                        entity.child_buffs.push(id);
                    } else if c.skill != 0 && c.cast != 0 {
                        if let Some(buff) = self.w.buffs.live_mut(id) {
                            buff.lifetime_cast = c.cast;
                        }
                    }
                }
                if aura.is_some() {
                    area.push(id);
                } else if linked {
                    scope.own_buff(pc, id);
                }
                if lifetime_cast {
                    let cast = self
                        .processing_cast()
                        .map_or(scope.payload.cast, |current| current.cast);
                    if cast == 0 {
                        return Err(Fault::Unsupported("grant without cast scope"));
                    }
                    if let Some(buff) = self.w.buffs.live_mut(id) {
                        buff.lifetime_cast = cast;
                    }
                }
            }
        }
        Ok(())
    }
}
