//! 录制与手排共享同一帧的战斗现场。这里只处理玩家可以提交的命令及其缓存。
use super::*;

#[derive(Clone, Default)]
pub struct Playback {
    next: usize,
    pub authored: Vec<usize>,
    held: Vec<HeldButton>,
    slot: Option<PendingSlot>,
    held_attack: Option<usize>,
    attack: Option<PendingAttack>,
}

#[derive(Clone)]
struct HeldButton {
    actor: usize,
    press: usize,
    ultimate: bool,
    elapsed: f64,
    last: f64,
}

#[derive(Clone, Copy)]
struct Command {
    actor: usize,
    press: usize,
    key: usize,
    action: usize,
}

#[derive(Clone, Copy)]
struct PendingSlot {
    command: Command,
    issued: i32,
    target: usize,
    remaining: f64,
}

#[derive(Clone, Copy)]
struct PendingAttack {
    actor: usize,
    press: usize,
    route: slots::AttackRoute,
    remaining: f64,
}

enum Readiness {
    Unavailable,
    Waiting,
    Ready(Context),
}

impl<'a> Engine<'a> {
    // 切换主控、闪避、跳跃和技能输入分阶段读取同一条记录，技能阶段结束才消费。
    pub fn recorded_frame(&self) -> Option<&'a RecordedFrame> {
        let cursor = self.w.schedule.playback.as_ref()?.next;
        self.timeline
            .recording
            .as_ref()?
            .frames
            .get(cursor)
            .filter(|s| s.frame == self.w.frame)
    }

    pub fn jump_probe_complete(&self) -> bool {
        let Some(recording) = &self.timeline.recording else {
            return false;
        };
        let Some(probe) = &recording.probe else {
            return false;
        };
        self.w.frame >= recording.from - 1
            && !probe.iter().any(|anchor| {
                self.w.members[anchor.actor - 1]
                    .ability
                    .jump
                    .is_some_and(|j| j.start == anchor.frame)
            })
    }

    pub fn submit_recording(&mut self) -> Result {
        let recording = self.timeline.recording.as_ref().unwrap();
        let frame = self.recorded_frame();
        let mut state = self.w.schedule.playback.take().unwrap();
        let prefix = self.w.frame < recording.from;
        if frame.is_some()
            || !state.held.is_empty()
            || state.slot.is_some()
            || state.held_attack.is_some()
            || state.attack.is_some()
        {
            state.buttons(self, frame, prefix)?;
            state.basic_attack(self, frame, prefix, recording.probe.is_some())?;
        }
        state.next += usize::from(frame.is_some());
        state.authored.clear();
        self.w.schedule.playback = Some(state);
        Ok(())
    }

    fn accepts_button(&self, actor: usize) -> bool {
        !self.w.presentation && self.alive(actor)
    }

    pub fn can_select_skill(&self, actor: usize, key: usize) -> bool {
        matches!(self.recorded_skill(actor, key, false), Readiness::Ready(_))
    }

    // 选择按钮模式时只查标签、冷却和资源。动作打断、闪避窗口到实际提交时才检查。
    fn recorded_skill(&self, actor: usize, key: usize, start: bool) -> Readiness {
        let Some(binding) = self.skill_binding(actor, key) else {
            return Readiness::Unavailable;
        };
        if binding.program == 0 || !self.accepts_button(actor) || self.blocker(actor, key).is_some()
        {
            return Readiness::Unavailable;
        }
        let c = self.skill_context(actor, binding.program, 0);
        if start {
            let center = &self.w.members[actor - 1].center;
            if self.native_type(actor, key) == Native::attack
                && (center.attack_input_blocked() || center.attack_transition_blocked())
            {
                return Readiness::Waiting;
            }
            match self.input_interruption(c, key) {
                Some(Event::InterruptionUnknown { .. }) => return Readiness::Unavailable,
                Some(_) => return Readiness::Waiting,
                None => {}
            }
        }
        if !self.skill_can_cast(actor, key) || !self.can_pay(c) {
            return Readiness::Waiting;
        }
        Readiness::Ready(c)
    }

    fn button_mode(&self, actor: usize) -> Option<bool> {
        self.accepts_button(actor).then(|| {
            self.player_slot(actor, Category::ultimate)
                .is_some_and(|key| self.can_select_skill(actor, key))
        })
    }

    fn start_command(&mut self, command: Command, mut c: Context) -> Result {
        let Command {
            actor,
            key,
            action,
            press,
        } = command;
        let switch = self.p.skills[c.skill - 1].switch_to_center
            && actor != self.w.main
            && action != Category::basicAttack;
        if switch && self.tag_query(actor, &self.p.control.enter) {
            return Ok(());
        }
        // 录制在运行时才确定施放。用静态来源表之后的编号区分每次按键，
        // 使沿用上一次施法快照的动作仍能追溯到本次输入。
        let origin = self.timeline.origin_keys.len() + self.w.casts.len();
        c.cast = self
            .w
            .register_cast(c.skill, origin, skills::CastBinding::Recorded);
        self.log.record(
            self.w.frame,
            Event::PlayerCast {
                cast: c.cast,
                origin,
                actor,
                press,
                skill: c.skill,
                action,
            },
        );
        if switch {
            self.change_control(actor, c.cast, true)?;
        }
        let jump = if action == Category::basicAttack && self.air_attack(actor) == Some(key) {
            self.w.members[actor - 1].ability.jump.map(|j| j.start)
        } else {
            None
        };
        if jump.is_some() {
            if !self.start_plunge(c)? {
                return Ok(());
            }
        } else {
            self.prepare_operator_identity(c.cast, actor, 0);
            let selection = if action == Category::comboSkill {
                let Some(selection) = self.combo_start(c)? else {
                    return Ok(());
                };
                Some(selection)
            } else {
                None
            };
            self.start_operator_skill(
                c,
                skills::CastRequest::Player(selection.as_ref().map(|v| &v.window)),
            )?;
            if let Some(selected) = selection {
                self.combo_end(c, selected)
            }
        }
        self.log.record(
            self.w.frame,
            Event::PlayerSkill {
                cast: c.cast,
                skill: key,
                jump: jump.unwrap_or(-1),
            },
        );
        Ok(())
    }
}

impl Playback {
    // 手排输入已在本帧先提交，同一动作不能再次受理。连携按钮全队共用。
    fn overlaps(&self, e: &Engine<'_>, command: Command) -> bool {
        self.authored.iter().any(|&index| {
            let input = &e.timeline.inputs[index];
            (input.actor == command.actor
                && (input.action == command.action
                    || e.p.skills[input.skill - 1].id == command.key))
                || (command.action == Category::comboSkill && input.action == command.action)
        })
    }

    // 仅“仍在等待”的命令保留缓存，不可用和已受理都会消耗此次按压。
    fn try_button(
        &self,
        e: &mut Engine<'_>,
        command: Command,
        prefix: bool,
        target: Option<usize>,
    ) -> Result<bool> {
        if self.overlaps(e, command) {
            return Ok(false);
        }
        match e.recorded_skill(command.actor, command.key, true) {
            Readiness::Waiting => return Ok(true),
            Readiness::Ready(mut c) if !prefix => {
                if let Some(target) = target {
                    c.input = target;
                }
                e.start_command(command, c)?;
            }
            _ => {}
        }
        Ok(false)
    }

    fn cast_slot(
        &mut self,
        e: &mut Engine<'_>,
        actor: usize,
        action: usize,
        press: usize,
        prefix: bool,
    ) -> Result {
        let Some((key, cache)) = e.player_slot_state(actor, action) else {
            return Ok(());
        };
        let Readiness::Ready(c) = e.recorded_skill(actor, key, false) else {
            return Ok(());
        };
        let controlled = e.w.main == actor;
        if controlled {
            self.slot = None;
            self.attack = None;
        }
        let command = Command {
            actor,
            key,
            action,
            press,
        };
        if self.try_button(e, command, prefix, None)? && controlled {
            self.slot = Some(PendingSlot {
                command,
                issued: e.w.frame,
                target: c.input,
                remaining: cache.unwrap_or(if action == Category::ultimate {
                    0.01
                } else {
                    e.p.control.commands.normal_skill
                }),
            });
        }
        Ok(())
    }

    fn cast_combo(&self, e: &mut Engine<'_>, press: usize, prefix: bool) -> Result {
        let Some((actor, window)) = e.first_combo() else {
            return Ok(());
        };
        if e.combo_locked() {
            return Ok(());
        }
        let key = if window.slot == 0 {
            window.skill
        } else {
            e.current_slot(actor, window.slot)
                .ok_or(Fault::Unsupported("missing combo slot"))?
        };
        self.try_button(
            e,
            Command {
                actor,
                key,
                action: Category::comboSkill,
                press,
            },
            prefix,
            None,
        )?;
        Ok(())
    }

    fn advance_held(&mut self, e: &mut Engine<'_>, time: f64, prefix: bool) -> Result {
        let timing = &e.p.control.commands;
        let mut i = 0;
        while i < self.held.len() {
            let button = &mut self.held[i];
            if !e.w.presentation {
                button.elapsed += (time - button.last).max(0.)
            }
            button.last = time;
            if button.elapsed > timing.cancel * 1e6 + 1e-6 {
                self.held.remove(i);
            } else if button.ultimate && button.elapsed > timing.ultimate * 1e6 + 1e-6 {
                let button = self.held.remove(i);
                if let Some(ultimate) = e.button_mode(button.actor) {
                    let action = if ultimate {
                        Category::ultimate
                    } else {
                        Category::battleSkill
                    };
                    self.cast_slot(e, button.actor, action, button.press, prefix)?;
                }
            } else {
                i += 1
            }
        }
        Ok(())
    }

    fn buttons(
        &mut self,
        e: &mut Engine<'_>,
        sample: Option<&RecordedFrame>,
        prefix: bool,
    ) -> Result {
        for button in sample.into_iter().flat_map(|s| &s.buttons) {
            self.advance_held(e, button.time_us, prefix)?;
            let press = button.press;
            match button.edge {
                ButtonEdge::Combo => self.cast_combo(e, press, prefix)?,
                ButtonEdge::Ultimate { actor } => {
                    self.cast_slot(e, actor, Category::ultimate, press, prefix)?
                }
                ButtonEdge::Press { actor } => {
                    for held in &mut self.held {
                        if held.actor != actor {
                            held.ultimate = false
                        }
                    }
                    if let Some(ultimate) = e.button_mode(actor) {
                        let next = HeldButton {
                            actor,
                            press,
                            ultimate,
                            elapsed: 0.,
                            last: button.time_us,
                        };
                        if let Some(old) = self.held.iter_mut().find(|h| h.actor == actor) {
                            *old = next
                        } else {
                            self.held.push(next)
                        }
                    }
                }
                ButtonEdge::Release { actor } | ButtonEdge::Cancel { actor } => {
                    if let Some(i) = self
                        .held
                        .iter()
                        .position(|h| h.actor == actor && h.press == press)
                    {
                        self.held.remove(i);
                        if matches!(button.edge, ButtonEdge::Release { .. }) {
                            self.cast_slot(e, actor, Category::battleSkill, press, prefix)?;
                        }
                    }
                }
            }
        }
        self.advance_held(e, e.w.frame as f64 * 1e6 / 30., prefix)?;
        if let Some(mut pending) = self.slot.take() {
            let command = pending.command;
            if pending.issued == e.w.frame {
                self.slot = Some(pending);
            } else {
                pending.remaining -= e.global_and_local_delta(command.actor);
                if command.actor == e.w.main
                    && pending.remaining > 1e-5
                    && e.player_slot(command.actor, command.action) == Some(command.key)
                    && !sample.is_some_and(|s| {
                        s.attacks
                            .iter()
                            .any(|v| matches!(v, AttackEdge::Press { .. }))
                    })
                    && self.try_button(e, command, prefix, Some(pending.target))?
                {
                    self.slot = Some(pending);
                }
            }
        }
        if prefix {
            for &index in &self.authored {
                let input = &e.timeline.inputs[index];
                if matches!(input.action, Category::battleSkill | Category::ultimate) {
                    self.held.retain(|v| v.actor != input.actor);
                    if self.slot.is_some_and(|p| {
                        p.command.actor == input.actor && p.command.action == input.action
                    }) {
                        self.slot = None
                    }
                }
            }
        }
        Ok(())
    }

    fn basic_attack(
        &mut self,
        e: &mut Engine<'_>,
        sample: Option<&RecordedFrame>,
        prefix: bool,
        probe: bool,
    ) -> Result {
        let mut pressed = None;
        for edge in sample.into_iter().flat_map(|s| &s.attacks) {
            match edge {
                AttackEdge::Press { press } => {
                    self.held_attack = Some(*press);
                    pressed = self.held_attack;
                }
                AttackEdge::Release => self.held_attack = None,
                AttackEdge::Reset => {
                    self.held_attack = None;
                    pressed = None;
                    self.attack = None;
                }
            }
        }
        let actor = e.w.main;
        if actor == 0 {
            self.attack = None;
            return Ok(());
        }
        if let Some(pending) = &mut self.attack {
            pending.remaining -= e.global_and_local_delta(actor);
            if pending.actor != actor || pending.remaining <= 1e-5 {
                self.attack = None;
            }
        }
        if let Some(press) = self
            .held_attack
            .or(pressed)
            .filter(|_| self.slot.is_none() && !e.p.actors[actor - 1].attacks.is_empty())
        {
            let active =
                e.w.skills
                    .iter()
                    .find(|r| r.ctx.owner == actor)
                    .map(|r| r.ctx.cast);
            let route = if e.in_air(actor) {
                slots::AttackRoute::fixed(e.air_attack(actor).unwrap_or(0))
            } else {
                e.basic_route(actor, active)
            };
            if route.skill != 0 {
                let remaining = e.w.members[actor - 1].center.attack_cache(
                    &e.p.control.commands,
                    active.is_some(),
                    route.cache,
                );
                self.attack = Some(PendingAttack {
                    actor,
                    press,
                    route,
                    remaining,
                });
            }
        }
        let Some(pending) = self.attack.take() else {
            return Ok(());
        };
        let press = pending.press;
        if sample.is_some_and(|s| s.consumed.contains(&press)) {
            return Ok(());
        }
        let key = e.available_finisher(actor).unwrap_or(pending.route.skill);
        let command = Command {
            actor,
            press,
            key,
            action: Category::basicAttack,
        };
        let submit = !prefix || (probe && e.air_attack(actor) == Some(pending.route.skill));
        if (!submit && self.overlaps(e, command)) || !e.valid_attack_route(actor, pending.route) {
            return Ok(());
        }
        if e.in_air(actor) {
            if e.air_attack(actor) != Some(key) {
                return Ok(());
            }
        } else if e.p.actors[actor - 1]
            .plunge
            .as_ref()
            .is_some_and(|p| p.end == key)
        {
            return Ok(());
        }
        match e.recorded_skill(actor, key, true) {
            Readiness::Ready(c) if submit => e.start_command(command, c)?,
            Readiness::Waiting => self.attack = Some(pending),
            _ => {}
        }
        Ok(())
    }
}
