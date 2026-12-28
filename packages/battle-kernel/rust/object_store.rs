//! 能力实体和投射物共享编号与遍历顺序。回调只保留编号，移除实体不会改变其余编号。
use super::{
    attributes, entity_skills, id_index::IdIndex, projectiles, Board, Context, DeferredCast,
    Vitals, NONE,
};

#[cfg_attr(test, derive(Default))]
#[derive(Clone)]
pub struct Soul {
    pub body: usize,
    pub damage_ratio: f64,
    pub poise_ratio: f64,
    pub use_main_body_poise: bool,
    pub direct_buff: bool,
    pub individual_exclude: bool,
    pub individual_hit: bool,
    pub normal_only: bool,
    pub block_angle: f64,
    pub attributes: attributes::InheritedAttributes,
}

#[derive(Clone, Default)]
pub struct Object {
    pub id: usize,
    pub def: usize,
    pub ctx: Context,
    pub source: usize,
    pub faction: usize,
    pub targets: Vec<usize>,
    pub multi: bool,
    pub die_with_source: bool,
    pub death_target: Option<usize>,
    pub release_reason: usize,
    pub finishing: bool,
    pub elapsed: f64,
    pub tick_delta: f64,
    pub children: Vec<entity_skills::Host>,
    pub pending_skill: Option<DeferredCast>,
    pub child_buffs: Vec<usize>,
    pub vitals: Option<Vitals>,
    pub soul: Option<Soul>,
    pub board: Board,
    pub ending: Option<f64>,
    pub lifetime: f64,
    pub remaining: f64,
    pub shot: Option<Box<projectiles::Flight>>,
    pub last_buff: usize,
}

#[derive(Default, Clone)]
pub(super) struct ObjectStore {
    entries: Vec<Object>,
    by_id: IdIndex,
    soul_parts: Vec<(usize, usize)>,
    last_id: usize,
}

impl ObjectStore {
    pub fn new(members: usize) -> Self {
        Self {
            last_id: members,
            ..Self::default()
        }
    }

    pub fn allocate_id(&mut self) -> usize {
        self.last_id = self.last_id.checked_add(1).expect("object ID exhausted");
        self.last_id
    }

    pub fn last_id(&self) -> usize {
        self.last_id
    }

    pub fn push(&mut self, object: Object) {
        self.by_id.insert(object.id, self.entries.len());
        if let Some(soul) = &object.soul {
            self.soul_parts.retain(|p| p.0 != soul.body);
            self.soul_parts.push((soul.body, object.id));
        }
        self.entries.push(object);
    }

    // 结束回调仍能读取对象，但本体应先与该灵体解绑。保留回调中新建的关联。
    pub fn detach_soul(&mut self, body: usize, id: usize) {
        self.soul_parts.retain(|&pair| pair != (body, id));
    }

    pub fn remove(&mut self, id: usize) {
        let Some(pos) = self.by_id.remove(id) else {
            return;
        };
        self.entries.remove(pos);
        for (i, object) in self.entries.iter().enumerate().skip(pos) {
            self.by_id.reposition(object.id, i);
        }
    }

    pub fn iter(&self) -> std::slice::Iter<'_, Object> {
        self.entries.iter()
    }

    pub fn get(&self, id: usize) -> Option<&Object> {
        self.by_id.get(id).map(|pos| &self.entries[pos])
    }

    pub fn get_mut(&mut self, id: usize) -> Option<&mut Object> {
        self.by_id.get(id).map(|pos| &mut self.entries[pos])
    }

    pub fn source(&self, id: usize) -> usize {
        self.get(id).filter(|o| o.active()).map_or(id, |o| o.source)
    }
    pub fn soul(&self, id: usize) -> Option<&Soul> {
        if self.soul_parts.is_empty() {
            return None;
        }
        self.get(id)?.soul.as_ref()
    }
    pub fn main_body(&self, id: usize) -> usize {
        self.soul(id).map_or(id, |s| s.body)
    }
    pub fn channel_target(&self, id: usize) -> usize {
        self.soul(id)
            .filter(|s| !s.individual_hit)
            .map_or(id, |s| s.body)
    }
    pub fn exclusion_target(&self, id: usize) -> usize {
        self.soul(id)
            .filter(|s| !s.direct_buff && !s.individual_exclude)
            .map_or(id, |s| s.body)
    }
    pub fn buff_source(&self, id: usize) -> usize {
        self.soul(id)
            .filter(|s| !s.direct_buff)
            .map_or(id, |s| s.body)
    }
    pub fn owner_soul(&self, id: usize) -> usize {
        let body = self.main_body(id);
        self.soul_parts
            .iter()
            .find(|p| p.0 == body)
            .map_or(NONE, |p| p.1)
    }
    // 零空间模型中主体与部位同点。非独立部位只能有一个与主体互斥的候选。
    pub fn filter_hit_boxes(&self, targets: &mut Vec<usize>, input: usize, normal: bool) {
        let mut groups: Vec<(usize, Vec<usize>)> = Vec::new();
        for &target in targets.iter() {
            let Some(s) = self.soul(target).filter(|s| !s.individual_hit) else {
                continue;
            };
            if let Some((_, parts)) = groups.iter_mut().find(|p| p.0 == s.body) {
                parts.push(target);
            } else {
                groups.push((s.body, vec![target]));
            }
        }
        for (body, parts) in groups {
            let mut blocking = parts.iter().copied().filter(|&id| {
                self.soul(id)
                    .is_some_and(|s| s.block_angle >= 0. && (!s.normal_only || normal))
            });
            let first = blocking.next();
            let selected = if parts.contains(&input)
                && self
                    .soul(input)
                    .is_some_and(|s| s.block_angle >= 0. && (!s.normal_only || normal))
            {
                input
            } else if targets.contains(&body) {
                body
            } else if blocking.next().is_none() {
                first.unwrap_or(parts[0])
            } else {
                parts[0]
            };
            targets.retain(|&id| id == selected || (id != body && !parts.contains(&id)));
        }
    }
}

/// 回调能新建和销毁对象。每个阶段开始时固定成员和顺序，只在本轮推进内复用分配。
#[derive(Default)]
pub(super) struct ObjectBatch(Vec<usize>);

impl ObjectBatch {
    pub fn select(&mut self, store: &ObjectStore, include: impl Fn(&Object) -> bool) -> &[usize] {
        self.0.clear();
        self.0
            .extend(store.iter().filter(|o| include(o)).map(|o| o.id));
        &self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spawn(store: &mut ObjectStore, body: Option<usize>) -> usize {
        let id = store.allocate_id();
        store.push(Object {
            id,
            soul: body.map(|body| Soul {
                body,
                ..Soul::default()
            }),
            ..Object::default()
        });
        id
    }

    #[test]
    fn disposal_keeps_callback_replacement_and_batch_order_until_restore() {
        let mut store = ObjectStore::new(4);
        let old = spawn(&mut store, Some(1));
        let other = spawn(&mut store, None);
        assert_eq!(old, 5);
        assert!(store.get(4).is_none() && store.get(NONE).is_none());
        let saved = store.clone();
        let mut batch = ObjectBatch::default();
        let selected = batch.select(&store, |_| true);
        store.get_mut(old).unwrap().finishing = true;
        store.detach_soul(1, old);
        assert_eq!(store.owner_soul(1), NONE);
        assert!(store.get(old).unwrap().finishing);
        let replacement = spawn(&mut store, Some(1));
        store.remove(old);
        store.remove(old);
        assert_eq!(selected, [old, other]);
        assert_eq!(batch.select(&store, |_| true), [other, replacement]);
        assert!(store.get_mut(old).is_none());
        assert_eq!(store.get(other).unwrap().id, other);
        assert_eq!(store.owner_soul(1), replacement);
        assert_eq!(store.main_body(replacement), 1);
        assert_eq!(store.allocate_id(), replacement + 1);

        store.clone_from(&saved);
        assert_eq!(store.last_id(), other);
        assert!(!store.get(old).unwrap().finishing);
        assert_eq!(store.owner_soul(1), old);
        assert!(store.get(replacement).is_none());
        assert_eq!(spawn(&mut store, None), replacement);
    }
}
