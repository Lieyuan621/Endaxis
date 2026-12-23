use super::Buff;

/// 全局顺序决定跨宿主查询的遍历顺序。更新和监听只访问同一宿主，沿用相同顺序。
/// 位置只在容器内部使用，跨回调引用实例必须保留 id。
#[derive(Clone, Default)]
pub struct BuffStore {
    entries: Vec<Buff>,
    finished: usize,
    owners: std::collections::BTreeMap<usize, Vec<usize>>,
}

impl BuffStore {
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
        positions
            .iter()
            .position(|&pos| self.entries[pos].id == id)
            .map(|pos| pos + 1)
    }

    pub fn push(&mut self, buff: Buff) {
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
        self.finished -= usize::from(removed.dead);
        self.reindex_from(position);
        removed
    }

    fn reindex_from(&mut self, start: usize) {
        for positions in self.owners.values_mut() {
            positions.truncate(positions.partition_point(|&p| p < start));
        }
        for pos in start..self.entries.len() {
            self.owners
                .get_mut(&self.entries[pos].owner)
                .unwrap()
                .push(pos);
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
        self.entries.retain(|b| !b.dead || b.owner != owner);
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
    fn registration_recycle_and_restore_preserve_owner_order() {
        let mut buffs = BuffStore::default();
        // 父实例启动时，在两个宿主上创建子实例。
        for (i, owner) in [1, 2, 1, 2, 1].into_iter().enumerate() {
            buffs.push(Buff {
                id: i + 1,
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
        let saved = buffs.clone();
        buffs.finish(0);
        buffs.finish(1);
        buffs.finish(4);
        buffs.recycle(1);
        assert_eq!(ids(&buffs, 1), [5]);
        assert_eq!(ids(&buffs, 2), [2, 4]);
        let other = buffs.positions(2)[1];
        buffs.finish(other);
        let last = buffs.finished_before(2, usize::MAX).unwrap();
        assert_eq!(buffs.remove(last).id, 4);
        let first = buffs.finished_before(2, last).unwrap();
        assert_eq!(buffs.remove(first).id, 2);
        assert!(buffs.positions(2).is_empty());
        assert_eq!(buffs.finished, 0);
        assert_eq!(ids(&buffs, 1), [5]);
        buffs.clone_from(&saved);
        assert_eq!(ids(&buffs, 1), [3, 5, 1]);
        assert_eq!(ids(&buffs, 2), [2, 4]);
        assert!(buffs.iter().all(|b| b.registered && !b.dead));
    }
}
