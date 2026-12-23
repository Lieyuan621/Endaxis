//! 只跟踪用户选中过的创建链分支。同一父对象下的同类型、同宿主对象独立计数。
//! 计数和对象绑定属于战斗状态，恢复切面无需重新遍历回执。
use super::*;
use std::num::NonZeroUsize;

#[derive(Default, Clone)]
pub struct Index {
    paths: Vec<PathState>,
}

// 每条静态路径只指向指定序次的一个实例。种类和父路径保留在 MarkNode 中。
#[derive(Default, Clone)]
struct PathState {
    occurrences: usize,
    instance: Option<NonZeroUsize>,
}
#[derive(Default, Clone, Copy)]
pub struct Marks {
    pub critical: Option<bool>,
    pub weakness: Option<f64>,
}

impl Index {
    fn bound(&self, nodes: &[MarkNode], kind: usize, id: usize) -> Option<usize> {
        let id = NonZeroUsize::new(id)?;
        self.paths
            .iter()
            .zip(nodes)
            .position(|(path, node)| path.instance == Some(id) && node.step == kind)
            .map(|i| i + 1)
    }
    fn matches(&self, nodes: &[MarkNode], spec: &MarkOwner, entity: usize) -> bool {
        match *spec {
            MarkOwner::Operator { slot } => entity == slot,
            MarkOwner::Enemy { index } => enemy_index(entity) == Some(index),
            MarkOwner::God => entity == GOD,
            MarkOwner::Unavailable => false,
            MarkOwner::Instance { path } => {
                self.paths
                    .get(path - 1)
                    .is_some_and(|entry| entry.instance.map(NonZeroUsize::get) == Some(entity))
                    && nodes[path - 1].step == MarkStep::abilityEntity
            }
        }
    }
    fn next(
        &mut self,
        nodes: &[MarkNode],
        parent: usize,
        kind: usize,
        key: usize,
        owner: usize,
        target: usize,
    ) -> Option<usize> {
        if self.paths.is_empty() {
            self.paths.resize_with(nodes.len(), PathState::default);
        }
        let mut found = None;
        for (i, node) in nodes.iter().enumerate() {
            if node.parent != parent
                || node.step != kind
                || node.key != key
                || !self.matches(nodes, &node.owner, owner)
                || (kind == MarkStep::hit
                    && !node
                        .target
                        .as_ref()
                        .is_some_and(|spec| self.matches(nodes, spec, target)))
            {
                continue;
            }
            let path = &mut self.paths[i];
            if node.occurrence == path.occurrences {
                found = Some(i + 1);
            }
            path.occurrences += 1;
        }
        found
    }
}
impl Engine<'_> {
    fn mark_origin(&self, c: Context, global: usize) -> Option<usize> {
        let index = &self.w.hit_index;
        if global != 0 {
            return index.bound(&self.p.marks, MarkStep::globalBuff, global);
        }
        match c.producer {
            Producer::Buff(id) => return index.bound(&self.p.marks, MarkStep::buff, id),
            Producer::AbilityEntity(id) => {
                return index.bound(&self.p.marks, MarkStep::abilityEntity, id)
            }
            Producer::Action => {}
        }
        let origin = if c.origin != 0 {
            c.origin
        } else {
            let cast = self.w.casts.get(c.cast.wrapping_sub(1))?;
            self.w
                .casts
                .get(cast.parent_placement().wrapping_sub(1))
                .unwrap_or(cast)
                .origin
        };
        let key = *self.timeline.origin_keys.get(origin)?;
        if key == 0 {
            return None;
        }
        self.p
            .marks
            .iter()
            .position(|node| {
                node.parent == 0
                    && node.step == MarkStep::action
                    && node.key == key
                    && index.matches(&self.p.marks, &node.owner, c.owner)
            })
            .map(|i| i + 1)
    }
    pub fn track_child(
        &mut self,
        c: Context,
        kind: usize,
        id: usize,
        key: usize,
        owner: usize,
        global: usize,
    ) {
        if self.p.marks.is_empty() {
            return;
        }
        let Some(parent) = self.mark_origin(c, global) else {
            return;
        };
        if let Some(node) = self
            .w
            .hit_index
            .next(&self.p.marks, parent, kind, key, owner, 0)
        {
            self.w.hit_index.paths[node - 1].instance = NonZeroUsize::new(id);
        }
    }
    pub fn identify_hit(&mut self, c: Context, event: DamageEvent) -> Marks {
        let action = &self.p.hits[event.data.hit - 1];
        let index = if self.p.marks.is_empty() {
            None
        } else {
            self.mark_origin(c, 0).and_then(|parent| {
                self.w.hit_index.next(
                    &self.p.marks,
                    parent,
                    MarkStep::hit,
                    0,
                    event.source,
                    event.target,
                )
            })
        };
        let profile = self.w.panels.profile(event.data.hit);
        let eligible = profile.supports_weakness && enemy_index(event.target).is_some();
        let marks = index.map_or_else(Marks::default, |i| {
            let node = &self.p.marks[i - 1];
            Marks {
                critical: node.critical.filter(|_| action.allows_critical()),
                weakness: node.weakness.filter(|_| eligible),
            }
        });
        let transferred = event
            .transfer
            .filter(|t| t.body == event.target)
            .map_or(0, |t| t.part);
        // 在受击前回调之前分配序号，递归命中可能先写入账本。
        self.log.record(
            self.w.frame,
            Event::BeginHit {
                source: event.source,
                target: event.target,
                id: event.data.hit,
                owner: c.owner,
                origin: c.origin,
                cast: c.cast,
                cause: c.producer,
                part: transferred,
                forced: marks.critical.map_or(-1, i32::from),
                eligible,
                breaks: marks.weakness.is_some(),
                stagger: marks.weakness.unwrap_or(0.),
                burst: profile.burst as usize,
                physical: profile.physical,
                category: event.data.category,
                execution: c.skill,
            },
        );
        marks
    }
}
