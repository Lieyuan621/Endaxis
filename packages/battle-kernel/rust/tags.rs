use super::*;

#[derive(Clone)]
struct Watch {
    handle: usize,
    owner: usize,
    buff: usize,
    pc: usize,
    input: usize,
    matched: bool,
}
#[derive(Clone)]
struct Applied {
    handle: usize,
    target: usize,
    pc: usize,
    path: usize,
}
#[derive(Default, Clone)]
pub struct EntityTags {
    next: usize,
    consumed: Vec<(usize, usize)>,
    applied: Vec<Applied>,
    observers: Vec<Watch>,
}
impl Engine<'_> {
    pub fn exact_operator_tag(&self, owner: usize, tag: usize) -> bool {
        self.w.tags.applied.iter().any(|a| {
            if a.target != owner {
                return false;
            }
            let Op::AddTags { ref paths, .. } = self.p.code[a.pc - 1].op else {
                unreachable!()
            };
            paths[a.path].keys.first() == Some(&tag)
        }) || self.w.buffs.owned_by(owner).any(|b| {
            b.tags_applied
                && !b.dead
                && self.p.effects[b.def - 1].exact_tags.contains(&tag)
                && !self.w.tags.consumed.contains(&(b.id, tag))
        })
    }
    pub fn tagged(&self, who: usize, tag: usize) -> bool {
        if self.knock_down_tagged(who, tag) {
            return true;
        }
        if enemy_index(who)
            .and_then(|i| self.p.enemies.get(i))
            .is_some_and(|e| e.enemy_tags.contains(&tag))
        {
            return true;
        }
        if let Some(o) = self.w.object(who) {
            if o.def != 0 && self.p.summons[o.def - 1].tags.contains(&tag) {
                return true;
            }
        }
        for a in self.w.tags.applied.iter().filter(|a| a.target == who) {
            let Op::AddTags { ref paths, .. } = self.p.code[a.pc - 1].op else {
                unreachable!()
            };
            if paths[a.path].keys.contains(&tag) {
                return true;
            }
        }
        self.w.buffs.owned_by(who).any(|b| {
            !b.dead
                && b.tags_applied
                && self.p.effects[b.def - 1].tags.contains(&tag)
                && !self.w.tags.consumed.contains(&(b.id, tag))
        })
    }
    // 控制组件按计数消耗一次现存标签，不能结束提供该标签的整个 Buff。
    pub fn consume_control_tag(&mut self, owner: usize, tag: usize) -> Result {
        if let Some(index) = self.w.tags.applied.iter().position(|a| {
            let Op::AddTags { ref paths, .. } = self.p.code[a.pc - 1].op else {
                unreachable!()
            };
            a.target == owner && paths[a.path].keys.first() == Some(&tag)
        }) {
            self.w.tags.applied.remove(index);
            return self.tags_changed(owner);
        }
        let provider = self
            .w
            .buffs
            .owned_by(owner)
            .find(|b| {
                !b.dead
                    && b.tags_applied
                    && self.p.effects[b.def - 1].tags.contains(&tag)
                    && !self.w.tags.consumed.contains(&(b.id, tag))
            })
            .map(|buff| buff.id);
        if let Some(id) = provider {
            self.w.tags.consumed.push((id, tag));
            self.tags_changed(owner)?;
        }
        Ok(())
    }
    pub fn observe_tags(
        &mut self,
        c: Context,
        scope: &mut Scope,
        pc: usize,
        query: &TagFilter,
        when: bool,
        body: usize,
    ) -> Result {
        let Producer::Buff(buff) = c.producer else {
            return Err(Fault::Unsupported("missing tag listener owner"));
        };
        if scope.skill_actions.iter().any(|entry| {
            entry.pc == pc
                && entry.interval == scope.interval
                && matches!(entry.kind, slots::Release::TagWatch(_))
        }) {
            return Ok(());
        }
        let handle = self.next_registration();
        scope.track(pc, c.owner, slots::Release::TagWatch(handle));
        let matched = conditions::matches(&query.tags, query.mode, |k| self.tagged(c.owner, k));
        self.w.tags.observers.push(Watch {
            handle,
            buff,
            pc,
            owner: c.owner,
            input: c.input,
            matched,
        });
        if matched == when {
            self.instant(c, scope, body)?;
        }
        Ok(())
    }
    pub fn unwatch(&mut self, handle: usize) {
        self.w.tags.observers.retain(|w| w.handle != handle)
    }
    pub fn stop_observing_tags(&mut self, buff: usize) {
        self.w.tags.observers.retain(|w| w.buff != buff)
    }
    // 只在匹配状态变化时执行。先写入新的匹配结果，回调可以同步添加标签或结束其它订阅。
    pub fn tags_changed(&mut self, owner: usize) -> Result {
        let buffs = &self.w.buffs;
        self.w
            .tags
            .consumed
            .retain(|(id, _)| buffs.iter().any(|b| b.id == *id && !b.dead && b.enabled));
        if self.w.tags.observers.is_empty() {
            return Ok(());
        }
        let listeners: Vec<_> = self
            .w
            .tags
            .observers
            .iter()
            .filter(|w| w.owner == owner)
            .map(|w| (w.handle, w.buff, w.pc))
            .collect();
        for (handle, id, pc) in listeners {
            let Op::WatchTags {
                ref query,
                when,
                body,
            } = self.p.code[pc - 1].op
            else {
                unreachable!()
            };
            let matched = conditions::matches(&query.tags, query.mode, |k| self.tagged(owner, k));
            let Some(w) = self
                .w
                .tags
                .observers
                .iter_mut()
                .find(|w| w.handle == handle)
            else {
                continue;
            };
            if matched == w.matched {
                continue;
            }
            w.matched = matched;
            let input = w.input;
            if matched == when {
                self.phase_with_input(id, &[body], Some(input))?
            }
        }
        Ok(())
    }
    // 同一个标签可以由多个动作独立持有。重启或结束动作时按登记顺序释放自己的引用。
    pub fn attach_tags(
        &mut self,
        scope: &mut Scope,
        pc: usize,
        paths: &[TagPath],
        targets: Vec<usize>,
    ) -> Result<bool> {
        self.release_tags(scope, scope.interval, Some(pc))?;
        let mut added = false;
        for target in targets.into_iter().filter(|id| !is_point(*id)) {
            for path in 0..paths.len() {
                self.w.tags.next += 1;
                let handle = self.w.tags.next;
                scope.tag_actions.push((scope.interval, pc, handle));
                self.w.tags.applied.push(Applied {
                    handle,
                    target,
                    pc,
                    path,
                });
                self.tags_changed(target)?;
                added = true;
            }
        }
        Ok(added)
    }
    pub fn release_tags(
        &mut self,
        s: &mut Scope,
        interval: usize,
        where_pc: Option<usize>,
    ) -> Result {
        let mut i = 0;
        while i < s.tag_actions.len() {
            let (slot, pc, handle) = s.tag_actions[i];
            if (slot == interval || interval == 0) && where_pc.is_none_or(|here| pc == here) {
                s.tag_actions.remove(i);
                if let Some(at) = self.w.tags.applied.iter().position(|a| a.handle == handle) {
                    let target = self.w.tags.applied.remove(at).target;
                    self.tags_changed(target)?;
                }
            } else {
                i += 1
            }
        }
        Ok(())
    }
}
