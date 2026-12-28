use super::*;
use std::sync::Arc;
pub const DT: f64 = 1. / 30.;
pub const EPS: f64 = 0.00001;
// 干员和衍生对象共用低位连续编号。场景和逻辑点不是可选中的实体。
use crate::program::entity::{ADDITIONAL_ENEMIES, POINT};
pub use crate::program::entity::{BATTLE, ENEMY, GOD, NONE};
pub fn enemy_id(index: usize) -> usize {
    if index == 0 {
        ENEMY
    } else {
        ADDITIONAL_ENEMIES + index
    }
}
pub fn enemy_index(id: usize) -> Option<usize> {
    if id == ENEMY {
        Some(0)
    } else if (ADDITIONAL_ENEMIES..POINT).contains(&id) {
        Some(id - ADDITIONAL_ENEMIES)
    } else {
        None
    }
}
pub fn is_point(i: usize) -> bool {
    (POINT..NONE).contains(&i)
}

#[derive(Debug)]
pub enum Fault {
    UnknownBuff(usize),
    MissingValue(usize),
    Unsupported(&'static str),
}
pub type Result<T = ()> = std::result::Result<T, Fault>;

// 发起者、执行宿主和归属技能可以是三个对象。origin 指向装备或被动等静态来源。
#[derive(Clone, Copy, Default, Debug)]
pub struct Context {
    pub current: Option<usize>,
    pub source: usize,
    pub owner: usize,
    pub input: usize,
    pub cast: usize,
    pub skill: usize,
    pub origin: usize,
    pub producer: Producer,
}
impl Context {
    /// 后续动作沿用事件中的施放，清除会盖过它的初始化来源。直接触发者仍是原 Buff。
    pub fn adopt_cast(&mut self, cast: usize) {
        self.cast = cast;
        self.origin = 0;
    }

    /// Buff 的实体黑板由施加者持有，接收者只拥有该实例的本地层。
    pub fn board_owner(&self) -> usize {
        if self.producer.buff().is_some() {
            self.source
        } else {
            self.owner
        }
    }

    pub fn actor(id: usize) -> Self {
        Self {
            owner: id,
            source: id,
            input: ENEMY,
            ..Self::default()
        }
    }
}
#[derive(Clone, Copy)]
pub struct PartTransfer {
    pub body: usize,
    pub part: usize,
}

impl PartTransfer {
    pub fn when_routed(part: usize, body: usize) -> Option<Self> {
        (body != part).then_some(Self { body, part })
    }
}

#[derive(Default, Clone)]
struct BoardValues {
    numbers: Vec<(usize, Cell)>,
    strings: Vec<(usize, usize)>,
}

// 回调和切面共享只读值。首次写入时分离，空黑板不分配。
#[derive(Default, Clone)]
pub struct Board {
    pub revision: usize,
    values: Option<Arc<BoardValues>>,
}
impl Board {
    fn edit(&mut self) -> &mut BoardValues {
        self.revision = self.revision.wrapping_add(1);
        Arc::make_mut(self.values.get_or_insert_with(Arc::default))
    }

    pub fn text(&self, key: usize) -> Option<usize> {
        self.values
            .as_ref()?
            .strings
            .iter()
            .find(|(k, _)| *k == key)
            .map(|item| item.1)
    }
    pub fn set_text(&mut self, key: usize, value: usize) {
        let values = self.edit();
        values.numbers.retain(|(k, _)| *k != key);
        if let Some((_, current)) = values.strings.iter_mut().find(|(k, _)| *k == key) {
            *current = value;
        } else {
            values.strings.push((key, value));
        }
    }
    pub fn apply_text(&mut self, fields: &[TextAssignment]) {
        for field in fields {
            self.set_text(field.key, field.value);
        }
    }
    pub fn has_number(&self, key: usize) -> bool {
        self.values
            .as_ref()
            .is_some_and(|v| v.numbers.iter().any(|(k, _)| *k == key))
    }
    pub fn lookup(&self, key: usize) -> Option<Cell> {
        self.values
            .as_ref()?
            .numbers
            .iter()
            .find(|a| a.0 == key)
            .map(|a| a.1.clone())
    }
    pub fn assign(&mut self, key: usize, cell: Cell) {
        let values = self.edit();
        values.strings.retain(|(k, _)| *k != key);
        match values.numbers.iter_mut().find(|a| a.0 == key) {
            Some(entry) => entry.1 = cell,
            None => values.numbers.push((key, cell)),
        }
    }
    pub fn extend(&mut self, extra: &Board) {
        let Some(extra) = &extra.values else { return };
        for &(key, value) in &extra.strings {
            self.set_text(key, value);
        }
        for (key, c) in &extra.numbers {
            self.assign(*key, c.clone())
        }
    }
    pub fn child_inputs(&self, entity_keys: &[usize]) -> Self {
        // 实体子技能在登记时复制一层值。EntityBB_ 的动态来源写入实体层，
        // 同名局部值仍遮住该来源，直至子技能改写或移除局部值。
        let mut initial = self.clone();
        let Some(values) = &mut initial.values else {
            return initial;
        };
        for (key, cell) in &mut Arc::make_mut(values).numbers {
            if entity_keys.contains(key) || cell.calculation.result() != Some(cell.number) {
                cell.calculation = Calculation::None;
            }
        }
        initial
    }
    pub fn defaults(items: &[InitialValue], skill: usize) -> Self {
        if items.is_empty() {
            return Self::default();
        }
        let mut board = Self {
            revision: 0,
            values: Some(Arc::new(BoardValues {
                numbers: Vec::with_capacity(items.len()),
                strings: Vec::new(),
            })),
        };
        for a in items {
            let n = a.value;
            board.assign(
                a.key,
                Cell {
                    number: n,
                    calculation: if skill == 0 {
                        Calculation::None
                    } else {
                        Calculation::Initial {
                            skill,
                            key: a.key,
                            value: n,
                        }
                    },
                },
            )
        }
        board
    }
    pub fn read(&self, value: Value) -> Result<f64> {
        value.resolve(|key| self.lookup(key))
    }
}

impl Value {
    pub fn resolve(self, lookup: impl FnOnce(usize) -> Option<Cell>) -> Result<f64> {
        match self {
            Value::Number { value } => Ok(value),
            Value::Variable {
                key,
                fallback,
                negate,
            } => {
                let number = lookup(key)
                    .map(|v| v.number)
                    .or(fallback)
                    .ok_or(Fault::MissingValue(key))?;
                Ok(if negate { -number } else { number })
            }
        }
    }
}

// 同一个 Buff 的多条修正器可以引用相同的条件程序，执行状态仍彼此独立。
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ModifierRule {
    Damage(usize),
    Heal(usize),
    Poise(usize),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct ModifierId {
    pub buff: usize,
    pub rule: ModifierRule,
}

/// 序列按宿主检查执行资格并共享命名组。跨回调只保留实例标识。
#[derive(Clone, Copy, Default)]
pub enum SequenceOwner {
    #[default]
    Local,
    Buff(usize),
    BuffResponse(usize),
    PassiveResponse(usize),
}

#[derive(Default, Clone)]
pub struct Scope {
    pub invert_next: bool,
    pub modifier: Option<ModifierId>,
    pub semantic_host: usize,
    pub semantic_revision: usize,
    pub semantic_response: usize,
    pub adopted_cast: Option<usize>,
    pub route_cast: usize,
    pub activities: Vec<activity::Running>,
    pub skill_actions: Vec<slots::Registration>,
    pub dashable: bool,
    pub local_frame: f64,
    pub boundary_candidates: Vec<usize>,
    pub boundary_frame: f64,
    pub inputs: Vec<usize>,
    pub tag_actions: Vec<(usize, usize, usize)>,
    pub snapshots: Vec<(usize, std::sync::Arc<damage::AttackSnapshot>)>,
    pub board: Board,
    pub sequence_owner: SequenceOwner,
    pub groups: targets::Groups,
    pub successor: usize,
    pub hidden: Vec<(usize, Context)>,
    pub payload: Payload,
    pub allowed: Vec<(usize, usize)>,
    pub interval: usize,
    pub timeline: Option<Box<Timeline>>,
    pub waiting: Vec<(usize, usize, bool)>,
    pub animations: Vec<timeline::Animation>,
    pub once: Vec<usize>,
    pub hit: bool,
    pub interruptible: bool,
    pub interrupted: bool,
    pub overrides: Vec<(usize, usize, bool)>,
}
#[derive(Clone, Default)]
pub struct AttackChain {
    pub registration: usize,
    pub target: usize,
    pub committed: bool,
    pub offset: usize,
    pub trigger: usize,
    pub remaining: f64,
    pub countdown: bool,
}
#[derive(Clone, Default)]
pub struct Vitals {
    pub health: f64,
    pub max_health: f64,
    pub poise: f64,
    pub max_poise: f64,
    pub broken: bool,
    pub recovery: f64,
    pub floors: Vec<(usize, f64)>,
    pub breaks: poise::BreakEffects,
}
#[derive(Clone, Default)]
pub struct Member {
    pub max_energy: f64,
    pub vitals: Vitals,
    pub ability: slots::Ability,
    pub center: dash::Center,
    pub restrictions: Vec<(usize, usize)>,
    pub allowed_energy: Option<Vec<usize>>,
    pub energy: f64,
    pub board: Board,
    pub last_buff: usize,
    pub chain: AttackChain,
}

impl Member {
    pub fn new(actor: &Actor) -> Self {
        let mut board = Board::defaults(&actor.board, 0);
        board.apply_text(&actor.text);
        Self {
            ability: slots::Ability::new(actor),
            allowed_energy: actor.allowed_energy.clone(),
            vitals: Vitals::new(actor.hp, 0.),
            max_energy: actor.max_energy,
            energy: actor.energy as f32 as f64,
            board,
            ..Self::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn board_snapshots_isolate_writes_and_child_calculation_sources() {
        let mut host = Board::default();
        host.assign(
            1,
            Cell {
                number: 4.,
                calculation: Calculation::Initial {
                    skill: 1,
                    key: 1,
                    value: 4.,
                },
            },
        );
        host.set_text(2, 8);
        let snapshot = host.clone();
        assert!(Arc::ptr_eq(
            host.values.as_ref().unwrap(),
            snapshot.values.as_ref().unwrap()
        ));

        let child = host.child_inputs(&[1]);
        assert_eq!(child.lookup(1).unwrap().calculation.result(), None);
        assert_eq!(host.lookup(1).unwrap().calculation.result(), Some(4.));
        host.assign(2, Cell::default());
        host.set_text(1, 3);
        assert!(host.has_number(2) && !host.has_number(1));
        assert_eq!(host.text(2), None);
        assert_eq!(host.revision, snapshot.revision + 2);
        assert_eq!(snapshot.text(2), Some(8));
        assert_eq!(snapshot.lookup(1).unwrap().number, 4.);
        assert_eq!(child.text(2), Some(8));
    }
}
