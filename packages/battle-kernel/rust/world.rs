//! 切面保存的整场战斗状态。只读定义和单次推进的工作数据由 Engine 借用或持有。
use super::{
    archery, attributes, buff_actions, buff_store, casts, combo, dash, enemies, enemy_index,
    events, hit_marks, infliction, inputs, is_point, markers, object_store, party, random,
    resources, semantic, shields, skills, tags, time, Board, Cell, Context, Member, Program, GOD,
};
use crate::program::entity::POINT;

#[derive(Default, Clone)]
pub(super) struct World {
    pub frame: i32,
    pub started: bool,
    pub presentation: bool,
    pub schedule: inputs::Schedule,
    pub time: time::Clocks,
    pub markers: markers::TimedMarkers,

    pub main: usize,
    pub preferred_enemy: usize,
    pub members: Vec<Member>,
    pub enemies: Vec<enemies::EnemyState>,
    pub objects: object_store::ObjectStore,
    pub sp: resources::SkillPoints,

    pub casts: casts::CastRegistry,
    pub skills: skills::ActiveSkills,
    pub combo: combo::ComboQueue,
    pub archery: archery::Selection,
    pub dash: dash::Controller,

    pub semantic: semantic::Registry,
    pub passives: Vec<events::Passive>,
    pub buffs: buff_store::BuffStore,
    // 帧末派发期间产生的新消费事件留给下一轮，必须跟随切面恢复。
    pub frame_buffs: Vec<buff_actions::FrameBuff>,
    pub affixes: Vec<party::Affix>,
    pub party: party::PartyEffects,
    pub tags: tags::EntityTags,
    pub adding_cooldowns: Vec<infliction::AddingCooldown>,

    pub panels: attributes::Panels,
    pub attribute_overrides: Vec<attributes::RawOverride>,
    pub shields: Vec<shields::ActiveShield>,
    pub random: random::Sampler,
    pub hit_index: hit_marks::Index,
    pub damage: f64,
    pub hits: usize,

    last_registration: usize,
    last_vital_request: usize,
    next_point: std::cell::Cell<usize>,
}

impl World {
    pub fn new(p: &Program) -> Self {
        Self {
            frame: p.initial,
            panels: attributes::Panels::new(p),
            main: p.first,
            sp: resources::SkillPoints::new(p),
            enemies: p.enemies.iter().map(enemies::EnemyState::new).collect(),
            members: p.actors.iter().map(Member::new).collect(),
            combo: combo::ComboQueue::new(&p.combos),
            schedule: inputs::Schedule::new(&p.timeline),
            dash: dash::Controller::new(&p.skill_rules),
            objects: object_store::ObjectStore::new(p.actors.len()),
            ..Self::default()
        }
    }
    /// 监听器、技能槽和动作注册使用同一递增顺序，恢复切面后从该位置继续。
    pub fn next_registration(&mut self) -> usize {
        self.last_registration += 1;
        self.last_registration
    }

    pub fn next_vital_request(&mut self) -> usize {
        self.last_vital_request += 1;
        self.last_vital_request
    }

    pub fn exists(&self, who: usize) -> bool {
        if enemy_index(who).is_some() {
            return self.enemy_alive(who);
        }
        who == GOD || who <= self.members.len() || is_point(who) || self.objects.get(who).is_some()
    }
    pub fn point(&self) -> usize {
        let next = self.next_point.get() + 1;
        self.next_point.set(next);
        POINT + next
    }
    pub fn entity_board(&self, target: usize) -> Option<&Board> {
        if let Some(index) = enemy_index(target) {
            return self.enemies.get(index).map(|e| &e.board);
        }
        if let Some(member) = self.members.get(target - 1) {
            return Some(&member.board);
        }
        self.objects.get(target).map(|o| &o.board)
    }
    pub fn entity_board_mut(&mut self, target: usize) -> Option<&mut Board> {
        if let Some(index) = enemy_index(target) {
            return self.enemies.get_mut(index).map(|e| &mut e.board);
        }
        if let Some(member) = self.members.get_mut(target - 1) {
            return Some(&mut member.board);
        }
        self.objects.get_mut(target).map(|o| &mut o.board)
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
        if b.has_number(key) {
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
            &mut self.objects.get_mut(owner).unwrap().last_buff
        };
        *n += 1;
        *n
    }
}
