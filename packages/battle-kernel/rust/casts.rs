//! 施法登记表使用从 1 开始的战斗句柄。0 表示没有对应施法，只能通过 get 查询。
//! 改动后续排程可重绑输入下标，不重排已登记的施法。
use crate::CastOrigin;
use std::ops::{Index, IndexMut};

/// 手排与录制都由玩家发起，只有手排能查到时间轴上的输入参数。
#[derive(Clone, Copy, Default)]
pub enum CastBinding {
    Timeline(usize),
    Recorded,
    Stage(usize),
    #[default]
    Internal,
}

/// 只有显式继承施法的子技能才共享全部三项。
#[derive(Clone, Copy, Default)]
struct CastLineage {
    root: usize,
    serial: usize,
    paid_sp: f64,
}

// 放置块身份由输入决定。实际施法编号只在请求开始时分配，继承时保留原始施法和费用。
#[derive(Clone, Default)]
pub struct CastRecord {
    pub skill: usize,
    pub origin: usize,
    lineage: CastLineage,
    before_cast_origin: usize,
    pub boundary: Option<i32>,
    pub switched_to_buff: bool,
    pub interrupted: bool,
    pub input_issue: bool,
    pub dashed: Option<i32>,
    pub began: Option<i32>,
    pub source: CastOrigin,
    pub binding: CastBinding,
}

impl CastRecord {
    pub fn root_id(&self) -> usize {
        self.lineage.root
    }

    pub fn serial(&self) -> usize {
        self.lineage.serial
    }

    pub fn paid_sp(&self) -> f64 {
        self.lineage.paid_sp
    }

    // 保存扣除返还额度后的实际技力消耗。
    pub fn record_payment(&mut self, paid: f64) {
        self.lineage.paid_sp = paid;
    }

    pub fn is_player_input(&self) -> bool {
        matches!(
            self.binding,
            CastBinding::Timeline(_) | CastBinding::Recorded
        )
    }

    pub fn parent_placement(&self) -> usize {
        match self.binding {
            CastBinding::Stage(parent) => parent,
            _ => 0,
        }
    }
}

#[derive(Default, Clone)]
pub(super) struct CastRegistry {
    records: Vec<CastRecord>,
    serial: usize,
}

impl CastRegistry {
    pub fn register(&mut self, skill: usize, origin: usize, binding: CastBinding) -> usize {
        self.records.push(CastRecord {
            skill,
            origin,
            binding,
            ..Default::default()
        });
        self.len()
    }

    pub fn len(&self) -> usize {
        self.records.len()
    }

    pub fn get(&self, cast: usize) -> Option<&CastRecord> {
        self.records.get(cast.checked_sub(1)?)
    }

    pub fn root(&self, cast: usize) -> Option<&CastRecord> {
        let record = self.get(cast)?;
        Some(self.get(record.root_id()).unwrap_or(record))
    }

    pub fn before_cast_source(&self, cast: usize) -> usize {
        let source = self[cast].before_cast_origin;
        if source == 0 {
            cast
        } else {
            source
        }
    }

    pub fn same(&self, left: usize, right: usize) -> bool {
        if left == 0 || right == 0 {
            return false;
        }
        let id = self[left].serial();
        id != 0 && id == self[right].serial()
    }

    pub fn begin(&mut self, cast: usize, inherited: usize, frame: i32) {
        if inherited == 0 {
            self.serial += 1;
            self[cast].lineage.serial = self.serial;
            self[cast].lineage.root = cast;
        } else {
            self.inherit(cast, inherited);
        }
        self[cast].began = Some(frame);
    }

    pub fn inherit(&mut self, cast: usize, source: usize) {
        self[cast].lineage = self[source].lineage;
    }

    /// 普攻登记共享施法序号和施法前事件来源，保留自己的根施法和费用。
    pub fn begin_basic_attack(&mut self, cast: usize, source: usize, frame: i32) {
        let serial = self[source].serial();
        let record = &mut self[cast];
        record.lineage.root = cast;
        record.lineage.serial = serial;
        record.before_cast_origin = source;
        record.began = Some(frame);
    }
}

impl Index<usize> for CastRegistry {
    type Output = CastRecord;
    fn index(&self, cast: usize) -> &Self::Output {
        &self.records[cast - 1]
    }
}

impl IndexMut<usize> for CastRegistry {
    fn index_mut(&mut self, cast: usize) -> &mut Self::Output {
        &mut self.records[cast - 1]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn child_inherits_root_and_payment_but_basic_attack_only_shares_sequence() {
        let mut casts = CastRegistry::default();
        let root = casts.register(1, 10, CastBinding::Timeline(0));
        let child = casts.register(2, 11, CastBinding::Internal);
        let attack = casts.register(3, 12, CastBinding::Recorded);
        assert!(!casts.same(root, child));
        assert!(casts.get(0).is_none());

        casts.begin(root, 0, 0);
        casts[root].record_payment(65.);
        casts.begin(child, root, 4);
        casts.begin_basic_attack(attack, child, 7);
        assert!(casts.same(child, attack));
        assert_eq!(casts.root(child).unwrap().skill, 1);
        assert_eq!(casts[child].paid_sp(), 65.);
        assert_eq!(casts.root(attack).unwrap().skill, 3);
        assert_eq!(casts[attack].paid_sp(), 0.);
        assert_eq!(casts.before_cast_source(child), child);
        assert_eq!(casts.before_cast_source(attack), child);
    }
}
