use super::*;

use conditions::matches;
use rules::compare;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ReentryHost {
    Listener { owner: usize, response: usize },
    Modifier(ModifierId),
    Apply { owner: usize },
}

impl Engine<'_> {
    // 伤害等动作可以同步结束、禁用或释放宿主。下一步须重新检查，已开始的动作仍执行清理。
    fn can_execute_action(&self, c: Context, scope: &Scope) -> bool {
        match scope.sequence_owner {
            SequenceOwner::Buff(id) | SequenceOwner::BuffResponse(id) => self
                .w
                .buffs
                .owned_by(c.owner)
                .any(|b| b.id == id && b.enabled && !b.dead),
            SequenceOwner::PassiveResponse(order) => {
                self.w.passives.iter().any(|p| p.order == order)
            }
            SequenceOwner::Local => true,
        }
    }

    // 动态写入只区分本层和直接实体层。数值相等时保留原精度，计算来源可独立更新。
    pub fn dynamic_board<'b>(
        &'b mut self,
        c: Context,
        scope: &'b mut Board,
        key: usize,
    ) -> &'b mut Board {
        if self.p.entity_keys.contains(&key) {
            return self.w.entity_board_mut(c.board_owner()).unwrap_or(scope);
        }
        scope
    }
    pub fn event_number(
        &mut self,
        c: Context,
        board: &mut Board,
        key: usize,
        value: f64,
        force: bool,
    ) {
        if key == 0 {
            return;
        }
        let target = self.dynamic_board(c, board, key);
        if !force
            && target
                .lookup(key)
                .is_some_and(|old| (value - old.number).abs() <= EPS)
        {
            return;
        }
        target.assign(
            key,
            Cell {
                number: value,
                ..Cell::default()
            },
        );
    }
    pub fn write(&mut self, c: Context, scope: &mut Board, key: usize, cell: Cell) -> Result {
        self.write_value(c, scope, key, cell.number, |_| cell.calculation)
    }
    fn write_value(
        &mut self,
        c: Context,
        scope: &mut Board,
        key: usize,
        number: f64,
        describe: impl FnOnce(f64) -> Calculation,
    ) -> Result {
        self.assign_value(c, scope, key, number, describe);
        self.refresh(c, scope)
    }
    // Buff 数值复制只更新变量及其来源。需要同步刷新属性的运算由 write_value 处理。
    pub fn assign_value(
        &mut self,
        c: Context,
        scope: &mut Board,
        key: usize,
        mut number: f64,
        describe: impl FnOnce(f64) -> Calculation,
    ) {
        let board = self.dynamic_board(c, scope, key);
        if let Some(previous) = board.lookup(key) {
            if (previous.number - number).abs() <= EPS {
                number = previous.number
            }
        }
        board.assign(
            key,
            Cell {
                number,
                calculation: describe(number),
            },
        );
    }
    pub fn execute(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result<bool> {
        self.execute_mode(c, s, pc, false)
    }
    pub fn execute_mode(
        &mut self,
        c: Context,
        s: &mut Scope,
        pc: usize,
        instant: bool,
    ) -> Result<bool> {
        if pc == 0 {
            return Ok(true);
        }
        if self.depth >= 80 {
            return Err(Fault::Unsupported("recursive graph"));
        }
        self.depth += 1;
        let active = self.active.len();
        let result = self.sequence(c, s, pc, instant);
        self.active.truncate(active);
        if s.semantic_host != 0 {
            self.sync_semantic(c, s)?;
        }
        self.depth -= 1;
        result
    }
    fn sequence(
        &mut self,
        mut c: Context,
        s: &mut Scope,
        mut pc: usize,
        instant: bool,
    ) -> Result<bool> {
        let mut remaining = self.p.code.len();
        let cleanup = s.ended() || s.interrupted;
        while pc > 0 {
            if s.semantic_host != 0 {
                self.sync_semantic(c, s)?;
            }
            if (!cleanup && (s.ended() || s.interrupted)) || !self.can_execute_action(c, s) {
                return Ok(false);
            }
            if let Some(cast) = s.adopted_cast {
                c.adopt_cast(cast);
            }
            if remaining == 0 {
                return Err(Fault::Unsupported("cyclic sequence"));
            }
            remaining -= 1;
            #[cfg(feature = "coverage")]
            {
                self.visits[pc - 1] = self.visits[pc - 1].saturating_add(1);
            }
            let node = &self.p.code[pc - 1];
            // 内联宏只有一段子程序，沿用调用方的即时执行和结束规则。
            if let Op::Call { body, inline: true } = node.op {
                if !self.execute_mode(c, s, body, instant)? {
                    return Ok(false);
                }
                pc = node.next;
                continue;
            }
            // 重入可以重跑已结束的前缀，遇到同一宿主仍在执行的节点时短路。
            let host = if let Some(id) = s.modifier {
                Some(ReentryHost::Modifier(id))
            } else if s.semantic_response != 0 {
                Some(ReentryHost::Listener {
                    owner: c.owner,
                    response: s.semantic_response,
                })
            } else if matches!(node.op, Op::Apply { .. }) {
                Some(ReentryHost::Apply { owner: c.owner })
            } else {
                None
            };
            if let Some(host) = host {
                let key = (pc, host);
                if self.active.contains(&key) {
                    return Ok(false);
                }
                self.active.push(key);
            }
            let trace = self.begin_node(c, s, pc, trace::EXECUTE);
            if c.skill > 0
                && !matches!(
                    node.op,
                    Op::Call { .. }
                        | Op::WatchTags { .. }
                        | Op::Listen { .. }
                        | Op::ComboRing { .. }
                        | Op::Animation { .. }
                        | Op::Any { .. }
                        | Op::Branch { .. }
                        | Op::Switch { .. }
                        | Op::Invert
                        | Op::Jump { .. }
                        | Op::Test { .. }
                        | Op::Guard { .. }
                        | Op::Each { .. }
                        | Op::Channel { .. }
                        | Op::Once { .. }
                        | Op::Repeat { .. }
                        | Op::Apply { aura: Some(_), .. }
                        | Op::Launch { .. }
                )
            {
                let cast = if s.route_cast == 0 {
                    c.cast
                } else {
                    s.route_cast
                };
                self.log.record(
                    self.w.frame,
                    Event::Step {
                        owner: c.owner,
                        cast,
                        skill: c.skill,
                        pc,
                    },
                );
            }
            let invert = s.invert_next;
            let result = self.try_action(c, s, pc);
            self.end_node(trace, result.as_ref().ok().copied(), result.is_err());
            let mut passed = result?;
            if invert {
                s.invert_next = false;
                passed = !passed;
            }
            // 即时动作的临时效果在下一步开始前结束，失败和被反转的动作也走相同清理。
            if instant {
                let end = self.begin_node(c, s, pc, trace::END);
                let closed = self.close_interval(s, s.interval);
                self.end_node(end, None, closed.is_err());
                closed?;
                if trace.is_some() {
                    let reset = self.begin_node(c, s, pc, trace::RESET);
                    self.end_node(reset, None, false);
                }
            }
            if host.is_some() {
                self.active.pop();
            }
            if !passed {
                return Ok(false);
            }
            if let Op::Guard { body, .. } = node.op {
                if !self.execute_mode(c, s, body, instant)? {
                    return Ok(false);
                }
            }
            pc = node.next;
        }
        Ok(true)
    }

    fn try_action(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result<bool> {
        let node = &self.p.code[pc - 1];
        match node.op {
            Op::Call { body, .. } => return self.execute(c, s, body),
            Op::BuffAction { ref action } => {
                if !self.buff_action(c, s, pc, action)? {
                    return Ok(false);
                }
            }
            Op::RecordCast
            | Op::TimelineFrame { .. }
            | Op::SlotElement { .. }
            | Op::Integer { .. }
            | Op::StoreField { .. } => {
                if !self.field_action(c, s, pc)? {
                    return Ok(false);
                }
            }
            Op::AddTags {
                ref target,
                ref paths,
                ref anchor,
            } => {
                if let Some(anchor) = anchor {
                    if !s
                        .tag_actions
                        .iter()
                        .any(|&(slot, here, _)| slot == s.interval && here == pc)
                    {
                        let target = self.targets(c, s, target)?.first().copied();
                        let attached = !self.targets(c, s, anchor)?.is_empty();
                        let Some(target) = target.filter(|&id| attached && !is_point(id)) else {
                            return Ok(false);
                        };
                        self.attach_tags(s, pc, paths, vec![target])?;
                    }
                } else {
                    let selected = self.targets(c, s, target)?;
                    if !self.attach_tags(s, pc, paths, selected)? {
                        return Ok(false);
                    }
                }
            }
            Op::Listen { ref handlers } => self.listen_semantic(c, s, pc, handlers),
            Op::WatchTags {
                ref query,
                when,
                body,
            } => self.observe_tags(c, s, pc, query, when, body)?,
            Op::Invert => s.invert_next = true,
            Op::Switch {
                key,
                ref choices,
                always,
            } => {
                let value = self.operand(c, &s.board, key)?;
                let mut selected = None;
                for row in choices {
                    if compare(value, Compare::Equal, self.operand(c, &s.board, row.value)?) {
                        selected = Some(row);
                        break;
                    }
                }
                // 空分支视为成功，没有匹配的选项则失败。
                let passed = match selected {
                    Some(row) => self.execute(c, s, row.entry)?,
                    None => false,
                };
                return Ok(passed || always);
            }
            Op::CurrentLayers { key } => {
                let Some(buff) = self
                    .w
                    .buffs
                    .iter()
                    .find(|b| c.producer == Producer::Buff(b.id))
                else {
                    return Err(Fault::Unsupported("layer read outside buff lifecycle"));
                };
                self.event_number(c, &mut s.board, key, buff.layers as f64, false);
            }
            Op::CountBuff {
                ref target,
                ref query,
                key,
                instances,
                same,
            } => {
                let owner = self.buff_read_target(c, s, target)?;
                if same && (instances || c.cast == 0) {
                    return Err(Fault::Unsupported("invalid same-cast layer query"));
                }
                let count = owner
                    .into_iter()
                    .flat_map(|who| self.w.buffs.owned_by(who))
                    .filter(|b| {
                        b.registered && !b.dead && (!same || self.w.same_cast(c.cast, b.ctx.cast))
                    })
                    .map(|b| {
                        // 按 ID 逐项累加，重复 ID 也会重复计数。标签查询只匹配一次。
                        let n = match query {
                            BuffLookup::Id { ids } => ids
                                .iter()
                                .filter(|&&id| self.p.effects[b.def - 1].id == id)
                                .count(),
                            BuffLookup::Tag { .. } => self.matches_effect(b.def, query) as usize,
                        };
                        n * if instances { 1 } else { b.layers }
                    })
                    .sum::<usize>();
                let calculation = match query {
                    BuffLookup::Id { ids } if !instances && ids.len() == 1 => {
                        Calculation::BuffCount {
                            key: ids[0],
                            tag: false,
                            count,
                        }
                    }
                    BuffLookup::Tag { query: q }
                        if !instances
                            && q.tags.len() == 1
                            && matches!(q.mode, Match::HasAny | Match::HasAll) =>
                    {
                        Calculation::BuffCount {
                            key: q.tags[0],
                            tag: true,
                            count,
                        }
                    }
                    _ => Calculation::None,
                };
                if matches!(calculation, Calculation::None) {
                    self.event_number(c, &mut s.board, key, count as f64, false);
                } else {
                    self.assign_value(c, &mut s.board, key, count as f64, |_| calculation);
                }
            }
            Op::ReadBuff {
                ref target,
                ref query,
                read,
                key,
            } => {
                let Some(to) = self.buff_read_target(c, s, target)? else {
                    return Ok(false);
                };
                let Some(b) = self
                    .w
                    .buffs
                    .owned_by(to)
                    .find(|b| b.registered && !b.dead && self.matches_effect(b.def, query))
                else {
                    return Ok(false);
                };
                let cell = self.buff_cell(c, s, b, read);
                self.assign_value(c, &mut s.board, key, cell.number, |_| cell.calculation);
            }
            Op::ExitControl => self.exit_knock_down(c.owner)?,
            Op::Physical { .. } => {
                if !self.physical(c, s, pc)? {
                    return Ok(false);
                }
            }
            Op::GrantGlobal { ref source, .. } => {
                let who = match source {
                    None => BATTLE,
                    Some(query) => {
                        let Some(id) = self.first_entity(c, s, query)? else {
                            return Ok(false);
                        };
                        id
                    }
                };
                self.add_party(pc, c, s, who)?;
            }
            Op::FinishParent => {
                let id = self
                    .w
                    .buffs
                    .iter()
                    .find(|b| c.producer == Producer::Buff(b.id))
                    .map_or(0, |b| b.global);
                if id == 0 {
                    return Ok(false);
                }
                self.end_party(id)?;
            }
            Op::Affix => {
                if !self.bind_affix(c, s, pc) {
                    return Ok(false);
                }
            }
            Op::Mark { .. } => {
                if !self.create_marker(c, s, pc)? {
                    return Ok(false);
                }
            }
            Op::ReadSp { requested, actual } => {
                let EventData::Sp { amount, .. } = s.payload.data else {
                    return Err(Fault::Unsupported("sp gain outside event"));
                };
                if requested != 0 {
                    self.write(
                        c,
                        &mut s.board,
                        requested,
                        Cell {
                            number: amount.requested,
                            ..Cell::default()
                        },
                    )?
                }
                if actual != 0 {
                    self.write(
                        c,
                        &mut s.board,
                        actual,
                        Cell {
                            number: amount.actual,
                            ..Cell::default()
                        },
                    )?
                }
            }
            Op::EnergyGain { .. }
            | Op::Sp { .. }
            | Op::RestrictEnergy { .. }
            | Op::RecoverDash { .. }
            | Op::PerfectDodge => {
                if !self.resource_action(c, s, pc)? {
                    return Ok(false);
                }
            }
            Op::Ignite {
                ref target,
                ref source,
                signal,
                key,
            } => {
                let Some(from) = self.targets(c, s, source)?.first().copied() else {
                    return Ok(false);
                };
                let mut successful = Vec::new();
                for to in self.targets(c, s, target)? {
                    if self.ignite(c, from, to, signal)? {
                        successful.push(to)
                    }
                }
                if key != 0 {
                    self.set_group(s, key, successful)
                }
            }
            Op::Presentation => {
                s.hidden.push((s.interval, c));
                self.set_presentation(c, true);
            }
            Op::Once { key, body } => {
                if s.once.contains(&pc) {
                    if key != 0 {
                        return Ok(false);
                    }
                } else {
                    s.once.push(pc);
                    let input = if key == 0 {
                        c.input
                    } else {
                        self.targets(c, s, &Target::Group { key })?
                            .first()
                            .copied()
                            .unwrap_or(NONE)
                    };
                    let passed = self.instant(Context { input, ..c }, s, body)?;
                    if key != 0 && !passed {
                        return Ok(false);
                    }
                }
            }
            Op::Archery { count, .. } => self.register_aim(c, s, pc, count)?,
            Op::Find {
                interval: Some(_), ..
            }
            | Op::Ground { .. }
            | Op::Channel { .. }
            | Op::Repeat { .. }
            | Op::Apply { aura: Some(_), .. } => self.start_activity(c, s, pc)?,
            Op::Each { ref target, body } => {
                for input in self.targets(c, s, target)? {
                    self.instant(
                        Context {
                            current: Some(input),
                            input,
                            ..c
                        },
                        s,
                        body,
                    )?;
                }
            }
            Op::Any { ref conditions } => {
                for (i, condition) in conditions.iter().enumerate() {
                    if self.test(c, s, pc, i, condition)? {
                        return Ok(true);
                    }
                }
                return Ok(false);
            }
            Op::Test { ref condition } | Op::Guard { ref condition, .. } => {
                return self.test(c, s, pc, 0, condition)
            }
            Op::Branch {
                ref condition,
                yes,
                no,
                always,
                probe,
            } => {
                let invert = probe && s.invert_next && !condition.invokes_action();
                let mut passed = self.test(c, s, pc, 0, condition)?;
                if invert {
                    s.invert_next = false;
                    passed = !passed;
                }
                let entry = if passed { yes } else { no };
                return Ok(self.execute(c, s, entry)? || always);
            }
            Op::Pull { .. }
            | Op::Merge { .. }
            | Op::Points { .. }
            | Op::Find { .. }
            | Op::Copy { .. }
            | Op::Member { .. }
            | Op::Pick { .. }
            | Op::Transferred { .. }
            | Op::Push { .. } => {
                if !self.select_into(c, s, &node.op)? {
                    return Ok(false);
                }
            }
            Op::Write {
                key,
                op,
                left,
                right,
                calculate,
            } => {
                let a = self.read(c, &s.board, left)? as f32;
                let b = self.read(c, &s.board, right)? as f32;
                let number = op.evaluate(a, b, calculate);
                if !number.is_finite() {
                    return Err(Fault::Unsupported("non-finite blackboard value"));
                }
                let rhs = self.w.calculation(c, &s.board, right);
                if matches!(op, MathOp::Assign) && !calculate {
                    self.write(
                        c,
                        &mut s.board,
                        key,
                        Cell {
                            number,
                            calculation: rhs,
                        },
                    )?;
                } else {
                    let lhs = self.w.calculation(c, &s.board, left);
                    self.write_value(c, &mut s.board, key, number, |stored| {
                        Calculation::operation(pc, op, a as f64, b as f64, stored, lhs, rhs)
                    })?;
                }
            }
            Op::Attribute { ref read } => {
                if !self.store_attribute(c, s, read)? {
                    return Ok(false);
                }
            }
            Op::HealthFloor {
                ratio,
                value,
                after,
            } => {
                let amount = self.read(c, &s.board, value)? as f32 as f64;
                self.register_floor(s, pc, c.owner, ratio, amount)?;
                if after != 0 {
                    let event = std::mem::take(&mut s.payload);
                    let modifier = s.modifier.take();
                    let result = self.instant(c, s, after);
                    s.modifier = modifier;
                    s.payload = event;
                    result?;
                }
            }
            Op::OverrideRaw {
                ref target,
                ref entries,
            } => self.override_raw(c, s, pc, target, entries)?,
            Op::Recover { ref formula } => {
                if !self.recover_vitals(c, s, pc, formula)? {
                    return Ok(false);
                }
            }
            Op::ReadHeal { requested, actual } => {
                let EventData::Heal {
                    amount: Some(amount),
                    ..
                } = s.payload.data
                else {
                    return Err(Fault::Unsupported(
                        "storeEventHealValues outside healing event",
                    ));
                };
                if requested == 0 && actual == 0 {
                    return Err(Fault::Unsupported(
                        "storeEventHealValues needs a destination",
                    ));
                }
                self.event_number(c, &mut s.board, requested, amount.requested, false);
                self.event_number(c, &mut s.board, actual, amount.actual, false);
            }
            Op::ReadDamage { key, overflow } => {
                let value = match (s.payload.data, s.payload.signal) {
                    (
                        EventData::Damage(hit),
                        Signal::takeDamage
                        | Signal::takeCriticalDamage
                        | Signal::outputDamage
                        | Signal::outputCriticalDamage,
                    ) if !overflow => hit.value,
                    _ => 0.,
                };
                self.event_number(c, &mut s.board, key, value, false);
            }
            Op::ReadShield {
                key,
                gained,
                ref target,
            } => {
                if let Some(owner) = self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|&id| !is_point(id))
                {
                    let value = if gained {
                        if let EventData::ShieldGain(value) = s.payload.data {
                            Some(value)
                        } else {
                            None
                        }
                    } else {
                        Some(self.finite_shields(owner))
                    };
                    if let Some(value) = value {
                        self.event_number(c, &mut s.board, key, value, false);
                    }
                }
            }
            Op::ShieldUi {
                ref target,
                maximum,
                current,
                remove,
            } => {
                let maximum = self.read(c, &s.board, maximum)?.trunc().max(0.);
                let current = self.read(c, &s.board, current)?.trunc().clamp(0., maximum);
                for owner in self
                    .targets(c, s, target)?
                    .into_iter()
                    .filter(|&id| !is_point(id))
                {
                    self.log.record(
                        self.w.frame,
                        Event::ShieldUi {
                            owner,
                            maximum,
                            current: if remove { 0. } else { current },
                        },
                    );
                }
            }
            Op::AdjustCooldown { ref target, .. } => {
                for owner in self.targets(c, s, target)? {
                    self.adjust_cooldown(owner, c, s, pc)?
                }
            }
            Op::Jump {
                destination,
                ref condition,
            } => {
                if self.test(c, s, pc, 0, condition)? {
                    self.request_jump(c, s, destination)?;
                } else {
                    s.waiting.push((s.interval, pc, true))
                }
            }
            Op::Refresh => self.refresh(c, &s.board)?,
            Op::Setting { ref items } => self.read_settings(c, s, items)?,
            Op::Operable { ref skills } => {
                let frame = s.local_frame.round_ties_even();
                if frame != s.boundary_frame {
                    s.boundary_frame = frame;
                    s.boundary_candidates.clear();
                }
                s.boundary_candidates.extend(skills);
                s.allowed
                    .extend(skills.iter().map(|&key| (s.interval, key)));
            }
            Op::Launch { .. } => self.launch(c, pc, s)?,
            Op::SetRemaining { ref target, value } => {
                if let Some(id) = self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|id| !is_point(*id))
                {
                    if id > self.p.actors.len() && id < BATTLE {
                        let value = self.read(c, &s.board, value)?;
                        if !value.is_finite() {
                            return Err(Fault::Unsupported(
                                "ability entity duration must be finite",
                            ));
                        }
                        let o = self.w.object_mut(id).filter(|o| o.def != 0).ok_or(
                            Fault::Unsupported("missing ability entity for duration assignment"),
                        )?;
                        if o.lifetime >= 0. {
                            let remaining = value.clamp(0., o.lifetime);
                            if (remaining - o.remaining).abs() > 0.00001 {
                                o.remaining = remaining
                            }
                        }
                    }
                }
            }
            Op::Spawn { .. } => self.spawn(c, pc, s)?,
            Op::FindChildren { .. } => {
                if !self.find_children(c, pc, s)? {
                    return Ok(false);
                }
            }
            Op::SetEntityTargets { ref target } => {
                if self.w.object(c.owner).is_none_or(|o| o.def == 0) {
                    return Ok(false);
                }
                let group = self.targets(c, s, target)?;
                let o = self.w.object_mut(c.owner).unwrap();
                o.ctx.input = group.first().copied().unwrap_or(NONE);
                o.targets = group;
            }
            Op::StartEntitySkill { key } => self.start_named_child(c, key)?,
            Op::IgnoreGlobal { .. } => self.set_ignore_action(c, pc, s)?,
            Op::Interrupt { ref target } => {
                if let Some(&id) = self.targets(c, s, target)?.first() {
                    if c.skill > 0 && id == c.owner {
                        s.interrupted = true
                    } else {
                        self.interrupt(id, 0, false)?
                    }
                }
            }
            Op::Interruptible => s.interruptible = true,
            Op::FinishOwner { ref target } => {
                for id in self.targets(c, s, target)? {
                    self.finish_owner(id)?;
                }
            }
            Op::Damage {
                hit,
                ref target,
                explicit,
                always,
            } => {
                if !self.damage_action(c, s, hit, target, explicit, always)? {
                    return Ok(false);
                }
            }
            Op::Clock { .. } => self.clock_action(c, pc, s)?,
            Op::PassiveUi { ref target, value } => {
                if let Some(to) = self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|&v| !is_point(v))
                {
                    self.log.record(
                        self.w.frame,
                        Event::PassiveUi {
                            source: c.source,
                            target: to,
                            value: self.read(c, &s.board, value)?,
                        },
                    )
                }
            }
            Op::Distance {
                ref source,
                ref target,
                key,
            } => {
                // 当前正式模拟只保留逻辑目标。两端均解析为实体时距离为零，解析失败不覆写。
                if self
                    .targets(c, s, source)?
                    .into_iter()
                    .any(|id| !is_point(id))
                    && self
                        .targets(c, s, target)?
                        .into_iter()
                        .any(|id| !is_point(id))
                {
                    self.write(c, &mut s.board, key, Cell::default())?
                }
            }
            Op::Apply { ref target, .. } => {
                for to in self.targets(c, s, target)? {
                    self.apply_to(c, s, pc, to, &mut Vec::new())?;
                }
            }
            Op::Remove {
                count,
                limited,
                ref target,
                ref source,
                ref filter,
                specific,
                reason,
                ref ids,
                ref tags,
                mode,
            } => {
                let owners = self.targets(c, s, target)?;
                let sources = self.targets(c, s, filter)?;
                let from = self
                    .targets(c, s, source)?
                    .first()
                    .copied()
                    .unwrap_or(c.source);
                let limit = if limited {
                    self.read(c, &s.board, count)?.trunc() as usize
                } else {
                    usize::MAX
                };
                for owner in owners {
                    if !tags.is_empty() {
                        let batch = self
                            .w
                            .buffs
                            .iter()
                            .filter(|b| {
                                b.registered
                                    && !b.dead
                                    && b.owner == owner
                                    && (!specific || sources.first() == Some(&b.ctx.source))
                                    && matches(tags, mode, |k| {
                                        self.p.effects[b.def - 1].tags.contains(&k)
                                    })
                            })
                            .map(|b| b.id)
                            .collect::<Vec<_>>();
                        self.remove_batch(&batch, limit, reason, from, c.cast)?;
                    }
                    for id in ids {
                        let batch = self
                            .w
                            .buffs
                            .iter()
                            .filter(|b| {
                                b.registered
                                    && !b.dead
                                    && b.owner == owner
                                    && (!specific || sources.first() == Some(&b.ctx.source))
                                    && self.p.effects[b.def - 1].id == *id
                            })
                            .map(|b| b.id)
                            .collect::<Vec<_>>();
                        self.remove_batch(&batch, limit, reason, from, c.cast)?;
                    }
                }
            }
            Op::ForceStatus { .. } => {
                if !self.force_status(c, s, pc)? {
                    return Ok(false);
                }
            }
            Op::CharacterSignal {
                event,
                element,
                ref source,
            } => {
                let selected = match source {
                    Some(query) => self.first_entity(c, s, query)?,
                    None => (s.payload.signal != 0).then_some(s.payload.source),
                };
                let source =
                    selected.ok_or(Fault::Unsupported("missing character infliction source"))?;
                self.character_signal(c.owner, source, event, element)?;
            }
            Op::CharacterInflict { .. } => {
                if !self.character_infliction(c, s, pc)? {
                    return Ok(false);
                }
            }
            Op::Inflict {
                ref source,
                ref target,
                ref rule,
            } => {
                let from = match source {
                    None => Some(self.effect_operator(c, rule.who)),
                    Some(query) => self.first_entity(c, s, query)?,
                };
                if let Some(source) = from {
                    for selected in self.targets(c, s, target)? {
                        if !is_point(selected) {
                            self.inflict(
                                Context { source, ..c },
                                selected,
                                rule,
                                self.w.action_transfer(c, s.payload),
                            )?;
                        }
                    }
                }
            }
            Op::Burst { element } => self.spell_burst_events(c, element)?,
            Op::CatalogBurst {
                element,
                hit,
                ref setting,
            } => self.catalog_burst(c, element, hit, setting)?,
            Op::TeamEnergy { coefficient } => self.team_energy(c, coefficient)?,
            Op::FinisherSp {
                ref from,
                ref target,
                coef,
                source,
                method,
            } => {
                let Some(actor) = self
                    .targets(c, s, from)?
                    .into_iter()
                    .find(|id| !is_point(*id))
                else {
                    return Ok(false);
                };
                let Some(enemy) = self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|id| !is_point(*id))
                    .and_then(enemy_index)
                else {
                    return Ok(false);
                };
                let recovery = self.p.enemies[enemy].finisher_sp;
                let factor = self.read(c, &s.board, coef)? as f32;
                let gain = (recovery * factor as f64) as f32;
                self.gain_sp(
                    Context { source: actor, ..c },
                    gain as f64,
                    false,
                    source,
                    method,
                )?;
            }
            Op::SkillType { .. }
            | Op::Basic { .. }
            | Op::ChangeSlot { .. }
            | Op::MultiDash { .. }
            | Op::Gait { .. }
            | Op::ActionMode { .. }
            | Op::InheritAttack => self.slot_action(c, s, pc)?,
            Op::PostSkill { .. } => {
                if !self.post_skill(c, s, pc)? {
                    return Ok(false);
                }
            }
            Op::AdoptEventSkill => {
                if !self.adopt_event_skill(c, s) {
                    return Ok(false);
                }
            }
            Op::ComboWindow { .. } | Op::ComboLock { .. } | Op::ComboRing { .. } => {
                if !self.combo_action(c, s, pc)? {
                    return Ok(false);
                }
            }
            Op::Dashable => s.dashable = true,
            Op::Animation {
                duration, blend, ..
            } => {
                s.animations.retain(|a| a.pc != pc);
                s.animations.push(timeline::Animation {
                    ctx: c,
                    pc,
                    interval: s.interval,
                    remaining: duration as f32 - blend as f32,
                });
            }
        }
        Ok(true)
    }
}
