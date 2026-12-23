use super::*;

impl Engine<'_> {
    pub fn manual_control(&mut self) -> Result {
        if let Some(next) = self
            .timeline
            .switches
            .get(self.w.next_control)
            .filter(|s| s.frame == self.w.frame)
        {
            self.w.next_control += 1;
            return self.change_control(next.actor, 0, false);
        }
        let Some(request) = self.recorded_frame().and_then(|s| s.control.as_ref()) else {
            return Ok(());
        };
        let old = self.w.main;
        if self.w.presentation || old == 0 || self.tag_query(old, &self.p.control.leave) {
            return Ok(());
        }
        let actor = match &request.target {
            ControlTarget::Actor { actor } => *actor,
            ControlTarget::Next { rotation } => {
                let start = rotation
                    .iter()
                    .position(|&id| id == old)
                    .map_or(0, |n| n + 1);
                let Some(&id) = rotation[start..]
                    .iter()
                    .chain(&rotation[..start])
                    .find(|&&id| id != old && self.alive(id))
                else {
                    return Ok(());
                };
                id
            }
        };
        if actor != old
            && self.alive(actor)
            && self.w.members[actor - 1]
                .center
                .switch_ready
                .is_none_or(|f| self.w.frame >= f)
            && !self.tag_query(actor, &self.p.control.enter)
        {
            self.change_control(actor, 0, false)?;
            self.log.record(
                self.w.frame,
                Event::PlayerSwitch {
                    actor,
                    press: request.press,
                },
            );
        }
        Ok(())
    }
    pub fn tag_query(&self, actor: usize, query: &TagFilter) -> bool {
        conditions::matches(&query.tags, query.mode, |key| self.tagged(actor, key))
    }
    // 手动切人发生在资源更新前，技能引起的切人发生在输入判定前。
    // 先完成新旧主控的状态变更，再按队伍顺序通知监听器。
    pub fn change_control(&mut self, next: usize, cast: usize, by_skill: bool) -> Result {
        let old = self.w.main;
        if next == old {
            return Ok(());
        }
        if cast == 0 && self.w.presentation {
            self.log.record(
                self.w.frame,
                Event::ControlBlocked {
                    actor: if next == 0 { old } else { next },
                },
            )
        }
        let mut changes = [old, next];
        changes.sort_unstable();
        if old != 0 && next != 0 {
            for id in changes {
                if id == old && by_skill {
                    continue;
                }
                let query = if id == old {
                    &self.p.control.leave
                } else {
                    &self.p.control.enter
                };
                if self.tag_query(id, query) {
                    self.log.record(
                        self.w.frame,
                        Event::ControlTag {
                            actor: next,
                            blocked_actor: id,
                            cast,
                            by_skill,
                        },
                    )
                }
            }
        }
        if let Some(seconds) = self.p.control.switch_seconds {
            if old != 0 && next != 0 {
                self.w.members[next - 1].center.switch_ready = None;
                if !self.tag_query(next, &self.p.control.keep) {
                    self.w.members[old - 1].center.switch_ready =
                        Some(self.w.frame + (seconds * 30.).ceil() as i32);
                }
            }
        }
        self.w.main = next;
        for actor in changes.into_iter().filter(|&v| v != 0) {
            self.w.members[actor - 1].chain = AttackChain::default();
            if actor == next && !self.tag_query(actor, &self.p.control.keep) {
                self.interrupt(actor, 0, true)?
            }
            if actor != next {
                self.leave_dash(actor)?
            }
        }
        for actor in changes.into_iter().filter(|&v| v != 0) {
            let signal = if actor == next {
                Signal::ownerSwitchToCenter
            } else {
                Signal::ownerSwitchToGuard
            };
            self.dispatch(
                actor,
                signal,
                Payload {
                    source: actor,
                    target: actor,
                    ..Payload::default()
                },
            )?;
        }
        if cast != 0 {
            self.log
                .record(self.w.frame, Event::Control { cast, by_skill })
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
pub(super) struct SkillBlock<'a> {
    gate: &'a InputGate,
    // 通用限制先于选技诊断，只有按技能类型判断的限制需要上报类型。
    native: Option<usize>,
}

impl<'a> Engine<'a> {
    pub(super) fn blocker(&self, owner: usize, key: usize) -> Option<SkillBlock<'a>> {
        let gates = self.p.control.gates.as_ref()?;
        let blocked = |gate: &'a InputGate| self.tag_query(owner, &gate.filter).then_some(gate);
        if let Some(gate) = blocked(&gates.any).or_else(|| blocked(&gates.channeling)) {
            return Some(SkillBlock { gate, native: None });
        }
        let native = self.native_type(owner, key);
        let gate = match native {
            Native::attack | Native::breakingAttack => blocked(&gates.disarmed),
            Native::normalSkill => blocked(&gates.silence)
                .or_else(|| {
                    if self.skill_binding(owner, key).is_some_and(|d| d.additional) {
                        None
                    } else {
                        blocked(&gates.normal_except_additional)
                    }
                })
                .or_else(|| {
                    if self.player_slot(owner, Category::battleSkill) == Some(key) {
                        blocked(&gates.normal)
                    } else {
                        None
                    }
                }),
            Native::comboSkill => blocked(&gates.silence).or_else(|| blocked(&gates.combo)),
            Native::extraActiveSkill | Native::ultimateSkill => blocked(&gates.silence),
            Native::dodge => blocked(&gates.dash),
            _ => None,
        }?;
        Some(SkillBlock {
            gate,
            native: Some(native),
        })
    }

    fn gate_report(&mut self, c: Context, assessed: usize, block: SkillBlock<'_>) {
        let gate = block.gate;
        let mut tags = Vec::new();
        if matches!(gate.filter.mode, Match::HasAny | Match::HasAll) {
            let mut covered = Vec::new();
            for candidate in &gate.candidates {
                if self.exact_operator_tag(c.owner, candidate.key) {
                    tags.push(candidate.key);
                    covered.extend_from_slice(&candidate.roots);
                }
            }
            for &root in &gate.filter.tags {
                if !covered.contains(&root) && self.tagged(c.owner, root) {
                    tags.push(root);
                }
            }
        }
        self.log.record(
            self.w.frame,
            Event::SkillGate {
                cast: c.cast,
                assessed,
                native: block.native.unwrap_or(0),
                gate: gate.name,
                tags,
            },
        );
    }

    // 处决先按按钮选技条件筛选。中断窗口只在确定实际候选技能后判断。
    pub fn available_finisher(&self, owner: usize) -> Option<usize> {
        if self.w.presentation || !self.alive(owner) || self.in_air(owner) {
            return None;
        }
        let actor = &self.p.actors[owner - 1];
        let target = self.w.main_enemy();
        if target == NONE
            || !self.tagged(target, self.p.control.finisher_enabled)
            || self.tagged(owner, self.p.control.finisher_disabled)
        {
            return None;
        }
        let key = *actor
            .attacks
            .iter()
            .find(|&&v| self.native_type(owner, v) == Native::breakingAttack)?;
        self.can_select_skill(owner, key).then_some(key)
    }

    // Ok(None) 表示地面下落攻击自带起跳，不能作为普通连段匹配。
    pub fn input_resolution(
        &self,
        c: Context,
        action: usize,
    ) -> std::result::Result<Option<usize>, usize> {
        let owner = c.owner;
        let actor = &self.p.actors[owner - 1];
        let k = &self.p.skills[c.skill - 1];
        if action == Category::comboSkill {
            if let Some((first, w)) = self.first_combo() {
                if first == owner && w.slot == 0 {
                    return Ok(Some(w.skill));
                }
            }
        }
        let basic = !actor.attacks.is_empty()
            && (action == Category::basicAttack || (action == 0 && actor.attacks.contains(&k.id)));
        let route = self
            .skill_slot(owner, k.id)
            .filter(|v| v.routed && (action == 0 || action == v.category));
        if basic && route.is_some() {
            return Err(1);
        }
        if let Some(v) = route {
            return self.current_slot(owner, v.key).map(Some).ok_or(2);
        }
        if !basic {
            return Err(
                if actor.attacks.is_empty() && !actor.slots.iter().any(|v| v.routed) {
                    0
                } else {
                    2
                },
            );
        }
        if self.in_air(owner) {
            return Err(3);
        }
        if k.category == Category::plungingAttack {
            return Ok(None);
        }
        if let Some(key) = self.available_finisher(owner) {
            return Ok(Some(key));
        }
        let active = self
            .w
            .skills
            .iter()
            .find(|r| r.ctx.owner == owner)
            .map(|r| r.ctx.cast);
        let key = self.basic_route(owner, active).skill;
        if key == 0 {
            Err(4)
        } else {
            Ok(Some(key))
        }
    }

    // 手排始终提交输入指定的技能。按钮映射只决定诊断中检查哪个技能的标签和打断优先级。
    pub fn diagnose_input(&mut self, c: Context, action: usize) {
        let k = &self.p.skills[c.skill - 1];
        let mut issue = false;
        if self.native_type(c.owner, k.id) == Native::attack {
            let state = &self.w.members[c.owner - 1].center;
            let input = state.attack_input_blocked();
            let transition = state.attack_transition_blocked();
            if input || transition {
                issue = true;
                self.log.record(
                    self.w.frame,
                    Event::DashBlocked {
                        cast: c.cast,
                        id: state.id,
                        input,
                        transition,
                    },
                );
            }
        }
        let resolution = self.input_resolution(c, action);
        let assessed = resolution.ok().flatten().unwrap_or(k.id);
        let blocker = self.blocker(c.owner, assessed);
        if let Some(block) = blocker.filter(|b| b.native.is_none()) {
            self.gate_report(c, assessed, block)
        }
        if self.w.presentation {
            self.log
                .record(self.w.frame, Event::BlockedPresentation { cast: c.cast })
        }
        match resolution {
            Ok(Some(key)) if key != k.id => self.log.record(
                self.w.frame,
                Event::Mismatch {
                    cast: c.cast,
                    skill: key,
                },
            ),
            Err(reason) => self.log.record(
                self.w.frame,
                Event::InputUnknown {
                    cast: c.cast,
                    reason,
                    action,
                },
            ),
            _ => (),
        }
        if let Some(block) = blocker.filter(|b| b.native.is_some()) {
            self.gate_report(c, assessed, block)
        }
        issue |=
            self.w.presentation || blocker.is_some() || resolution.is_err() || assessed != k.id;
        if let Some(event) = self.input_interruption(c, assessed) {
            issue = true;
            self.log.record(self.w.frame, event);
        }
        self.w.casts[c.cast - 1].input_issue = issue;
    }

    // 一次性接续与手排诊断使用同一套打断规则。试探阶段不发布诊断。
    pub fn input_interruption(&self, c: Context, assessed: usize) -> Option<Event> {
        let current = self.w.skills.iter().find(|v| v.ctx.owner == c.owner)?;
        let k = &self.p.skills[c.skill - 1];
        let old = &self.p.skills[current.ctx.skill - 1];
        let (transition, kind) = if assessed == k.id {
            (k.transition, k.category)
        } else {
            self.skill_binding(c.owner, assessed)
                .map_or((assessed, 0), |v| (v.transition, v.category))
        };
        if current
            .scope
            .allowed
            .iter()
            .any(|&(_, id)| id == transition)
            || kind == Category::plungingAttack
            || slots::priority(self.native_type(c.owner, assessed))
                > slots::priority(self.native_type(c.owner, old.id))
        {
            return None;
        }
        match self.can_interrupt(current) {
            Some(true) => None,
            Some(false) => Some(Event::Blocked {
                cast: c.cast,
                current_cast: current.ctx.cast,
                timeline_frame: current.scope.local_frame.round_ties_even(),
                assessed,
            }),
            None => Some(Event::InterruptionUnknown {
                cast: c.cast,
                assessed,
            }),
        }
    }
}
