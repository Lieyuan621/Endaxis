//! 实例编号单调递增，容器中的位置随注册和回收变化。末页以外的空页随回收释放，
//! 让长轴切面无需复制每个已回收实例的槽位。

const PAGE_SIZE: usize = 128;

#[derive(Clone)]
struct Page {
    // 0 为空，其余值是位置加一。
    positions: [usize; PAGE_SIZE],
    used: usize,
}

#[derive(Clone, Default)]
pub(super) struct IdIndex {
    pages: Vec<Option<Box<Page>>>,
}

impl IdIndex {
    pub fn get(&self, id: usize) -> Option<usize> {
        let page = self.pages.get(id / PAGE_SIZE)?.as_ref()?;
        page.positions[id % PAGE_SIZE].checked_sub(1)
    }

    pub fn insert(&mut self, id: usize, position: usize) {
        let index = id / PAGE_SIZE;
        if index >= self.pages.len() {
            // 连续创建、销毁短命对象时，空的末页可直接移给下一段编号。
            let spare = self
                .pages
                .last_mut()
                .and_then(|p| p.take_if(|p| p.used == 0));
            self.pages.resize_with(index + 1, || None);
            self.pages[index] = spare;
        }
        // 分配编号后的回调可能先插入子实例，因此父实例入库时可能落在较早的页。
        let page = self.pages[index].get_or_insert_with(|| {
            Box::new(Page {
                positions: [0; PAGE_SIZE],
                used: 0,
            })
        });
        debug_assert_eq!(page.positions[id % PAGE_SIZE], 0);
        page.positions[id % PAGE_SIZE] = position + 1;
        page.used += 1;
    }

    pub fn reposition(&mut self, id: usize, position: usize) {
        let page = self.pages[id / PAGE_SIZE].as_mut().unwrap();
        debug_assert_ne!(page.positions[id % PAGE_SIZE], 0);
        page.positions[id % PAGE_SIZE] = position + 1;
    }

    pub fn remove(&mut self, id: usize) -> Option<usize> {
        let index = id / PAGE_SIZE;
        let last = index + 1 == self.pages.len();
        let slot = self.pages.get_mut(index)?;
        let page = slot.as_mut()?;
        let position = std::mem::take(&mut page.positions[id % PAGE_SIZE]).checked_sub(1)?;
        page.used -= 1;
        if page.used == 0 && !last {
            *slot = None;
        }
        Some(position)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_lived_instances_release_pages_around_long_lived_ones() {
        let mut index = IdIndex::default();
        index.insert(1, 0);
        for id in PAGE_SIZE + 1..PAGE_SIZE * 10 {
            index.insert(id, 1);
            assert_eq!(index.remove(id), Some(1));
            assert_eq!(index.get(id), None);
        }
        assert_eq!(index.pages.iter().flatten().count(), 2);
        assert_eq!(index.get(1), Some(0));
        index.insert(PAGE_SIZE, 1);
        assert_eq!(index.remove(1), Some(0));
        index.reposition(PAGE_SIZE, 0);
        assert_eq!(index.get(PAGE_SIZE), Some(0));
        assert_eq!(index.remove(PAGE_SIZE), Some(0));
        assert_eq!(index.pages.iter().flatten().count(), 1);
        assert_eq!(index.remove(usize::MAX), None);
    }
}
