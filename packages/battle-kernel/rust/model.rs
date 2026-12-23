use super::*;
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
pub struct Board {
    pub revision: usize,
    numbers: Vec<(usize, Cell)>,
    strings: Vec<(usize, usize)>,
}
impl Board {
    pub fn text(&self, key: usize) -> Option<usize> {
        self.strings
            .iter()
            .find(|(k, _)| *k == key)
            .map(|item| item.1)
    }
    pub fn set_text(&mut self, key: usize, value: usize) {
        self.revision = self.revision.wrapping_add(1);
        self.numbers.retain(|(k, _)| *k != key);
        if let Some((_, current)) = self.strings.iter_mut().find(|(k, _)| *k == key) {
            *current = value;
        } else {
            self.strings.push((key, value));
        }
    }
    pub fn apply_text(&mut self, fields: &[TextAssignment]) {
        for field in fields {
            self.set_text(field.key, field.value);
        }
    }
    pub fn lookup(&self, key: usize) -> Option<Cell> {
        self.numbers
            .iter()
            .find(|a| a.0 == key)
            .map(|a| a.1.clone())
    }
    pub fn assign(&mut self, key: usize, cell: Cell) {
        self.revision = self.revision.wrapping_add(1);
        self.strings.retain(|(k, _)| *k != key);
        match self.numbers.iter_mut().find(|a| a.0 == key) {
            Some(entry) => entry.1 = cell,
            None => self.numbers.push((key, cell)),
        }
    }
    pub fn extend(&mut self, extra: &Board) {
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
        for (key, cell) in &mut initial.numbers {
            if entity_keys.contains(key) || cell.calculation.result() != Some(cell.number) {
                cell.calculation = Calculation::None;
            }
        }
        initial
    }
    pub fn defaults(items: &[InitialValue], skill: usize) -> Self {
        let mut board = Self {
            revision: 0,
            numbers: Vec::with_capacity(items.len()),
            strings: Vec::new(),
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
#[derive(Clone)]
pub struct Cast {
    pub forced: bool,
    pub exclusive_fired: bool,
    pub ctx: Context,
    // 每帧取出施放执行回调时只移动句柄，保留动作状态的存放位置。
    pub scope: Box<Scope>,
    pub paid: bool,
    pub boundary: bool,
    pub began: i32,
    // 同一投射物的每个回调拥有独立的技能宿主。
    pub callback: Option<usize>,
}
#[derive(Default)]
pub struct GrantInfo<'a> {
    pub transfer: Option<PartTransfer>,
    /// 元素反应施加的来源标注与动作直接施加同一 Buff 时不同。
    pub from_infliction: bool,
    /// 施加动作所属的施法。禁止继承施法上下文时仍需保留动作来源。
    pub action_cast: Option<usize>,
    pub independent: bool,
    pub enhancements: Option<grants::Keywords>,
    pub groups: targets::Groups,
    pub delayed_input: Option<(usize, &'a [usize])>,
    pub extra: bool,
    pub marker: usize,
    pub global: usize,
    pub parent: usize,
    pub icon: usize,
    pub physical: usize,
}
#[derive(Clone)]
pub struct PartyEffect {
    pub modifiers: Vec<resources::SpModifier>,
    pub id: usize,
    pub key: usize,
    pub remaining: f64,
    pub children: Vec<usize>,
}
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
#[derive(Clone)]
pub struct Flight {
    /// 发射时绑定的操作程序和动作施放。它们可以与本次命中的根施法不同。
    pub action_skill: usize,
    pub action_cast: usize,
    pub pc: usize,
    pub end: f64,
    pub elapsed: f64,
    pub active: bool,
    pub marked: bool,
    pub reset: bool,
    pub did_hit: bool,
    pub collision_or_block: bool,
    pub hit_targets: Option<Vec<usize>>,
    pub only_hit: Option<Vec<usize>>,
    pub schedule: Vec<(f64, usize)>,
    pub next: usize,
    pub targets: Vec<usize>,
    pub inherited: Board,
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
    pub soul: Option<objects::Soul>,
    pub board: Board,
    pub ending: Option<f64>,
    pub lifetime: f64,
    pub remaining: f64,
    pub shot: Option<Box<Flight>>,
    pub last_buff: usize,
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
    pub last_buff: usize,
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
#[derive(Clone)]
pub struct Dilation {
    pub actor: usize,
    pub action_cast: usize,
    pub id: usize,
    pub curve: usize,
    pub elapsed: f64,
    pub ctx: Context,
    pub target: usize,
    pub scale: f64,
    pub ignored: Vec<usize>,
    pub duration: f64,
    pub influence: f64,
}
#[derive(Clone)]
pub struct Window {
    pub slot: usize,
    pub seq: usize,
    pub skill: usize,
    pub frames: f64,
    pub inputs: Vec<usize>,
    pub triggers: Option<Vec<usize>>,
    pub assign: Option<Board>,
}
#[derive(Clone)]
pub struct Candidates {
    pub activation: usize,
    pub owner: usize,
    pub opened: i32,
    pub windows: Vec<Window>,
}
#[derive(Clone)]
pub struct Marker {
    pub cooldown: bool,
    pub owner: usize,
    pub key: usize,
    pub instance: usize,
    pub expires: f64,
    pub global: bool,
}
#[derive(Clone)]
pub struct Cooldown {
    pub owner: usize,
    pub skill: usize,
    pub order: usize,
    pub period: f64,
    pub frames: f64,
    pub passed: f64,
    pub start: i32,
}
#[derive(Default, Clone)]
pub struct World {
    pub semantic: semantic::Registry,
    pub knock_downs: Vec<knock_down::Control>,
    pub archery: archery::Selection,
    pub casts: Vec<skills::CastIdentity>,
    pub cast_serial: usize,
    pub next_registration: usize,
    pub groups: Vec<inputs::Group>,
    pub dash: dash::Controller,
    pub rings: Vec<combo::Ring>,
    pub ring_serial: usize,
    pub combo_locks: Vec<(usize, f64)>,
    pub enemies: Vec<Vitals>,
    pub enemy_boards: Vec<Board>,
    pub lives: Vec<enemies::Life>,
    pub preferred: usize,
    pub switch_cursor: usize,
    pub item_cursor: usize,
    pub external_cursor: usize,
    pub attribute_overrides: Vec<attributes::RawOverride>,
    pub panels: attributes::Panels,
    pub shields: Vec<shields::ActiveShield>,
    pub next_vital_request: usize,
    pub tags: tags::EntityTags,
    pub frame: i32,
    pub next_control: usize,
    pub started: bool,
    pub presentation: bool,
    pub main: usize,
    pub schedule: inputs::Schedule,
    pub edited_timeline: Option<std::sync::Arc<InputTimeline>>,
    pub sp: f64,
    pub returned: f64,
    pub pause: f64,
    pub samples: Vec<random::Stream>,
    pub draws: random::Draws,
    pub hit_index: hit_marks::Index,
    pub adding_cooldowns: Vec<infliction::AddingCooldown>,
    pub non_returned: Vec<f64>,
    pub members: Vec<Member>,
    pub skills: Vec<Cast>,
    pub objects: Vec<Object>,
    pub soul_parts: Vec<(usize, usize)>,
    pub scale_bindings: Vec<time::ScaleBinding>,
    pub buffs: buff_store::BuffStore,
    pub releasing_buffs: Vec<usize>,
    pub frame_buffs: Vec<buff_actions::FrameBuff>,
    pub passives: Vec<events::Passive>,
    pub clocks: Vec<Dilation>,
    pub global: Vec<Dilation>,
    pub cooldowns: Vec<Cooldown>,
    pub ignore_global: Vec<usize>,
    pub markers: Vec<Marker>,
    pub global_seconds: f64,
    pub entity_seconds: Vec<f64>,
    pub marker_indices: Vec<(usize, usize)>,
    pub pickup_frame: Option<i32>,
    pub pending_pickups: Vec<(usize, usize)>,
    pub last_cooldown_time: f64,
    pub party: Vec<PartyEffect>,
    pub next_party: usize,
    pub affixes: Vec<party::Affix>,
    pub pending: Vec<Candidates>,
    pub window_serial: usize,
    pub combo_boards: Vec<Board>,
    pub combo_groups: Vec<Vec<(usize, Vec<usize>)>>,
    pub next_modifier: usize,
    next_point: std::cell::Cell<usize>,
    pub next_object: usize,
    pub next_buff: usize,
    pub next_clock: usize,
    pub damage: f64,
    pub hits: usize,
}

impl World {
    pub fn new(p: &Program) -> Self {
        Self {
            frame: p.initial,
            panels: attributes::Panels::new(p),
            main: p.first,
            sp: p.sp,
            returned: p.returned,
            pause: p.paused,
            lives: vec![enemies::Life::default(); p.enemies.len()],
            enemy_boards: vec![Board::default(); p.enemies.len()],
            enemies: p
                .enemies
                .iter()
                .map(|e| Vitals::new(e.hp, e.poise))
                .collect(),
            members: p
                .actors
                .iter()
                .map(|a| Member {
                    ability: slots::Ability::new(a),
                    allowed_energy: a.allowed_energy.clone(),
                    vitals: Vitals::new(a.hp, 0.),
                    max_energy: a.max_energy,
                    energy: a.energy as f32 as f64,
                    board: {
                        let mut board = Board::defaults(&a.board, 0);
                        board.apply_text(&a.text);
                        board
                    },
                    ..Member::default()
                })
                .collect(),
            combo_groups: vec![Vec::new(); p.combos.len()],
            combo_boards: p
                .combos
                .iter()
                .map(|v| {
                    let mut board = Board::defaults(&v.initial, 0);
                    board.apply_text(&v.text);
                    board
                })
                .collect(),
            schedule: inputs::Schedule::new(&p.timeline),
            groups: vec![inputs::Group::default(); p.timeline.groups.len()],
            dash: dash::Controller::new(&p.skill_rules),
            next_object: p.actors.len(),
            ..Self::default()
        }
    }
    // 刷新属性会重新注册修正。计算用注册顺序，面板明细仍按 Buff 实例展示。
    pub fn active_modifiers(&self, owner: usize) -> Vec<usize> {
        let mut list: Vec<_> = self
            .buffs
            .positions(owner)
            .iter()
            .copied()
            .filter(|&i| {
                let b = &self.buffs[i];
                b.enabled && !b.dead && b.modifier_order != 0 && !b.mods.is_empty()
            })
            .collect();
        list.sort_unstable_by_key(|&i| self.buffs[i].modifier_order);
        list
    }
    pub fn object(&self, who: usize) -> Option<&Object> {
        self.objects.iter().find(|e| e.id == who)
    }
    pub fn exists(&self, who: usize) -> bool {
        if enemy_index(who).is_some() {
            return self.enemy_alive(who);
        }
        who == GOD || who <= self.members.len() || is_point(who) || self.object(who).is_some()
    }
    pub fn point(&self) -> usize {
        let next = self.next_point.get() + 1;
        self.next_point.set(next);
        POINT + next
    }
    pub fn entity_board(&self, target: usize) -> Option<&Board> {
        if let Some(index) = enemy_index(target) {
            return self.enemy_boards.get(index);
        }
        if let Some(member) = self.members.get(target - 1) {
            return Some(&member.board);
        }
        self.object(target).map(|o| &o.board)
    }
    pub fn entity_board_mut(&mut self, target: usize) -> Option<&mut Board> {
        if let Some(index) = enemy_index(target) {
            return self.enemy_boards.get_mut(index);
        }
        if let Some(member) = self.members.get_mut(target - 1) {
            return Some(&mut member.board);
        }
        self.objects
            .iter_mut()
            .find(|o| o.id == target)
            .map(|o| &mut o.board)
    }
    pub fn number(&self, target: usize, key: usize) -> Option<Cell> {
        self.entity_board(target)?.lookup(key)
    }
    pub fn lookup(&self, c: Context, b: &Board, key: usize) -> Option<Cell> {
        if b.text(key).is_some() {
            return None;
        }
        b.lookup(key).or_else(|| self.number(c.board_owner(), key))
    }
    pub fn lookup_text(&self, c: Context, b: &Board, key: usize) -> Option<usize> {
        if b.numbers.iter().any(|(k, _)| *k == key) {
            return None;
        }
        b.text(key)
            .or_else(|| self.entity_board(c.board_owner())?.text(key))
    }
    pub fn buff_number(&mut self, owner: usize) -> usize {
        let n = if let Some(index) = enemy_index(owner) {
            &mut self.enemies[index].last_buff
        } else if owner <= self.members.len() {
            &mut self.members[owner - 1].last_buff
        } else {
            &mut self
                .objects
                .iter_mut()
                .find(|e| e.id == owner)
                .unwrap()
                .last_buff
        };
        *n += 1;
        *n
    }
}
