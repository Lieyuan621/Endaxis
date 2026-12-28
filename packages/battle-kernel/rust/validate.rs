//! 验证程序中的静态索引与排程约束。动态目标和黑板操作数由执行该动作的规则解析。
//! 动作入口以 1 开始，0 表示空序列。技能 ID、标签等符号键不是程序下标。
use super::program::*;

type Checked = Result<(), &'static str>;

// 按帧精确匹配的队列每帧只消费一项。过期或重复的帧会挡住之后的所有输入。
fn check_frame_sequence(initial: i32, frames: impl Iterator<Item = i32>) -> bool {
    let mut previous = None;
    for frame in frames {
        if frame < initial || previous.is_some_and(|f| frame <= f) {
            return false;
        }
        previous = Some(frame);
    }
    true
}

fn required<T>(id: usize, table: &[T], error: &'static str) -> Checked {
    if (1..=table.len()).contains(&id) {
        Ok(())
    } else {
        Err(error)
    }
}

fn check_adjustment(value: &Adjustment) -> Checked {
    if !(Side::attacker..=Side::defender).contains(&value.side)
        || !(Zone::product..=Zone::race).contains(&value.zone)
    {
        return Err("invalid damage adjustment index");
    }
    Ok(())
}

impl Program {
    pub(crate) fn validate_timeline(&self, t: &InputTimeline) -> Checked {
        if let Some(recording) = &t.recording {
            if t.trial.is_some() || recording.from < 0 {
                return Err("invalid recording boundary or placement trial");
            }
            for jump in recording.probe.iter().flatten() {
                self.check_actor(jump.actor)?;
            }
            if !check_frame_sequence(self.initial, recording.frames.iter().map(|s| s.frame)) {
                return Err("recorded input frames must be strictly increasing");
            }
            for sample in &recording.frames {
                if let Some(switch) = &sample.control {
                    match &switch.target {
                        ControlTarget::Actor { actor } => self.check_actor(*actor)?,
                        ControlTarget::Next { rotation } => {
                            for &actor in rotation {
                                self.check_actor(actor)?;
                            }
                        }
                    }
                }
                if let Some(dodge) = &sample.dodge {
                    if dodge.origin == 0 || dodge.origin >= t.origin_keys.len() {
                        return Err("invalid recorded dash origin");
                    }
                }
                for button in &sample.buttons {
                    match button.edge {
                        ButtonEdge::Press { actor }
                        | ButtonEdge::Release { actor }
                        | ButtonEdge::Cancel { actor }
                        | ButtonEdge::Ultimate { actor } => self.check_actor(actor)?,
                        ButtonEdge::Combo => {}
                    }
                }
            }
        }
        for target in &t.target_switches {
            if target.index >= self.enemies.len() {
                return Err("invalid enemy switch index");
            }
        }
        if !check_frame_sequence(self.initial, t.switches.iter().map(|s| s.frame)) {
            return Err("control switches must start at or after battle start and have strictly increasing frames");
        }
        for event in &t.switches {
            if event.actor != 0 {
                self.check_actor(event.actor)?;
            }
        }
        for item in &t.items {
            self.check_actor(item.actor)?;
            self.check_birth(&item.buffs)?;
        }
        for id in t
            .external
            .iter()
            .map(|e| e.actor)
            .chain(t.pickups.iter().map(|e| e.actor))
            .chain(t.dashes.iter().map(|e| e.actor))
        {
            self.check_actor(id)?;
        }
        if !t
            .inputs
            .is_sorted_by_key(|input| (input.frame, input.order))
            || !t.items.is_sorted_by_key(|s| s.frame)
            || !t.external.is_sorted_by_key(|s| s.frame)
            || !t.target_switches.is_sorted_by_key(|s| s.frame)
            || !t.pickups.is_sorted_by_key(|s| s.frame)
            || !t.dashes.is_sorted_by_key(|s| (s.frame, s.success))
        {
            return Err("timeline inputs must be ordered");
        }
        let mut submitted = vec![false; t.origin_keys.len()];
        for input in &t.inputs {
            self.check_actor(input.actor)?;
            self.check_skill(input.skill)?;
            if input.frame < self.initial {
                return Err("input before battle start");
            }
            if input.origin == 0 || input.origin >= submitted.len() || submitted[input.origin] {
                return Err("missing or duplicate cast identity");
            }
            submitted[input.origin] = true;
        }
        for dash in &t.dashes {
            if dash.origin == 0 || dash.origin >= t.origin_keys.len() {
                return Err("invalid dash identity");
            }
        }
        let mut linked = vec![false; t.inputs.len()];
        for group in &t.groups {
            if group.casts.is_empty() {
                return Err("empty input chain");
            }
            let mut frame = None;
            for &cast in &group.casts {
                required(cast, &t.inputs, "invalid input chain cast")?;
                let member = &t.inputs[cast - 1];
                let at = (member.frame, member.actor);
                if linked[cast - 1] || frame.is_some_and(|f| f != at) {
                    return Err("ambiguous input chain anchor");
                }
                linked[cast - 1] = true;
                frame = Some(at);
            }
        }
        if let Some(trial) = &t.trial {
            if trial.casts.len() < 2 {
                return Err("placement trial requires at least two inputs");
            }
            let mut owner = None;
            for &cast in &trial.casts {
                required(cast, &t.inputs, "invalid placement trial input")?;
                let actor = t.inputs[cast - 1].actor;
                if linked[cast - 1] || owner.is_some_and(|id| id != actor) {
                    return Err("ambiguous placement trial input");
                }
                owner = Some(actor);
                linked[cast - 1] = true;
            }
        }
        Ok(())
    }

    pub(crate) fn validate(&self) -> Checked {
        if self.initial > self.end {
            return Err("inverted battle frame range");
        }
        if self.enemies.is_empty() || self.enemies.len() != self.lifetimes.len() {
            return Err("enemy and lifecycle tables must have the same nonzero length");
        }
        if self.actors.len() > 4 {
            return Err("operator count exceeds squad capacity");
        }
        self.validate_timeline(&self.timeline)?;
        for (i, mark) in self.marks.iter().enumerate() {
            if mark.parent > i || (mark.step == MarkStep::hit) != mark.target.is_some() {
                return Err("invalid hit marker path");
            }
            for owner in std::iter::once(&mark.owner).chain(mark.target.iter()) {
                match *owner {
                    MarkOwner::Operator { slot } => self.check_actor(slot)?,
                    MarkOwner::Enemy { index } if index >= self.enemies.len() => {
                        return Err("invalid hit marker enemy")
                    }
                    MarkOwner::Instance { path } if !(1..=i).contains(&path) => {
                        return Err("invalid hit marker instance")
                    }
                    _ => (),
                }
            }
        }
        for catalog in &self.catalogs {
            for &entry in &catalog.entries {
                self.check_effect(entry)?;
            }
        }
        for life in &self.lifetimes {
            self.check_birth(&life.birth)?;
        }
        for scene in &self.scene {
            self.check_pc(scene.entry)?;
        }
        for &id in &self.targeting.party {
            self.check_actor(id)?;
        }
        for id in std::iter::once(self.first)
            .chain(self.targeting.slots.iter().copied())
            .filter(|&id| id != 0)
        {
            self.check_actor(id)?;
        }
        for combo in &self.combos {
            self.check_actor(combo.owner)?;
            self.check_pc(combo.entry)?;
        }
        for rule in &self.semantic_rules {
            self.check_pc(rule.body)?;
            if let Some(guard) = &rule.guard {
                self.check_guard(guard)?;
            }
        }
        for actor in &self.actors {
            self.check_handlers(&actor.upgrades)?;
            for binding in &actor.catalog {
                if binding.program != 0 {
                    self.check_skill(binding.program)?;
                }
            }
            for effect in [actor.vulnerable, actor.finisher] {
                if effect != 0 {
                    self.check_effect(effect)?;
                }
            }
            for effect in &actor.dash_buffs {
                self.check_effect(effect.effect)?;
            }
            self.check_callbacks(&actor.initializers, &actor.hooks)?;
        }
        for summon in &self.summons {
            if summon.actor != 0 {
                self.check_actor(summon.actor)?;
            }
            for &skill in &summon.children {
                self.check_skill(skill)?;
            }
            if summon.default_child != 0 && !summon.children.contains(&summon.default_child) {
                return Err("unregistered default child skill");
            }
            self.check_callbacks(&summon.initializers, &summon.hooks)?;
        }
        for skill in &self.skills {
            self.check_timeline(&skill.timeline, &skill.snapshots)?;
            if let Some(cast) = &skill.buff_cast {
                self.check_pc(cast.condition)?;
                self.check_pc(cast.entry)?;
            }
        }
        for hit in &self.hits {
            hit.adjustments.iter().try_for_each(check_adjustment)?;
            if hit.default_actor != 0 {
                self.check_actor(hit.default_actor)?;
            }
        }
        for curve in &self.curves {
            if curve.actor != 0 {
                self.check_actor(curve.actor)?;
            }
        }
        for reaction in &self.reactions {
            self.check_effect(reaction.def)?;
        }
        for effect in &self.effects {
            self.check_lifecycle(effect)?;
        }
        for node in &self.code {
            self.check_pc(node.next)?;
            self.check_action(&node.op)?;
        }
        Ok(())
    }

    fn check_actor(&self, id: usize) -> Checked {
        required(id, &self.actors, "invalid operator index")
    }
    fn check_skill(&self, id: usize) -> Checked {
        required(id, &self.skills, "invalid skill index")
    }
    fn check_effect(&self, id: usize) -> Checked {
        required(id, &self.effects, "invalid buff definition index")
    }
    fn check_pc(&self, id: usize) -> Checked {
        if id > self.code.len() {
            Err("invalid action index")
        } else {
            Ok(())
        }
    }
    fn check_handlers(&self, handlers: &[usize]) -> Checked {
        for &id in handlers {
            required(id, &self.semantic_rules, "invalid listener index")?;
        }
        Ok(())
    }
    fn check_birth(&self, entries: &[BirthEffect]) -> Checked {
        for effect in entries {
            self.check_effect(effect.effect)?;
        }
        Ok(())
    }
    fn check_callbacks(&self, initializers: &[Initializer], hooks: &[Hook]) -> Checked {
        for init in initializers {
            match &init.action {
                Activation::Sequence { entry } => self.check_pc(*entry)?,
                Activation::Passive { enable } => self.check_pc(*enable)?,
                Activation::Equipment {
                    enable,
                    entry,
                    handlers,
                } => {
                    self.check_pc(*enable)?;
                    self.check_pc(*entry)?;
                    self.check_handlers(handlers)?;
                }
            }
        }
        for hook in hooks {
            self.check_pc(hook.pc)?;
        }
        Ok(())
    }
    fn check_timeline(&self, timeline: &[Interval], snapshots: &[usize]) -> Checked {
        for interval in timeline {
            self.check_pc(interval.pc)?;
        }
        for &hit in snapshots {
            required(hit, &self.hits, "invalid attack snapshot index")?;
        }
        Ok(())
    }
    fn check_lifecycle(&self, effect: &Effect) -> Checked {
        self.check_callbacks(&[], &effect.hooks)?;
        self.check_timeline(&effect.timeline, &effect.snapshots)?;
        for list in [
            &effect.start,
            &effect.enable,
            &effect.on_enable,
            &effect.on_disable,
            &effect.release,
            &effect.before_enhance,
            &effect.dispelled,
            &effect.enhanced,
            &effect.after,
            &effect.trigger,
            &effect.finish,
        ]
        .into_iter()
        .chain(effect.ignite.iter().map(|response| &response.entries))
        {
            for &entry in list {
                self.check_pc(entry)?;
            }
        }
        for modifier in &effect.damage {
            self.check_pc(modifier.condition)?;
            for processor in &modifier.processors {
                if let DamageProcessor::Zone { value } = processor {
                    check_adjustment(value)?;
                }
            }
            // 条件摘要只借用编译器已识别的黑板比较指令。
            if modifier.gate != 0
                && !matches!(
                    self.code.get(modifier.gate - 1).map(|node| &node.op),
                    Some(Op::Test {
                        condition: Check::Compare { .. }
                    })
                )
            {
                return Err("invalid damage condition gate");
            }
        }
        for condition in effect
            .healing
            .iter()
            .map(|m| m.condition)
            .chain(effect.poise.iter().map(|m| m.condition))
        {
            self.check_pc(condition)?;
        }
        Ok(())
    }

    fn check_guard(&self, guard: &Check) -> Checked {
        match guard {
            Check::Not { inner } => self.check_guard(inner),
            Check::All { checks } | Check::Any { checks } => {
                checks.iter().try_for_each(|item| self.check_guard(item))
            }
            Check::Action { entry } => self.check_pc(*entry),
            _ => Ok(()),
        }
    }

    fn check_grants(&self, grants: &[Grant]) -> Checked {
        for grant in grants {
            // Missing 只在实际接收者存在时由执行器报告，不能在加载时提前判为失败。
            match grant.effect {
                BuffReference::Defined { index } => self.check_effect(index)?,
                BuffReference::Variable { catalog, .. } => {
                    required(catalog, &self.catalogs, "invalid buff catalog index")?
                }
                BuffReference::Missing { .. } => (),
            }
        }
        Ok(())
    }

    fn check_action(&self, op: &Op) -> Checked {
        match op {
            Op::Listen { handlers } => self.check_handlers(handlers),
            Op::Call { body, .. }
            | Op::WatchTags { body, .. }
            | Op::ComboRing { body, .. }
            | Op::Animation { body, .. }
            | Op::Each { body, .. }
            | Op::Repeat { body, .. }
            | Op::Once { body, .. }
            | Op::Channel { body, .. } => self.check_pc(*body),
            Op::Any { conditions } => conditions
                .iter()
                .try_for_each(|test| self.check_guard(test)),
            Op::Test { condition } | Op::Jump { condition, .. } => self.check_guard(condition),
            Op::Ground { hit, miss, .. } => {
                self.check_pc(*hit)?;
                self.check_pc(*miss)
            }
            Op::HealthFloor { after, .. } => self.check_pc(*after),
            Op::Guard { condition, body } => {
                self.check_guard(condition)?;
                self.check_pc(*body)
            }
            Op::Branch {
                condition, yes, no, ..
            } => {
                self.check_guard(condition)?;
                self.check_pc(*yes)?;
                self.check_pc(*no)
            }
            Op::Switch { choices, .. } => choices
                .iter()
                .try_for_each(|choice| self.check_pc(choice.entry)),
            Op::Apply { aura, grants, .. } => {
                if let Some(area) = aura {
                    self.check_pc(area.enter)?;
                    self.check_pc(area.exit)?;
                }
                self.check_grants(grants)
            }
            Op::GrantGlobal { grants, .. } => self.check_grants(grants),
            Op::CharacterInflict { effect, .. }
            | Op::ForceStatus { effect, .. }
            | Op::Archery { effect, .. }
            | Op::BuffAction {
                action: BuffAction::TriggerConsumption { effect, .. },
            } => self.check_effect(*effect),
            Op::Physical {
                no_guard,
                reaction,
                skip,
                ..
            } => {
                self.check_effect(*no_guard)?;
                if !skip {
                    self.check_effect(*reaction)?;
                }
                Ok(())
            }
            Op::Inflict { rule, .. } => {
                self.check_effect(rule.attachment)?;
                self.check_effect(rule.burst)
            }
            Op::Damage { hit, .. } | Op::CatalogBurst { hit, .. } => {
                required(*hit, &self.hits, "invalid damage index")
            }
            Op::Clock { curve, .. } => required(*curve, &self.curves, "invalid time curve index"),
            Op::Spawn { definition, .. } => {
                required(*definition, &self.summons, "invalid ability entity index")
            }
            Op::Launch {
                schedule,
                children,
                actor,
                ..
            } => {
                if *actor != 0 {
                    self.check_actor(*actor)?;
                }
                if children.len() != schedule.callbacks.len() {
                    return Err("projectile callback count mismatch");
                }
                children.iter().try_for_each(|&id| self.check_skill(id))
            }
            _ => Ok(()),
        }
    }
}
