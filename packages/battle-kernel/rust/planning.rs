//! 一次性试排。固定输入和持久连续组照常执行，试排只推迟选中序列的后续段。
use super::*;

#[derive(Clone, Default)]
pub struct TrialProgress {
    next: usize,
    previous_cast: usize,
    previous_frame: i32,
    accepted: bool,
    stopped: bool,
}

impl TrialProgress {
    pub fn submitted(
        &mut self,
        timeline: &InputTimeline,
        trial: &PlacementTrial,
        declaration: usize,
        cast: usize,
        frame: i32,
        accepted: bool,
    ) {
        if self.stopped || self.next >= trial.casts.len() {
            return;
        }
        let compact = matches!(trial.mode, PlacementMode::Compact);
        if declaration != trial.casts[self.next] {
            // 普通接续和递归段不能越过同一干员的其他操作，紧凑排列可以。
            if self.next != 0
                && !compact
                && timeline.inputs[trial.casts[0] - 1].actor
                    == timeline.inputs[declaration - 1].actor
            {
                self.stopped = true;
            }
            return;
        }
        self.next += 1;
        self.previous_cast = cast;
        self.previous_frame = frame;
        self.accepted = accepted;
        self.stopped = !accepted && !compact;
    }
}

impl Engine<'_> {
    pub fn pending_trial(&self) -> Option<(usize, usize)> {
        let trial = self.timeline.trial.as_ref()?;
        let state = &self.w.schedule.trial;
        if state.stopped || state.next == 0 || self.w.frame <= state.previous_frame {
            return None;
        }
        // 手选试排等同帧其他输入处理完再解析。递归放置沿用首段的轨道声明顺序。
        let order = match trial.mode {
            PlacementMode::Recursive { .. } => self.timeline.inputs[trial.casts[0] - 1].order,
            _ => usize::MAX,
        };
        Some((*trial.casts.get(state.next)?, order))
    }

    pub fn resolve_trial(&mut self, declaration: usize) -> Result<bool> {
        let trial = self.timeline.trial.as_ref().unwrap();
        let state = &self.w.schedule.trial;
        if state.stopped {
            return Ok(false);
        }
        let input = &self.timeline.inputs[declaration - 1];
        let previous = &self.w.casts[state.previous_cast - 1];
        let previous_skill = &self.p.skills[previous.skill - 1];
        match &trial.mode {
            PlacementMode::Continuation => {
                let next = self.skill_context(input.actor, input.skill, 0);
                let skill = self.p.skills[input.skill - 1].id;
                if self.input_resolution(next, input.action) != Ok(Some(skill))
                    || self.input_interruption(next, skill).is_some()
                {
                    return Ok(false);
                }
            }
            PlacementMode::Compact => {
                let width = previous_skill.block;
                let ready = previous.interrupted
                    || match previous.boundary {
                        Some(frame) => frame < self.w.frame,
                        None => {
                            (!state.accepted || width == 0.)
                                && f64::from(self.w.frame - state.previous_frame)
                                    >= (width + 1.).max(1.)
                        }
                    };
                if !ready {
                    return Ok(false);
                }
            }
            PlacementMode::Recursive { terminal, allowed } => {
                if previous_skill.id == *terminal || previous.input_issue {
                    self.w.schedule.trial.stopped = true;
                    return Ok(false);
                }
                let Some(boundary) = previous.boundary else {
                    return Ok(false);
                };
                if boundary != self.w.frame - 1 {
                    return Ok(false);
                }
                // 切换主控会重置普攻链。先准备主控，再用上一段的操作重新查询技能。
                let prior = self.skill_context(input.actor, previous.skill, state.previous_cast);
                let cast = self.register_input(declaration - 1);
                if input.automatic || input.by_skill {
                    self.change_control(input.actor, cast, input.by_skill)?;
                }
                let key = match self.input_resolution(prior, input.action) {
                    Ok(id) => id.unwrap_or(previous_skill.id),
                    Err(_) => return Ok(false),
                };
                if !allowed.contains(&key) {
                    return Ok(false);
                }
                let program = self
                    .skill_binding(input.actor, key)
                    .filter(|s| s.program != 0)
                    .ok_or(Fault::Unsupported("missing recursive skill program"))?
                    .program;
                if program != input.skill {
                    self.w.casts[cast - 1].skill = program;
                    self.record_placement(cast, input);
                }
                return Ok(true);
            }
        }
        self.register_input(declaration - 1);
        Ok(true)
    }
}
