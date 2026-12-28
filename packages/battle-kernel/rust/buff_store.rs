use super::{buffs, grants, id_index::IdIndex, shields, targets, Context, PartTransfer, Scope};

#[cfg_attr(test, derive(Default))]
#[derive(Clone)]
pub struct Buff {
    /// 实例的操作程序与可选的施法上下文分别保存。禁止继承施法不清除程序身份。
    pub operation_skill: usize,
    pub enhancements: Option<grants::Keywords>,
    pub hook_order: usize,
    pub recorded_casts: Vec<usize>,
    pub paused: bool,
    pub held: bool,
    pub expired: bool,
    pub growth: Option<buffs::Growth>,
    pub modifier_order: usize,
    pub combat_order: usize,
    pub global: usize,
    pub affix: usize,
    pub lifetime_cast: usize,
    pub id: usize,
    pub owner: usize,
    pub def: usize,
    pub ctx: Context,
    pub scope: Scope,
    pub groups: targets::Groups,
    pub transfers: Vec<PartTransfer>,
    pub remaining: f64,
    pub next: f64,
    pub interval: f64,
    pub limit: usize,
    pub count: i32,
    pub layers: usize,
    pub priority: f64,
    pub enabled: bool,
    pub disabling: bool,
    pub slots_replaced: bool,
    pub tags_applied: bool,
    pub sp_applied: bool,
    pub finishing: bool,
    pub dead: bool,
    pub started: bool,
    pub registered: bool,
    pub parent: usize,
    pub shields: Vec<shields::Shield>,
    pub mods: Vec<f64>,
}

/// 全局顺序决定跨宿主查询的遍历顺序。更新和监听只访问同一宿主，沿用相同顺序。
/// 位置只在容器内部使用，跨回调引用实例必须保留 id。
#[derive(Clone, Default)]
pub struct BuffStore {
    entries: Vec<Buff>,
    by_id: IdIndex,
    last_id: usize,
    last_effect_order: usize,
    finished: usize,
    owners: std::collections::BTreeMap<usize, Vec<usize>>,
}

impl BuffStore {
    pub fn allocate_id(&mut self) -> usize {
        self.last_id = self.last_id.checked_add(1).expect("buff ID exhausted");
        self.last_id
    }

    // 释放回调需要访问已结束而尚未回收的实例。其余流程只使用存活或启用的实例。
    pub fn get(&self, id: usize) -> Option<&Buff> {
        self.position(id).map(|pos| &self.entries[pos])
    }

    pub fn get_mut(&mut self, id: usize) -> Option<&mut Buff> {
        self.position(id).map(|pos| &mut self.entries[pos])
    }

    pub fn live(&self, id: usize) -> Option<&Buff> {
        self.live_position(id).map(|pos| &self.entries[pos])
    }

    pub fn live_mut(&mut self, id: usize) -> Option<&mut Buff> {
        self.live_position(id).map(|pos| &mut self.entries[pos])
    }

    pub fn enabled(&self, id: usize) -> Option<&Buff> {
        self.enabled_position(id).map(|pos| &self.entries[pos])
    }

    pub fn enabled_mut(&mut self, id: usize) -> Option<&mut Buff> {
        self.enabled_position(id).map(|pos| &mut self.entries[pos])
    }

    pub fn position(&self, id: usize) -> Option<usize> {
        self.by_id.get(id)
    }

    pub fn live_position(&self, id: usize) -> Option<usize> {
        self.position(id).filter(|&pos| !self[pos].dead)
    }

    pub fn enabled_position(&self, id: usize) -> Option<usize> {
        self.live_position(id).filter(|&pos| self[pos].enabled)
    }

    // 战斗效果与属性修正分阶段注册，共用一个先后顺序。
    pub fn register_combat_effects(&mut self, pos: usize) {
        self.last_effect_order += 1;
        self[pos].combat_order = self.last_effect_order;
    }

    pub fn register_modifiers(&mut self, pos: usize) {
        self.last_effect_order += 1;
        self[pos].modifier_order = self.last_effect_order;
    }

    pub fn refresh_modifiers(&mut self, pos: usize) -> bool {
        if self[pos].modifier_order == 0 {
            return false;
        }
        self.register_modifiers(pos);
        true
    }

    // 刷新属性会重新注册修正。计算用注册顺序，面板明细仍按 Buff 实例展示。
    pub fn active_modifiers(&self, owner: usize) -> Vec<usize> {
        let mut list: Vec<_> = self
            .positions(owner)
            .iter()
            .copied()
            .filter(|&i| {
                let b = &self[i];
                b.enabled && !b.dead && b.modifier_order != 0 && !b.mods.is_empty()
            })
            .collect();
        list.sort_unstable_by_key(|&i| self[i].modifier_order);
        list
    }

    pub fn iter(&self) -> std::slice::Iter<'_, Buff> {
        self.entries.iter()
    }

    pub fn iter_mut(&mut self) -> std::slice::IterMut<'_, Buff> {
        self.entries.iter_mut()
    }

    pub fn positions(&self, owner: usize) -> &[usize] {
        self.owners.get(&owner).map_or(&[], Vec::as_slice)
    }

    pub fn owned_by(&self, owner: usize) -> impl DoubleEndedIterator<Item = &Buff> {
        self.positions(owner).iter().map(|&pos| &self.entries[pos])
    }

    // 一次借用连续推进当前宿主，遇到会重入引擎的动作时交还控制权。
    pub fn update_until<T>(
        &mut self,
        owner: usize,
        start: usize,
        mut update: impl FnMut(&mut Buff) -> Option<T>,
    ) -> Option<(usize, usize, T)> {
        let positions = self.owners.get(&owner)?;
        for (cursor, &pos) in positions.iter().enumerate().skip(start) {
            let b = &mut self.entries[pos];
            if b.registered && !b.dead {
                if let Some(task) = update(b) {
                    return Some((cursor, b.id, task));
                }
            }
        }
        None
    }

    // 回调可以移除、重排或追加成员。同帧新注册的实例也要更新。
    pub fn next_after(&self, owner: usize, cursor: usize, id: usize) -> Option<usize> {
        let positions = self.positions(owner);
        if positions
            .get(cursor)
            .is_some_and(|&pos| self.entries[pos].id == id)
        {
            return Some(cursor + 1);
        }
        let pos = self.position(id)?;
        positions.binary_search(&pos).ok().map(|cursor| cursor + 1)
    }

    pub fn push(&mut self, buff: Buff) {
        self.by_id.insert(buff.id, self.entries.len());
        self.owners
            .entry(buff.owner)
            .or_default()
            .push(self.entries.len());
        self.entries.push(buff);
    }

    pub fn register(&mut self, position: usize) -> usize {
        if self.entries[position].registered {
            return position;
        }
        self.entries[position].registered = true;
        // 叠加流程中创建的子实例先于父实例注册。
        if position + 1 != self.entries.len() {
            self.entries[position..].rotate_left(1);
            self.reindex_from(position);
        }
        self.entries.len() - 1
    }

    // 结束与回收分属两个阶段。绝大多数帧没有实例结束，无需再按宿主扫描一遍。
    pub fn finish(&mut self, position: usize) {
        let b = &mut self.entries[position];
        debug_assert!(!b.dead);
        b.dead = true;
        b.enabled = false;
        self.finished += 1;
    }

    pub fn remove(&mut self, position: usize) -> Buff {
        let removed = self.entries.remove(position);
        self.by_id.remove(removed.id);
        self.finished -= usize::from(removed.dead);
        self.reindex_from(position);
        removed
    }

    fn reindex_from(&mut self, start: usize) {
        for positions in self.owners.values_mut() {
            positions.truncate(positions.partition_point(|&p| p < start));
        }
        for pos in start..self.entries.len() {
            let b = &self.entries[pos];
            self.by_id.reposition(b.id, pos);
            self.owners.get_mut(&b.owner).unwrap().push(pos);
        }
        self.owners.retain(|_, positions| !positions.is_empty());
    }

    pub fn finished_before(&self, owner: usize, before: usize) -> Option<usize> {
        if self.finished == 0 {
            return None;
        }
        let positions = self.positions(owner);
        let limit = if before == usize::MAX {
            positions.len()
        } else {
            positions.partition_point(|&pos| pos < before)
        };
        positions[..limit]
            .iter()
            .rev()
            .copied()
            .find(|&pos| self.entries[pos].dead)
    }

    pub fn recycle(&mut self, owner: usize) {
        if self.finished == 0 {
            return;
        }
        let Some(first) = self
            .positions(owner)
            .iter()
            .copied()
            .find(|&pos| self.entries[pos].dead)
        else {
            return;
        };
        let before = self.entries.len();
        self.entries.retain(|b| {
            let discard = b.dead && b.owner == owner;
            if discard {
                self.by_id.remove(b.id);
            }
            !discard
        });
        self.finished -= before - self.entries.len();
        self.reindex_from(first);
    }
}

impl std::ops::Index<usize> for BuffStore {
    type Output = Buff;
    fn index(&self, index: usize) -> &Buff {
        &self.entries[index]
    }
}

impl std::ops::IndexMut<usize> for BuffStore {
    fn index_mut(&mut self, index: usize) -> &mut Buff {
        &mut self.entries[index]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(buffs: &BuffStore, owner: usize) -> Vec<usize> {
        buffs.owned_by(owner).map(|b| b.id).collect()
    }

    #[test]
    fn delayed_insert_and_finish_preserve_identity_until_recycle() {
        let mut buffs = BuffStore::default();
        let parent = buffs.allocate_id();
        let child = buffs.allocate_id();
        for id in [child, parent] {
            buffs.push(Buff {
                id,
                owner: 1,
                ..Buff::default()
            });
        }
        assert!(buffs.get(0).is_none());
        assert!(buffs.get_mut(usize::MAX).is_none());
        assert!(buffs.enabled(parent).is_none());
        assert!(buffs.enabled_mut(parent).is_none());
        buffs.live_mut(parent).unwrap().enabled = true;
        buffs.enabled_mut(parent).unwrap().layers = 2;
        assert_eq!(buffs.enabled(parent).unwrap().layers, 2);
        assert_eq!(buffs.live(child).unwrap().layers, 0);
        buffs.finish(buffs.position(parent).unwrap());
        assert!(buffs.live(parent).is_none());
        assert!(buffs.live_mut(parent).is_none());
        assert!(buffs.enabled(parent).is_none());
        assert!(buffs.get(parent).unwrap().dead);
        assert_eq!(buffs.get_mut(parent).unwrap().layers, 2);
        buffs.recycle(1);
        assert!(buffs.get(parent).is_none());
        assert_eq!(buffs.get(child).unwrap().id, child);
        assert_eq!(buffs.allocate_id(), child + 1);
    }

    #[test]
    fn refreshed_modifiers_move_to_the_end_without_reordering_their_buffs() {
        let mut buffs = BuffStore::default();
        for pos in 0..2 {
            let id = buffs.allocate_id();
            buffs.push(Buff {
                id,
                owner: 1,
                enabled: true,
                mods: vec![0.5],
                ..Buff::default()
            });
            buffs.register(pos);
            buffs.register_modifiers(pos);
        }
        assert!(buffs.refresh_modifiers(0));
        assert_eq!(buffs.active_modifiers(1), [1, 0]);
        assert_eq!(ids(&buffs, 1), [1, 2]);
        buffs.finish(1);
        assert_eq!(buffs.active_modifiers(1), [0]);
        assert_eq!(buffs.position(2), Some(1));
        assert_eq!(buffs.live_position(2), None);
        buffs.recycle(1);
        assert_eq!(buffs.position(2), None);
    }

    #[test]
    fn registration_recycle_and_restore_preserve_owner_order() {
        let mut buffs = BuffStore::default();
        // 父实例启动时，在两个宿主上创建子实例。
        for (i, owner) in [1, 2, 1, 2, 1].into_iter().enumerate() {
            let id = buffs.allocate_id();
            buffs.push(Buff {
                id,
                owner,
                ..Buff::default()
            });
            if i != 0 {
                buffs.register(i);
            }
        }
        buffs.register(0);
        assert_eq!(ids(&buffs, 1), [3, 5, 1]);
        assert_eq!(ids(&buffs, 2), [2, 4]);
        assert_eq!(buffs.position(1), Some(4));
        assert_eq!(buffs.position(2), Some(0));
        let saved = buffs.clone();
        buffs.finish(0);
        buffs.finish(1);
        buffs.finish(4);
        buffs.recycle(1);
        assert_eq!(ids(&buffs, 1), [5]);
        assert_eq!(ids(&buffs, 2), [2, 4]);
        assert!(buffs.get(1).is_none());
        assert!(buffs.get(3).is_none());
        assert!(buffs.get(2).unwrap().dead);
        assert_eq!(buffs.next_after(1, 1, 5), Some(1));
        assert_eq!(buffs.next_after(1, 0, 3), None);
        let other = buffs.positions(2)[1];
        buffs.finish(other);
        let last = buffs.finished_before(2, usize::MAX).unwrap();
        assert_eq!(buffs.remove(last).id, 4);
        let first = buffs.finished_before(2, last).unwrap();
        assert_eq!(buffs.remove(first).id, 2);
        assert!(buffs.positions(2).is_empty());
        assert_eq!(buffs.finished, 0);
        assert_eq!(ids(&buffs, 1), [5]);
        assert_eq!(buffs.position(5), Some(0));
        assert!(buffs.get(2).is_none() && buffs.get(4).is_none());
        let next = buffs.allocate_id();
        buffs.clone_from(&saved);
        assert_eq!(ids(&buffs, 1), [3, 5, 1]);
        assert_eq!(ids(&buffs, 2), [2, 4]);
        assert!(buffs.iter().all(|b| b.registered && !b.dead));
        for (pos, buff) in buffs.iter().enumerate() {
            assert_eq!(buffs.position(buff.id), Some(pos));
        }
        assert_eq!(buffs.allocate_id(), next);
    }
}
