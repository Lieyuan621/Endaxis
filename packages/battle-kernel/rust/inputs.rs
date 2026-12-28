use super::*;
use casts::CastBinding;
use std::sync::Arc;

/// 施放身份和程序索引永不随拖动改变。只有固定输入和连续组首个启用的成员进入排程。
#[derive(Clone, Copy)]
struct Anchor {
    input: usize,
    group: Option<usize>,
}

#[derive(Clone, Copy)]
enum Submission {
    Fixed(Option<usize>),
    Group(usize),
    Trial,
}

#[derive(Clone, Default)]
pub struct Schedule {
    frames: Vec<i32>,
    anchors: Vec<Anchor>,
    /// 输入序号只在本次排程内有效，登记后的施法编号在整场战斗中不变。
    casts: Vec<usize>,
    cursor: usize,
    groups: Vec<Group>,
    markers: MarkerProgress,
    edited: Option<Arc<InputTimeline>>,
    pub trial: planning::TrialProgress,
    pub playback: Option<Box<recording::Playback>>,
}

impl Schedule {
    pub fn new(p: &InputTimeline) -> Self {
        let mut members = vec![None; p.inputs.len()];
        for (group, chain) in p.groups.iter().enumerate() {
            for &cast in &chain.casts {
                members[cast - 1] = Some(group);
            }
        }
        let reserved = p.trial.as_ref().map(|trial| {
            let mut deferred = vec![false; p.inputs.len()];
            for &input in &trial.casts[1..] {
                deferred[input - 1] = true;
            }
            deferred
        });
        let anchors = members
            .into_iter()
            .enumerate()
            .filter_map(|(input, group)| {
                if reserved.as_ref().is_some_and(|v| v[input])
                    || group.is_some_and(|i| p.groups[i].casts[0] != input + 1)
                {
                    return None;
                }
                Some(Anchor { input, group })
            })
            .collect();
        Self {
            frames: p.inputs.iter().map(|input| input.frame).collect(),
            anchors,
            casts: vec![0; p.inputs.len()],
            playback: p.recording.as_ref().map(|_| Box::default()),
            cursor: 0,
            groups: vec![Group::default(); p.groups.len()],
            markers: MarkerProgress::default(),
            edited: None,
            trial: planning::TrialProgress::default(),
        }
    }

    pub fn timeline<'a>(&'a self, original: &'a InputTimeline) -> &'a InputTimeline {
        self.edited.as_deref().unwrap_or(original)
    }

    pub fn frames(&self) -> &[i32] {
        &self.frames
    }

    pub fn edited_timeline(&self) -> Option<Arc<InputTimeline>> {
        self.edited.clone()
    }

    pub fn next_input(&self) -> Option<usize> {
        self.anchors.get(self.cursor).map(|entry| entry.input)
    }

    fn due(&mut self, frame: i32) -> Option<Anchor> {
        let anchor = *self.anchors.get(self.cursor)?;
        if self.frames[anchor.input] > frame {
            return None;
        }
        self.cursor += 1;
        Some(anchor)
    }

    /// 只有未提交的锚点可移动，组内后续成员的实际提交时机由接续条件决定。
    pub fn retime(&mut self, original: &InputTimeline, input: usize, frame: i32) -> bool {
        let p = self.edited.as_deref().unwrap_or(original);
        let pending = &mut self.anchors[self.cursor..];
        let Some(anchor) = pending.iter().find(|a| a.input == input) else {
            return false;
        };
        if let Some(group) = anchor.group {
            for &cast in &p.groups[group].casts {
                self.frames[cast - 1] = frame;
            }
        } else {
            self.frames[input] = frame;
        }
        pending.sort_unstable_by_key(|a| (self.frames[a.input], p.inputs[a.input].order, a.input));
        true
    }
}

#[derive(Clone, Default)]
struct Group {
    next: usize,
    stopped: bool,
}

/// 这些游标与已提交的技能一起恢复。拾取由光环在当帧按需匹配，不占用跨帧游标。
#[derive(Clone, Copy, Default)]
struct MarkerProgress {
    switch: usize,
    targets: usize,
    items: usize,
    external: usize,
    dashes: usize,
}

fn due<'a, T>(queue: &'a [T], cursor: &mut usize, ready: impl Fn(&T) -> bool) -> &'a [T] {
    let start = *cursor;
    while queue.get(*cursor).is_some_and(&ready) {
        *cursor += 1;
    }
    &queue[start..*cursor]
}

impl Schedule {
    pub fn control_at(&mut self, timeline: &InputTimeline, frame: i32) -> Option<usize> {
        let next = timeline
            .switches
            .get(self.markers.switch)
            .filter(|s| s.frame == frame)?;
        self.markers.switch += 1;
        Some(next.actor)
    }

    pub fn target_switches<'a>(
        &mut self,
        timeline: &'a InputTimeline,
        frame: i32,
    ) -> &'a [EnemySwitch] {
        due(&timeline.target_switches, &mut self.markers.targets, |s| {
            s.frame <= frame
        })
    }

    pub fn items<'a>(&mut self, timeline: &'a InputTimeline, frame: i32) -> &'a [ItemUse] {
        due(&timeline.items, &mut self.markers.items, |s| {
            s.frame <= frame
        })
    }

    pub fn external<'a>(&mut self, timeline: &'a InputTimeline, frame: i32) -> &'a [ExternalInput] {
        due(&timeline.external, &mut self.markers.external, |s| {
            s.frame <= frame
        })
    }

    pub fn dashes<'a>(&mut self, timeline: &'a InputTimeline, frame: i32) -> &'a [DashInput] {
        due(&timeline.dashes, &mut self.markers.dashes, |s| {
            s.frame <= frame
        })
    }

    fn replacement(
        &self,
        original: &InputTimeline,
        next: InputTimeline,
        completed: Option<i32>,
    ) -> std::result::Result<Self, BattleError> {
        let current = self.timeline(original);
        if !next.origin_keys.starts_with(&current.origin_keys)
            || (completed.is_some()
                && (current.trial.is_some()
                    || next.trial.is_some()
                    || current.recording.is_some()
                    || next.recording.is_some()))
        {
            return Err(BattleError::InvalidInput);
        }
        let mut schedule = Schedule::new(&next);
        if let Some(frame) = completed {
            // 各队列的游标属于已经完成的帧。已执行操作一致时才能沿用这些游标。
            macro_rules! check_prefix {
                ($($field:ident),+) => {$(
                    let before = &current.$field[..current.$field.partition_point(|v| v.frame <= frame)];
                    let after = &next.$field[..next.$field.partition_point(|v| v.frame <= frame)];
                    if before != after { return Err(BattleError::InvalidInput); }
                )+};
            }
            check_prefix!(items, external, pickups, switches, target_switches, dashes);
            schedule.markers = self.markers;
            schedule.cursor = schedule
                .anchors
                .partition_point(|a| schedule.frames[a.input] <= frame);
            if schedule.cursor != self.cursor {
                return Err(BattleError::InvalidInput);
            }

            // 帧位可能已经平移，不能拿原始的输入下标或编译帧作为施法身份。
            let mut bind = |old: usize, new: usize| {
                let mut declaration = current.inputs[old].clone();
                declaration.frame = self.frames[old];
                if declaration != next.inputs[new] {
                    return Err(BattleError::InvalidInput);
                }
                schedule.casts[new] = self.casts[old];
                Ok(())
            };
            for i in 0..schedule.cursor {
                let a = self.anchors[i];
                let b = schedule.anchors[i];
                match (a.group, b.group) {
                    (None, None) => bind(a.input, b.input)?,
                    (Some(old), Some(new)) => {
                        let left = &current.groups[old];
                        let right = &next.groups[new];
                        if left.anchor != right.anchor || left.casts.len() != right.casts.len() {
                            return Err(BattleError::InvalidInput);
                        }
                        for (&previous, &updated) in left.casts.iter().zip(&right.casts) {
                            bind(previous - 1, updated - 1)?;
                        }
                        schedule.groups[new] = self.groups[old].clone();
                    }
                    _ => return Err(BattleError::InvalidInput),
                }
            }
        }
        schedule.edited = Some(Arc::new(next));
        Ok(schedule)
    }
}

impl World {
    pub fn replace_future(
        &mut self,
        original: &InputTimeline,
        next: InputTimeline,
    ) -> std::result::Result<(), BattleError> {
        let schedule =
            self.schedule
                .replacement(original, next, self.started.then_some(self.frame))?;
        // 拒绝不合法的更新时，已在运行的施法和旧排程都不会被部分修改。
        for (input, &cast) in schedule.casts.iter().enumerate() {
            if cast != 0 {
                self.casts[cast].binding = CastBinding::Timeline(input);
            }
        }
        self.schedule = schedule;
        Ok(())
    }
}

#[derive(Clone)]
pub struct Block {
    cast: usize,
    began: i32,
    duration: f64,
    passed: f64,
}

impl<'a> Engine<'a> {
    pub fn cast_input(&self, cast: usize) -> Option<&'a Input> {
        match self.w.casts.get(cast)?.binding {
            CastBinding::Timeline(index) => self.timeline.inputs.get(index),
            _ => None,
        }
    }

    // 同一连续组的成员随锚点一起登记。时间轴后缀增删时，活动技能及其派生对象仍持有原编号。
    pub fn register_input(&mut self, input: usize) -> usize {
        let placement = &self.timeline.inputs[input];
        let cast = self.w.casts.register(
            placement.skill,
            placement.origin,
            CastBinding::Timeline(input),
        );
        self.w.schedule.casts[input] = cast;
        self.record_placement(cast, placement);
        cast
    }

    pub fn record_placement(&mut self, cast: usize, placement: &Input) {
        let identity = &self.w.casts[cast];
        self.log.record(
            self.w.frame,
            Event::CastPlaced {
                cast,
                actor: placement.actor,
                skill: identity.skill,
                origin: placement.origin,
            },
        );
    }

    pub fn begin_boundary(&mut self, run: &mut Cast, finished: bool) {
        let c = run.ctx;
        let k = &self.p.skills[c.skill - 1];
        if c.cast == 0 || !self.w.casts[c.cast].is_player_input() || k.block <= 0. {
            return;
        }
        if k.active_boundary {
            self.publish_boundary(run, finished);
        } else if self.w.casts[c.cast].boundary.is_none() {
            self.w.members[c.owner - 1].ability.boundaries.push(Block {
                cast: c.cast,
                began: self.w.frame,
                duration: k.block,
                passed: 0.,
            });
        }
    }

    pub fn advance_boundaries(&mut self, owner: usize, delta: f64) {
        if delta <= 0. {
            return;
        }
        let items = &mut self.w.members[owner - 1].ability.boundaries;
        let mut index = 0;
        while index < items.len() {
            let block = &mut items[index];
            if block.began < self.w.frame {
                block.passed += delta
            }
            if block.passed + 1e-5 < block.duration {
                index += 1;
                continue;
            }
            let block = items.remove(index);
            self.w.casts[block.cast].boundary = Some(self.w.frame);
            self.log.record(
                self.w.frame,
                Event::Boundary {
                    cast: block.cast,
                    duration: block.duration,
                },
            );
        }
    }

    pub fn publish_boundary(&mut self, run: &mut Cast, finished: bool) {
        let c = run.ctx;
        let k = &self.p.skills[c.skill - 1];
        if run.boundary
            || c.cast == 0
            || !self.w.casts[c.cast].is_player_input()
            || !k.active_boundary
            || self.w.casts[c.cast].boundary.is_some()
            || c.owner > self.p.actors.len()
        {
            return;
        }
        let basic_only = k.category != Category::basicAttack && k.follow == 0;
        let mut duration = run.scope.local_frame.round_ties_even();
        if finished {
            if k.category == Category::basicAttack && k.follow == 0 {
                return;
            }
        } else {
            let attack = self.basic_route(c.owner, Some(c.cast)).skill;
            let valid = |id: usize| {
                if k.follow != 0 && id != k.follow {
                    return false;
                }
                let Some(def) = self.native_binding(c.owner, id) else {
                    return false;
                };
                if basic_only {
                    return def.category == Category::basicAttack && def.skill == attack;
                }
                def.skill == attack
                    || self.skill_slot(c.owner, def.skill).is_some_and(|v| {
                        v.routed && self.current_slot(c.owner, v.key) == Some(def.skill)
                    })
            };
            let candidates = std::mem::take(&mut run.scope.boundary_candidates);
            if candidates.iter().copied().any(valid) {
                duration = run.scope.boundary_frame;
            } else if !run.scope.allowed.iter().any(|&(_, id)| valid(id)) {
                if self.can_interrupt(run) != Some(true) || (k.follow != 0 && !valid(k.follow)) {
                    return;
                }
                if basic_only
                    && self
                        .skill_binding(c.owner, attack)
                        .is_none_or(|d| d.category != Category::basicAttack)
                {
                    return;
                }
            }
        }
        if let Some(p) = &self.w.members[c.owner - 1].ability.plunge {
            if p.cast == c.cast {
                duration = (self.w.frame - p.input_frame) as f64
            }
        }
        run.boundary = true;
        self.w.casts[c.cast].boundary = Some(self.w.frame);
        self.log.record(
            self.w.frame,
            Event::Boundary {
                cast: c.cast,
                duration,
            },
        );
    }

    // 前一段开始、到达可操作帧或被闪避打断，最早都在下一全局帧放行接续。
    fn can_continue(&self, previous: usize) -> bool {
        let input = &self.timeline.inputs[previous - 1];
        let record = &self.w.casts[self.w.schedule.casts[previous - 1]];
        let frame = self.w.frame;
        if record.began.is_none_or(|start| start >= frame) {
            return false;
        }
        let center = &self.w.members[input.actor - 1].center;
        if self.p.skill_rules.dash.is_some() && center.attack_transition_blocked() {
            return false;
        }
        self.p.skills[input.skill - 1].block == 0.
            || record.switched_to_buff
            || record.boundary.is_some_and(|v| v < frame)
            || record.dashed.is_some_and(|v| v < frame)
    }

    pub fn skill_context(&self, actor: usize, skill: usize, cast: usize) -> Context {
        let k = &self.p.skills[skill - 1];
        let input = if k.default_owner {
            actor
        } else if k.default_enemy {
            self.w.main_enemy()
        } else {
            NONE
        };
        Context {
            cast,
            skill,
            input,
            ..Context::actor(actor)
        }
    }

    fn process_input(&mut self, cast: usize, input: &Input) -> Result<bool> {
        let owner = input.actor;
        let mut by_skill = input.by_skill;
        // 导入固定帧输入时，按本次提交前的技能槽解析形态。同帧的前一次提交可能刚切换了技能。
        if !input.allowed_forms.is_empty() {
            let original = self.skill_context(owner, input.skill, cast);
            if let Ok(Some(key)) = self.input_resolution(original, input.action) {
                if input.allowed_forms.contains(&key) && key != self.p.skills[input.skill - 1].id {
                    let program = self
                        .skill_binding(owner, key)
                        .filter(|binding| binding.program != 0)
                        .ok_or(Fault::Unsupported("missing input replacement program"))?
                        .program;
                    self.w.casts[cast].skill = program;
                    by_skill = self.p.skills[program - 1].switch_to_center;
                    self.record_placement(cast, input);
                }
            }
        }
        if input.automatic || by_skill {
            self.change_control(owner, cast, by_skill)?
        }
        let c = self.skill_context(owner, self.w.casts[cast].skill, cast);
        self.diagnose_input(c, input.action);
        if input.plunge {
            if !self.start_plunge(c)? {
                return Ok(false);
            }
            self.log.record(self.w.frame, Event::PlungeStarted { cast });
            return Ok(true);
        }
        if self
            .w
            .skills
            .iter()
            .any(|r| r.ctx.owner == owner && r.ctx.cast == cast)
        {
            return Ok(false);
        }
        let category = self.p.skills[c.skill - 1].category;
        self.prepare_operator_identity(cast, owner, 0);
        let pending = if input.action == Category::comboSkill && category == Category::comboSkill {
            self.combo_start(c)?
        } else {
            None
        };
        self.start_operator_skill(
            c,
            skills::CastRequest::Immediate(pending.as_ref().map(|v| &v.window)),
        )?;
        if let Some(selection) = pending {
            self.combo_end(c, selection);
        }
        Ok(true)
    }

    fn stop_group(&mut self, index: usize, by: usize) {
        let state = &mut self.w.schedule.groups[index];
        state.stopped = true;
        let group = &self.timeline.groups[index];
        if let Some(&next) = group.casts.get(state.next) {
            self.log.record(
                self.w.frame,
                Event::GroupBlocked {
                    anchor: group.anchor,
                    cast: self.w.schedule.casts[next - 1],
                    previous: self.w.schedule.casts[group.casts[state.next - 1] - 1],
                    interrupted_by: by,
                },
            );
        }
    }

    // 固定输入及所有已有连续组先统一取就绪快照，再按声明次序开始本帧施放。
    pub fn submit(&mut self) -> Result {
        self.apply_dashes()?;
        if let Some(press) = self.recorded_frame().and_then(|s| s.jump) {
            self.try_jump(press)?;
        }
        let frame = self.w.frame;
        let mut ready = Vec::new();
        while let Some(Anchor { input, group }) = self.w.schedule.due(frame) {
            if let Some(index) = group {
                for &member in &self.timeline.groups[index].casts {
                    self.register_input(member - 1);
                }
            } else {
                self.register_input(input);
            }
            ready.push((
                self.w.schedule.frames[input],
                self.timeline.inputs[input].order,
                input + 1,
                Submission::Fixed(group),
            ));
        }
        for (index, state) in self.w.schedule.groups.iter().enumerate() {
            let group = &self.timeline.groups[index];
            if state.stopped || state.next == 0 || state.next >= group.casts.len() {
                continue;
            }
            if self.can_continue(group.casts[state.next - 1]) {
                let cast = group.casts[state.next];
                ready.push((
                    frame,
                    self.timeline.inputs[cast - 1].order,
                    cast,
                    Submission::Group(index),
                ));
            }
        }
        if let Some((declaration, order)) = self.pending_trial() {
            ready.push((frame, order, declaration, Submission::Trial));
        }
        ready.sort_by_key(|r| (r.0, r.1));
        for (scheduled, _, declaration, source) in ready {
            let own = match source {
                Submission::Group(index) if self.w.schedule.groups[index].stopped => continue,
                Submission::Group(index) => Some(index),
                Submission::Fixed(group) => group,
                Submission::Trial => {
                    if !self.resolve_trial(declaration)? {
                        continue;
                    }
                    None
                }
            };
            let cast = self.w.schedule.casts[declaration - 1];
            let accepted = self.process_input(cast, &self.timeline.inputs[declaration - 1])?;
            if let Some(playback) = self.w.schedule.playback.as_mut() {
                if accepted || frame >= self.timeline.recording.as_ref().unwrap().from {
                    playback.authored.push(declaration - 1);
                }
            }
            self.log.record(
                self.w.frame,
                Event::Input {
                    cast,
                    accepted,
                    scheduled,
                },
            );
            if let Some(index) = own {
                self.w.schedule.groups[index].next += 1;
                if !accepted {
                    self.stop_group(index, 0)
                }
            }
            if let Some(trial) = &self.timeline.trial {
                self.w.schedule.trial.submitted(
                    self.timeline,
                    trial,
                    declaration,
                    cast,
                    frame,
                    accepted,
                );
            }
            if accepted && !matches!(source, Submission::Group(_)) {
                let actor = self.timeline.inputs[declaration - 1].actor;
                for (index, group) in self.timeline.groups.iter().enumerate() {
                    let state = &self.w.schedule.groups[index];
                    if Some(index) != own
                        && !state.stopped
                        && state.next > 0
                        && state.next < group.casts.len()
                        && self.timeline.inputs[group.casts[state.next - 1] - 1].actor == actor
                    {
                        self.stop_group(index, cast);
                    }
                }
            }
        }
        if self.w.schedule.playback.is_some() {
            self.submit_recording()?;
        }
        Ok(())
    }
}
